// Pruebas de salas, roles, reconexion, forfeit y revancha (E1-TC-09, 10, 11, 13).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMove, initialState, stateHash } from '../server/engine.ts';
import {
  CODE_ALPHABET,
  MAX_SPECTATORS,
  RoomManager,
  sessionMessage,
  stateMessage,
} from '../server/rooms.ts';
import type { Room } from '../server/rooms.ts';
import { InjectedClock, RECONNECT_WINDOW_MS, SessionManager, newToken } from '../server/sessions.ts';

const INITIAL_HASH = 'c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc';
const TC01_COLS = [3, 4, 3, 4, 3, 4, 3];

function unwrap<T extends { ok: boolean }>(r: T): Extract<T, { ok: true }> {
  if (!r.ok) throw new Error('resultado ok esperado: ' + JSON.stringify(r));
  return r as Extract<T, { ok: true }>;
}

// Juega columnas con el color que tiene el turno.
function play(room: Room, cols: number[]): void {
  for (const col of cols) {
    const res = unwrap(applyMove(room.state, room.state.turn ?? 'R', col));
    room.state = res.state;
  }
}

function setup() {
  const clock = new InjectedClock(() => 0);
  const rooms = new RoomManager();
  const sessions = new SessionManager(rooms, clock);
  const { room, member: ana } = rooms.create('Ana');
  const beto = unwrap(rooms.join(room.code, 'Beto')).member;
  return { clock, rooms, sessions, room, ana, beto };
}

test('E1-TC-13: 1000 codigos unicos con el alfabeto del contrato', () => {
  const rooms = new RoomManager();
  const codes = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const { room } = rooms.create('n' + i);
    assert.match(room.code, /^[A-Z2-9]{6}$/);
    for (const ch of room.code) assert.ok(CODE_ALPHABET.includes(ch));
    codes.add(room.code);
  }
  assert.equal(codes.size, 1000);
  assert.equal(rooms.rooms.size, 1000);
});

test('un codigo repetido se regenera', () => {
  const seq = ['AAAAAA', 'AAAAAA', 'BBBBBB'];
  let i = 0;
  const rooms = new RoomManager(() => seq[Math.min(i++, seq.length - 1)]);
  assert.equal(rooms.create('a').room.code, 'AAAAAA');
  assert.equal(rooms.create('b').room.code, 'BBBBBB');
});

test('tokens de 32 hex y distintos', () => {
  const { ana, beto } = setup();
  assert.match(ana.token, /^[0-9a-f]{32}$/);
  assert.match(beto.token, /^[0-9a-f]{32}$/);
  assert.notEqual(ana.token, beto.token);
  assert.match(newToken(), /^[0-9a-f]{32}$/);
});

test('E1-TC-11: roles R, A, 8 espectadores y room_full al 9.o', () => {
  const { rooms, room, ana, beto } = setup();
  assert.equal(ana.role, 'R');
  assert.equal(beto.role, 'A');
  assert.equal(room.state.turn, 'R');
  assert.equal(MAX_SPECTATORS, 8);
  for (let i = 1; i <= 8; i++) {
    const j = unwrap(rooms.join(room.code, 'e' + i));
    assert.equal(j.member.role, 'spectator');
    assert.equal(stateMessage(room).spectators, i);
  }
  assert.deepEqual(rooms.join(room.code, 'e9'), { ok: false, code: 'room_full' });
  assert.equal(stateMessage(room).spectators, 8);
});

test('join a una sala desconocida es invalid_message', () => {
  const rooms = new RoomManager();
  assert.deepEqual(rooms.join('ZZZZZZ', 'x'), { ok: false, code: 'invalid_message' });
});

