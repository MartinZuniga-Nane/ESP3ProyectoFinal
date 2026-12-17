// Pruebas de salas, roles, revancha, sesiones y reloj inyectable (E1-RF-01, 02, 08, 09).
// Solo se embeben las secuencias y hashes que usa cada caso; no se lee INPUT/.
import { test } from "node:test";
import assert from "node:assert/strict";
import { applyMove, newGame, stateHash } from "../server/engine.ts";
import {
  MAX_SPECTATORS,
  ROOM_CODE_ALPHABET,
  ROOM_CODE_LENGTH,
  createRoom,
  findMember,
  joinRoom,
  leave,
  newRoomCode,
  publicPlayers,
  requestRematch,
  spectatorCount,
} from "../server/rooms.ts";
import type { Room } from "../server/rooms.ts";
import { RECONNECT_MS, manualClock, newToken, realClock, resume, tick } from "../server/sessions.ts";

const INITIAL_HASH = "c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc";
const TC01_COLS = [3, 4, 3, 4, 3, 4, 3];
const TC01_HASH = "56cfdf23fb7ab71e85f4d83bb06f790dd0f410ece47aa836b30b891589d5690a";
const TOKEN_RE = /^[0-9a-f]{32}$/;

function ok<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error(`resultado inesperado: ${JSON.stringify(r)}`);
  return r as Extract<T, { ok: true }>;
}

function errCode(r: { ok: true } | { ok: false; error: { code: string } }): string | null {
  return r.ok ? null : r.error.code;
}

/** Juega columnas en la sala alternando según el turno del estado. */
function play(room: Room, cols: number[]): void {
  for (const col of cols) {
    const turn = room.game.turn;
    if (turn === null) throw new Error("partida terminada");
    const r = applyMove(room.game, turn, col);
    if (!r.ok) throw new Error(r.error);
    room.game = r.game;
  }
}

/** Sala con Beto (creador, R) y Ana (A), y reloj manual en 0. */
function setup() {
  const rooms = new Map<string, Room>();
  const clock = manualClock();
  const c = ok(createRoom(rooms, "Beto"));
  const j = ok(joinRoom(rooms, c.room.code, "Ana"));
  return { rooms, clock, room: c.room, r: c.member, a: j.member };
}

test("E1-RF-01: 1000 códigos del alfabeto, de 6 caracteres y distintos", () => {
  assert.equal(ROOM_CODE_ALPHABET.length, 34);
  for (const ch of "01") assert.ok(!ROOM_CODE_ALPHABET.includes(ch));
  const active = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const code = newRoomCode(active);
    assert.equal(code.length, ROOM_CODE_LENGTH);
    for (const ch of code) assert.ok(ROOM_CODE_ALPHABET.includes(ch), code);
    assert.ok(!active.has(code));
    active.add(code);
  }
  assert.equal(active.size, 1000);
});

test("E1-RF-01: createRoom registra 1000 salas con códigos únicos", () => {
  const rooms = new Map<string, Room>();
  for (let i = 0; i < 1000; i++) ok(createRoom(rooms, `p${i}`));
  assert.equal(rooms.size, 1000);
  for (const [code, room] of rooms) assert.equal(room.code, code);
});

test("E1-RF-01: newRoomCode reintenta si el código colisiona", () => {
  let calls = 0;
  const code = newRoomCode({ has: () => ++calls <= 3 });
  assert.equal(calls, 4);
  assert.equal(code.length, ROOM_CODE_LENGTH);
});

test("E1-RF-02: creador R con turno, segundo A, 8 espectadores y el 9.º room_full", () => {
  const rooms = new Map<string, Room>();
  const c = ok(createRoom(rooms, "Beto"));
  assert.equal(c.member.role, "R");
  assert.match(c.member.token, TOKEN_RE);
  assert.equal(c.room.game.turn, "R");
  const j = ok(joinRoom(rooms, c.room.code, "Ana"));
  assert.equal(j.member.role, "A");
  assert.match(j.member.token, TOKEN_RE);
  assert.notEqual(j.member.token, c.member.token);
  const specs: string[] = [];
  for (let i = 0; i < MAX_SPECTATORS; i++) {
    const s = ok(joinRoom(rooms, c.room.code, `esp${i + 1}`));
    assert.equal(s.member.role, "spectator");
    specs.push(s.member.token);
  }
  assert.equal(spectatorCount(c.room), 8);
  assert.equal(errCode(joinRoom(rooms, c.room.code, "esp9")), "room_full");
  assert.equal(spectatorCount(c.room), 8);
  assert.deepEqual(publicPlayers(c.room), [
    { nick: "Beto", color: "R", connected: true },
    { nick: "Ana", color: "A", connected: true },
  ]);
  assert.equal(findMember(c.room, specs[0])?.role, "spectator");
  // Un espectador que se va libera su plaza.
  const clock = manualClock();
  assert.equal(leave(c.room, specs[0], clock), "spectator");
  assert.equal(spectatorCount(c.room), 7);
  assert.equal(ok(joinRoom(rooms, c.room.code, "esp9")).member.role, "spectator");
  assert.equal(leave(c.room, newToken(), clock), null);
});

