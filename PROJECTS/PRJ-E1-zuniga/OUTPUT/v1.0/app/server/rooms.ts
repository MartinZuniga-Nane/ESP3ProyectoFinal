// Salas, roles, espectadores y revancha (E1-RF-01, E1-RF-02, E1-RF-04, E1-RF-09).
// Módulo sin sockets ni E/S: main.ts asocia cada conexión con el token de un miembro de la sala.
import { randomInt } from 'node:crypto';
import { applyMove, canonical, newGame, otherColor } from './engine.ts';
import type { CellPos, Color, GameState, Status } from './engine.ts';
import { newToken } from './sessions.ts';

// E1-RF-01: alfabeto y longitud del código de sala.
export const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
// E1-RF-02: capacidad de espectadores (el 9.º recibe room_full).
export const MAX_SPECTATORS = 8;
const MAX_CODE_ATTEMPTS = 1000;

// E1-RF-09: estados desde los que se puede pedir revancha.
const FINISHED: readonly Status[] = ['win', 'draw', 'forfeit'];
const COLOR_ORDER: Readonly<Record<Color, number>> = { R: 0, A: 1 };

export type Role = Color | 'spectator';

export interface Player {
  nick: string;
  color: Color;
  token: string;
  connected: boolean;
  // E1-RF-08: instante (reloj inyectado) del último cierre de socket; null si está conectado.
  disconnectedAt: number | null;
  // E1-RF-09: ha pedido revancha en la partida terminada actual.
  wantsRematch: boolean;
}

export interface Spectator {
  nick: string;
  token: string;
  connected: boolean;
}

export interface Room {
  code: string;
  state: GameState;
  players: Player[];
  spectators: Spectator[];
}

// Datos del mensaje session que main.ts envía solo a quien crea, se une o reanuda (D-05).
export interface Session {
  room: string;
  token: string;
  role: Role;
  nick: string;
}

export interface PublicPlayer {
  nick: string;
  color: Color;
  connected: boolean;
}

// E1-RF-07: mensaje state que se difunde a toda la sala.
export interface StateMessage {
  type: 'state';
  room: string;
  seq: number;
  status: Status;
  board: string[];
  turn: Color | null;
  winner: Color | null;
  win_cells: CellPos[];
  players: PublicPlayer[];
  spectators: number;
}

export interface CodeRegistry {
  has(code: string): boolean;
}

// Devuelve un índice entero en [0, max). Solo se sustituye en pruebas.
export type IndexPicker = (max: number) => number;

const cryptoPick: IndexPicker = (max) => randomInt(max);

// E1-RF-01: 6 caracteres de ALPHABET con crypto.randomInt; reintenta si choca con una sala activa.
export function generateCode(active: CodeRegistry, pick: IndexPicker = cryptoPick): string {
  for (let attempt = 0; attempt < MAX_CODE_ATTEMPTS; attempt++) {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET.charAt(pick(ALPHABET.length));
    if (!active.has(code)) return code;
  }
  throw new Error('No se pudo generar un código de sala único.');
}

function byColor(a: { color: Color }, b: { color: Color }): number {
  return COLOR_ORDER[a.color] - COLOR_ORDER[b.color];
}

function sessionOf(room: Room, member: { token: string; nick: string }, role: Role): Session {
  return { room: room.code, token: member.token, role, nick: member.nick };
}

function newPlayer(nick: string, color: Color): Player {
  return { nick, color, token: newToken(), connected: true, disconnectedAt: null, wantsRematch: false };
}

export interface CreatedRoom {
  room: Room;
  session: Session;
}

// E1-RF-02: el creador es Rojo y mueve primero. El apodo ya llega validado (protocol.validateNick).
export function createRoom(active: CodeRegistry, nick: string): CreatedRoom {
  const creator = newPlayer(nick, 'R');
  const room: Room = { code: generateCode(active), state: newGame(), players: [creator], spectators: [] };
  return { room, session: sessionOf(room, creator, creator.color) };
}

export type JoinResult = { ok: true; session: Session } | { ok: false; code: 'room_full' };

// E1-RF-02: el 2.º es Amarillo; del 3.º en adelante espectadores hasta MAX_SPECTATORS.
export function joinRoom(room: Room, nick: string): JoinResult {
  if (room.players.length < 2) {
    const first = room.players[0];
    const color: Color = first === undefined ? 'R' : otherColor(first.color);
    const player = newPlayer(nick, color);
    room.players.push(player);
    return { ok: true, session: sessionOf(room, player, color) };
  }
  if (room.spectators.length >= MAX_SPECTATORS) return { ok: false, code: 'room_full' };
  const spectator: Spectator = { nick, token: newToken(), connected: true };
  room.spectators.push(spectator);
  return { ok: true, session: sessionOf(room, spectator, 'spectator') };
}

