// Pruebas de salas, roles, revancha y sesiones (E1-RF-01, E1-RF-02, E1-RF-04, E1-RF-08, E1-RF-09).
// Solo se incrustan las secuencias y hashes que se usan; nunca se lee INPUT/ (D-15).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ROWS, stateHash } from '../server/engine.ts';
import type { Color } from '../server/engine.ts';
import {
  ALPHABET,
  CODE_LENGTH,
  MAX_SPECTATORS,
  createRoom,
  generateCode,
  joinRoom,
  playMove,
  rematchAccepted,
  requestRematch,
  roleOf,
  stateMessage,
} from '../server/rooms.ts';
import type { Room, Session } from '../server/rooms.ts';
import {
  RECONNECT_MS,
  createTestClock,
  expire,
  markDisconnected,
  newToken,
  resume,
} from '../server/sessions.ts';

const INITIAL_HASH = 'c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc';
const TC01_COLS = [3, 4, 3, 4, 3, 4, 3];
const TC01_HASH = '56cfdf23fb7ab71e85f4d83bb06f790dd0f410ece47aa836b30b891589d5690a';
const TC05_HASH = 'f946c543846b542f660982a9b4214ba567b515f7150dfda570258e0a846c72a6';
const TOKEN_PATTERN = /^[0-9a-f]{32}$/;

interface Table {
  room: Room;
  r: Session;
  a: Session;
}

function setup(): Table {
  const created = createRoom(new Set<string>(), 'Rocío');
  const joined = joinRoom(created.room, 'Andrés');
  if (!joined.ok) throw new Error('el segundo jugador debe poder unirse');
  return { room: created.room, r: created.session, a: joined.session };
}

function addSpectator(room: Room, nick: string): Session {
  const res = joinRoom(room, nick);
  if (!res.ok) throw new Error('el espectador debe poder unirse');
  return res.session;
}

function tokenOf(room: Room, color: Color): string {
  const player = room.players.find((p) => p.color === color);
  if (player === undefined) throw new Error('no hay jugador ' + color);
  return player.token;
}

// Juega la secuencia con el jugador en turno; devuelve si la última jugada terminó la partida.
function playAll(room: Room, cols: number[]): boolean {
  let finished = false;
  for (const col of cols) {
    const turn = room.state.turn;
    if (turn === null) throw new Error('partida terminada antes de tiempo');
    const res = playMove(room, tokenOf(room, turn), col);
    if (!res.ok) throw new Error('jugada rechazada: ' + res.code);
    finished = res.finished;
  }
  return finished;
}

// --- Códigos de sala (E1-RF-01, E1-TC-13) ---

test('E1-RF-01: 1000 salas con códigos del alfabeto, de 6 caracteres y distintos', () => {
  const pattern = new RegExp('^[A-Z2-9]{' + CODE_LENGTH + '}$');
  const active = new Map<string, Room>();
  for (let i = 0; i < 1000; i++) {
    const { room } = createRoom(active, 'j' + i);
    assert.match(room.code, pattern);
    for (const ch of room.code) assert.ok(ALPHABET.includes(ch));
    assert.equal(active.has(room.code), false);
    active.set(room.code, room);
  }
  assert.equal(active.size, 1000);
});

test('E1-RF-01: generateCode reintenta si el código choca con una sala activa', () => {
  let calls = 0;
  const pick = (max: number): number => {
    assert.equal(max, ALPHABET.length);
    calls++;
    return calls <= CODE_LENGTH ? 0 : 1;
  };
  const taken = new Set([ALPHABET.charAt(0).repeat(CODE_LENGTH)]);
  assert.equal(generateCode(taken, pick), ALPHABET.charAt(1).repeat(CODE_LENGTH));
  assert.equal(calls, 2 * CODE_LENGTH);
});

// --- Roles y espectadores (E1-RF-02, E1-TC-11) ---

test('E1-RF-02: creador R y mueve primero, segundo A, tercero espectador', () => {
  const { room, r, a } = setup();
  assert.equal(r.role, 'R');
  assert.equal(a.role, 'A');
  assert.equal(r.room, room.code);
  assert.equal(room.state.turn, 'R');
  assert.match(r.token, TOKEN_PATTERN);
  assert.match(a.token, TOKEN_PATTERN);
  assert.notEqual(r.token, a.token);
  const spec = addSpectator(room, 'Sofía');
  assert.equal(spec.role, 'spectator');
  assert.equal(spec.room, room.code);
  assert.equal(roleOf(room, spec.token), 'spectator');
  const msg = stateMessage(room);
  assert.equal(msg.type, 'state');
  assert.equal(msg.room, room.code);
  assert.equal(msg.seq, 0);
  assert.deepEqual(msg.players, [
    { nick: 'Rocío', color: 'R', connected: true },
    { nick: 'Andrés', color: 'A', connected: true },
  ]);
  assert.equal(msg.spectators, 1);
});

