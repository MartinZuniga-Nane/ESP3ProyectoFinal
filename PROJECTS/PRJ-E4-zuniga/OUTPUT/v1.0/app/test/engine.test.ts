// Engine tests against the oracle (TC-01..04, TC-08) and engine error codes. (Ex-RF-03/05/06/11)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BOARD_ROWS,
  BOARD_COLS,
  applyMove,
  canonicalJson,
  canonicalState,
  forfeitState,
  initialState,
  stateHash,
} from '../server/engine.ts';
import type { GameState } from '../server/engine.ts';

const INITIAL_HASH = '321e91c89dbcc7a4177414593f5e7ed949341dea855f43de0fa71124de60013c';

function play(moves: Array<[number, number]>): GameState {
  let state = initialState();
  for (const [r, c] of moves) {
    const res = applyMove(state, r, c);
    if (!res.ok) assert.fail('move ' + r + ',' + c + ' rejected with ' + res.code);
    state = res.state;
  }
  return state;
}

test('board dimensions are 8x8', () => {
  assert.equal(BOARD_ROWS, 8);
  assert.equal(BOARD_COLS, 8);
});

test('initial state matches oracle and hash', () => {
  const s = initialState();
  assert.deepEqual(canonicalState(s), {
    board: ['........', '........', '........', '...BN...', '...NB...', '........', '........', '........'],
    legal_moves: [[2, 3], [3, 2], [4, 5], [5, 4]],
    passed: null,
    scores: { B: 2, N: 2 },
    seq: 0,
    status: 'playing',
    turn: 'N',
    winner: null,
  });
  assert.equal(stateHash(s), INITIAL_HASH);
});

test('canonical json has sorted keys at every level and no spaces', () => {
  const json = canonicalJson(initialState());
  assert.ok(json.startsWith('{"board":['));
  assert.ok(json.includes('"scores":{"B":2,"N":2}'));
  assert.ok(!json.includes(' '));
});

test('E4-TC-01 five moves', () => {
  const s = play([[4, 5], [5, 3], [2, 2], [2, 3], [3, 2]]);
  assert.deepEqual(canonicalState(s), {
    board: ['........', '........', '..NB....', '..NNN...', '...BNN..', '...B....', '........', '........'],
    legal_moves: [[2, 1], [2, 5], [3, 5], [4, 1], [4, 6], [5, 6]],
    passed: null,
    scores: { B: 3, N: 6 },
    seq: 5,
    status: 'playing',
    turn: 'B',
    winner: null,
  });
  assert.equal(stateHash(s), '16ca5dbe3ea2cd4ef1cdfc135c56daa94ba8088ee213f5196b481c9ad02e552a');
});

test('E4-TC-02 simultaneous flips in several directions', () => {
  const s = play([[3, 2], [2, 2], [4, 5], [4, 2], [4, 1], [3, 5], [2, 1], [3, 1], [2, 3]]);
  assert.deepEqual(canonicalState(s), {
    board: ['........', '........', '.NNN....', '.BNNNB..', '.NNNNN..', '........', '........', '........'],
    legal_moves: [[1, 1], [1, 3], [5, 1], [5, 3], [5, 5]],
    passed: null,
    scores: { B: 2, N: 11 },
    seq: 9,
    status: 'playing',
    turn: 'B',
    winner: null,
  });
  assert.equal(stateHash(s), '9eefd5c36de4a4ad8155cb67d348b28d32f604f42aff6016d6efcd5e036b9875');
});

test('E4-TC-03 quick win for N', () => {
  const s = play([[5, 4], [3, 5], [2, 4], [5, 5], [4, 6], [5, 3], [6, 4], [4, 5], [4, 2]]);
  assert.deepEqual(canonicalState(s), {
    board: ['........', '........', '....N...', '...NNN..', '..NNNNN.', '...NNN..', '....N...', '........'],
    legal_moves: [],
    passed: null,
    scores: { B: 0, N: 13 },
    seq: 9,
    status: 'win',
    turn: null,
    winner: 'N',
  });
  assert.equal(stateHash(s), 'ad0f30fb9607231d57e8b52b2de10c988b41287db113a1ca75c21034b1a00ea8');
});