test('mensajes state y session', () => {
  const { room, ana, beto } = setup();
  const st = stateMessage(room);
  assert.equal(st.type, 'state');
  assert.equal(st.room, room.code);
  assert.equal(st.seq, 0);
  assert.equal(st.status, 'playing');
  assert.equal(st.turn, 'R');
  assert.equal(st.winner, null);
  assert.deepEqual(st.win_cells, []);
  assert.deepEqual(st.players, [
    { nick: 'Ana', color: 'R', connected: true },
    { nick: 'Beto', color: 'A', connected: true },
  ]);
  assert.deepEqual(sessionMessage(room, beto), {
    type: 'session', room: room.code, token: beto.token, role: 'A', nick: 'Beto',
  });
  assert.equal(sessionMessage(room, ana).role, 'R');
});

test('un espectador que se desconecta libera su plaza', () => {
  const { rooms, sessions, room } = setup();
  const e = unwrap(rooms.join(room.code, 'e1')).member;
  assert.equal(stateMessage(room).spectators, 1);
  sessions.disconnect(room.code, e.token);
  assert.equal(stateMessage(room).spectators, 0);
});

test('E1-TC-09: resume a los 30 s recupera la partida', () => {
  const { clock, sessions, room, beto } = setup();
  play(room, [3, 4, 3]);
  assert.equal(room.state.seq, 3);
  sessions.disconnect(room.code, beto.token);
  assert.equal(stateMessage(room).players[1].connected, false);
  clock.advance(30_000);
  assert.deepEqual(sessions.expire(), []);
  const r = unwrap(sessions.resume(room.code, beto.token));
  assert.equal(r.member.connected, true);
  assert.equal(r.member.role, 'A');
  const st = stateMessage(r.room);
  assert.equal(st.status, 'playing');
  assert.equal(st.seq, 3);
  assert.equal(st.players[1].connected, true);
  // La partida continua: A mueve.
  assert.ok(applyMove(r.room.state, 'A', 4).ok);
});

test('E1-TC-10: forfeit a los 61 s; board, seq y win_cells sin cambio', () => {
  const { clock, sessions, room, beto } = setup();
  play(room, [3, 4, 3]);
  const before = { board: room.state.board.slice(), seq: room.state.seq, win_cells: room.state.win_cells };
  sessions.disconnect(room.code, beto.token);
  clock.advance(61_000);
  const changed = sessions.expire();
  assert.deepEqual(changed, [room]);
  assert.equal(room.state.status, 'forfeit');
  assert.equal(room.state.winner, 'R');
  assert.equal(room.state.turn, null);
  assert.deepEqual(room.state.board, before.board);
  assert.equal(room.state.seq, before.seq);
  assert.deepEqual(room.state.win_cells, before.win_cells);
  assert.deepEqual(room.state.win_cells, []);
  // No se repite el forfeit.
  assert.deepEqual(sessions.expire(), []);
});

test('forfeit del creador da la victoria a A', () => {
  const { clock, sessions, room, ana } = setup();
  sessions.disconnect(room.code, ana.token);
  clock.advance(RECONNECT_WINDOW_MS + 1);
  sessions.expire();
  assert.equal(room.state.status, 'forfeit');
  assert.equal(room.state.winner, 'A');
});

test('exactamente 60 s aun no es forfeit', () => {
  const { clock, sessions, room, beto } = setup();
  sessions.disconnect(room.code, beto.token);
  clock.advance(60_000);
  assert.deepEqual(sessions.expire(), []);
  assert.equal(room.state.status, 'playing');
});

test('resume tardio sin tick previo ve el forfeit aplicado', () => {
  const { clock, sessions, room, beto } = setup();
  sessions.disconnect(room.code, beto.token);
  clock.advance(61_000);
  const r = unwrap(sessions.resume(room.code, beto.token));
  assert.equal(r.room.state.status, 'forfeit');
  assert.equal(r.room.state.winner, 'R');
  assert.equal(r.member.connected, true);
});