export function findPlayer(room: Room, token: string): Player | undefined {
  return room.players.find((p) => p.token === token);
}

export function findSpectator(room: Room, token: string): Spectator | undefined {
  return room.spectators.find((s) => s.token === token);
}

// Rol actual del token en la sala; null si no es miembro.
export function roleOf(room: Room, token: string): Role | null {
  const player = findPlayer(room, token);
  if (player !== undefined) return player.color;
  return findSpectator(room, token) !== undefined ? 'spectator' : null;
}

// Jugadores en orden R, A con su estado de conexión.
export function publicPlayers(room: Room): PublicPlayer[] {
  return room.players
    .map((p): PublicPlayer => ({ nick: p.nick, color: p.color, connected: p.connected }))
    .sort(byColor);
}

// Número de espectadores conectados.
export function spectatorCount(room: Room): number {
  return room.spectators.filter((s) => s.connected).length;
}

// E1-RF-07: estado completo de la sala (canónico + jugadores + espectadores).
export function stateMessage(room: Room): StateMessage {
  const c = canonical(room.state);
  return {
    type: 'state',
    room: room.code,
    seq: c.seq,
    status: c.status,
    board: c.board,
    turn: c.turn,
    winner: c.winner,
    win_cells: c.win_cells,
    players: publicPlayers(room),
    spectators: spectatorCount(room),
  };
}

export type MoveError =
  | 'invalid_message'
  | 'spectator_cannot_move'
  | 'game_over'
  | 'not_your_turn'
  | 'invalid_column'
  | 'column_full';

export type PlayResult =
  | { ok: true; state: GameState; row: number; col: number; color: Color; finished: boolean }
  | { ok: false; code: MoveError };

// E1-RF-04 / D-04: espectador → game_over → not_your_turn → invalid_column → column_full.
// El rango y la columna llena los decide engine.applyMove. Un error no toca room.state (ni seq).
export function playMove(room: Room, token: string, col: number): PlayResult {
  const role = roleOf(room, token);
  if (role === null) return { ok: false, code: 'invalid_message' };
  if (role === 'spectator') return { ok: false, code: 'spectator_cannot_move' };
  if (room.state.status !== 'playing' || room.state.turn === null) return { ok: false, code: 'game_over' };
  if (room.state.turn !== role) return { ok: false, code: 'not_your_turn' };
  const res = applyMove(room.state, col);
  if (!res.ok) return { ok: false, code: res.code };
  room.state = res.state;
  return {
    ok: true,
    state: res.state,
    row: res.row,
    col: res.col,
    color: res.color,
    finished: res.state.status !== 'playing',
  };
}

// E1-RF-09: colores que ya aceptaron la revancha, en orden R, A (para el overlay del cliente).
export function rematchAccepted(room: Room): Color[] {
  return room.players
    .filter((p) => p.wantsRematch)
    .sort(byColor)
    .map((p) => p.color);
}

export type RematchResult =
  | { ok: true; started: false; accepted: Color[] }
  | { ok: true; started: true; state: GameState; sessions: Session[] }
  | { ok: false; code: 'invalid_message' | 'spectator_cannot_move' };

// E1-RF-09: solo tras win|draw|forfeit. Cuando ambos la piden: colores intercambiados (el A
// anterior pasa a R y mueve primero), tokens conservados, tablero vacío, seq 0, playing, turn R.
export function requestRematch(room: Room, token: string): RematchResult {
  if (findSpectator(room, token) !== undefined) return { ok: false, code: 'spectator_cannot_move' };
  const player = findPlayer(room, token);
  if (player === undefined) return { ok: false, code: 'invalid_message' };
  if (!FINISHED.includes(room.state.status) || room.players.length < 2) {
    return { ok: false, code: 'invalid_message' };
  }
  player.wantsRematch = true;
  if (!room.players.every((p) => p.wantsRematch)) {
    return { ok: true, started: false, accepted: rematchAccepted(room) };
  }
  for (const p of room.players) {
    p.color = otherColor(p.color);
    p.wantsRematch = false;
  }
  room.state = newGame();
  const sessions = room.players
    .slice()
    .sort(byColor)
    .map((p) => sessionOf(room, p, p.color));
  return { ok: true, started: true, state: room.state, sessions };
}
