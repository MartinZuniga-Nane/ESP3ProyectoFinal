import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dropPiece, emptyState } from '../server/engine.ts';
import { DEFAULT_MOVES_LOG, MoveLog, resolveLogPath } from '../server/movelog.ts';

// Hashes from the oracle (only those used here).
const TC05_HASH = '411d1a5c6129a9a1055fe827fb1b1ea3123aa0b6a0a7c2d0f9966d4209d54725';
const TC01_HASH = 'b79ebca7e57891ca687b0a8eee899f8cd679b468f670984573ac7b511ea67f13';

function withTempLog(fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'movelog-'));
  try {
    fn(join(dir, 'moves.jsonl'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function readLines(path: string): Record<string, unknown>[] {
  return readFileSync(path, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

test('resolveLogPath uses MOVES_LOG or the default', () => {
  assert.equal(resolveLogPath({}), DEFAULT_MOVES_LOG);
  assert.equal(DEFAULT_MOVES_LOG, './moves.jsonl');
  assert.equal(resolveLogPath({ MOVES_LOG: '/tmp/x.jsonl' }), '/tmp/x.jsonl');
  assert.equal(resolveLogPath({ MOVES_LOG: '' }), DEFAULT_MOVES_LOG);
});

test('E1-TC-01 writes one line per move plus a final line (E1-AC-11)', () => {
  withTempLog((path) => {
    const log = new MoveLog(path);
    let state = emptyState();
    const cols = [3, 4, 3, 4, 3, 4, 3];
    for (const col of cols) {
      const res = dropPiece(state, col);
      assert.ok(res.ok);
      if (res.ok) {
        state = res.state;
        log.recordMove('ABC234', res.color, col, state);
      }
    }
    const lines = readLines(path);
    assert.equal(lines.length, 8);

    // First move line: key order and hash equal to the oracle state after one move.
    assert.deepEqual(Object.keys(lines[0]), ['room', 'seq', 'color', 'col', 'state_hash']);
    assert.deepEqual(lines[0], { room: 'ABC234', seq: 1, color: 'R', col: 3, state_hash: TC05_HASH });
    assert.deepEqual(lines[1].color, 'A');
    assert.deepEqual(
      lines.slice(0, 7).map((l) => l.seq),
      [1, 2, 3, 4, 5, 6, 7],
    );

    // Last move line has the same hash as the final line.
    assert.equal(lines[6].state_hash, TC01_HASH);
    assert.deepEqual(Object.keys(lines[7]), ['room', 'seq', 'final', 'status', 'state_hash']);
    assert.deepEqual(lines[7], {
      room: 'ABC234',
      seq: 7,
      final: true,
      status: 'win',
      state_hash: TC01_HASH,
    });
  });
});

test('a game in progress writes no final line', () => {
  withTempLog((path) => {
    const log = new MoveLog(path);
    const res = dropPiece(emptyState(), 3);
    assert.ok(res.ok);
    if (res.ok) log.recordMove('ABC234', res.color, 3, res.state);
    const lines = readLines(path);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].final, undefined);
  });
});

test('appendFinal records a forfeit', () => {
  withTempLog((path) => {
    const log = new MoveLog(path);
    const state = { ...emptyState(), status: 'forfeit' as const, turn: null, winner: 'R' as const };
    log.appendFinal('ABC234', state);
    const lines = readLines(path);
    assert.equal(lines.length, 1);
    assert.equal(lines[0].final, true);
    assert.equal(lines[0].status, 'forfeit');
    assert.equal(lines[0].seq, 0);
    assert.match(String(lines[0].state_hash), /^[0-9a-f]{64}$/);
  });
});
