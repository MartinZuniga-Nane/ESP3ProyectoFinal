// Reversi rules engine. Pure: no I/O, no clock. (Ex-E4-RF-03, RF-05, RF-06, RF-11, RNF-01)
import { createHash } from 'node:crypto';

// Ex-RF-03: board dimensions are named constants used everywhere.
export const BOARD_ROWS = 8;
export const BOARD_COLS = 8;

export type Color = 'N' | 'B';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type Move = [number, number];

export interface GameState {
  board: string[]; // board[0] is the TOP row; '.' empty, 'N' black, 'B' white
  legal_moves: Move[];
  passed: Color | null;
  scores: { B: number; N: number };
  seq: number;
  status: Status;
  turn: Color | null;
  winner: Color | null;
}

// Engine-level error codes (the room layer handles the rest of the order).
export type EngineErrorCode =
  | 'invalid_message'
  | 'invalid_cell'
  | 'cell_occupied'
  | 'illegal_move'
  | 'game_over';

export type MoveResult =
  | { ok: true; state: GameState }
  | { ok: false; code: EngineErrorCode };

const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [-1, -1], [-1, 0], [-1, 1],
  [0, -1], [0, 1],
  [1, -1], [1, 0], [1, 1],
];

export function opponent(color: Color): Color {
  return color === 'N' ? 'B' : 'N';
}

function inside(row: number, col: number): boolean {
  return row >= 0 && row < BOARD_ROWS && col >= 0 && col < BOARD_COLS;
}

// Ex-RF-05: cells flipped by playing `color` at (row,col), all 8 directions at once.
export function flipsAt(board: readonly string[], row: number, col: number, color: Color): Move[] {
  if (!inside(row, col) || board[row][col] !== '.') return [];
  const enemy = opponent(color);
  const flips: Move[] = [];
  for (const [dr, dc] of DIRECTIONS) {
    const line: Move[] = [];
    let r = row + dr;
    let c = col + dc;
    while (inside(r, c) && board[r][c] === enemy) {
      line.push([r, c]);
      r += dr;
      c += dc;
    }
    if (line.length > 0 && inside(r, c) && board[r][c] === color) {
      for (const cell of line) flips.push(cell);
    }
  }
  return flips;
}

// Ex-RF-05: legal moves sorted by (row, col).
export function legalMovesFor(board: readonly string[], color: Color): Move[] {
  const moves: Move[] = [];
  for (let r = 0; r < BOARD_ROWS; r++) {
    for (let c = 0; c < BOARD_COLS; c++) {
      if (flipsAt(board, r, c, color).length > 0) moves.push([r, c]);
    }
  }
  return moves;
}

export function countScores(board: readonly string[]): { B: number; N: number } {
  let B = 0;
  let N = 0;
  for (const row of board) {
    for (const ch of row) {
      if (ch === 'B') B++;
      else if (ch === 'N') N++;
    }
  }
  return { B, N };
}

function setCell(board: readonly string[], row: number, col: number, value: string): string[] {
  return board.map((line, r) =>
    r === row ? line.slice(0, col) + value + line.slice(col + 1) : line,
  );
}

// Ex-RF-03: initial position (B at (3,3),(4,4); N at (3,4),(4,3) on 8x8).
export function initialBoard(): string[] {
  let board: string[] = Array.from({ length: BOARD_ROWS }, () => '.'.repeat(BOARD_COLS));
  const r = BOARD_ROWS / 2;
  const c = BOARD_COLS / 2;
  board = setCell(board, r - 1, c - 1, 'B');
  board = setCell(board, r - 1, c, 'N');
  board = setCell(board, r, c - 1, 'N');
  board = setCell(board, r, c, 'B');
  return board;
}

export function initialState(): GameState {
  const board = initialBoard();
  return {
    board,
    legal_moves: legalMovesFor(board, 'N'),
    passed: null,
    scores: countScores(board),
    seq: 0,
    status: 'playing',
    turn: 'N',
    winner: null,
  };
}

// Ex-RF-04 (engine part: invalid_cell -> cell_occupied -> illegal_move) and RF-06.
// Never mutates the input state; errors leave everything untouched.
export function applyMove(state: GameState, row: unknown, col: unknown): MoveResult {
  if (typeof row !== 'number' || typeof col !== 'number' || !Number.isInteger(row) || !Number.isInteger(col)) {
    return { ok: false, code: 'invalid_message' };
  }
  if (state.status !== 'playing' || state.turn === null) {
    return { ok: false, code: 'game_over' };
  }
  if (!inside(row, col)) return { ok: false, code: 'invalid_cell' };
  if (state.board[row][col] !== '.') return { ok: false, code: 'cell_occupied' };
  const mover: Color = state.turn;
  const flips = flipsAt(state.board, row, col, mover);
  if (flips.length === 0) return { ok: false, code: 'illegal_move' };

  let board = setCell(state.board, row, col, mover);
  for (const [r, c] of flips) board = setCell(board, r, c, mover);
  const scores = countScores(board);
  const seq = state.seq + 1;
  const rival = opponent(mover);

  const rivalMoves = legalMovesFor(board, rival);
  if (rivalMoves.length > 0) {
    return {
      ok: true,
      state: { board, legal_moves: rivalMoves, passed: null, scores, seq, status: 'playing', turn: rival, winner: null },
    };
  }
  // Rival must pass: the mover plays again; seq is NOT increased by the pass.
  const moverMoves = legalMovesFor(board, mover);
  if (moverMoves.length > 0) {
    return {
      ok: true,
      state: { board, legal_moves: moverMoves, passed: rival, scores, seq, status: 'playing', turn: mover, winner: null },
    };
  }
  // Nobody can move: game over.
  let status: Status = 'draw';
  let winner: Color | null = null;
  if (scores.N > scores.B) {
    status = 'win';
    winner = 'N';
  } else if (scores.B > scores.N) {
    status = 'win';
    winner = 'B';
  }
  return {
    ok: true,
    state: { board, legal_moves: [], passed: null, scores, seq, status, turn: null, winner },
  };
}

// Ex-RF-08: forfeit state; board, scores and seq unchanged.
export function forfeitState(state: GameState, winner: Color): GameState {
  return { ...state, status: 'forfeit', winner, turn: null, passed: null, legal_moves: [] };
}

// Ex-RF-11: canonical object with exactly the 8 keys.
export function canonicalState(state: GameState): GameState {
  return {
    board: [...state.board],
    legal_moves: state.legal_moves.map(([r, c]): Move => [r, c]),
    passed: state.passed,
    scores: { B: state.scores.B, N: state.scores.N },
    seq: state.seq,
    status: state.status,
    turn: state.turn,
    winner: state.winner,
  };
}

// Recursively sorts object keys alphabetically; arrays keep their order.
function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source).sort()) out[key] = sortKeys(source[key]);
    return out;
  }
  return value;
}

// No spaces, no Unicode escaping (equal to json.dumps(sort_keys=True, separators=(',',':'), ensure_ascii=False)).
export function canonicalJson(state: GameState): string {
  return JSON.stringify(sortKeys(canonicalState(state)));
}

// Full SHA-256 hex (64 chars) of the canonical JSON.
export function stateHash(state: GameState): string {
  return createHash('sha256').update(canonicalJson(state), 'utf8').digest('hex');
}
