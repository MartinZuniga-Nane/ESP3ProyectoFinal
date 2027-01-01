// Pruebas del registro JSONL (E1-RF-11). Usa FileMoveLog (clase); MoveLog es solo un tipo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FileMoveLog } from '../server/movelog.ts';
import type { MoveLog } from '../server/movelog.ts';

const HASH = 'b79ebca7e57891ca687b0a8eee899f8cd679b468f670984573ac7b511ea67f13';

function withDir(fn: (path: string) => void): void {
  const dir = mkdtempSync(join(tmpdir(), 'movelog-test-'));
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

test('appendMove escribe una línea JSONL con las cinco claves en orden', () => {
  withDir((path) => {
    const log: MoveLog = new FileMoveLog(path);
    log.appendMove({ room: 'ABC234', seq: 1, color: 'R', col: 3, state_hash: HASH });
    const raw = readFileSync(path, 'utf8');
    assert.ok(raw.endsWith('\n'));
    const lines = readLines(path);
    assert.equal(lines.length, 1);
    assert.deepEqual(Object.keys(lines[0]!), ['room', 'seq', 'color', 'col', 'state_hash']);
    assert.deepEqual(lines[0], { room: 'ABC234', seq: 1, color: 'R', col: 3, state_hash: HASH });
  });
});

test('appendFinal escribe la línea final y se conserva el orden de escritura', () => {
  withDir((path) => {
    const log: MoveLog = new FileMoveLog(path);
    log.appendMove({ room: 'ABC234', seq: 1, color: 'R', col: 3, state_hash: HASH });
    log.appendMove({ room: 'ABC234', seq: 2, color: 'A', col: 4, state_hash: HASH });
    log.appendFinal({ room: 'ABC234', seq: 2, final: true, status: 'win', state_hash: HASH });
    const lines = readLines(path);
    assert.equal(lines.length, 3);
    assert.deepEqual(lines.map((l) => l['seq']), [1, 2, 2]);
    assert.deepEqual(Object.keys(lines[2]!), ['room', 'seq', 'final', 'status', 'state_hash']);
    assert.deepEqual(lines[2], {
      room: 'ABC234',
      seq: 2,
      final: true,
      status: 'win',
      state_hash: HASH,
    });
  });
});
