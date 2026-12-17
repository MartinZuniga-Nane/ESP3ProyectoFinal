import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WIDTH, HEIGHT, emptyState, dropPiece, hashState } from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';

// Sequences, states and hashes copied from the oracle (only those used here).
const INITIAL_HASH = '7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7';

interface Play {
  state: GameState;
  errors: { move: number; col: number; code: string }[];
}

function play(cols: number[]): Play {
  let state = emptyState();
  const errors: Play['errors'] = [];
  cols.forEach((col, i) => {
    const res = dropPiece(state, col);
    if (res.ok) state = res.state;
    else errors.push({ move: i + 1, col, code: res.code });
  });
  return { state, errors };
}

function win(board: string[], seq: number, winner: 'R', cells: [number, number][]): GameState {
  return { board, seq, status: 'win', turn: null, winner, win_cells: cells };
}

test('dimensions and initial state (E1-RF-03)', () => {
  assert.equal(WIDTH, 8);
  assert.equal(HEIGHT, 7);
  const s = emptyState();
  assert.equal(s.board.length, 7);
  assert.ok(s.board.every((r) => r === '........'));
  assert.equal(hashState(s), INITIAL_HASH);
});

test('E1-TC-01 vertical win', () => {
  const { state, errors } = play([3, 4, 3, 4, 3, 4, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    state,
    win(
      ['........', '........', '........', '...R....', '...RA...', '...RA...', '...RA...'],
      7,
      'R',
      [[3, 3], [4, 3], [5, 3], [6, 3]],
    ),
  );
  assert.equal(hashState(state), 'b79ebca7e57891ca687b0a8eee899f8cd679b468f670984573ac7b511ea67f13');
});

test('E1-TC-02 horizontal win', () => {
  const { state, errors } = play([0, 0, 1, 1, 2, 2, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    state,
    win(
      ['........', '........', '........', '........', '........', 'AAA.....', 'RRRR....'],
      7,
      'R',
      [[6, 0], [6, 1], [6, 2], [6, 3]],
    ),
  );
  assert.equal(hashState(state), '4867d9bcf61aa537b471432719751ca2c7ee1ef9f33902c6d68c060c9321cc77');
});

test('E1-TC-03 diagonal win', () => {
  const { state, errors } = play([0, 1, 1, 2, 3, 2, 2, 3, 6, 3, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    state,
    win(
      ['........', '........', '........', '...R....', '..RA....', '.RAA....', 'RAAR..R.'],
      11,
      'R',
      [[3, 3], [4, 2], [5, 1], [6, 0]],
    ),
  );
  assert.equal(hashState(state), '0628c4926f1bbd3f41afabccd5a6c43895d911c43e4bb82153bbccfa8abe6537');
});

test('E1-TC-04 anti-diagonal win', () => {
  const { state, errors } = play([6, 5, 5, 4, 3, 4, 4, 3, 0, 3, 3]);
  assert.deepEqual(errors, []);
  assert.deepEqual(
    state,
    win(
      ['........', '........', '........', '...R....', '...AR...', '...AAR..', 'R..RAAR.'],
      11,
      'R',
      [[3, 3], [4, 4], [5, 5], [6, 6]],
    ),
  );
  assert.equal(hashState(state), '26e992b35def67ee2cb05c963b54eb82822eedad41cbae8c219dc043adba2816');
});

test('E1-TC-05 state after a single move', () => {
  const { state } = play([3]);
  assert.deepEqual(state, {
    board: ['........', '........', '........', '........', '........', '........', '...R....'],
    seq: 1,
    status: 'playing',
    turn: 'A',
    winner: null,
    win_cells: [],
  });
  assert.equal(hashState(state), '411d1a5c6129a9a1055fe827fb1b1ea3123aa0b6a0a7c2d0f9966d4209d54725');
});

test('E1-TC-06 column_full leaves state unchanged', () => {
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
  assert.equal(hashState(state), '32e911797691b6bbbd35f25ddbfaa982fe0a32b81420c4e4c3f67ef0630b7f11');
});

test('E1-TC-07 invalid columns leave state unchanged', () => {
  const s = emptyState();
  const codes = [8, -1, 'x' as unknown as number].map((c) => {
    const r = dropPiece(s, c);
    return r.ok ? 'ok' : r.code;
  });
  assert.deepEqual(codes, ['invalid_column', 'invalid_column', 'invalid_message']);
  assert.equal(s.seq, 0);
  assert.equal(hashState(s), INITIAL_HASH);
});

test('E1-TC-08 full board without line is a draw', () => {
  const cols = [
    7, 4, 1, 6, 3, 0, 5, 2, 7, 4, 1, 6, 3, 0, 5, 2, 7, 4, 1, 6, 3, 0, 5, 2, 2, 7, 4, 1, 6, 3, 0, 2,
    7, 4, 1, 6, 3, 0, 3, 2, 7, 4, 1, 6, 3, 0, 0, 2, 7, 4, 1, 5, 6, 5, 5, 5,
  ];
  const { state, errors } = play(cols);
  assert.deepEqual(errors, []);
  assert.deepEqual(state, {
    board: [
      'RRARAARR',
      'ARARARAR',
      'ARARAAAR',
      'RARARARA',
      'ARARARAR',
      'ARARARAR',
      'ARARARAR',
    ],
    seq: 56,
    status: 'draw',
    turn: null,
    winner: null,
    win_cells: [],
  });
  assert.equal(hashState(state), '6e62606fa227564a9f9715489896e37e3ac010e8797604a3b46fa7062d9544ef');
});

test('moves after the game ends return game_over', () => {
  const { state } = play([3, 4, 3, 4, 3, 4, 3]);
  const r = dropPiece(state, 0);
  assert.equal(r.ok, false);
  if (!r.ok) assert.equal(r.code, 'game_over');
});
