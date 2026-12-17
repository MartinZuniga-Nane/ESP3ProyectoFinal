import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dropPiece, emptyState } from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';
import { checkMove, isValidNick, parseMessage } from '../server/protocol.ts';
import { RateLimiter } from '../server/ratelimit.ts';

function after(cols: number[]): GameState {
  let state = emptyState();
  for (const col of cols) {
    const res = dropPiece(state, col);
    assert.ok(res.ok);
    if (res.ok) state = res.state;
  }
  return state;
}

// Vertical win for R (same sequence as E1-TC-01).
const FINISHED = after([3, 4, 3, 4, 3, 4, 3]);

test('nick validation counts code points (E1-RF-12)', () => {
  assert.equal(isValidNick('Ana'), true);
  assert.equal(isValidNick(''), false);
  assert.equal(isValidNick('a'.repeat(16)), true);
  assert.equal(isValidNick('a'.repeat(17)), false);
  assert.equal(isValidNick('\u{1F600}'.repeat(16)), true);
  assert.equal(isValidNick('\u{1F600}'.repeat(17)), false);
});

test('28-char HTML nick is rejected, short HTML-looking nick accepted (D-09)', () => {
  const long = '<img src=x onerror=alert(1)>';
  assert.equal([...long].length, 28);
  assert.deepEqual(parseMessage(JSON.stringify({ type: 'create', nick: long }), false), {
    ok: false,
    code: 'nick_invalid',
  });
  const short = '<b>x</b>';
  assert.deepEqual(parseMessage(JSON.stringify({ type: 'join', room: 'ABC234', nick: short }), false), {
    ok: true,
    msg: { type: 'join', room: 'ABC234', nick: short },
  });
});

test('parse accepts well-formed messages', () => {
  assert.deepEqual(parseMessage('{"type":"create","nick":"Ana"}', false), {
    ok: true,
    msg: { type: 'create', nick: 'Ana' },
  });
  assert.deepEqual(parseMessage('{"type":"move","room":"ABC234","col":3}', false), {
    ok: true,
    msg: { type: 'move', room: 'ABC234', col: 3 },
  });
  assert.deepEqual(parseMessage('{"type":"resume","room":"ABC234","token":"ff"}', false), {
    ok: true,
    msg: { type: 'resume', room: 'ABC234', token: 'ff' },
  });
  assert.deepEqual(parseMessage('{"type":"rematch","room":"ABC234"}', false), {
    ok: true,
    msg: { type: 'rematch', room: 'ABC234' },
  });
});

test('malformed input gives invalid_message (E1-TC-07)', () => {
  const bad = [
    'not json',
    '[]',
    'null',
    '{"type":"nope"}',
    '{"type":"create"}',
    '{"type":"create","nick":5}',
    '{"type":"move","room":"ABC234","col":"x"}',
    '{"type":"move","room":"ABC234","col":1.5}',
    '{"type":"move","room":"ABC234","col":null}',
    '{"type":"move","col":1}',
    '{"type":"rematch"}',
  ];
  for (const raw of bad) {
    assert.deepEqual(parseMessage(raw, false), { ok: false, code: 'invalid_message' }, raw);
  }
});

test('out-of-range integer columns parse and are rejected by checkMove', () => {
  for (const col of [8, -1]) {
    const parsed = parseMessage(JSON.stringify({ type: 'move', room: 'ABC234', col }), false);
    assert.equal(parsed.ok, true);
    assert.equal(checkMove({ state: emptyState(), role: 'R', col }), 'invalid_column');
  }
});

test('__clock only with TEST_HOOKS', () => {
  const raw = '{"type":"__clock","advance_ms":30000}';
  assert.deepEqual(parseMessage(raw, false), { ok: false, code: 'invalid_message' });
  assert.deepEqual(parseMessage(raw, true), { ok: true, msg: { type: '__clock', advance_ms: 30000 } });
  assert.deepEqual(parseMessage('{"type":"__clock","advance_ms":"1"}', true), {
    ok: false,
    code: 'invalid_message',
  });
});

test('checkMove order: unknown room first', () => {
  assert.equal(checkMove({ state: null, role: null, col: 99 }), 'invalid_message');
});

test('checkMove order: spectator before game_over', () => {
  assert.equal(checkMove({ state: FINISHED, role: 'spectator', col: 0 }), 'spectator_cannot_move');
});

test('checkMove order: game_over before not_your_turn and range', () => {
  assert.equal(checkMove({ state: FINISHED, role: 'A', col: 99 }), 'game_over');
});

test('checkMove order: not_your_turn before invalid_column (E1-TC-05)', () => {
  assert.equal(checkMove({ state: after([3]), role: 'R', col: 4 }), 'not_your_turn');
  assert.equal(checkMove({ state: emptyState(), role: 'A', col: 99 }), 'not_your_turn');
});

test('checkMove order: invalid_column before column_full, then column_full (E1-TC-06)', () => {
  const full = after([0, 0, 0, 0, 0, 0, 0]);
  assert.equal(checkMove({ state: full, role: 'A', col: 8 }), 'invalid_column');
  assert.equal(checkMove({ state: full, role: 'A', col: 0 }), 'column_full');
  assert.equal(checkMove({ state: full, role: 'A', col: 1 }), null);
});

test('checkMove accepts a valid move', () => {
  assert.equal(checkMove({ state: emptyState(), role: 'R', col: 7 }), null);
  assert.equal(checkMove({ state: emptyState(), role: 'R', col: 0 }), null);
});

test('rate limiter allows 10 per sliding second and rejects from the 11th (E1-RNF-02)', () => {
  let t = 0;
  const limiter = new RateLimiter(() => t);
  for (let i = 0; i < 10; i++) assert.equal(limiter.allow(), true, 'message ' + (i + 1));
  assert.equal(limiter.allow(), false);
  t = 999;
  assert.equal(limiter.allow(), false);
  t = 1000;
  assert.equal(limiter.allow(), true);
});

test('rate limiter window slides, not resets', () => {
  let t = 0;
  const limiter = new RateLimiter(() => t);
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(), true);
  t = 500;
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
  t = 1000; // the 5 messages from t=0 left the window
  for (let i = 0; i < 5; i++) assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
});

test('rate limiter defaults to real time', () => {
  const limiter = new RateLimiter();
  assert.equal(limiter.allow(), true);
});