const TC04: Array<[number, number]> = [
  [5, 4], [3, 5], [2, 6], [5, 2], [3, 2], [2, 5], [5, 3], [6, 4], [7, 5], [7, 4], [7, 3], [2, 2], [1, 5], [1, 6], [2, 3],
  [2, 7], [0, 7], [0, 5], [6, 1], [7, 0], [2, 1], [3, 6], [5, 5], [6, 5], [5, 1], [3, 1], [4, 2], [1, 4], [6, 6], [6, 0],
  [3, 7], [4, 6], [4, 1], [4, 5], [0, 4], [5, 6], [6, 7], [1, 1], [0, 0], [6, 2], [7, 2], [4, 7], [2, 0], [5, 7], [2, 4],
  [1, 3], [3, 0], [7, 6], [6, 3], [4, 0], [0, 6], [7, 7], [0, 3], [1, 2], [0, 2], [1, 7], [7, 1], [5, 0], [0, 1], [1, 0],
];

test('E4-TC-04 pass after move 58 does not increase seq', () => {
  const mid = play(TC04.slice(0, 58));
  assert.equal(mid.seq, 58);
  assert.equal(mid.passed, 'N');
  assert.equal(mid.turn, 'B');
  assert.equal(stateHash(mid), 'a48ccc84275c3f196e61a558654f01d3b661dcdd4587cbfa196ba8d1b69025a8');

  const s = play(TC04);
  assert.deepEqual(canonicalState(s), {
    board: ['NBNNNNNN', 'NBBBBBBB', 'NNNBBNBB', 'NBNNBBBB', 'BBBNBBBB', 'BBBBBBBB', 'BNNNNBBB', 'BNNNNNBB'],
    legal_moves: [],
    passed: null,
    scores: { B: 39, N: 25 },
    seq: 60,
    status: 'win',
    turn: null,
    winner: 'B',
  });
  assert.equal(stateHash(s), '6297667119e65fe7f266bd739ae69324e2764337f13c70ab2cbd97527628c8d2');
});

const TC08: Array<[number, number]> = [
  [3, 2], [2, 4], [4, 5], [5, 2], [1, 4], [2, 5], [4, 2], [0, 3], [2, 6], [3, 6], [6, 2], [5, 4], [6, 5], [4, 1], [3, 5],
  [2, 3], [3, 0], [7, 2], [0, 5], [0, 4], [1, 3], [7, 6], [5, 5], [4, 0], [6, 3], [2, 0], [6, 1], [2, 2], [7, 5], [6, 6],
  [1, 6], [1, 7], [4, 7], [1, 5], [5, 6], [5, 0], [2, 1], [1, 0], [7, 0], [3, 7], [1, 2], [5, 1], [0, 7], [0, 6], [6, 4],
  [7, 4], [2, 7], [6, 7], [7, 7], [7, 3], [5, 3], [3, 1], [5, 7], [4, 6], [1, 1], [0, 2], [0, 1], [0, 0], [7, 1], [6, 0],
];

test('E4-TC-08 draw 32-32', () => {
  const s = play(TC08);
  assert.deepEqual(canonicalState(s), {
    board: ['BNNNNNNN', 'BBNBBBBN', 'BNBNBNBN', 'BNBNBBBN', 'BNBNNBBN', 'BBBNNBBN', 'BBBBBBBN', 'NNNNNNNN'],
    legal_moves: [],
    passed: null,
    scores: { B: 32, N: 32 },
    seq: 60,
    status: 'draw',
    turn: null,
    winner: null,
  });
  assert.equal(stateHash(s), '31cb7ede1c2417442b4c72f91dfa988ecf9ae7b1c3d768c093b9c15e71e96478');
});

test('engine errors never change state nor seq (TC-05..07 engine part)', () => {
  const s = initialState();
  const cases: Array<[unknown, unknown, string]> = [
    [3, 3, 'cell_occupied'],
    [0, 0, 'illegal_move'],
    [8, 0, 'invalid_cell'],
    [0, -1, 'invalid_cell'],
    ['x', 0, 'invalid_message'],
    [1.5, 2, 'invalid_message'],
    [null, 2, 'invalid_message'],
  ];
  for (const [r, c, code] of cases) {
    const res = applyMove(s, r, c);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.code, code);
    assert.equal(s.seq, 0);
    assert.equal(stateHash(s), INITIAL_HASH);
  }
});

test('forfeit keeps board, scores and seq', () => {
  const s = play([[4, 5]]);
  const f = forfeitState(s, 'N');
  assert.equal(f.status, 'forfeit');
  assert.equal(f.winner, 'N');
  assert.equal(f.turn, null);
  assert.equal(f.passed, null);
  assert.deepEqual(f.legal_moves, []);
  assert.deepEqual(f.board, s.board);
  assert.deepEqual(f.scores, s.scores);
  assert.equal(f.seq, s.seq);
});
