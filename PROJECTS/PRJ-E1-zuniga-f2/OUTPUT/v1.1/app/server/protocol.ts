// Protocolo de mensajes: parseo, validación de apodo y orden de validación de move (E1-RF-04, E1-RF-12).
// Módulo puro: no toca estado, seq ni registro; un error solo describe el rechazo.
import { applyMove } from './engine.ts';
import type { Color, GameState } from './engine.ts';

// E1-RF-12: límites del apodo, contados con [...nick].length.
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

export type ClientMessage =
  | { type: 'create'; nick: string }
  | { type: 'join'; room: string; nick: string }
  | { type: 'move'; room: string; col: unknown }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string }
  | { type: '__clock'; advance_ms: number };

export type ParseResult = { ok: true; msg: ClientMessage } | { ok: false; code: ErrorCode };

export interface ParseOptions {
  // Solo con TEST_HOOKS=1 se admite __clock.
  testHooks?: boolean;
}

const ERROR_TEXT: Record<ErrorCode, string> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'Esa columna está llena.',
  invalid_column: 'Columna fuera del tablero.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala está llena.',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje no válido.',
  rate_limited: 'Demasiados mensajes; espera un momento.',
};

export function errorMessage(code: ErrorCode): { type: 'error'; code: ErrorCode; message: string } {
  return { type: 'error', code, message: ERROR_TEXT[code] };
}

// E1-RF-12: true si el apodo tiene 1..16 caracteres (puntos de código).
export function isValidNick(nick: string): boolean {
  const n = [...nick].length;
  return n >= NICK_MIN && n <= NICK_MAX;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function fail(code: ErrorCode): ParseResult {
  return { ok: false, code };
}

// Parsea y valida la forma de un mensaje del cliente.
// JSON no parseable, tipo desconocido o campos mal formados => invalid_message.
// Nota: `col` se deja sin validar aquí; su comprobación va en checkMove, en su orden.
export function parseMessage(raw: string, opts: ParseOptions = {}): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fail('invalid_message');
  }
  if (!isRecord(data) || typeof data['type'] !== 'string') return fail('invalid_message');

  switch (data['type']) {
    case 'create': {
      const nick = data['nick'];
      if (typeof nick !== 'string') return fail('invalid_message');
      if (!isValidNick(nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'create', nick } };
    }
    case 'join': {
      const room = data['room'];
      const nick = data['nick'];
      if (typeof room !== 'string' || typeof nick !== 'string') return fail('invalid_message');
      if (!isValidNick(nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'join', room, nick } };
    }
    case 'move': {
      const room = data['room'];
      if (typeof room !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'move', room, col: data['col'] } };
    }
    case 'resume': {
      const room = data['room'];
      const token = data['token'];
      if (typeof room !== 'string' || typeof token !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'resume', room, token } };
    }
    case 'rematch': {
      const room = data['room'];
      if (typeof room !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'rematch', room } };
    }
    case '__clock': {
      if (!opts.testHooks) return fail('invalid_message');
      const ms = data['advance_ms'];
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return fail('invalid_message');
      return { ok: true, msg: { type: '__clock', advance_ms: ms } };
    }
    default:
      return fail('invalid_message');
  }
}

// Contexto de una sala para validar un move; null si la sala no existe.
export interface MoveContext {
  role: Color | 'spectator';
  state: GameState;
}

export type MoveCheck =
  | { ok: true; col: number; row: number; state: GameState }
  | { ok: false; code: ErrorCode };

// E1-RF-04: orden fijo. (El mensaje mal formado ya lo filtró parseMessage.)
// sala desconocida -> spectator_cannot_move -> game_over -> not_your_turn
// -> col no entera (invalid_message) -> invalid_column -> column_full.
// No muta el estado recibido; el llamador decide si adopta `state`.
export function checkMove(ctx: MoveContext | null, col: unknown): MoveCheck {
  if (ctx === null) return { ok: false, code: 'invalid_message' };
  if (ctx.role === 'spectator') return { ok: false, code: 'spectator_cannot_move' };
  const res = applyMove(ctx.state, ctx.role, col);
  if (!res.ok) return { ok: false, code: res.code };
  return { ok: true, col: col as number, row: res.row, state: res.state };
}
