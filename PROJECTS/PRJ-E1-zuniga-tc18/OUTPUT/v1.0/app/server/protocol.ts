// Protocolo WebSocket: parseo, validación de jugada en orden contractual y apodo
// (E1-RF-04, E1-RF-12; skill product_contract). Módulo puro: sin E/S ni lectura del tiempo.
import { COLS, EMPTY } from "./engine.ts";
import type { Color, Game } from "./engine.ts";

/** Códigos de error del contrato (SPEC §Contrato de mensajes). */
export type ErrorCode =
  | "invalid_message"
  | "spectator_cannot_move"
  | "game_over"
  | "not_your_turn"
  | "invalid_column"
  | "column_full"
  | "room_full"
  | "nick_invalid"
  | "rate_limited";

/** Mensaje de error: va solo al emisor y nunca cambia estado ni seq (E1-RF-04). */
export interface ErrorMessage {
  type: "error";
  code: ErrorCode;
  message: string;
}

/** Rol de un cliente dentro de una sala (E1-RF-02). */
export type Role = Color | "spectator";

// E1-RF-12 (clarify D-09): apodo de 1 a 16 caracteres contados con [...nick].length.
export const NICK_MIN = 1;
export const NICK_MAX = 16;

const MESSAGES: Record<ErrorCode, string> = {
  invalid_message: "Mensaje no válido.",
  spectator_cannot_move: "Los espectadores no pueden jugar.",
  game_over: "La partida ya terminó.",
  not_your_turn: "No es tu turno.",
  invalid_column: `La columna debe estar entre 0 y ${COLS - 1}.`,
  column_full: "Esa columna está llena.",
  room_full: "La sala está llena.",
  nick_invalid: `El apodo debe tener entre ${NICK_MIN} y ${NICK_MAX} caracteres.`,
  rate_limited: "Demasiados mensajes; espera un momento.",
};

/** Construye {type:'error',code,message}. */
export function errorMessage(code: ErrorCode): ErrorMessage {
  return { type: "error", code, message: MESSAGES[code] };
}

/** Mensajes cliente → servidor (product_contract). `__clock` solo existe con TEST_HOOKS=1. */
export type ClientMessage =
  | { type: "create"; nick: string }
  | { type: "join"; room: string; nick: string }
  | { type: "move"; room: string; col: number }
  | { type: "resume"; room: string; token: string }
  | { type: "rematch"; room: string }
  | { type: "__clock"; advance_ms: number };

export interface ParseOptions {
  /** true solo cuando TEST_HOOKS=1 (E1-RF-08, clarify D-10). */
  testHooks?: boolean;
}

type Failure = { ok: false; error: ErrorMessage };

export type ParseResult = { ok: true; msg: ClientMessage } | Failure;
export type NickResult = { ok: true; nick: string } | Failure;
export type MoveCheck = { ok: true; color: Color; col: number } | Failure;

function fail(code: ErrorCode): Failure {
  return { ok: false, error: errorMessage(code) };
}

function isStr(v: unknown): v is string {
  return typeof v === "string";
}

/** Texto del mensaje: acepta string o los RawData de ws (Buffer, ArrayBuffer, Buffer[]). */
function toText(raw: unknown): string | null {
  if (typeof raw === "string") return raw;
  if (raw instanceof Uint8Array) return Buffer.from(raw.buffer, raw.byteOffset, raw.byteLength).toString("utf8");
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString("utf8");
  if (Array.isArray(raw) && raw.every((p) => p instanceof Uint8Array)) return Buffer.concat(raw).toString("utf8");
  return null;
}

/**
 * Parsea un mensaje del cliente. invalid_message si: JSON no parseable, no es objeto,
 * tipo desconocido, campos ausentes o de tipo incorrecto, o `col` no entero (clarify D-07).
 * El rango de la columna NO se valida aquí: lo hace validateMove (invalid_column).
 */
export function parseMessage(raw: unknown, opts: ParseOptions = {}): ParseResult {
  const text = toText(raw);
  if (text === null) return fail("invalid_message");
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return fail("invalid_message");
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) return fail("invalid_message");
  const o = data as Record<string, unknown>;

  switch (o.type) {
    case "create":
      return isStr(o.nick) ? { ok: true, msg: { type: "create", nick: o.nick } } : fail("invalid_message");
    case "join":
      return isStr(o.room) && isStr(o.nick)
        ? { ok: true, msg: { type: "join", room: o.room, nick: o.nick } }
        : fail("invalid_message");
    case "move":
      // E1-RF-04 / E1-TC-07: col debe cumplir Number.isInteger; "x" o 2.5 son mensajes mal formados.
      return isStr(o.room) && typeof o.col === "number" && Number.isInteger(o.col)
        ? { ok: true, msg: { type: "move", room: o.room, col: o.col } }
        : fail("invalid_message");
    case "resume":
      return isStr(o.room) && isStr(o.token)
        ? { ok: true, msg: { type: "resume", room: o.room, token: o.token } }
        : fail("invalid_message");
    case "rematch":
      return isStr(o.room) ? { ok: true, msg: { type: "rematch", room: o.room } } : fail("invalid_message");
    case "__clock":
      // Clarify D-10: sin TEST_HOOKS=1 este mensaje no existe.
      if (opts.testHooks !== true) return fail("invalid_message");
      return typeof o.advance_ms === "number" && Number.isFinite(o.advance_ms) && o.advance_ms >= 0
        ? { ok: true, msg: { type: "__clock", advance_ms: o.advance_ms } }
        : fail("invalid_message");
    default:
      return fail("invalid_message");
  }
}

/** E1-RF-12: string con 1 ≤ [...nick].length ≤ 16; si no, nick_invalid. Nunca se transforma el texto. */
export function validNick(nick: unknown): NickResult {
  if (!isStr(nick)) return fail("nick_invalid");
  const len = [...nick].length;
  return len >= NICK_MIN && len <= NICK_MAX ? { ok: true, nick } : fail("nick_invalid");
}

/** Contexto de una jugada ya parseada. */
export interface MoveContext {
  /** Partida de la sala; undefined = sala desconocida. */
  game: Game | undefined;
  /** Rol del emisor en esa sala; null = no pertenece a ella. */
  role: Role | null;
  col: number;
}

/**
 * E1-RF-04, orden contractual: mal formado → sala desconocida (invalid_message) →
 * espectador (spectator_cannot_move) → terminada (game_over) → turno (not_your_turn) →
 * rango 0..COLS-1 (invalid_column) → llena (column_full). No muta nada.
 */
export function validateMove(ctx: MoveContext): MoveCheck {
  const { game, role, col } = ctx;
  if (!Number.isInteger(col)) return fail("invalid_message");
  if (game === undefined) return fail("invalid_message");
  if (role === null) return fail("invalid_message"); // el emisor no pertenece a la sala
  if (role === "spectator") return fail("spectator_cannot_move");
  if (game.status !== "playing") return fail("game_over");
  if (game.turn !== role) return fail("not_your_turn");
  if (col < 0 || col >= COLS) return fail("invalid_column");
  // board[0] es la fila superior: si está ocupada, la columna está llena.
  if (game.board[0][col] !== EMPTY) return fail("column_full");
  return { ok: true, color: role, col };
}
