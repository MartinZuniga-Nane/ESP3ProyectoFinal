// Protocolo cliente↔servidor: parseo estricto de mensajes y validación de apodos.
// Módulo puro: no conoce sockets, salas ni reloj. Nunca usa eval ni new Function (E1-TC-16).

// E1-RF-12: límites del apodo, contados en puntos de código con [...nick].length.
export const NICK_MIN_LENGTH = 1;
export const NICK_MAX_LENGTH = 16;

// E1-RF-04 / E1-RF-12 / E1-RNF-02: códigos de error exactos del contrato de mensajes.
export const ERROR_CODES = [
  'not_your_turn',
  'column_full',
  'invalid_column',
  'game_over',
  'spectator_cannot_move',
  'room_full',
  'nick_invalid',
  'invalid_message',
  'rate_limited',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

// Mensajes humanos en castellano; el cliente los muestra siempre como texto (E1-RF-12).
export const ERROR_MESSAGES: Readonly<Record<ErrorCode, string>> = {
  not_your_turn: 'No es tu turno.',
  column_full: 'Esa columna está llena.',
  invalid_column: 'Esa columna no existe en el tablero.',
  game_over: 'La partida ya terminó.',
  spectator_cannot_move: 'Los espectadores no pueden mover fichas.',
  room_full: 'La sala está llena.',
  nick_invalid:
    'El apodo debe tener entre ' + NICK_MIN_LENGTH + ' y ' + NICK_MAX_LENGTH + ' caracteres.',
  invalid_message: 'Mensaje no válido.',
  rate_limited: 'Demasiados mensajes seguidos: espera un momento.',
};

export interface ErrorMessage {
  type: 'error';
  code: ErrorCode;
  message: string;
}

export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === 'string' && (ERROR_CODES as readonly string[]).includes(value);
}

// Construye el mensaje de error que se envía SOLO al emisor; nunca cambia estado ni seq (E1-RF-04).
export function errorMessage(code: ErrorCode): ErrorMessage {
  return { type: 'error', code, message: ERROR_MESSAGES[code] };
}

// Mensajes cliente → servidor del contrato.
export interface CreateMessage {
  type: 'create';
  nick: string;
}
export interface JoinMessage {
  type: 'join';
  room: string;
  nick: string;
}
export interface MoveMessage {
  type: 'move';
  room: string;
  col: number;
}
export interface ResumeMessage {
  type: 'resume';
  room: string;
  token: string;
}
export interface RematchMessage {
  type: 'rematch';
  room: string;
}
// E1-RF-08: solo existe con TEST_HOOKS=1; avanza el reloj inyectado.
export interface ClockMessage {
  type: '__clock';
  advance_ms: number;
}

export type ClientMessage =
  | CreateMessage
  | JoinMessage
  | MoveMessage
  | ResumeMessage
  | RematchMessage
  | ClockMessage;

export interface ParseError {
  error: 'invalid_message';
}

export interface ParseOptions {
  testHooks: boolean;
}

export type ParseResult = ClientMessage | ParseError;

export function isParseError(result: ParseResult): result is ParseError {
  return 'error' in result;
}

function invalid(): ParseError {
  return { error: 'invalid_message' };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

// E1-RF-04: convierte el texto recibido en un mensaje tipado o en invalid_message.
// Solo se copian los campos conocidos: cualquier campo extra se descarta.
// El rango de la columna NO se valida aquí: col 7 o -1 pasan el parseo y el motor
// responde invalid_column; col 'x' o 1.5 no son enteros → invalid_message (E1-TC-07).
// La validez del apodo (nick_invalid) la decide validateNick, no el parseo.
export function parseMessage(text: string, options: ParseOptions): ParseResult {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return invalid();
  }
  if (!isRecord(data)) return invalid();

  switch (data.type) {
    case 'create': {
      if (!isString(data.nick)) return invalid();
      return { type: 'create', nick: data.nick };
    }
    case 'join': {
      if (!isString(data.room) || !isString(data.nick)) return invalid();
      return { type: 'join', room: data.room, nick: data.nick };
    }
    case 'move': {
      const col = data.col;
      if (!isString(data.room) || typeof col !== 'number' || !Number.isInteger(col)) {
        return invalid();
      }
      return { type: 'move', room: data.room, col };
    }
    case 'resume': {
      if (!isString(data.room) || !isString(data.token)) return invalid();
      return { type: 'resume', room: data.room, token: data.token };
    }
    case 'rematch': {
      if (!isString(data.room)) return invalid();
      return { type: 'rematch', room: data.room };
    }
    case '__clock': {
      // E1-RF-08 / D-07: sin TEST_HOOKS este mensaje no existe.
      if (!options.testHooks) return invalid();
      const ms = data.advance_ms;
      if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return invalid();
      return { type: '__clock', advance_ms: ms };
    }
    default:
      return invalid();
  }
}

// E1-RF-12: longitud del apodo en puntos de código (un emoji simple cuenta 1).
export function nickLength(nick: string): number {
  return [...nick].length;
}

export type NickCheck = { ok: true; nick: string } | { ok: false; code: 'nick_invalid' };

// E1-RF-12 / D-03: 1 ≤ [...nick].length ≤ 16; cualquier otra cosa → nick_invalid.
// Un apodo válido con aspecto de HTML se acepta; el cliente lo pinta con textContent.
export function validateNick(nick: unknown): NickCheck {
  if (typeof nick !== 'string') return { ok: false, code: 'nick_invalid' };
  const length = nickLength(nick);
  if (length < NICK_MIN_LENGTH || length > NICK_MAX_LENGTH) {
    return { ok: false, code: 'nick_invalid' };
  }
  return { ok: true, nick };
}
