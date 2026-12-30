// Protocol: shape validation of client messages, error codes and Spanish messages. (Ex-E4-RF-04, RF-12)

// Ex-RF-12: nickname length is counted in code points with [...nick].length.
export const NICK_MIN = 1;
export const NICK_MAX = 16;

// Ex-RF-04: the 10 error codes of the contract.
export const ERROR_CODES = [
  'not_your_turn',
  'cell_occupied',
  'illegal_move',
  'invalid_cell',
  'game_over',
  'spectator_cannot_move',
  'room_full',
  'nick_invalid',
  'invalid_message',
  'rate_limited',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export const ERROR_MESSAGES: Record<ErrorCode, string> = {
  not_your_turn: 'No es tu turno.',
  cell_occupied: 'Esa casilla ya tiene una ficha.',
  illegal_move: 'Jugada no permitida: no captura ninguna ficha rival.',
  invalid_cell: 'La casilla esta fuera del tablero.',
  game_over: 'La partida ya termino.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala esta llena.',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje no valido.',
  rate_limited: 'Demasiados mensajes: espera un momento.',
};

export interface ErrorMessage {
  type: 'error';
  code: ErrorCode;
  message: string;
}

export function errorMessage(code: ErrorCode): ErrorMessage {
  return { type: 'error', code, message: ERROR_MESSAGES[code] };
}

export type ClientMessage =
  | { type: 'create'; nick: string }
  | { type: 'join'; room: string; nick: string }
  | { type: 'move'; room: string; row: number; col: number }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string }
  | { type: '__clock'; advance_ms: number };

export type ParseResult =
  | { ok: true; msg: ClientMessage }
  | { ok: false; code: ErrorCode };

// Ex-RF-12: 1..16 characters counted as code points.
export function isValidNick(nick: string): boolean {
  const length = [...nick].length;
  return length >= NICK_MIN && length <= NICK_MAX;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(code: ErrorCode): ParseResult {
  return { ok: false, code };
}

function toText(raw: unknown): string | null {
  if (typeof raw === 'string') return raw;
  if (raw instanceof Uint8Array) return new TextDecoder().decode(raw);
  return null;
}

// Parses and validates one raw WebSocket frame. Never throws.
// Shape/type problems -> invalid_message; nickname length problems -> nick_invalid.
export function parseClientMessage(raw: unknown): ParseResult {
  const text = toText(raw);
  if (text === null) return fail('invalid_message');
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('invalid_message');
  }
  if (!isRecord(data) || typeof data.type !== 'string') return fail('invalid_message');

  switch (data.type) {
    case 'create': {
      const nick = data.nick;
      if (typeof nick !== 'string') return fail('invalid_message');
      if (!isValidNick(nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'create', nick } };
    }
    case 'join': {
      const room = data.room;
      const nick = data.nick;
      if (typeof room !== 'string' || typeof nick !== 'string') return fail('invalid_message');
      if (!isValidNick(nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'join', room, nick } };
    }
    case 'move': {
      const room = data.room;
      const row = data.row;
      const col = data.col;
      if (typeof room !== 'string') return fail('invalid_message');
      // Ex-RF-04: row and col must be integers (Number.isInteger).
      if (typeof row !== 'number' || typeof col !== 'number') return fail('invalid_message');
      if (!Number.isInteger(row) || !Number.isInteger(col)) return fail('invalid_message');
      return { ok: true, msg: { type: 'move', room, row, col } };
    }
    case 'resume': {
      const room = data.room;
      const token = data.token;
      if (typeof room !== 'string' || typeof token !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'resume', room, token } };
    }
    case 'rematch': {
      const room = data.room;
      if (typeof room !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'rematch', room } };
    }
    case '__clock': {
      // Shape only: the TEST_HOOKS gate belongs to main.ts.
      const advance = data.advance_ms;
      if (typeof advance !== 'number' || !Number.isFinite(advance) || advance < 0) {
        return fail('invalid_message');
      }
      return { ok: true, msg: { type: '__clock', advance_ms: advance } };
    }
    default:
      return fail('invalid_message');
  }
}
