import { createHash } from 'node:crypto';

// E1-RF-03: board dimensions (SPEC v1.1). Single source of truth for server, client and tests.
export const WIDTH = 8;
export const HEIGHT = 7;

export type Color = 'R' | 'A';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type Cell = [number, number];

// E1-RF-11: canonical state. board[0] is the TOP row; '.', 'R', 'A'.
export interface GameState {
  board: string[];
  seq: number;
  status: Status;
  turn: Color | null;
  winner: Color | null;
  win_cells: Cell[];
}

export type DropError = 'invalid_message' | 'invalid_column' | 'column_full' | 'game_over';
export type DropResult =
  | { ok: true; state: GameState; row: number; color: Color }
  | { ok: false; code: DropError };

export function emptyState(): GameState {
  const board: string[] = [];
  for (let r = 0; r < HEIGHT; r++) board.push('.'.repeat(WIDTH));
  return { board, seq: 0, status: 'playing', turn: 'R', winner: null, win_cells: [] };
}

const DIRECTIONS: Cell[] = [
  [0, 1], // horizontal
  [1, 0], // vertical
  [1, 1], // diagonal down-right
  [1, -1], // diagonal down-left
];

// E1-RF-05: every cell of every line >= 4 through (row, col), sorted by (row, col), no duplicates.
export function findWinCells(board: string[], row: number, col: number): Cell[] {
  const color = board[row][col];
  if (color !== 'R' && color !== 'A') return [];
  const found = new Map<number, Cell>();
  for (const [dr, dc] of DIRECTIONS) {
    const line: Cell[] = [[row, col]];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (r >= 0 && r < HEIGHT && c >= 0 && c < WIDTH && board[r][c] === color) {
        line.push([r, c]);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (line.length >= 4) {
      for (const cell of line) found.set(cell[0] * WIDTH + cell[1], cell);
    }
  }
  return [...found.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// E1-RF-03, E1-RF-05, E1-RF-06: pure move. Turn ownership is checked by the protocol layer.
export function dropPiece(state: GameState, col: number): DropResult {
  if (state.status !== 'playing' || state.turn === null) return { ok: false, code: 'game_over' };
  if (!Number.isInteger(col)) return { ok: false, code: 'invalid_message' };
  if (col < 0 || col >= WIDTH) return { ok: false, code: 'invalid_column' };
  let row = -1;
  for (let r = HEIGHT - 1; r >= 0; r--) {
    if (state.board[r][col] === '.') {
      row = r;
      break;
    }
  }
  if (row < 0) return { ok: false, code: 'column_full' };

  const color: Color = state.turn;
  const board = state.board.slice();
  board[row] = board[row].slice(0, col) + color + board[row].slice(col + 1);
  const seq = state.seq + 1;
  const winCells = findWinCells(board, row, col);

  let next: GameState;
  if (winCells.length > 0) {
    next = { board, seq, status: 'win', turn: null, winner: color, win_cells: winCells };
  } else if (board.every((line) => !line.includes('.'))) {
    next = { board, seq, status: 'draw', turn: null, winner: null, win_cells: [] };
  } else {
    next = { board, seq, status: 'playing', turn: color === 'R' ? 'A' : 'R', winner: null, win_cells: [] };
  }
  return { ok: true, state: next, row, color };
}

// E1-RNF-01, E1-RF-11: SHA-256 of the canonical JSON, keys in alphabetical order, no spaces.
// Alphabetical (Python sort_keys): '_' (0x5F) sorts before 'n' (0x6E), so win_cells precedes winner.
export function canonicalJson(state: GameState): string {
  return JSON.stringify({
    board: state.board,
    seq: state.seq,
    status: state.status,
    turn: state.turn,
    win_cells: state.win_cells,
    winner: state.winner,
  });
}

export function hashState(state: GameState): string {
  return createHash('sha256').update(canonicalJson(state), 'utf8').digest('hex');
}
