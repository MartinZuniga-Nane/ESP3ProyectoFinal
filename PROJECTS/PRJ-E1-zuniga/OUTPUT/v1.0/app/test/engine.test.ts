// Pruebas unitarias del motor contra las secuencias del oráculo E1-TC-01…08.
// Solo se incrustan los datos que cada caso usa; nunca se lee INPUT/ (D-15).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLS,
  ROWS,
  newGame,
  applyMove,
  canonical,
  stateHash,
  stableStringify,
} from '../server/engine.ts';
import type { GameState, CellPos } from '../server/engine.ts';

const INITIAL_HASH = 'c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc';

function play(cols: number[]): GameState {
  let state = newGame();
  for (const col of cols) {
    const res = applyMove(state, col);
    assert.ok(res.ok, 'jugada válida esperada en col ' + col);
    state = res.state;
  }
  return state;
}

interface WinCase {
  id: string;
  cols: number[];
  board: string[];
  seq: number;
  win_cells: CellPos[];
  sha256: string;
}

// E1-RF-03 / E1-RF-05: vertical, horizontal, ↗ y ↘.
const WIN_CASES: WinCase[] = [
  {
    id: 'E1-TC-01 vertical',
    cols: [3, 4, 3, 4, 3, 4, 3],
    board: ['.......', '.......', '...R...', '...RA..', '...RA..', '...RA..'],
    seq: 7,
    win_cells: [[2, 3], [3, 3], [4, 3], [5, 3]],
    sha256: '56cfdf23fb7ab71e85f4d83bb06f790dd0f410ece47aa836b30b891589d5690a',
  },
  {
    id: 'E1-TC-02 horizontal',
    cols: [0, 0, 1, 1, 2, 2, 3],
    board: ['.......', '.......', '.......', '.......', 'AAA....', 'RRRR...'],
    seq: 7,
    win_cells: [[5, 0], [5, 1], [5, 2], [5, 3]],
    sha256: '5d4c89d0cc7674a4e9b21a0e1ef84008b8bfb5de775568a646ca0afef8789291',
  },
  {
    id: 'E1-TC-03 diagonal ↗',
    cols: [0, 1, 1, 2, 3, 2, 2, 3, 6, 3, 3],
    board: ['.......', '.......', '...R...', '..RA...', '.RAA...', 'RAAR..R'],
    seq: 11,
    win_cells: [[2, 3], [3, 2], [4, 1], [5, 0]],
    sha256: '71597ae51ead5f41100b850a951ccc5d67b4518e7fc5b6179b7ae7fe273f43cd',
  },
  {
    id: 'E1-TC-04 diagonal ↘',
    cols: [6, 5, 5, 4, 3, 4, 4, 3, 0, 3, 3],
    board: ['.......', '.......', '...R...', '...AR..', '...AAR.', 'R..RAAR'],
    seq: 11,
    win_cells: [[2, 3], [3, 4], [4, 5], [5, 6]],
    sha256: 'd9b28dd9e2751b5f503c628d719eafd1f20fa5c89cc7a7143403ede585848569',
  },
];

test('E1-RF-03: tablero inicial de ROWS filas × COLS columnas vacío con hash del oráculo', () => {
  const s = newGame();
  assert.equal(s.board.length, ROWS);
  for (const line of s.board) assert.equal(line.length, COLS);
  assert.equal(s.seq, 0);
  assert.equal(s.status, 'playing');
  assert.equal(s.turn, 'R');
  assert.equal(s.winner, null);
  assert.deepEqual(s.win_cells, []);
  assert.equal(stateHash(s), INITIAL_HASH);
});

test('E1-RF-11: serialización canónica con claves ordenadas y sin espacios', () => {
  assert.equal(stableStringify({ b: 1, a: [{ z: null, y: 'ñ' }] }), '{"a":[{"y":"ñ","z":null}],"b":1}');
  const keys = Object.keys(JSON.parse(stableStringify(canonical(newGame()))));
  assert.deepEqual(keys, ['board', 'seq', 'status', 'turn', 'win_cells', 'winner']);
});