test("E1-RF-02/12: apodo inválido y sala desconocida", () => {
  const rooms = new Map<string, Room>();
  assert.equal(errCode(createRoom(rooms, "<img src=x onerror=alert(1)>")), "nick_invalid");
  assert.equal(errCode(createRoom(rooms, "")), "nick_invalid");
  assert.equal(rooms.size, 0);
  const c = ok(createRoom(rooms, "Beto"));
  assert.equal(errCode(joinRoom(rooms, c.room.code, "abcdefghijklmnopq")), "nick_invalid");
  assert.equal(errCode(joinRoom(rooms, "ZZZZZZ", "Ana")), "invalid_message");
  assert.equal(c.room.players.length, 1);
});

test("E1-TC-09: con A desconectado tras la jugada 3, resume a los 30 s conserva seq 3", () => {
  const { rooms, clock, room, a } = setup();
  play(room, [3, 4, 3]);
  assert.equal(room.game.seq, 3);
  assert.equal(leave(room, a.token, clock), "player");
  assert.equal(leave(room, a.token, clock), null);
  assert.deepEqual(publicPlayers(room).map((p) => p.connected), [true, false]);
  clock.advance(30_000);
  assert.deepEqual(tick(rooms, clock), []);
  const res = ok(resume(rooms, room.code, a.token, clock));
  assert.equal(res.room, room);
  assert.deepEqual(res.member, { room: room.code, token: a.token, role: "A", nick: "Ana" });
  assert.equal(room.game.seq, 3);
  assert.equal(room.game.status, "playing");
  assert.equal(room.game.turn, "A");
  assert.deepEqual(publicPlayers(room).map((p) => p.connected), [true, true]);
  // La partida continúa y ya no queda plazo pendiente.
  play(room, [4]);
  assert.equal(room.game.seq, 4);
  clock.advance(RECONNECT_MS * 2);
  assert.deepEqual(tick(rooms, clock), []);
  assert.equal(room.game.status, "playing");
});

test("E1-TC-10: sin resume a los 61 s → forfeit, winner R, turn null", () => {
  const { rooms, clock, room, a } = setup();
  assert.equal(RECONNECT_MS, 60_000);
  play(room, [3, 4, 3]);
  const board = room.game.board.slice();
  leave(room, a.token, clock);
  clock.advance(RECONNECT_MS);
  assert.deepEqual(tick(rooms, clock), []); // a los 60 s aún dentro de la ventana
  clock.advance(1000);
  const events = tick(rooms, clock);
  assert.deepEqual(events.map((e) => e.type), ["forfeit"]);
  assert.equal(room.game.status, "forfeit");
  assert.equal(room.game.winner, "R");
  assert.equal(room.game.turn, null);
  assert.equal(room.game.seq, 3);
  assert.deepEqual(room.game.board, board);
  assert.deepEqual(room.game.win_cells, []);
  // Vencido el plazo, el token ya no sirve y no hay más eventos.
  assert.equal(errCode(resume(rooms, room.code, a.token, clock)), "invalid_message");
  assert.deepEqual(tick(rooms, clock), []);
  assert.ok(rooms.has(room.code));
});

test("E1-RF-08: token incorrecto o sala desconocida → invalid_message sin cambios", () => {
  const { rooms, clock, room, a } = setup();
  const spec = ok(joinRoom(rooms, room.code, "Eva"));
  leave(room, a.token, clock);
  clock.advance(10_000);
  assert.equal(errCode(resume(rooms, room.code, newToken(), clock)), "invalid_message");
  assert.equal(errCode(resume(rooms, room.code, spec.member.token, clock)), "invalid_message");
  assert.equal(errCode(resume(rooms, "ZZZZZZ", a.token, clock)), "invalid_message");
  assert.deepEqual(publicPlayers(room).map((p) => p.connected), [true, false]);
  assert.equal(ok(resume(rooms, room.code.toLowerCase(), a.token, clock)).member.role, "A");
});

