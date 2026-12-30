// Room tests: codes, roles, error order, reconnection, forfeit and rematch. (Ex-E4-RF-01/02/04/07/08/09)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SPECTATORS, ROOM_CODE_ALPHABET, RoomManager } from '../server/rooms.ts';
import type { Conn } from '../server/rooms.ts';
import { ManualClock, RECONNECT_WINDOW_MS } from '../server/sessions.ts';
import { stateHash } from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Msg = any;
interface Fake extends Conn {
  sent: Msg[];
}

const INITIAL_HASH = '321e91c89dbcc7a4177414593f5e7ed949341dea855f43de0fa71124de60013c';
const TC03: Array<[number, number]> = [[5, 4], [3, 5], [2, 4], [5, 5], [4, 6], [5, 3], [6, 4], [4, 5], [4, 2]];
const TC04_FIRST3: Array<[number, number]> = [[5, 4], [3, 5], [2, 6]];

function fake(): Fake {
  const sent: Msg[] = [];
  return {
    sent,
    send(m: unknown): void {
      sent.push(JSON.parse(JSON.stringify(m)));
    },
  };
}

function lastState(c: Fake): Msg {
  for (let i = c.sent.length - 1; i >= 0; i--) if (c.sent[i].type === 'state') return c.sent[i];
  throw new Error('no state received');
}

function hashOf(m: Msg): string {
  return stateHash(m as GameState);
}

function setup() {
  const clock = new ManualClock(1000);
  const logged: Msg[] = [];
  const log = {
    appendMove(r: unknown): void {
      logged.push({ kind: 'move', ...(r as Record<string, unknown>) });
    },
    appendFinal(r: unknown): void {
      logged.push({ kind: 'final', ...(r as Record<string, unknown>) });
    },
  };
  const rm = new RoomManager(clock, log);
  const ana = fake();
  const beto = fake();
  rm.create(ana, 'Ana');
  const room: string = ana.sent[0].room;
  rm.join(beto, room, 'Beto');
  return { clock, logged, rm, ana, beto, room };
}

function play(rm: RoomManager, room: string, conns: [Fake, Fake], moves: Array<[number, number]>): void {
  moves.forEach(([row, col], i) => rm.move(conns[i % 2], { room, row, col }));
}