test('E1-TC-11: se aceptan 8 espectadores y el 9.º recibe room_full', () => {
  const { room } = setup();
  for (let i = 1; i <= MAX_SPECTATORS; i++) addSpectator(room, 'espectador' + i);
  assert.deepEqual(joinRoom(room, 'noveno'), { ok: false, code: 'room_full' });
  assert.equal(stateMessage(room).spectators, MAX_SPECTATORS);
});

test('E1-TC-11: un espectador que mueve recibe spectator_cannot_move sin cambiar el estado', () => {
  const { room } = setup();
  const spec = addSpectator(room, 'Sofía');
  assert.deepEqual(playMove(room, spec.token, 0), { ok: false, code: 'spectator_cannot_move' });
  assert.equal(room.state.seq, 0);
  assert.equal(stateHash(room.state), INITIAL_HASH);
  // El check de espectador va antes que game_over.
  playAll(room, TC01_COLS);
  assert.deepEqual(playMove(room, spec.token, 0), { ok: false, code: 'spectator_cannot_move' });
});

test('E1-RF-02: al desconectarse un espectador deja la sala y libera su plaza', () => {
  const { room } = setup();
  const clock = createTestClock();
  const specs: Session[] = [];
  for (let i = 1; i <= MAX_SPECTATORS; i++) specs.push(addSpectator(room, 'espectador' + i));
  assert.deepEqual(markDisconnected(room, specs[0].token, clock), { kind: 'spectator' });
  assert.equal(stateMessage(room).spectators, MAX_SPECTATORS - 1);
  assert.equal(joinRoom(room, 'nuevo').ok, true);
});

// --- Validación de jugadas (E1-RF-04, D-04) ---

test('E1-TC-05: R:3 ; R:4 → not_your_turn con estado intacto', () => {
  const { room, r } = setup();
  assert.equal(playMove(room, r.token, 3).ok, true);
  assert.deepEqual(playMove(room, r.token, 4), { ok: false, code: 'not_your_turn' });
  assert.equal(room.state.seq, 1);
  assert.equal(room.state.turn, 'A');
  assert.equal(stateHash(room.state), TC05_HASH);
});

test('D-04: orden de checks not_your_turn → invalid_column y token desconocido', () => {
  const { room, r, a } = setup();
  assert.deepEqual(playMove(room, a.token, COLS), { ok: false, code: 'not_your_turn' });
  assert.deepEqual(playMove(room, r.token, COLS), { ok: false, code: 'invalid_column' });
  assert.deepEqual(playMove(room, r.token, -1), { ok: false, code: 'invalid_column' });
  assert.deepEqual(playMove(room, newToken(), 0), { ok: false, code: 'invalid_message' });
  assert.equal(room.state.seq, 0);
  assert.equal(stateHash(room.state), INITIAL_HASH);
});

test('E1-TC-06: columna llena → column_full con seq intacto', () => {
  const { room } = setup();
  playAll(room, Array.from({ length: ROWS }, () => 0));
  const turn = room.state.turn;
  if (turn === null) throw new Error('la partida debe seguir');
  const before = stateHash(room.state);
  assert.deepEqual(playMove(room, tokenOf(room, turn), 0), { ok: false, code: 'column_full' });
  assert.equal(room.state.seq, ROWS);
  assert.equal(stateHash(room.state), before);
});

test('E1-TC-01: partida por la sala termina en win con el hash del oráculo; luego game_over', () => {
  const { room, r, a } = setup();
  assert.equal(playAll(room, TC01_COLS), true);
  assert.equal(room.state.status, 'win');
  assert.equal(room.state.winner, 'R');
  assert.equal(stateHash(room.state), TC01_HASH);
  // game_over va antes que not_your_turn.
  assert.deepEqual(playMove(room, a.token, 0), { ok: false, code: 'game_over' });
  assert.deepEqual(playMove(room, r.token, 0), { ok: false, code: 'game_over' });
  assert.equal(stateHash(room.state), TC01_HASH);
});

// --- Revancha (E1-RF-09, E1-TC-13) ---

test('E1-RF-09: revancha solo tras terminar; espectador no puede pedirla', () => {
  const { room, r } = setup();
  const spec = addSpectator(room, 'Sofía');
  assert.deepEqual(requestRematch(room, r.token), { ok: false, code: 'invalid_message' });
  playAll(room, TC01_COLS);
  assert.deepEqual(requestRematch(room, spec.token), { ok: false, code: 'spectator_cannot_move' });
  assert.deepEqual(requestRematch(room, newToken()), { ok: false, code: 'invalid_message' });
});

