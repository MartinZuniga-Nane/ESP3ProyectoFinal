// Salas, roles, espectadores y revancha (E1-RF-01, E1-RF-02, E1-RF-09).
// Sin E/S de red: main.ts usa estas funciones y difunde session/state. El tiempo llega
// por el Clock inyectado (sessions.ts).
import { randomInt } from "node:crypto";
import { newGame, otherColor } from "./engine.ts";
import type { Color, Game } from "./engine.ts";
import { errorMessage, validNick } from "./protocol.ts";
import type { ErrorCode, ErrorMessage, Role } from "./protocol.ts";
import { markDisconnected, newToken } from "./sessions.ts";
import type { Clock } from "./sessions.ts";

// E1-RF-01 (clarify D-06): alfabeto y longitud del código de sala.
export const ROOM_CODE_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789";
export const ROOM_CODE_LENGTH = 6;
// E1-RF-02: como máximo 8 espectadores; el 9.º recibe room_full.
export const MAX_SPECTATORS = 8;

/** Jugador de la sala; nunca se elimina, solo se marca desconectado (E1-RF-08). */
export interface Player {
  nick: string;
  color: Color;
  token: string;
  connected: boolean;
  /** Instante (reloj inyectado) en que vence la reconexión; null si conectado o ya vencido. */
  deadline: number | null;
  /** Pidió revancha (E1-RF-09). */
  rematch: boolean;
}

/** Espectador conectado; al irse se elimina. */
export interface Spectator {
  nick: string;
  token: string;
}

export interface Room {
  code: string;
  game: Game;
  /** Ordenados: color R primero. */
  players: Player[];
  spectators: Spectator[];
}

/** Datos del mensaje session para el cliente afectado. */
export interface Member {
  room: string;
  token: string;
  role: Role;
  nick: string;
}

type Failure = { ok: false; error: ErrorMessage };
export type JoinResult = { ok: true; room: Room; member: Member } | Failure;
export type RematchResult =
  | { ok: true; started: false }
  | { ok: true; started: true; members: Member[] }
  | Failure;

function fail(code: ErrorCode): Failure {
  return { ok: false, error: errorMessage(code) };
}

/** Conjunto de códigos activos (p. ej. el Map de salas). */
export interface CodeSet {
  has(code: string): boolean;
}

/** E1-RF-01: 6 caracteres del alfabeto con crypto.randomInt, únicos entre las salas activas. */
export function newRoomCode(active: CodeSet): string {
  for (let attempt = 0; attempt < 10_000; attempt++) {
    let code = "";
    for (let i = 0; i < ROOM_CODE_LENGTH; i++) code += ROOM_CODE_ALPHABET[randomInt(ROOM_CODE_ALPHABET.length)];
    if (!active.has(code)) return code;
  }
  throw new Error("no se pudo generar un código de sala libre");
}

function memberOf(room: Room, token: string, role: Role, nick: string): Member {
  return { room: room.code, token, role, nick };
}

function sortPlayers(room: Room): void {
  room.players.sort((x, y) => (x.color === y.color ? 0 : x.color === "R" ? -1 : 1));
}

function newPlayer(nick: string, color: Color): Player {
  return { nick, color, token: newToken(), connected: true, deadline: null, rematch: false };
}

/** E1-RF-01/02: crea la sala; el creador es R y mueve primero. Apodo inválido → nick_invalid. */
export function createRoom(rooms: Map<string, Room>, nick: unknown): JoinResult {
  const n = validNick(nick); // E1-RF-12
  if (!n.ok) return n;
  const player = newPlayer(n.nick, "R");
  const room: Room = { code: newRoomCode(rooms), game: newGame(), players: [player], spectators: [] };
  rooms.set(room.code, room);
  return { ok: true, room, member: memberOf(room, player.token, "R", player.nick) };
}

/**
 * E1-RF-02: el segundo en entrar es A; del tercero en adelante, spectator (máx. 8; el 9.º
 * recibe room_full). Orden: apodo (nick_invalid) → sala desconocida (invalid_message) → cupo.
 */
export function joinRoom(rooms: Map<string, Room>, code: string, nick: unknown): JoinResult {
  const n = validNick(nick);
  if (!n.ok) return n;
  const room = rooms.get(code.toUpperCase());
  if (room === undefined) return fail("invalid_message");
  if (room.players.length < 2) {
    const color: Color = room.players.length === 0 ? "R" : otherColor(room.players[0].color);
    const player = newPlayer(n.nick, color);
    room.players.push(player);
    sortPlayers(room);
    return { ok: true, room, member: memberOf(room, player.token, color, player.nick) };
  }
  if (room.spectators.length >= MAX_SPECTATORS) return fail("room_full");
  const spectator: Spectator = { nick: n.nick, token: newToken() };
  room.spectators.push(spectator);
  return { ok: true, room, member: memberOf(room, spectator.token, "spectator", spectator.nick) };
}

/** Rol del titular del token en la sala, o null si no pertenece. */
export function findMember(room: Room, token: string): Member | null {
  const p = room.players.find((x) => x.token === token);
  if (p !== undefined) return memberOf(room, p.token, p.color, p.nick);
  const s = room.spectators.find((x) => x.token === token);
  return s === undefined ? null : memberOf(room, s.token, "spectator", s.nick);
}

/**
 * Cierre del socket. Jugador conectado → connected:false con plazo de reconexión (E1-RF-08);
 * espectador → se elimina. Devuelve qué ocurrió (null si nada cambió).
 */
export function leave(room: Room, token: string, clock: Clock): "player" | "spectator" | null {
  const p = room.players.find((x) => x.token === token);
  if (p !== undefined) {
    if (!p.connected) return null;
    markDisconnected(p, clock);
    return "player";
  }
  const i = room.spectators.findIndex((x) => x.token === token);
  if (i < 0) return null;
  room.spectators.splice(i, 1);
  return "spectator";
}

/**
 * E1-RF-09: solo tras win, draw o forfeit. Cuando ambos la piden: colores intercambiados
 * (el anterior A pasa a R y mueve primero) y newGame() (seq 0, playing, turn R). Devuelve
 * los nuevos roles para que main.ts envíe un session a cada jugador y luego el state.
 */
export function requestRematch(room: Room, token: string): RematchResult {
  const player = room.players.find((p) => p.token === token);
  if (player === undefined) {
    return fail(room.spectators.some((s) => s.token === token) ? "spectator_cannot_move" : "invalid_message");
  }
  const status = room.game.status;
  if (status !== "win" && status !== "draw" && status !== "forfeit") return fail("invalid_message");
  if (room.players.length < 2) return fail("invalid_message");
  player.rematch = true;
  if (!room.players.every((p) => p.rematch)) return { ok: true, started: false };
  for (const p of room.players) {
    p.color = otherColor(p.color);
    p.rematch = false;
  }
  sortPlayers(room);
  room.game = newGame();
  return { ok: true, started: true, members: room.players.map((p) => memberOf(room, p.token, p.color, p.nick)) };
}

/** players del mensaje state: [{nick,color,connected}]. */
export function publicPlayers(room: Room): Array<{ nick: string; color: Color; connected: boolean }> {
  return room.players.map((p) => ({ nick: p.nick, color: p.color, connected: p.connected }));
}

/** spectators del mensaje state: espectadores conectados. */
export function spectatorCount(room: Room): number {
  return room.spectators.length;
}
