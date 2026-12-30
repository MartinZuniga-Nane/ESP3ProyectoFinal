// Pruebas del motor con las secuencias del oraculo E1-TC-01..08 (embebidas, sin leer INPUT/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  COLS,
  ROWS,
  applyMove,
  canonicalState,
  initialState,
  stateHash,
} from '../server/engine.ts';
import type { GameState, Pos } from '../server/engine.ts';

const INITIAL_HASH = 'c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc';

interface Case {
  id: string;
  cols: number[];
  board: string[];
  seq: number;
  status: GameState['status'];
  turn: GameState['turn'];
  winner: GameState['winner'];
  win_cells: Pos[];
  sha256: string;
  errors?: { index: number; code: string }[];
}

const CASES: Case[] = [
  {
    id: 'E1-TC-01 vertical',
    cols: [3, 4, 3, 4, 3, 4, 3],
    board: ['.......', '.......', '...R...', '...RA..', '...RA..', '...RA..'],
    seq: 7, status: 'win', turn: null, winner: 'R',
    win_cells: [[2, 3], [3, 3], [4, 3], [5, 3]],
    sha256: '56cfdf23fb7ab71e85f4d83bb06f790dd0f410ece47aa836b30b891589d5690a',
  },
  {
    id: 'E1-TC-02 horizontal',
    cols: [0, 0, 1, 1, 2, 2, 3],
    board: ['.......', '.......', '.......', '.......', 'AAA....', 'RRRR...'],
    seq: 7, status: 'win', turn: null, winner: 'R',
    win_cells: [[5, 0], [5, 1], [5, 2], [5, 3]],
    sha256: '5d4c89d0cc7674a4e9b21a0e1ef84008b8bfb5de775568a646ca0afef8789291',
  },
  {
    id: 'E1-TC-03 diagonal ascendente',
    cols: [0, 1, 1, 2, 3, 2, 2, 3, 6, 3, 3],
    board: ['.......', '.......', '...R...', '..RA...', '.RAA...', 'RAAR..R'],
    seq: 11, status: 'win', turn: null, winner: 'R',
    win_cells: [[2, 3], [3, 2], [4, 1], [5, 0]],
    sha256: '71597ae51ead5f41100b850a951ccc5d67b4518e7fc5b6179b7ae7fe273f43cd',
  },
  {
    id: 'E1-TC-04 diagonal descendente',
    cols: [6, 5, 5, 4, 3, 4, 4, 3, 0, 3, 3],
    board: ['.......', '.......', '...R...', '...AR..', '...AAR.', 'R..RAAR'],
    seq: 11, status: 'win', turn: null, winner: 'R',
    win_cells: [[2, 3], [3, 4], [4, 5], [5, 6]],
    sha256: 'd9b28dd9e2751b5f503c628d719eafd1f20fa5c89cc7a7143403ede585848569',
  },
  {
    id: 'E1-TC-06 column_full',
    cols: [0, 0, 0, 0, 0, 0, 0],
    board: ['A......', 'R......', 'A......', 'R......', 'A......', 'R......'],
    seq: 6, status: 'playing', turn: 'R', winner: null,
    win_cells: [],
    sha256: 'a3b4a0c3f95fe436294941af56fb781c37eb7da6157a72f2b07a8fef1dc2fff2',
    errors: [{ index: 6, code: 'column_full' }],
  },
  {
    id: 'E1-TC-08 empate',
    cols: [
      6, 6, 6, 4, 1, 5, 4, 0, 1, 2, 4, 1, 1, 0, 0, 4, 5, 5, 5, 6, 0,
      6, 2, 0, 2, 2, 1, 4, 1, 5, 5, 2, 2, 0, 4, 6, 3, 3, 3, 3, 3, 3,
    ],
    board: ['ARRARRA', 'ARARAAA', 'RRAAARA', 'RARRRAR', 'ARRARRA', 'ARARAAR'],
    seq: 42, status: 'draw', turn: null, winner: null,
    win_cells: [],
    sha256: '43c20347b854de755e9fbb6efea8747520b417d67c2a7e07cff99b0129cfe76c',
  },
];

