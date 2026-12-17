// Protocolo: parseo y validación de mensajes del cliente (E1-RF-04, E1-RF-12).
// Módulo puro: no hace E/S, no muta estado. Un error nunca cambia estado ni seq.
import { COLS } from './engine.ts';
import type { Color, GameState } from './engine.ts';

// E1-RF-12: largo del apodo, contado con [...nick].length.
export const NICK_MIN = 1;
export const NICK_MAX = 16;

export type ErrorCode =
  | 'not_your_turn'
  | 'column_full'
  | 'invalid_column'
  | 'game_over'
  | 'spectator_cannot_move'
  | 'room_full'
  | 'nick_invalid'
  | 'invalid_message'
  | 'rate_limited';

export type Role = Color | 'spectator';

export type ClientMessage =
  | { type: 'create'; nick: string }
  | { type: 'join'; room: string; nick: string }
  | { type: 'move'; room: string; col: number }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string }
  | { type: '__clock'; advance_ms: number };

export type ParseResult =
  | { ok: true; msg: ClientMessage }
  | { ok: false; code: ErrorCode };

const ERROR_TEXT: Record<ErrorCode, string> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'La columna está llena.',
  invalid_column: 'Columna fuera del tablero.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala está llena.',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje inválido.',
  rate_limited: 'Demasiados mensajes, más despacio.',
};

export function errorMessage(code: ErrorCode): string {
  return ERROR_TEXT[code];
}

// Mensaje de error listo para serializar y enviar solo al emisor.
export function errorPayload(code: ErrorCode): { type: 'error'; code: ErrorCode; message: string } {
  return { type: 'error', code, message: ERROR_TEXT[code] };
}

// E1-RF-12: 1–16 caracteres (puntos de código).
export function isValidNick(nick: string): boolean {
  const n = [...nick].length;
  return n >= NICK_MIN && n <= NICK_MAX;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function bad(code: ErrorCode): ParseResult {
  return { ok: false, code };
}

export interface ParseOptions {
  // TEST_HOOKS=1: habilita el mensaje __clock.
  testHooks?: boolean;
}

// E1-RF-04: JSON no parseable o mal formado -> invalid_message.
export function parseClientMessage(raw: string, opts: ParseOptions = {}): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return bad('invalid_message');
  }
  if (!isRecord(data)) return bad('invalid_message');
  const type = data.type;
  if (typeof type !== 'string') return bad('invalid_message');

  switch (type) {
    case 'create': {
      const nick = data.nick;
      if (typeof nick !== 'string') return bad('invalid_message');
      if (!isValidNick(nick)) return bad('nick_invalid');
      return { ok: true, msg: { type: 'create', nick } };
    }
    case 'join': {
      const room = data.room;
      const nick = data.nick;
      if (typeof room !== 'string' || typeof nick !== 'string') return bad('invalid_message');
      if (!isValidNick(nick)) return bad('nick_invalid');
      return { ok: true, msg: { type: 'join', room, nick } };
    }
    case 'move': {
      const room = data.room;
      const col = data.col;
      if (typeof room !== 'string') return bad('invalid_message');
      // col debe ser entero; si no, invalid_message (E1-TC-07: 'x').
      if (typeof col !== 'number' || !Number.isInteger(col)) return bad('invalid_message');
      return { ok: true, msg: { type: 'move', room, col } };
    }
    case 'resume': {
      const room = data.room;
      const token = data.token;
      if (typeof room !== 'string' || typeof token !== 'string') return bad('invalid_message');
      return { ok: true, msg: { type: 'resume', room, token } };
    }
    case 'rematch': {
      const room = data.room;
      if (typeof room !== 'string') return bad('invalid_message');
      return { ok: true, msg: { type: 'rematch', room } };
    }
    case '__clock': {
      if (!opts.testHooks) return bad('invalid_message');
      const ms = data.advance_ms;
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return bad('invalid_message');
      return { ok: true, msg: { type: '__clock', advance_ms: ms } };
    }
    default:
      return bad('invalid_message');
  }
}

// Contexto de una jugada: state null = sala desconocida; role null = el emisor no está en la sala.
export interface MoveContext {
  state: GameState | null;
  role: Role | null;
}

export type MoveCheck = { ok: true } | { ok: false; code: ErrorCode };

// E1-RF-04: orden de comprobación de move:
// mal formado -> sala desconocida -> espectador -> partida terminada -> fuera de turno -> rango -> columna llena.
// (El mal formado de room/col ya lo resolvió parseClientMessage; aquí se repite para col por seguridad.)
export function validateMove(ctx: MoveContext, col: number): MoveCheck {
  if (!Number.isInteger(col)) return { ok: false, code: 'invalid_message' };
  const state = ctx.state;
  if (state === null) return { ok: false, code: 'invalid_message' };
  if (ctx.role === null || ctx.role === 'spectator') {
    return { ok: false, code: 'spectator_cannot_move' };
  }
  if (state.status !== 'playing' || state.turn === null) return { ok: false, code: 'game_over' };
  if (state.turn !== ctx.role) return { ok: false, code: 'not_your_turn' };
  if (col < 0 || col >= COLS) return { ok: false, code: 'invalid_column' };
  if (state.board[0].charAt(col) !== '.') return { ok: false, code: 'column_full' };
  return { ok: true };
}
