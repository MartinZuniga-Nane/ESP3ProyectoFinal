// Protocolo de mensajes: parseo, forma, apodo y orden de errores de move.
// Cubre E1-RF-04 (validacion de jugadas) y E1-RF-12 (apodo 1-16 caracteres).
import { COLS, EMPTY } from './engine.ts';
import type { Color, GameState } from './engine.ts';

// E1-RF-12: limites del apodo, contados con [...nick].length.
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
  | { type: 'move'; room: string; col: number }
  | { type: 'resume'; room: string; token: string }
  | { type: 'rematch'; room: string }
  | { type: '__clock'; advance_ms: number };

export type ParseResult =
  | { ok: true; msg: ClientMessage }
  | { ok: false; code: ErrorCode; message: string };

// Mensajes humanos en espanol por codigo de error.
const MESSAGES: Record<ErrorCode, string> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'Esa columna esta llena.',
  invalid_column: 'Columna fuera del tablero.',
  game_over: 'La partida ya termino.',
  spectator_cannot_move: 'Los espectadores no pueden jugar.',
  room_full: 'La sala esta llena.',
  nick_invalid: 'El apodo debe tener entre 1 y 16 caracteres.',
  invalid_message: 'Mensaje no valido.',
  rate_limited: 'Demasiados mensajes; espera un momento.',
};

export function errorMessage(code: ErrorCode): string {
  return MESSAGES[code];
}

// Cuerpo del mensaje de error que el servidor envia solo al emisor.
export function errorPayload(code: ErrorCode): { type: 'error'; code: ErrorCode; message: string } {
  return { type: 'error', code, message: MESSAGES[code] };
}

function fail(code: ErrorCode): ParseResult {
  return { ok: false, code, message: MESSAGES[code] };
}

// E1-RF-12: apodo de 1 a 16 caracteres Unicode (no unidades UTF-16).
export function isValidNick(nick: unknown): nick is string {
  if (typeof nick !== 'string') return false;
  const n = [...nick].length;
  return n >= NICK_MIN && n <= NICK_MAX;
}

// Parsea y valida la forma de un mensaje cliente->servidor.
// testHooks: true solo con TEST_HOOKS=1; sin eso __clock es invalid_message.
export function parseMessage(raw: unknown, testHooks: boolean): ParseResult {
  let text: string;
  if (typeof raw === 'string') text = raw;
  else if (raw instanceof Uint8Array) text = new TextDecoder().decode(raw);
  else return fail('invalid_message');

  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail('invalid_message');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) return fail('invalid_message');
  const m = data as Record<string, unknown>;
  const room = m.room;
  const nick = m.nick;

  switch (m.type) {
    case 'create': {
      if (typeof nick !== 'string') return fail('invalid_message');
      if (!isValidNick(nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'create', nick } };
    }
    case 'join': {
      if (typeof room !== 'string' || typeof nick !== 'string') return fail('invalid_message');
      if (!isValidNick(nick)) return fail('nick_invalid');
      return { ok: true, msg: { type: 'join', room, nick } };
    }
    case 'move': {
      // E1-RF-04: col no entera es malformacion y va primero.
      const col = m.col;
      if (typeof room !== 'string') return fail('invalid_message');
      if (typeof col !== 'number' || !Number.isInteger(col)) return fail('invalid_message');
      return { ok: true, msg: { type: 'move', room, col } };
    }
    case 'resume': {
      const token = m.token;
      if (typeof room !== 'string' || typeof token !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'resume', room, token } };
    }
    case 'rematch': {
      if (typeof room !== 'string') return fail('invalid_message');
      return { ok: true, msg: { type: 'rematch', room } };
    }
    case '__clock': {
      if (!testHooks) return fail('invalid_message');
      const adv = m.advance_ms;
      if (typeof adv !== 'number' || !Number.isFinite(adv) || adv < 0) return fail('invalid_message');
      return { ok: true, msg: { type: '__clock', advance_ms: adv } };
    }
    default:
      return fail('invalid_message');
  }
}

// E1-RF-04: orden de comprobacion de move (clarify D-05):
// col no entera -> sala desconocida -> espectador -> game_over -> not_your_turn
// -> invalid_column -> column_full. Devuelve null si la jugada es admisible.
// state undefined = sala desconocida; role undefined = el emisor no esta en la sala.
export function validateMove(
  state: Pick<GameState, 'board' | 'status' | 'turn'> | undefined,
  role: Color | 'spectator' | undefined,
  col: unknown,
): ErrorCode | null {
  if (typeof col !== 'number' || !Number.isInteger(col)) return 'invalid_message';
  if (state === undefined) return 'invalid_message';
  if (role === 'spectator') return 'spectator_cannot_move';
  if (role === undefined) return 'invalid_message';
  if (state.status !== 'playing') return 'game_over';
  if (state.turn !== role) return 'not_your_turn';
  if (col < 0 || col >= COLS) return 'invalid_column';
  if (state.board[0][col] !== EMPTY) return 'column_full';
  return null;
}
