import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropPiece, emptyState } from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';
import {
  ManualClock,
  RECONNECT_WINDOW_MS,
  SessionStore,
  forfeitState,
  generateToken,
  isTokenFormat,
} from '../server/sessions.ts';

function after(cols: number[]): GameState {
  let state = emptyState();
  for (const col of cols) {
    const res = dropPiece(state, col);
    assert.ok(res.ok);
    if (res.ok) state = res.state;
  }
  return state;
}

test('window is 60 000 ms (E1-RF-08)', () => {
  assert.equal(RECONNECT_WINDOW_MS, 60000);
});

test('token is 32 lowercase hex chars and unique', () => {
  const seen = new Set<string>();
  for (let i = 0; i < 200; i++) {
    const t = generateToken();
    assert.match(t, /^[0-9a-f]{32}$/);
    assert.equal(isTokenFormat(t), true);
    seen.add(t);
  }
  assert.equal(seen.size, 200);
  assert.equal(isTokenFormat('xyz'), false);
});

test('manual clock advances', () => {
  const clock = new ManualClock(10);
  assert.equal(clock.now(), 10);
  clock.advance(5);
  assert.equal(clock.now(), 15);
});

test('E1-TC-09 resume after 30 s re-binds the player', () => {
  const clock = new ManualClock();
  const store = new SessionStore(clock);
  const token = store.issue('ABC234', 2);
  store.markDisconnected('ABC234', 2);
  assert.equal(store.isPending('ABC234', 2), true);
  clock.advance(30_000);
  assert.deepEqual(store.expireDue(), []);
  assert.deepEqual(store.resume('ABC234', token), { ok: true, memberId: 2, wasDisconnected: true });
  assert.equal(store.isPending('ABC234', 2), false);
});

test('exactly 60 000 ms still resumes', () => {
  const clock = new ManualClock();
  const store = new SessionStore(clock);
  const token = store.issue('ABC234', 2);
  store.markDisconnected('ABC234', 2);
  clock.advance(60_000);
  assert.deepEqual(store.expireDue(), []);
  assert.equal(store.resume('ABC234', token).ok, true);
});

test('E1-TC-10 after 61 s the player is expired and the game is forfeited', () => {
  const clock = new ManualClock();
  const store = new SessionStore(clock);
  const token = store.issue('ABC234', 2);
  store.markDisconnected('ABC234', 2);
  clock.advance(61_000);
  assert.deepEqual(store.expireDue(), [{ room: 'ABC234', memberId: 2 }]);
  // Reported once only.
  assert.deepEqual(store.expireDue(), []);
  assert.deepEqual(store.resume('ABC234', token), { ok: false, reason: 'expired', memberId: 2 });

  // A (member 2) left while it was A's turn after 3 moves; R wins by forfeit.
  const playing = after([3, 4, 3]);
  assert.equal(playing.seq, 3);
  const done = forfeitState(playing, 'A');
  assert.equal(done.status, 'forfeit');
  assert.equal(done.winner, 'R');
  assert.equal(done.turn, null);
  assert.equal(done.seq, 3);
  assert.deepEqual(done.win_cells, []);
  assert.deepEqual(done.board, playing.board);
});

test('resume without expireDue still detects expiry', () => {
  const clock = new ManualClock();
  const store = new SessionStore(clock);
  const token = store.issue('ABC234', 1);
  store.markDisconnected('ABC234', 1);
  clock.advance(61_000);
  assert.deepEqual(store.resume('ABC234', token), { ok: false, reason: 'expired', memberId: 1 });
});

test('forfeit of R makes A the winner; finished games are untouched', () => {
  const playing = after([3]);
  assert.equal(forfeitState(playing, 'R').winner, 'A');
  const won = after([3, 4, 3, 4, 3, 4, 3]);
  assert.equal(forfeitState(won, 'A'), won);
});

test('unknown token or wrong room is rejected', () => {
  const store = new SessionStore(new ManualClock());
  const token = store.issue('ABC234', 1);
  assert.deepEqual(store.resume('ABC234', 'f'.repeat(32)), { ok: false, reason: 'unknown' });
  assert.deepEqual(store.resume('ZZZZZZ', token), { ok: false, reason: 'unknown' });
});

test('re-issuing a token invalidates the previous one; clearRoom drops all', () => {
  const store = new SessionStore(new ManualClock());
  const first = store.issue('ABC234', 1);
  const second = store.issue('ABC234', 1);
  assert.notEqual(first, second);
  assert.deepEqual(store.resume('ABC234', first), { ok: false, reason: 'unknown' });
  assert.equal(store.resume('ABC234', second).ok, true);
  store.clearRoom('ABC234');
  assert.deepEqual(store.resume('ABC234', second), { ok: false, reason: 'unknown' });
});

test('a member that never dropped can re-bind with its token', () => {
  const store = new SessionStore(new ManualClock());
  const token = store.issue('ABC234', 1);
  assert.deepEqual(store.resume('ABC234', token), { ok: true, memberId: 1, wasDisconnected: false });
});