test("E1-RF-08: creador solo que no vuelve → sin forfeit y la sala se cierra", () => {
  const rooms = new Map<string, Room>();
  const clock = manualClock();
  const c = ok(createRoom(rooms, "Beto"));
  leave(c.room, c.member.token, clock);
  clock.advance(RECONNECT_MS + 1000);
  assert.deepEqual(tick(rooms, clock), [{ type: "closed", code: c.room.code }]);
  assert.equal(c.room.game.status, "playing");
  assert.equal(rooms.size, 0);
});

test("E1-RF-09: revancha tras E1-TC-01 intercambia colores y vuelve al estado inicial", () => {
  const { room, r, a } = setup();
  play(room, TC01_COLS);
  assert.equal(room.game.status, "win");
  assert.equal(room.game.winner, "R");
  assert.equal(stateHash(room.game), TC01_HASH);
  assert.deepEqual(ok(requestRematch(room, r.token)), { ok: true, started: false });
  assert.deepEqual(ok(requestRematch(room, r.token)), { ok: true, started: false });
  assert.equal(stateHash(room.game), TC01_HASH); // nada cambia hasta que ambos aceptan
  const res = ok(requestRematch(room, a.token));
  if (!res.started) throw new Error("la revancha debía comenzar");
  assert.deepEqual(res.members, [
    { room: room.code, token: a.token, role: "R", nick: "Ana" },
    { room: room.code, token: r.token, role: "A", nick: "Beto" },
  ]);
  assert.deepEqual(publicPlayers(room), [
    { nick: "Ana", color: "R", connected: true },
    { nick: "Beto", color: "A", connected: true },
  ]);
  assert.equal(room.game.seq, 0);
  assert.equal(room.game.status, "playing");
  assert.equal(room.game.turn, "R");
  assert.equal(room.game.winner, null);
  assert.deepEqual(room.game.win_cells, []);
  assert.equal(stateHash(room.game), INITIAL_HASH);
  assert.equal(findMember(room, a.token)?.role, "R");
  assert.equal(findMember(room, r.token)?.role, "A");
  // Ana (nuevo R) mueve primero.
  assert.equal(applyMove(room.game, "R", 3).ok, true);
  assert.equal(applyMove(room.game, "A", 3).ok, false);
});

test("E1-RF-09: revancha solo tras win/draw/forfeit y solo de jugadores", () => {
  const { rooms, room, r, a } = setup();
  const spec = ok(joinRoom(rooms, room.code, "Eva"));
  assert.equal(errCode(requestRematch(room, r.token)), "invalid_message"); // en juego
  room.game = { ...newGame(), seq: 42, status: "draw", turn: null };
  assert.equal(errCode(requestRematch(room, spec.member.token)), "spectator_cannot_move");
  assert.equal(errCode(requestRematch(room, newToken())), "invalid_message");
  assert.equal(ok(requestRematch(room, a.token)).started, false);
  assert.equal(ok(requestRematch(room, r.token)).started, true);
  assert.equal(stateHash(room.game), INITIAL_HASH);
});

test("E1-RF-09: revancha tras forfeit cuando ambos siguen conectados", () => {
  const { rooms, clock, room, r, a } = setup();
  play(room, [3]);
  leave(room, a.token, clock);
  clock.advance(RECONNECT_MS + 1);
  tick(rooms, clock);
  assert.equal(room.game.status, "forfeit");
  // A no puede volver: la revancha queda a la espera.
  assert.equal(ok(requestRematch(room, r.token)).started, false);
  assert.equal(room.game.status, "forfeit");
});

test("Clock: reloj manual avanza solo con advance; el real sigue a Date.now", () => {
  const m = manualClock(5);
  assert.equal(m.now(), 5);
  m.advance(61_000);
  assert.equal(m.now(), 61_005);
  assert.throws(() => m.advance(-1), RangeError);
  const before = Date.now();
  const t = realClock().now();
  assert.ok(t >= before && t <= Date.now());
  assert.match(newToken(), TOKEN_RE);
});