test('una partida terminada no pasa a forfeit', () => {
  const { clock, sessions, room, beto } = setup();
  play(room, TC01_COLS);
  assert.equal(room.state.status, 'win');
  sessions.disconnect(room.code, beto.token);
  clock.advance(120_000);
  assert.deepEqual(sessions.expire(), []);
  assert.equal(room.state.status, 'win');
  assert.equal(room.state.winner, 'R');
});

test('sin rival no hay forfeit', () => {
  const clock = new InjectedClock(() => 0);
  const rooms = new RoomManager();
  const sessions = new SessionManager(rooms, clock);
  const { room, member } = rooms.create('Solo');
  sessions.disconnect(room.code, member.token);
  clock.advance(120_000);
  assert.deepEqual(sessions.expire(), []);
  assert.equal(room.state.status, 'playing');
});

test('resume con sala o token desconocidos es invalid_message', () => {
  const { sessions, room } = setup();
  assert.deepEqual(sessions.resume('ZZZZZZ', 'a'.repeat(32)), { ok: false, code: 'invalid_message' });
  assert.deepEqual(sessions.resume(room.code, 'a'.repeat(32)), { ok: false, code: 'invalid_message' });
});

test('el reloj inyectado avanza con advance()', () => {
  const c = new InjectedClock(() => 1000);
  assert.equal(c.now(), 1000);
  c.advance(250);
  assert.equal(c.now(), 1250);
});

test('E1-TC-13: revancha con colores intercambiados y estado inicial', () => {
  const { rooms, room, ana, beto } = setup();
  play(room, TC01_COLS);
  assert.equal(room.state.status, 'win');
  const first = unwrap(rooms.requestRematch(room.code, ana.token));
  assert.equal(first.started, false);
  assert.equal(room.state.status, 'win');
  const second = unwrap(rooms.requestRematch(room.code, beto.token));
  assert.equal(second.started, true);
  assert.equal(ana.role, 'A');
  assert.equal(beto.role, 'R');
  assert.equal(room.state.seq, 0);
  assert.equal(room.state.status, 'playing');
  assert.equal(room.state.turn, 'R');
  assert.deepEqual(room.state.win_cells, []);
  assert.equal(stateHash(room.state), INITIAL_HASH);
  assert.deepEqual(room.state, initialState());
  assert.deepEqual(stateMessage(room).players, [
    { nick: 'Beto', color: 'R', connected: true },
    { nick: 'Ana', color: 'A', connected: true },
  ]);
  assert.equal(sessionMessage(room, ana).role, 'A');
  assert.equal(room.rematchVotes.size, 0);
});

test('revancha no se acepta mientras se juega ni a espectadores', () => {
  const { rooms, room, ana } = setup();
  assert.deepEqual(rooms.requestRematch(room.code, ana.token), { ok: false, code: 'invalid_message' });
  const e = unwrap(rooms.join(room.code, 'e1')).member;
  play(room, TC01_COLS);
  assert.deepEqual(rooms.requestRematch(room.code, e.token), { ok: false, code: 'spectator_cannot_move' });
  assert.deepEqual(rooms.requestRematch('ZZZZZZ', ana.token), { ok: false, code: 'invalid_message' });
  assert.deepEqual(rooms.requestRematch(room.code, 'f'.repeat(32)), { ok: false, code: 'invalid_message' });
});

test('revancha tras forfeit', () => {
  const { clock, rooms, sessions, room, ana, beto } = setup();
  sessions.disconnect(room.code, beto.token);
  clock.advance(61_000);
  sessions.expire();
  assert.equal(room.state.status, 'forfeit');
  unwrap(sessions.resume(room.code, beto.token));
  assert.equal(unwrap(rooms.requestRematch(room.code, ana.token)).started, false);
  assert.equal(unwrap(rooms.requestRematch(room.code, beto.token)).started, true);
  assert.equal(ana.role, 'A');
  assert.equal(beto.role, 'R');
  assert.equal(stateHash(room.state), INITIAL_HASH);
});
