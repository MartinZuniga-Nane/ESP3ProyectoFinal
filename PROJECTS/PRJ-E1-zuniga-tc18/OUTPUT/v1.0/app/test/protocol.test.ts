// Pruebas del protocolo (E1-RF-04, E1-RF-12, E1-RNF-02): parseo, orden de errores de move,
// apodo y límite de tasa con reloj falso. Solo se embeben los datos que usa cada caso.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COLS, newGame, applyMove, stateHash } from "../server/engine.ts";
import type { Game } from "../server/engine.ts";
import { parseMessage, validNick, validateMove, errorMessage, NICK_MAX } from "../server/protocol.ts";
import type { ParseResult, MoveCheck, NickResult, ErrorCode } from "../server/protocol.ts";
import { createLimiter } from "../server/ratelimit.ts";

const INITIAL_HASH = "c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc";

function code(r: ParseResult | MoveCheck | NickResult): string | null {
  return r.ok ? null : r.error.code;
}

/** Juega columnas alternando turno; falla si alguna jugada es inválida. */
function play(cols: number[]): Game {
  let g = newGame();
  for (const col of cols) {
    const r = applyMove(g, g.turn ?? "R", col);
    if (!r.ok) throw new Error(`jugada inválida en col ${col}: ${r.error}`);
    g = r.game;
  }
  return g;
}

const raw = (o: unknown): string => JSON.stringify(o);
const move = (col: unknown): string => raw({ type: "move", room: "ABC234", col });

test("parseMessage: JSON no parseable o no objeto → invalid_message", () => {
  for (const r of ["{", "", "nope", "null", "42", "[]", raw("move")]) {
    assert.equal(code(parseMessage(r)), "invalid_message", r);
  }
  assert.equal(code(parseMessage(undefined)), "invalid_message");
  assert.equal(code(parseMessage(123)), "invalid_message");
});

test("parseMessage: tipo desconocido o campos ausentes → invalid_message", () => {
  const bad: unknown[] = [
    { type: "admin", cmd: "ls" },
    { nick: "Ana" },
    { type: "create" },
    { type: "create", nick: 5 },
    { type: "join", nick: "Ana" },
    { type: "join", room: "ABC234" },
    { type: "move", room: "ABC234" },
    { type: "move", col: 3 },
    { type: "resume", room: "ABC234" },
    { type: "resume", token: "00" },
    { type: "rematch" },
  ];
  for (const m of bad) assert.equal(code(parseMessage(raw(m))), "invalid_message", raw(m));
});

test("parseMessage acepta los cinco tipos del contrato (texto o Buffer)", () => {
  assert.deepEqual(parseMessage(raw({ type: "create", nick: "Ana" })), {
    ok: true,
    msg: { type: "create", nick: "Ana" },
  });
  assert.deepEqual(parseMessage(raw({ type: "join", room: "ABC234", nick: "Bea" })), {
    ok: true,
    msg: { type: "join", room: "ABC234", nick: "Bea" },
  });
  assert.deepEqual(parseMessage(move(3)), { ok: true, msg: { type: "move", room: "ABC234", col: 3 } });
  const token = "0123456789abcdef0123456789abcdef";
  assert.deepEqual(parseMessage(raw({ type: "resume", room: "ABC234", token })), {
    ok: true,
    msg: { type: "resume", room: "ABC234", token },
  });
  assert.deepEqual(parseMessage(raw({ type: "rematch", room: "ABC234" })), {
    ok: true,
    msg: { type: "rematch", room: "ABC234" },
  });
  assert.deepEqual(parseMessage(Buffer.from(move(3))), { ok: true, msg: { type: "move", room: "ABC234", col: 3 } });
  assert.deepEqual(parseMessage([Buffer.from(move(3).slice(0, 5)), Buffer.from(move(3).slice(5))]), {
    ok: true,
    msg: { type: "move", room: "ABC234", col: 3 },
  });
});

test("E1-TC-07: 'x' → invalid_message; 7 y -1 → invalid_column; estado inicial intacto", () => {
  assert.equal(COLS, 7);
  assert.equal(code(parseMessage(move("x"))), "invalid_message");
  assert.equal(code(parseMessage(move(2.5))), "invalid_message");
  assert.equal(code(parseMessage(move(null))), "invalid_message");
  assert.equal(code(parseMessage(move("3"))), "invalid_message");
  const g = newGame();
  for (const col of [7, -1]) {
    const p = parseMessage(move(col));
    if (!p.ok || p.msg.type !== "move") throw new Error(`col ${col} debía parsear`);
    assert.equal(code(validateMove({ game: g, role: "R", col: p.msg.col })), "invalid_column");
  }
  assert.equal(g.seq, 0);
  assert.equal(stateHash(g), INITIAL_HASH);
});

test("__clock: sin hooks → invalid_message; con hooks se acepta", () => {
  const clock = raw({ type: "__clock", advance_ms: 61000 });
  assert.equal(code(parseMessage(clock)), "invalid_message");
  assert.equal(code(parseMessage(clock, { testHooks: false })), "invalid_message");
  assert.deepEqual(parseMessage(clock, { testHooks: true }), {
    ok: true,
    msg: { type: "__clock", advance_ms: 61000 },
  });
  assert.equal(code(parseMessage(raw({ type: "__clock", advance_ms: -1 }), { testHooks: true })), "invalid_message");
  assert.equal(code(parseMessage(raw({ type: "__clock", advance_ms: "x" }), { testHooks: true })), "invalid_message");
  assert.equal(code(parseMessage(raw({ type: "__clock" }), { testHooks: true })), "invalid_message");
});