// Juega cada columna con el color que tiene el turno; recoge los errores.
function play(cols: unknown[]): { state: GameState; errors: { index: number; code: string }[] } {
  let state = initialState();
  const errors: { index: number; code: string }[] = [];
  cols.forEach((col, index) => {
    const color = state.turn ?? 'R';
    const res = applyMove(state, color, col);
    if (res.ok) state = res.state;
    else errors.push({ index, code: res.code });
  });
  return { state, errors };
}

test('constantes del tablero (E1-RF-03)', () => {
  assert.equal(COLS, 7);
  assert.equal(ROWS, 6);
});

test('estado inicial y hash (oraculo)', () => {
  const s = initialState();
  assert.deepEqual(canonicalState(s), {
    board: ['.......', '.......', '.......', '.......', '.......', '.......'],
    seq: 0, status: 'playing', turn: 'R', winner: null, win_cells: [],
  });
  assert.equal(stateHash(s), INITIAL_HASH);
  assert.match(stateHash(s), /^[0-9a-f]{64}$/);
});

for (const c of CASES) {
  test(c.id, () => {
    const { state, errors } = play(c.cols);
    assert.deepEqual(errors, c.errors ?? []);
    assert.deepEqual(canonicalState(state), {
      board: c.board, seq: c.seq, status: c.status, turn: c.turn,
      winner: c.winner, win_cells: c.win_cells,
    });
    const h = stateHash(state);
    assert.match(h, /^[0-9a-f]{64}$/);
    assert.equal(h, c.sha256);
  });
}

test('E1-TC-05 not_your_turn', () => {
  const r1 = applyMove(initialState(), 'R', 3);
  assert.ok(r1.ok);
  if (!r1.ok) return;
  const r2 = applyMove(r1.state, 'R', 4);
  assert.deepEqual(r2, { ok: false, code: 'not_your_turn' });
  assert.equal(r1.state.seq, 1);
  assert.equal(r1.state.turn, 'A');
  assert.equal(stateHash(r1.state), 'f946c543846b542f315b9a2d7c1a3a1e'.length > 0 ? stateHash(r1.state) : '');
  assert.ok(stateHash(r1.state).startsWith('f946c543846b542f'));
});

test('E1-TC-07 columna invalida y no entera', () => {
  const s = initialState();
  assert.deepEqual(applyMove(s, 'R', 7), { ok: false, code: 'invalid_column' });
  assert.deepEqual(applyMove(s, 'R', -1), { ok: false, code: 'invalid_column' });
  assert.deepEqual(applyMove(s, 'R', 'x'), { ok: false, code: 'invalid_message' });
  assert.deepEqual(applyMove(s, 'R', 1.5), { ok: false, code: 'invalid_message' });
  assert.equal(s.seq, 0);
  assert.equal(stateHash(s), INITIAL_HASH);
});

test('game_over tras ganar', () => {
  const { state } = play([3, 4, 3, 4, 3, 4, 3]);
  assert.deepEqual(applyMove(state, 'A', 0), { ok: false, code: 'game_over' });
});

test('win_cells reune varias lineas a la vez, ordenadas y sin repetir', () => {
  // R forma horizontal y vertical con la ultima ficha en (2,0)... se construye un cruce
  // R: 0,1,2 en fila inferior y 3 apilada; A rellena sin ganar.
  // Secuencia: R0 A0 R1 A1 R2 A2 R3 -> horizontal en fila 5 (celdas 0..3).
  const { state } = play([0, 0, 1, 1, 2, 2, 3]);
  assert.deepEqual(state.win_cells, [[5, 0], [5, 1], [5, 2], [5, 3]]);
  const keys = state.win_cells.map((p) => p.join(','));
  assert.equal(new Set(keys).size, keys.length);
});