for (const c of WIN_CASES) {
  test(c.id + ': estado final y sha256 coinciden con el oráculo', () => {
    const s = play(c.cols);
    assert.deepEqual(s.board, c.board);
    assert.equal(s.seq, c.seq);
    assert.equal(s.status, 'win');
    assert.equal(s.turn, null);
    assert.equal(s.winner, 'R');
    assert.deepEqual(s.win_cells, c.win_cells);
    assert.equal(stateHash(s), c.sha256);
  });
}

test('E1-RF-04: partida terminada → game_over sin cambiar estado', () => {
  const s = play(WIN_CASES[0].cols);
  const before = stateHash(s);
  const res = applyMove(s, 0);
  assert.deepEqual(res, { ok: false, code: 'game_over' });
  assert.equal(stateHash(s), before);
});

test('E1-TC-05 (motor): tras R:3 el turno es A y el hash coincide', () => {
  // not_your_turn depende de la identidad del jugador y se valida en rooms; aquí, el estado.
  const s = play([3]);
  assert.deepEqual(s.board, ['.......', '.......', '.......', '.......', '.......', '...R...']);
  assert.equal(s.seq, 1);
  assert.equal(s.turn, 'A');
  assert.equal(stateHash(s), 'f946c543846b542f660982a9b4214ba567b515f7150dfda570258e0a846c72a6');
});

test('E1-TC-06: la jugada 7 en columna llena → column_full, estado intacto', () => {
  const cols = [0, 0, 0, 0, 0, 0, 0];
  const errorAt = 7; // número de jugada (1-based) que falla según el oráculo
  let s = newGame();
  cols.forEach((col, i) => {
    const res = applyMove(s, col);
    if (i + 1 === errorAt) {
      assert.deepEqual(res, { ok: false, code: 'column_full' });
    } else {
      assert.ok(res.ok);
      s = res.state;
    }
  });
  assert.deepEqual(s.board, ['A......', 'R......', 'A......', 'R......', 'A......', 'R......']);
  assert.equal(s.seq, 6);
  assert.equal(s.status, 'playing');
  assert.equal(s.turn, 'R');
  assert.equal(stateHash(s), 'a3b4a0c3f95fe436294941af56fb781c37eb7da6157a72f2b07a8fef1dc2fff2');
});

test('E1-TC-07 (motor): columnas fuera de rango → invalid_column, estado intacto', () => {
  // col 'x' es invalid_message y lo rechaza protocol.ts antes de llegar al motor.
  const s = newGame();
  for (const col of [COLS, -1, 1.5]) {
    assert.deepEqual(applyMove(s, col), { ok: false, code: 'invalid_column' });
  }
  assert.equal(s.seq, 0);
  assert.equal(stateHash(s), INITIAL_HASH);
});

test('E1-TC-08: tablero lleno sin línea → draw con seq 42 y hash del oráculo', () => {
  const s = play([
    6, 6, 6, 4, 1, 5, 4, 0, 1, 2, 4, 1, 1, 0, 0, 4, 5, 5, 5, 6, 0,
    6, 2, 0, 2, 2, 1, 4, 1, 5, 5, 2, 2, 0, 4, 6, 3, 3, 3, 3, 3, 3,
  ]);
  assert.deepEqual(s.board, ['ARRARRA', 'ARARAAA', 'RRAAARA', 'RARRRAR', 'ARRARRA', 'ARARAAR']);
  assert.equal(s.seq, ROWS * COLS);
  assert.equal(s.status, 'draw');
  assert.equal(s.turn, null);
  assert.equal(s.winner, null);
  assert.deepEqual(s.win_cells, []);
  assert.equal(stateHash(s), '43c20347b854de755e9fbb6efea8747520b417d67c2a7e07cff99b0129cfe76c');
});

test('E1-RNF-01: applyMove no muta el estado de entrada', () => {
  const s = newGame();
  const snapshot = JSON.stringify(s);
  const res = applyMove(s, 0);
  assert.ok(res.ok);
  assert.equal(JSON.stringify(s), snapshot);
  assert.equal(res.row, ROWS - 1);
  assert.equal(res.color, 'R');
});
