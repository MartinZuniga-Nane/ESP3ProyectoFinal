// Salas, roles, espectadores y revancha (E1-RF-01, E1-RF-02, E1-RF-09).
// Modulo sin sockets: main.ts liga cada conexion a (sala, token).
import { randomInt } from 'node:crypto';
import { initialState, otherColor } from './engine.ts';
import type { Color, GameState, Pos } from './engine.ts';
import { newToken } from './sessions.ts';

// E1-RF-01: alfabeto del codigo de sala y longitud.
export const CODE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 6;
// E1-RF-02: maximo de espectadores; el 9.o recibe room_full.
export const MAX_SPECTATORS = 8;

export type Role = Color | 'spectator';

export interface Member {
  token: string;
  nick: string;
  role: Role;
  connected: boolean;
  // Instante (reloj inyectado) en que se cerro su socket; null si esta conectado.
  disconnectedAt: number | null;
}

export interface Room {
  code: string;
  state: GameState;
  members: Member[];
  // Tokens de los jugadores que ya pidieron revancha.
  rematchVotes: Set<string>;
}

export interface PlayerInfo {
  nick: string;
  color: Color;
  connected: boolean;
}

export interface StateMessage {
  type: 'state';
  room: string;
  seq: number;
  status: GameState['status'];
  board: string[];
  turn: Color | null;
  winner: Color | null;
  win_cells: Pos[];
  players: PlayerInfo[];
  spectators: number;
}

export interface SessionMessage {
  type: 'session';
  room: string;
  token: string;
  role: Role;
  nick: string;
}

export type JoinResult =
  | { ok: true; room: Room; member: Member }
  | { ok: false; code: 'room_full' | 'invalid_message' };

export type RematchResult =
  | { ok: true; started: boolean }
  | { ok: false; code: 'invalid_message' | 'spectator_cannot_move' };

// E1-RF-01: codigo de 6 caracteres con crypto.randomInt.
export function randomCode(): string {
  let s = '';
  for (let i = 0; i < CODE_LENGTH; i++) s += CODE_ALPHABET[randomInt(CODE_ALPHABET.length)];
  return s;
}

function makeMember(nick: string, role: Role): Member {
  return { token: newToken(), nick, role, connected: true, disconnectedAt: null };
}

export function playersOf(room: Room): Member[] {
  return room.members.filter((m) => m.role !== 'spectator');
}

export function connectedSpectators(room: Room): number {
  return room.members.filter((m) => m.role === 'spectator' && m.connected).length;
}

export function findMember(room: Room, token: string): Member | undefined {
  return room.members.find((m) => m.token === token);
}

// Mensaje state completo (E1-RF-07): lo difunde main.ts a toda la sala.
export function stateMessage(room: Room): StateMessage {
  const s = room.state;
  const players: PlayerInfo[] = [];
  for (const m of room.members) {
    if (m.role === 'spectator') continue;
    players.push({ nick: m.nick, color: m.role, connected: m.connected });
  }
  // R primero, A despues, sin depender del orden de ingreso (tras la revancha cambia).
  players.sort((a, b) => (a.color === b.color ? 0 : a.color === 'R' ? -1 : 1));
  return {
    type: 'state',
    room: room.code,
    seq: s.seq,
    status: s.status,
    board: s.board.slice(),
    turn: s.turn,
    winner: s.winner,
    win_cells: s.win_cells.map((p): Pos => [p[0], p[1]]),
    players,
    spectators: connectedSpectators(room),
  };
}

// Mensaje session solo para el cliente que crea, une, reanuda o inicia revancha.
export function sessionMessage(room: Room, member: Member): SessionMessage {
  return { type: 'session', room: room.code, token: member.token, role: member.role, nick: member.nick };
}

export class RoomManager {
  readonly rooms = new Map<string, Room>();
  private readonly codeGen: () => string;

  constructor(codeGen: () => string = randomCode) {
    this.codeGen = codeGen;
  }

  // E1-RF-01: unico entre salas activas; se regenera ante colision.
  private freshCode(): string {
    for (;;) {
      const c = this.codeGen();
      if (!this.rooms.has(c)) return c;
    }
  }

  get(code: string): Room | undefined {
    return this.rooms.get(code);
  }

  remove(code: string): void {
    this.rooms.delete(code);
  }

  // E1-RF-02: el creador es R y mueve primero.
  create(nick: string): { room: Room; member: Member } {
    const member = makeMember(nick, 'R');
    const room: Room = {
      code: this.freshCode(),
      state: initialState(),
      members: [member],
      rematchVotes: new Set<string>(),
    };
    this.rooms.set(room.code, room);
    return { room, member };
  }

  // E1-RF-02: segundo = A; despues espectadores hasta 8; el 9.o recibe room_full.
  join(code: string, nick: string): JoinResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: 'invalid_message' };
    const hasA = room.members.some((m) => m.role === 'A');
    let member: Member;
    if (!hasA) {
      member = makeMember(nick, 'A');
    } else {
      if (connectedSpectators(room) >= MAX_SPECTATORS) return { ok: false, code: 'room_full' };
      member = makeMember(nick, 'spectator');
    }
    room.members.push(member);
    return { ok: true, room, member };
  }

  // E1-RF-09: revancha solo tras win|draw|forfeit y con ambos jugadores.
  requestRematch(code: string, token: string): RematchResult {
    const room = this.rooms.get(code);
    if (!room) return { ok: false, code: 'invalid_message' };
    const me = findMember(room, token);
    if (!me) return { ok: false, code: 'invalid_message' };
    if (me.role === 'spectator') return { ok: false, code: 'spectator_cannot_move' };
    if (room.state.status === 'playing') return { ok: false, code: 'invalid_message' };

    room.rematchVotes.add(me.token);
    const players = playersOf(room);
    if (players.length < 2 || !players.every((p) => room.rematchVotes.has(p.token))) {
      return { ok: true, started: false };
    }
    // Intercambio de colores: el antiguo segundo pasa a R y mueve primero.
    for (const p of players) {
      if (p.role !== 'spectator') p.role = otherColor(p.role);
    }
    room.state = initialState();
    room.rematchVotes.clear();
    return { ok: true, started: true };
  }
}
