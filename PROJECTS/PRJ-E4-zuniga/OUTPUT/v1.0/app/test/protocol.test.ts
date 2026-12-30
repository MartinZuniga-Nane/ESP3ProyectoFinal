// Protocol, rate limiter and move log tests. (Ex-E4-RF-04, RF-11, RF-12, RNF-02)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  ERROR_CODES,
  ERROR_MESSAGES,
  errorMessage,
  isValidNick,
  parseClientMessage,
} from '../server/protocol.ts';
import type { ClientMessage } from '../server/protocol.ts';
import { RateLimiter } from '../server/ratelimit.ts';
import { DEFAULT_MOVES_LOG, MoveLog, finalLine, moveLine, resolveLogPath } from '../server/movelog.ts';

const HASH = '321e91c89dbcc7a4177414593f5e7ed949341dea855f43de0fa71124de60013c';
const XSS_NICK = '<img src=x onerror=alert(1)>';

function parsed(raw: string): ClientMessage {
  const r = parseClientMessage(raw);
  if (!r.ok) throw new Error('expected ok, got ' + r.code);
  return r.msg;
}

function code(raw: unknown): string {
  const r = parseClientMessage(raw);
  if (r.ok) throw new Error('expected error, got ok');
  return r.code;
}

test('error codes: exactly the 10 of the contract, all with Spanish message', () => {
  assert.equal(ERROR_CODES.length, 10);
  const expected = [
    'not_your_turn', 'cell_occupied', 'illegal_move', 'invalid_cell', 'game_over',
    'spectator_cannot_move', 'room_full', 'nick_invalid', 'invalid_message', 'rate_limited',
  ];
  assert.deepEqual([...ERROR_CODES].sort(), [...expected].sort());
  for (const c of ERROR_CODES) {
    assert.ok(ERROR_MESSAGES[c].length > 0);
  }
  const e = errorMessage('rate_limited');
  assert.equal(e.type, 'error');
  assert.equal(e.code, 'rate_limited');
  assert.equal(e.message, ERROR_MESSAGES.rate_limited);
});

test('nick validation counts code points between 1 and 16', () => {
  assert.equal(isValidNick(''), false);
  assert.equal(isValidNick('A'), true);
  assert.equal(isValidNick('a'.repeat(16)), true);
  assert.equal(isValidNick('a'.repeat(17)), false);
  assert.equal(isValidNick('<b>x</b>'), true);
  assert.equal(XSS_NICK.length, 28);
  assert.equal(isValidNick(XSS_NICK), false);
  const emoji = String.fromCodePoint(0x1f600);
  assert.equal(isValidNick(emoji.repeat(16)), true);
  assert.equal(isValidNick(emoji.repeat(17)), false);
});

test('create: nick rules', () => {
  assert.deepEqual(parsed(JSON.stringify({ type: 'create', nick: 'Ana' })), { type: 'create', nick: 'Ana' });
  assert.deepEqual(parsed(JSON.stringify({ type: 'create', nick: '<b>x</b>' })), { type: 'create', nick: '<b>x</b>' });
  assert.equal(code(JSON.stringify({ type: 'create', nick: XSS_NICK })), 'nick_invalid');
  assert.equal(code(JSON.stringify({ type: 'create', nick: 'a'.repeat(17) })), 'nick_invalid');
  assert.equal(code(JSON.stringify({ type: 'create', nick: '' })), 'nick_invalid');
  assert.equal(code(JSON.stringify({ type: 'create', nick: 5 })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: 'create' })), 'invalid_message');
});

test('join: shape and nick', () => {
  assert.deepEqual(
    parsed(JSON.stringify({ type: 'join', room: 'K7M2QX', nick: 'Beto' })),
    { type: 'join', room: 'K7M2QX', nick: 'Beto' },
  );
  assert.equal(code(JSON.stringify({ type: 'join', nick: 'Beto' })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: 'join', room: 7, nick: 'Beto' })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: 'join', room: 'K7M2QX', nick: 'a'.repeat(17) })), 'nick_invalid');
});

test('move: row and col must be integers', () => {
  assert.deepEqual(
    parsed(JSON.stringify({ type: 'move', room: 'K7M2QX', row: 4, col: 5 })),
    { type: 'move', room: 'K7M2QX', row: 4, col: 5 },
  );
  // Out-of-board integers are still well-formed here (invalid_cell is decided later).
  assert.deepEqual(
    parsed(JSON.stringify({ type: 'move', room: 'K7M2QX', row: 8, col: -1 })),
    { type: 'move', room: 'K7M2QX', row: 8, col: -1 },
  );
  const bad: unknown[] = ['x', 1.5, null, true, [1], {}, undefined];
  for (const value of bad) {
    assert.equal(code(JSON.stringify({ type: 'move', room: 'R', row: value, col: 0 })), 'invalid_message');
    assert.equal(code(JSON.stringify({ type: 'move', room: 'R', row: 0, col: value })), 'invalid_message');
  }
  assert.equal(code(JSON.stringify({ type: 'move', room: 'R', row: 0 })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: 'move', row: 0, col: 0 })), 'invalid_message');
});