test('1000 room codes: pattern /^[A-Z2-9]{6}$/ and all unique', () => {
  const rm = new RoomManager(new ManualClock(0), { appendMove() {}, appendFinal() {} });
  const codes = new Set<string>();
  for (let i = 0; i < 1000; i++) {
    const c = fake();
    rm.create(c, 'P' + i);
    const code: string = c.sent[0].room;
    assert.match(code, /^[A-Z2-9]{6}$/);
    assert.match(c.sent[0].token, /^[0-9a-f]{32}$/);
    codes.add(code);
  }
  assert.equal(codes.size, 1000);
  assert.equal(rm.roomCount(), 1000);
  assert.equal(ROOM_CODE_ALPHABET, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789');
});

test('roles, session before state, spectators and room_full', () => {
  const { rm, ana, beto, room } = setup();
  assert.deepEqual(ana.sent.map((m) => m.type), ['session', 'state', 'state']);
  assert.equal(ana.sent[0].role, 'N');
  assert.equal(ana.sent[0].nick, 'Ana');
  assert.deepEqual(beto.sent.map((m) => m.type), ['session', 'state']);
  assert.equal(beto.sent[0].role, 'B');
  const st = lastState(beto);
  assert.equal(st.turn, 'N');
  assert.equal(st.status, 'playing');
  assert.deepEqual(st.players, [
    { nick: 'Ana', color: 'N', connected: true },
    { nick: 'Beto', color: 'B', connected: true },
  ]);
  assert.equal(hashOf(st), INITIAL_HASH);

  const spectators: Fake[] = [];
  for (let i = 0; i < MAX_SPECTATORS; i++) {
    const s = fake();
    rm.join(s, room, 'S' + i);
    assert.equal(s.sent[0].role, 'spectator');
    assert.equal(s.sent[0].type, 'session');
    assert.equal(s.sent[1].type, 'state');
    spectators.push(s);
  }
  assert.equal(lastState(ana).spectators, 8);

  const extra = fake();
  rm.join(extra, room, 'Tarde');
  assert.equal(extra.sent.length, 1);
  assert.equal(extra.sent[0].type, 'error');
  assert.equal(extra.sent[0].code, 'room_full');

  const before = spectators[0].sent.length;
  rm.move(spectators[0], { room, row: 5, col: 4 });
  assert.equal(spectators[0].sent[before].code, 'spectator_cannot_move');
  assert.equal(hashOf(lastState(ana)), INITIAL_HASH);

  const ghost = fake();
  rm.join(ghost, 'ZZZZZZ', 'Ghost');
  assert.equal(ghost.sent[0].code, 'invalid_message');
  const bad = fake();
  rm.join(bad, room, 'a'.repeat(17));
  assert.equal(bad.sent[0].code, 'nick_invalid');
});

test('E4-TC-05 not_your_turn changes nothing', () => {
  const { rm, ana, beto, room } = setup();
  rm.move(ana, { room, row: 5, col: 4 });
  const betoCount = beto.sent.length;
  rm.move(ana, { room, row: 2, col: 3 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'not_your_turn');
  assert.equal(beto.sent.length, betoCount);
  const st = lastState(ana);
  assert.equal(st.seq, 1);
  assert.equal(hashOf(st), '22087bd2c064e2504d594e6e284943030fe0f0c07bed179ed8fc0501016e65d4');
  assert.equal(hashOf(lastState(beto)), hashOf(st));
});

test('E4-TC-06 cell_occupied and illegal_move', () => {
  const { rm, ana, beto, room } = setup();
  const betoCount = beto.sent.length;
  rm.move(ana, { room, row: 3, col: 3 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'cell_occupied');
  rm.move(ana, { room, row: 0, col: 0 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'illegal_move');
  assert.equal(beto.sent.length, betoCount);
  const st = lastState(ana);
  assert.equal(st.seq, 0);
  assert.equal(hashOf(st), INITIAL_HASH);
});

test('E4-TC-07 invalid_cell and invalid_message', () => {
  const { rm, ana, room } = setup();
  rm.move(ana, { room, row: 8, col: 0 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'invalid_cell');
  rm.move(ana, { room, row: 0, col: -1 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'invalid_cell');
  rm.move(ana, { room, row: 'x', col: 0 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'invalid_message');
  rm.move(ana, { room: 'NOPE22', row: 0, col: 0 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'invalid_message');
  const st = lastState(ana);
  assert.equal(st.seq, 0);
  assert.equal(hashOf(st), INITIAL_HASH);
});

test('full game (TC-03): broadcast, log lines and game_over', () => {
  const { rm, ana, beto, room, logged } = setup();
  play(rm, room, [ana, beto], TC03);
  const st = lastState(beto);
  assert.equal(st.status, 'win');
  assert.equal(st.winner, 'N');
  assert.equal(st.seq, 9);
  assert.equal(hashOf(st), 'ad0f30fb9607231d57e8b52b2de10c988b41287db113a1ca75c21034b1a00ea8');
  assert.equal(hashOf(lastState(ana)), hashOf(st));
  assert.equal(logged.length, 10);
  assert.equal(logged[8].kind, 'move');
  assert.equal(logged[8].state_hash, hashOf(st));
  assert.equal(logged[9].kind, 'final');
  assert.equal(logged[9].status, 'win');
  rm.move(beto, { room, row: 0, col: 0 });
  assert.equal(beto.sent[beto.sent.length - 1].code, 'game_over');
});

test('E4-TC-09 resume at 30 s keeps the game', () => {
  const { rm, ana, beto, room, clock } = setup();
  const betoToken: string = beto.sent[0].token;
  play(rm, room, [ana, beto], TC04_FIRST3);
  rm.disconnect(beto);
  const dropped = lastState(ana);
  assert.equal(dropped.players[1].connected, false);
  clock.advance(30000);
  rm.tick();
  assert.equal(lastState(ana).status, 'playing');

  const beto2 = fake();
  rm.resume(beto2, room, betoToken);
  assert.deepEqual(beto2.sent.map((m) => m.type), ['session', 'state']);
  assert.equal(beto2.sent[0].role, 'B');
  assert.equal(beto2.sent[0].token, betoToken);
  assert.equal(beto2.sent[1].seq, 3);
  assert.equal(beto2.sent[1].players[1].connected, true);
  assert.equal(lastState(ana).players[1].connected, true);

  rm.move(beto2, { room, row: 5, col: 2 });
  assert.equal(lastState(ana).seq, 4);

  const intruder = fake();
  rm.resume(intruder, room, 'f'.repeat(32));
  assert.equal(intruder.sent[0].code, 'invalid_message');
});

test('E4-TC-10 forfeit when the window is exceeded (60000 inclusive)', () => {
  const { rm, ana, beto, room, clock, logged } = setup();
  play(rm, room, [ana, beto], TC04_FIRST3);
  const before = lastState(ana);
  rm.disconnect(beto);
  clock.advance(RECONNECT_WINDOW_MS);
  rm.tick();
  assert.equal(lastState(ana).status, 'playing');
  clock.advance(1);
  rm.tick();
  const st = lastState(ana);
  assert.equal(st.status, 'forfeit');
  assert.equal(st.winner, 'N');
  assert.equal(st.turn, null);
  assert.equal(st.passed, null);
  assert.deepEqual(st.legal_moves, []);
  assert.deepEqual(st.board, before.board);
  assert.deepEqual(st.scores, before.scores);
  assert.equal(st.seq, 3);
  assert.equal(logged[logged.length - 1].kind, 'final');
  assert.equal(logged[logged.length - 1].status, 'forfeit');
  rm.move(ana, { room, row: 5, col: 4 });
  assert.equal(ana.sent[ana.sent.length - 1].code, 'game_over');
});

test('E4-TC-13 rematch swaps colors, seq 0, initial hash, new session', () => {
  const { rm, ana, beto, room } = setup();
  rm.rematch(ana, room);
  assert.equal(ana.sent[ana.sent.length - 1].code, 'invalid_message');

  play(rm, room, [ana, beto], TC03);
  assert.equal(lastState(ana).status, 'win');

  const anaCount = ana.sent.length;
  rm.rematch(ana, room);
  assert.equal(ana.sent.length, anaCount);
  rm.rematch(beto, room);

  assert.deepEqual(ana.sent.slice(-2).map((m) => m.type), ['session', 'state']);
  assert.deepEqual(beto.sent.slice(-2).map((m) => m.type), ['session', 'state']);
  assert.equal(ana.sent[ana.sent.length - 2].role, 'B');
  assert.equal(beto.sent[beto.sent.length - 2].role, 'N');
  const st = lastState(ana);
  assert.equal(st.seq, 0);
  assert.equal(st.status, 'playing');
  assert.equal(st.turn, 'N');
  assert.equal(hashOf(st), INITIAL_HASH);
  assert.deepEqual(st.players, [
    { nick: 'Beto', color: 'N', connected: true },
    { nick: 'Ana', color: 'B', connected: true },
  ]);

  // Beto is now Black and moves first.
  rm.move(beto, { room, row: 5, col: 4 });
  assert.equal(lastState(ana).seq, 1);
});