test('E1-TC-13: tras TC-01 y revancha de ambos, hash inicial y el antiguo A es R y mueve primero', () => {
  const { room, r, a } = setup();
  playAll(room, TC01_COLS);
  assert.deepEqual(requestRematch(room, r.token), { ok: true, started: false, accepted: ['R'] });
  assert.deepEqual(rematchAccepted(room), ['R']);
  const res = requestRematch(room, a.token);
  if (!res.ok || !res.started) throw new Error('la revancha debe empezar');
  assert.deepEqual(res.sessions, [
    { room: room.code, token: a.token, role: 'R', nick: 'Andrés' },
    { room: room.code, token: r.token, role: 'A', nick: 'Rocío' },
  ]);
  assert.equal(stateHash(room.state), INITIAL_HASH);
  assert.equal(room.state.seq, 0);
  assert.equal(room.state.status, 'playing');
  assert.equal(room.state.turn, 'R');
  assert.equal(roleOf(room, a.token), 'R');
  assert.equal(roleOf(room, r.token), 'A');
  assert.deepEqual(rematchAccepted(room), []);
  assert.deepEqual(stateMessage(room).players, [
    { nick: 'Andrés', color: 'R', connected: true },
    { nick: 'Rocío', color: 'A', connected: true },
  ]);
  assert.deepEqual(playMove(room, r.token, 3), { ok: false, code: 'not_your_turn' });
  assert.equal(playMove(room, a.token, 3).ok, true);
  assert.equal(room.state.seq, 1);
});

// --- Sesiones y reloj inyectado (E1-RF-08, E1-TC-09, E1-TC-10) ---

test('D-05: newToken da 32 caracteres hex distintos', () => {
  const tokens = new Set<string>();
  for (let i = 0; i < 100; i++) {
    const t = newToken();
    assert.match(t, TOKEN_PATTERN);
    tokens.add(t);
  }
  assert.equal(tokens.size, 100);
});

test('D-07: el reloj de prueba solo avanza con advance', () => {
  const clock = createTestClock();
  assert.equal(clock.now(), 0);
  assert.equal(clock.advance(1500), 1500);
  assert.equal(clock.now(), 1500);
  assert.throws(() => clock.advance(-1), RangeError);
});

test('E1-TC-09: resume a los 30 s se acepta y la partida continúa con seq 3', () => {
  const { room, a } = setup();
  const clock = createTestClock();
  playAll(room, [3, 4, 3]);
  const disc = markDisconnected(room, a.token, clock);
  assert.equal(disc.kind, 'player');
  assert.deepEqual(stateMessage(room).players[1], { nick: 'Andrés', color: 'A', connected: false });
  clock.advance(30000);
  assert.deepEqual(expire([room], clock), []);
  const res = resume(room, a.token, clock);
  assert.deepEqual(res, { ok: true, session: { room: room.code, token: a.token, role: 'A', nick: 'Andrés' } });
  assert.equal(room.state.seq, 3);
  assert.equal(room.state.status, 'playing');
  assert.equal(room.state.turn, 'A');
  assert.equal(stateMessage(room).players[1].connected, true);
  const move = playMove(room, a.token, 4);
  assert.equal(move.ok, true);
  assert.equal(room.state.seq, 4);
});

test('E1-TC-10: a los 61 s sin resume → forfeit, winner R, turn null; el resume tardío falla', () => {
  const { room, a } = setup();
  const clock = createTestClock();
  playAll(room, [3, 4, 3]);
  markDisconnected(room, a.token, clock);
  clock.advance(RECONNECT_MS);
  assert.deepEqual(expire([room], clock), [], 'en el límite exacto aún no expira');
  clock.advance(1000);
  assert.deepEqual(expire([room], clock), [room]);
  assert.equal(room.state.status, 'forfeit');
  assert.equal(room.state.winner, 'R');
  assert.equal(room.state.turn, null);
  assert.equal(room.state.seq, 3);
  assert.deepEqual(resume(room, a.token, clock), { ok: false, code: 'invalid_message' });
  assert.deepEqual(expire([room], clock), [], 'una sala ya terminada no vuelve a expirar');
});

test('E1-RF-08: resume con token desconocido → invalid_message', () => {
  const { room } = setup();
  const clock = createTestClock();
  assert.deepEqual(resume(room, newToken(), clock), { ok: false, code: 'invalid_message' });
  assert.deepEqual(markDisconnected(room, newToken(), clock), { kind: 'unknown' });
});