test('resume, rematch and __clock shapes', () => {
  const token = 'a'.repeat(32);
  assert.deepEqual(
    parsed(JSON.stringify({ type: 'resume', room: 'R', token })),
    { type: 'resume', room: 'R', token },
  );
  assert.equal(code(JSON.stringify({ type: 'resume', room: 'R' })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: 'resume', room: 'R', token: 1 })), 'invalid_message');
  assert.deepEqual(parsed(JSON.stringify({ type: 'rematch', room: 'R' })), { type: 'rematch', room: 'R' });
  assert.equal(code(JSON.stringify({ type: 'rematch' })), 'invalid_message');
  assert.deepEqual(
    parsed(JSON.stringify({ type: '__clock', advance_ms: 61000 })),
    { type: '__clock', advance_ms: 61000 },
  );
  assert.equal(code(JSON.stringify({ type: '__clock', advance_ms: 'x' })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: '__clock', advance_ms: -1 })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: '__clock' })), 'invalid_message');
});

test('unparseable or malformed frames give invalid_message', () => {
  assert.equal(code('{not json'), 'invalid_message');
  assert.equal(code(''), 'invalid_message');
  assert.equal(code('null'), 'invalid_message');
  assert.equal(code('42'), 'invalid_message');
  assert.equal(code('[]'), 'invalid_message');
  assert.equal(code(JSON.stringify({})), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: 3 })), 'invalid_message');
  assert.equal(code(JSON.stringify({ type: 'admin' })), 'invalid_message');
  assert.equal(code(12), 'invalid_message');
  assert.equal(code(undefined), 'invalid_message');
});

test('binary frames are decoded as UTF-8', () => {
  const buf = Buffer.from(JSON.stringify({ type: 'rematch', room: 'R' }), 'utf8');
  assert.deepEqual(parsed(buf as unknown as string), { type: 'rematch', room: 'R' });
});

test('rate limiter: 10 per sliding 1000 ms window, 11th rejected', () => {
  let t = 0;
  const limiter = new RateLimiter(10, 1000, () => t);
  for (let i = 0; i < 10; i++) {
    t = i * 50;
    assert.equal(limiter.allow(), true, 'message ' + (i + 1));
  }
  t = 500;
  assert.equal(limiter.allow(), false);
  t = 999;
  assert.equal(limiter.allow(), false);
  // The first message (t=0) leaves the window at t=1000.
  t = 1000;
  assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
  // Slides with the others: at t=1050 the message of t=50 has left.
  t = 1050;
  assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
  // After a full quiet window everything is allowed again.
  t = 5000;
  for (let i = 0; i < 10; i++) assert.equal(limiter.allow(), true);
  assert.equal(limiter.allow(), false);
});

test('rate limiter with real time: burst of 50 lets 10 through', () => {
  const limiter = new RateLimiter();
  let allowed = 0;
  for (let i = 0; i < 50; i++) if (limiter.allow()) allowed++;
  assert.equal(allowed, 10);
});

test('move log line formats and key order', () => {
  const line = moveLine({ room: 'K7M2QX', seq: 1, color: 'N', row: 4, col: 5, state_hash: HASH });
  assert.ok(line.endsWith(String.fromCharCode(10)));
  const obj = JSON.parse(line) as Record<string, unknown>;
  assert.deepEqual(Object.keys(obj), ['room', 'seq', 'color', 'row', 'col', 'state_hash']);
  assert.deepEqual(obj, { room: 'K7M2QX', seq: 1, color: 'N', row: 4, col: 5, state_hash: HASH });

  const fin = finalLine({ room: 'K7M2QX', seq: 9, status: 'win', state_hash: HASH });
  const fobj = JSON.parse(fin) as Record<string, unknown>;
  assert.deepEqual(Object.keys(fobj), ['room', 'seq', 'final', 'status', 'state_hash']);
  assert.deepEqual(fobj, { room: 'K7M2QX', seq: 9, final: true, status: 'win', state_hash: HASH });
});

test('move log appends synchronously to MOVES_LOG in order', () => {
  const dir = mkdtempSync(join(tmpdir(), 'movelog-'));
  try {
    const path = join(dir, 'moves.jsonl');
    const log = new MoveLog(path);
    log.appendMove({ room: 'R1', seq: 1, color: 'N', row: 5, col: 4, state_hash: HASH });
    log.appendMove({ room: 'R1', seq: 2, color: 'B', row: 3, col: 5, state_hash: HASH });
    log.appendFinal({ room: 'R1', seq: 2, status: 'draw', state_hash: HASH });
    const lines = readFileSync(path, 'utf8').split(String.fromCharCode(10));
    assert.equal(lines.length, 4);
    assert.equal(lines[3], '');
    assert.deepEqual(JSON.parse(lines[0]), { room: 'R1', seq: 1, color: 'N', row: 5, col: 4, state_hash: HASH });
    assert.deepEqual(JSON.parse(lines[1]), { room: 'R1', seq: 2, color: 'B', row: 3, col: 5, state_hash: HASH });
    assert.deepEqual(JSON.parse(lines[2]), { room: 'R1', seq: 2, final: true, status: 'draw', state_hash: HASH });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('MOVES_LOG path resolution', () => {
  assert.equal(DEFAULT_MOVES_LOG, './moves.jsonl');
  assert.equal(resolveLogPath({}), './moves.jsonl');
  assert.equal(resolveLogPath({ MOVES_LOG: '' }), './moves.jsonl');
  assert.equal(resolveLogPath({ MOVES_LOG: '/tmp/x.jsonl' }), '/tmp/x.jsonl');
});
