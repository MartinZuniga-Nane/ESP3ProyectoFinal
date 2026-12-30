// Pruebas del registro JSONL (E1-RF-11, E1-AC-11): el hash final coincide con el oraculo.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyMove, initialState } from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';
import { DEFAULT_MOVES_LOG, MoveLog } from '../server/movelog.ts';

interface Case {
  id: string;
  cols: number[];
  seq: number;
  status: GameState['status'];
  sha256: string;
}

const CASES: Case[] = [
  {
    id: 'E1-TC-01',
    cols: [3, 4, 3, 4, 3, 4, 3],
    seq: 7,
    status: 'win',
    sha256: '56cfdf23fb7ab71e85f4d83bb06f790dd0f410ece47aa836b30b891589d5690a',
  },
  {
    id: 'E1-TC-02',
    cols: [0, 0, 1, 1, 2, 2, 3],
    seq: 7,
    status: 'win',
    sha256: '5d4c89d0cc7674a4e9b21a0e1ef84008b8bfb5de775568a646ca0afef8789291',
  },
  {
    id: 'E1-TC-08',
    cols: [
      6, 6, 6, 4, 1, 5, 4, 0, 1, 2, 4, 1, 1, 0, 0, 4, 5, 5, 5, 6, 0,
      6, 2, 0, 2, 2, 1, 4, 1, 5, 5, 2, 2, 0, 4, 6, 3, 3, 3, 3, 3, 3,
    ],
    seq: 42,
    status: 'draw',
    sha256: '43c20347b854de755e9fbb6efea8747520b417d67c2a7e07cff99b0129cfe76c',
  },
];

// Juega la secuencia como lo hace main.ts: una linea por jugada y una final al terminar.
function replay(path: string, room: string, cols: number[]): void {
  const log = new MoveLog(path);
  let state = initialState();
  for (const col of cols) {
    const color = state.turn;
    if (color === null) throw new Error('turno nulo antes de tiempo');
    const res = applyMove(state, color, col);
    if (!res.ok) throw new Error('jugada invalida: ' + res.code);
    state = res.state;
    log.move(room, color, col, state);
    if (state.status !== 'playing') log.end(room, state);
  }
}

function readLines(path: string): Record<string, unknown>[] {
  const text = readFileSync(path, 'utf8');
  assert.ok(text.endsWith(String.fromCharCode(10)));
  return text
    .trim()
    .split(String.fromCharCode(10))
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

for (const c of CASES) {
  test(c.id + ': la linea final del registro tiene el hash del oraculo', () => {
    const dir = mkdtempSync(join(tmpdir(), 'movelog-'));
    try {
      const path = join(dir, 'moves.jsonl');
      replay(path, 'ABC234', c.cols);
      const lines = readLines(path);
      assert.equal(lines.length, c.cols.length + 1);
      lines.slice(0, -1).forEach((l, i) => {
        assert.deepEqual(Object.keys(l), ['room', 'seq', 'color', 'col', 'state_hash']);
        assert.equal(l.room, 'ABC234');
        assert.equal(l.seq, i + 1);
        assert.equal(l.col, c.cols[i]);
        assert.equal(l.color, i % 2 === 0 ? 'R' : 'A');
        assert.match(String(l.state_hash), /^[0-9a-f]{64}$/);
      });
      const last = lines[lines.length - 1];
      assert.deepEqual(Object.keys(last), ['room', 'seq', 'final', 'status', 'state_hash']);
      assert.deepEqual(last, {
        room: 'ABC234',
        seq: c.seq,
        final: true,
        status: c.status,
        state_hash: c.sha256,
      });
      // El hash de la ultima jugada es el mismo que el de la linea final.
      assert.equal(lines[lines.length - 2].state_hash, c.sha256);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

test('E1-TC-05: la primera jugada (R:3) registra el hash del oraculo', () => {
  const dir = mkdtempSync(join(tmpdir(), 'movelog-'));
  try {
    const path = join(dir, 'moves.jsonl');
    replay(path, 'ZZZ999', [3]);
    const lines = readLines(path);
    assert.equal(lines.length, 1);
    assert.deepEqual(lines[0], {
      room: 'ZZZ999',
      seq: 1,
      color: 'R',
      col: 3,
      state_hash: 'f946c543846b542f660982a9b4214ba567b515f7150dfda570258e0a846c72a6',
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('la ruta por defecto es ./moves.jsonl', () => {
  assert.equal(DEFAULT_MOVES_LOG, './moves.jsonl');
  assert.equal(new MoveLog().path, './moves.jsonl');
});