test("E1-RF-04: validateMove respeta el orden contractual", () => {
  const fresh = newGame();
  const finished = play([3, 4, 3, 4, 3, 4, 3]); // E1-TC-01: gana R
  assert.equal(finished.status, "win");
  const fullCol0 = play([0, 0, 0, 0, 0, 0]); // E1-TC-06: col 0 llena, turno R
  assert.equal(fullCol0.turn, "R");

  // Sala desconocida antes que todo lo demás.
  assert.equal(code(validateMove({ game: undefined, role: "spectator", col: 99 })), "invalid_message");
  // Emisor que no pertenece a la sala.
  assert.equal(code(validateMove({ game: fresh, role: null, col: 0 })), "invalid_message");
  // Espectador antes que game_over.
  assert.equal(code(validateMove({ game: finished, role: "spectator", col: 99 })), "spectator_cannot_move");
  // game_over antes que turno y rango.
  assert.equal(code(validateMove({ game: finished, role: "A", col: 99 })), "game_over");
  assert.equal(code(validateMove({ game: finished, role: "R", col: 0 })), "game_over");
  // Turno antes que rango.
  assert.equal(code(validateMove({ game: fresh, role: "A", col: 99 })), "not_your_turn");
  // Rango antes que columna llena.
  assert.equal(code(validateMove({ game: fullCol0, role: "R", col: COLS })), "invalid_column");
  assert.equal(code(validateMove({ game: fullCol0, role: "R", col: -1 })), "invalid_column");
  assert.equal(code(validateMove({ game: fullCol0, role: "R", col: 0 })), "column_full");
  // No entero.
  assert.equal(code(validateMove({ game: fresh, role: "R", col: 1.5 })), "invalid_message");
  // Jugada válida.
  assert.deepEqual(validateMove({ game: fullCol0, role: "R", col: 1 }), { ok: true, color: "R", col: 1 });
  // E1-TC-06: el error no cambia el estado.
  assert.equal(fullCol0.seq, 6);
  assert.equal(stateHash(fullCol0), "a3b4a0c3f95fe436294941af56fb781c37eb7da6157a72f2b07a8fef1dc2fff2");
});

test("E1-TC-05: R:3 ; R:4 → not_your_turn, seq 1 y hash del oráculo", () => {
  const g = play([3]);
  assert.equal(code(validateMove({ game: g, role: "R", col: 4 })), "not_your_turn");
  assert.equal(g.seq, 1);
  assert.equal(g.turn, "A");
  assert.equal(stateHash(g), "f946c543846b542f660982a9b4214ba567b515f7150dfda570258e0a846c72a6");
});

test("E1-TC-12: el apodo de 28 caracteres y uno de 17 → nick_invalid", () => {
  const xss = "<img src=x onerror=alert(1)>";
  assert.equal([...xss].length, 28);
  assert.equal(code(validNick(xss)), "nick_invalid");
  const n17 = "abcdefghijklmnopq";
  assert.equal([...n17].length, 17);
  assert.equal(code(validNick(n17)), "nick_invalid");
  assert.equal(code(validNick("")), "nick_invalid");
  assert.equal(code(validNick(42)), "nick_invalid");
  assert.equal(code(validNick(undefined)), "nick_invalid");
  assert.equal(code(validNick(null)), "nick_invalid");
});

test("E1-RF-12: apodo de 16 caracteres con aspecto HTML se acepta sin transformarse", () => {
  const html = "<b>hola</b>xyz12";
  assert.equal([...html].length, 16);
  assert.deepEqual(validNick(html), { ok: true, nick: html });
  assert.deepEqual(validNick("A"), { ok: true, nick: "A" });
  // Se cuentan puntos de código, no unidades UTF-16.
  const emoji = "😀".repeat(NICK_MAX);
  assert.equal(emoji.length, 32);
  assert.equal(code(validNick(emoji)), null);
  assert.equal(code(validNick("😀".repeat(NICK_MAX + 1))), "nick_invalid");
});

test("errorMessage tiene la forma {type:'error',code,message}", () => {
  const codes: ErrorCode[] = [
    "invalid_message",
    "spectator_cannot_move",
    "game_over",
    "not_your_turn",
    "invalid_column",
    "column_full",
    "room_full",
    "nick_invalid",
    "rate_limited",
  ];
  for (const c of codes) {
    const e = errorMessage(c);
    assert.deepEqual(Object.keys(e).sort(), ["code", "message", "type"]);
    assert.equal(e.type, "error");
    assert.equal(e.code, c);
    assert.ok(e.message.length > 0);
  }
});

test("E1-RNF-02: el mensaje 11 dentro de 1000 ms se rechaza y vuelve a pasar al expirar", () => {
  let t = 0;
  const lim = createLimiter(10, 1000, () => t);
  for (let i = 0; i < 10; i++) assert.equal(lim.allow(), true, `mensaje ${i + 1}`);
  assert.equal(lim.allow(), false);
  t = 999;
  assert.equal(lim.allow(), false);
  t = 1000;
  assert.equal(lim.allow(), true);
});

test("E1-RNF-02: la ventana es deslizante, no por bloques", () => {
  let t = 0;
  const lim = createLimiter(10, 1000, () => t);
  for (let i = 0; i < 10; i++) {
    t = i * 100; // 0, 100, …, 900
    assert.equal(lim.allow(), true);
  }
  t = 950;
  assert.equal(lim.allow(), false);
  t = 1000; // expira el de t=0
  assert.equal(lim.allow(), true);
  t = 1050;
  assert.equal(lim.allow(), false);
  t = 1100; // expira el de t=100
  assert.equal(lim.allow(), true);
});

test("createLimiter() por defecto: 10 mensajes y el 11.º rechazado", () => {
  const lim = createLimiter();
  for (let i = 0; i < 10; i++) assert.equal(lim.allow(), true);
  assert.equal(lim.allow(), false);
});
