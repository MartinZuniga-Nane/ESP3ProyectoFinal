import { WIDTH } from './engine.ts';
import type { Color, GameState } from './engine.ts';

// E1-RF-04: error codes of the wire protocol.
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

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'La columna está llena.',
  invalid_column: 'Columna fuera del tablero.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala está llena.',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje inválido.',
  rate_limited: 'Demasiados mensajes, espera un momento.',
};

// E1-RF-12: nickname length limits, counted in code points.
export const NICK_MIN = 1;
export const NICK_MAX = 16;

export function isValidNick(nick: string): boolean {
  const length = [...nick].length;
  return length >= NICK_MIN && length <= NICK_MAX;
}

export type ClientMessage =
  | { type: 'create'; nick: string }
  | { type: 'join'; room: string; nick: string }
  | { type: 'move'; room: string; col: number }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string }
  | { type: '__clock'; advance_ms: number };

export type ParseResult = { ok: true; msg: ClientMessage } | { ok: false; code: ErrorCode };

function fail(code: ErrorCode): ParseResult {
  return { ok: false, code };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// E1-RF-04, E1-RF-12: parse and shape-validate one raw client message.
// Range and turn checks for `move` happen later in checkMove (fixed order).
export function parseMessage(raw: string, testHooks: boolean): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return fail('invalid_message');
  }
  if (!isRecord(data)) return fail('invalid_message');

  switch (data.type) {
    case 'create': {
      if (typeof data.nick !== 'string') return fail('invalid_message');
      if (!isValidNick(data.nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'create', nick: data.nick } };
    }
    case 'join': {
      if (typeof data.room !== 'string' || typeof data.nick !== 'string') return fail('invalid_message');
      if (!isValidNick(data.nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'join', room: data.room, nick: data.nick } };
    }
    case 'move': {
      if (typeof data.room !== 'string') return fail('invalid_message');
      // A non-integer col (string, float, null...) is malformed, not a range error.
      if (typeof data.col !== 'number' || !Number.isInteger(data.col)) return fail('invalid_message');
      return { ok: true, msg: { type: 'move', room: data.room, col: data.col } };
    }
    case 'resume': {
      if (typeof data.room !== 'string' || typeof data.token !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'resume', room: data.room, token: data.token } };
    }
    case 'rematch': {
      if (typeof data.room !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'rematch', room: data.room } };
    }
    case '__clock': {
      // Test-only message: without TEST_HOOKS it is just an invalid message.
      if (!testHooks) return fail('invalid_message');
      const ms = data.advance_ms;
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return fail('invalid_message');
      return { ok: true, msg: { type: '__clock', advance_ms: ms } };
    }
    default:
      return fail('invalid_message');
  }
}

export interface MoveContext {
  // Current state of the addressed room, or null when the room is unknown.
  state: GameState | null;
  // Role of the sender in that room, or null when the sender is not in it.
  role: Color | 'spectator' | null;
  col: number;
}

// E1-RF-04: fixed validation order for `move` (malformed is handled by parseMessage).
// Returns the error code, or null when the move may be handed to the engine.
export function checkMove(ctx: MoveContext): ErrorCode | null {
  if (ctx.state === null || ctx.role === null) return 'invalid_message';
  if (ctx.role === 'spectator') return 'spectator_cannot_move';
  if (ctx.state.status !== 'playing' || ctx.state.turn === null) return 'game_over';
  if (ctx.state.turn !== ctx.role) return 'not_your_turn';
  if (!Number.isInteger(ctx.col)) return 'invalid_message';
  if (ctx.col < 0 || ctx.col >= WIDTH) return 'invalid_column';
  if (ctx.state.board[0][ctx.col] !== '.') return 'column_full';
  return null;
}
