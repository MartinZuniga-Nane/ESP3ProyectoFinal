// Pruebas del motor con las secuencias y hashes del oráculo E1-TC-01..08 (incrustados; no se lee INPUT/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COLS, ROWS, applyMove, initialState, stateHash } from '../server/engine.ts';
import type { Color, GameState } from '../server/engine.ts';

const INITIAL_HASH = '7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7';

interface PlayError {
  move: number; // 1-based
  col: unknown;
  code: string;
}

// Juega columnas alternando R, A; el color lo marca seq (jugadas válidas hechas).
function play(cols: unknown[]): { state: GameState; errors: PlayError[] } {
  let state = initialState();
  const errors: PlayError[] = [];
  cols.forEach((col, i) => {
    const color: Color = state.seq % 2 === 0 ? 'R' : 'A';
    const res = applyMove(state, color, col);
    if (res.ok) state = res.state;
    else errors.push({ move: i + 1, col, code: res.code });
  });
  return { state, errors };
}

test('constantes del tablero 8x7', () => {
  assert.equal(COLS, 8);
  assert.equal(ROWS, 7);
});

test('estado inicial y su hash', () => {
  const s = initialState();
  assert.equal(s.board.length, ROWS);
  assert.ok(s.board.every((r) => r === '........'));
  assert.equal(s.turn, 'R');
  assert.equal(stateHash(s), INITIAL_HASH);
});

test('E1-TC-01 vertical', () => {
  const { state, errors } = play([3, 4, 3, 4, 3, 4, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(state, {
    board: ['........', '........', '........', '...R....', '...RA...', '...RA...', '...RA...'],
    seq: 7,
    status: 'win',
    turn: null,
    winner: 'R',
    win_cells: [[3, 3], [4, 3], [5, 3], [6, 3]],
  });
  assert.equal(stateHash(state), 'b79ebca7e57891ca687b0a8eee899f8cd679b468f670984573ac7b511ea67f13');
});

test('E1-TC-02 horizontal', () => {
  const { state, errors } = play([0, 0, 1, 1, 2, 2, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(state, {
    board: ['........', '........', '........', '........', '........', 'AAA.....', 'RRRR....'],
    seq: 7,
    status: 'win',
    turn: null,
    winner: 'R',
    win_cells: [[6, 0], [6, 1], [6, 2], [6, 3]],
  });
  assert.equal(stateHash(state), '4867d9bcf61aa537b471432719751ca2c7ee1ef9f33902c6d68c060c9321cc77');
});

test('E1-TC-03 diagonal ascendente', () => {
  const { state, errors } = play([0, 1, 1, 2, 3, 2, 2, 3, 6, 3, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(state, {
    board: ['........', '........', '........', '...R....', '..RA....', '.RAA....', 'RAAR..R.'],
    seq: 11,
    status: 'win',
    turn: null,
    winner: 'R',
    win_cells: [[3, 3], [4, 2], [5, 1], [6, 0]],
  });
  assert.equal(stateHash(state), '0628c4926f1bbd3f41afabccd5a6c43895d911c43e4bb82153bbccfa8abe6537');
});

test('E1-TC-04 diagonal descendente', () => {
  const { state, errors } = play([6, 5, 5, 4, 3, 4, 4, 3, 0, 3, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(state, {
    board: ['........', '........', '........', '...R....', '...AR...', '...AAR..', 'R..RAAR.'],
    seq: 11,
    status: 'win',
    turn: null,
    winner: 'R',
    win_cells: [[3, 3], [4, 4], [5, 5], [6, 6]],
  });
  assert.equal(stateHash(state), '26e992b35def67ee2cb05c963b54eb82822eedad41cbae8c219dc043adba2816');
});

test('E1-TC-05 fuera de turno', () => {
  let state = initialState();
  const first = applyMove(state, 'R', 3);
  assert.ok(first.ok);
  if (first.ok) state = first.state;
  const second = applyMove(state, 'R', 4);
  assert.deepEqual(second, { ok: false, code: 'not_your_turn' });
  assert.deepEqual(state, {
    board: ['........', '........', '........', '........', '........', '........', '...R....'],
    seq: 1,
    status: 'playing',
    turn: 'A',
    winner: null,
    win_cells: [],
  });
  assert.equal(stateHash(state), '411d1a5c6129a9a1055fe827fb1b1ea3123aa0b6a0a7c2d0f9966d4209d54725');
});

test('E1-TC-06 columna llena', () => {
  const { state, errors } = play([0, 0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(errors, [{ move: 8, col: 0, code: 'column_full' }]);
  assert.deepEqual(state, {
    board: ['R.......', 'A.......', 'R.......', 'A.......', 'R.......', 'A.......', 'R.......'],
    seq: 7,
    status: 'playing',
    turn: 'A',
    winner: null,
    win_cells: [],
  });
  assert.equal(stateHash(state), '32e911797691b6bbbd35f25ddbfaa982fe0a32b81420c4e4c3f67ef0630b7f11');
});

test('E1-TC-07 columnas inválidas', () => {
  const { state, errors } = play([8, -1, 'x']);
  assert.deepEqual(errors.map((e) => e.code), ['invalid_column', 'invalid_column', 'invalid_message']);
  assert.equal(state.seq, 0);
  assert.equal(stateHash(state), INITIAL_HASH);
  // Un decimal tampoco es entero.
  assert.deepEqual(applyMove(initialState(), 'R', 1.5), { ok: false, code: 'invalid_message' });
});

test('E1-TC-08 empate con tablero lleno', () => {
  const block = [7, 4, 1, 6, 3, 0, 5, 2];
  const cols = [
    ...block,
    ...block,
    ...block,
    2, 7, 4, 1, 6, 3, 0,
    2, 7, 4, 1, 6, 3, 0,
    3, 2, 7, 4, 1, 6, 3, 0,
    0, 2, 7, 4, 1, 5, 6, 5, 5, 5,
  ];
  assert.equal(cols.length, 56);
  const { state, errors } = play(cols);
  assert.deepEqual(errors, []);
  assert.deepEqual(state, {
    board: ['RRARAARR', 'ARARARAR', 'ARARAAAR', 'RARARARA', 'ARARARAR', 'ARARARAR', 'ARARARAR'],
    seq: 56,
    status: 'draw',
    turn: null,
    winner: null,
    win_cells: [],
  });
  assert.equal(stateHash(state), '6e62606fa227564a9f9715489896e37e3ac010e8797604a3b46fa7062d9544ef');
});

test('partida terminada => game_over y el estado no se muta', () => {
  const { state } = play([3, 4, 3, 4, 3, 4, 3]);
  const before = stateHash(state);
  assert.deepEqual(applyMove(state, 'A', 0), { ok: false, code: 'game_over' });
  assert.equal(stateHash(state), before);
});
