// Motor de reglas puro: sin IO, reloj ni aleatoriedad (E1-RNF-01).
// Cubre E1-RF-03 (tablero), E1-RF-05 (lineas de 4+) y E1-RF-06 (empate).
import { createHash } from 'node:crypto';

// E1-RF-03: dimensiones como constantes con nombre, unica fuente de verdad.
export const COLS = 7;
export const ROWS = 6;
export const WIN_LEN = 4;
export const EMPTY = '.';

export type Color = 'R' | 'A';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type Pos = [number, number];

export interface GameState {
  board: string[]; // board[0] es la fila superior
  seq: number;
  status: Status;
  turn: Color | null;
  winner: Color | null;
  win_cells: Pos[];
}

export type MoveError =
  | 'invalid_message'
  | 'game_over'
  | 'not_your_turn'
  | 'invalid_column'
  | 'column_full';

export type MoveResult =
  | { ok: true; state: GameState }
  | { ok: false; code: MoveError };

export function otherColor(color: Color): Color {
  return color === 'R' ? 'A' : 'R';
}

// Estado inicial: tablero vacio, R mueve primero, seq 0.
export function initialState(): GameState {
  const board: string[] = [];
  for (let r = 0; r < ROWS; r++) board.push(EMPTY.repeat(COLS));
  return { board, seq: 0, status: 'playing', turn: 'R', winner: null, win_cells: [] };
}

// E1-RF-05: todas las celdas de todas las lineas de 4+ que pasan por (r, c).
export function findWinCells(board: string[], r: number, c: number, color: Color): Pos[] {
  const dirs: Pos[] = [[0, 1], [1, 0], [1, 1], [1, -1]];
  const seen = new Map<string, Pos>();
  for (const [dr, dc] of dirs) {
    const line: Pos[] = [[r, c]];
    for (const s of [1, -1]) {
      let rr = r + dr * s;
      let cc = c + dc * s;
      while (rr >= 0 && rr < ROWS && cc >= 0 && cc < COLS && board[rr][cc] === color) {
        line.push([rr, cc]);
        rr += dr * s;
        cc += dc * s;
      }
    }
    if (line.length >= WIN_LEN) {
      for (const p of line) seen.set(p[0] + ',' + p[1], p);
    }
  }
  return [...seen.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// E1-RF-04: orden del motor: col no entera, game_over, turno, rango, columna llena.
export function applyMove(state: GameState, color: Color, col: unknown): MoveResult {
  if (typeof col !== 'number' || !Number.isInteger(col)) return { ok: false, code: 'invalid_message' };
  if (state.status !== 'playing') return { ok: false, code: 'game_over' };
  if (state.turn !== color) return { ok: false, code: 'not_your_turn' };
  if (col < 0 || col >= COLS) return { ok: false, code: 'invalid_column' };

  let row = -1;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (state.board[r][col] === EMPTY) {
      row = r;
      break;
    }
  }
  if (row < 0) return { ok: false, code: 'column_full' };

  const board = state.board.slice();
  board[row] = board[row].slice(0, col) + color + board[row].slice(col + 1);
  const seq = state.seq + 1;
  const cells = findWinCells(board, row, col, color);

  if (cells.length > 0) {
    return { ok: true, state: { board, seq, status: 'win', turn: null, winner: color, win_cells: cells } };
  }
  // E1-RF-06: tablero lleno sin linea es empate.
  if (seq === ROWS * COLS) {
    return { ok: true, state: { board, seq, status: 'draw', turn: null, winner: null, win_cells: [] } };
  }
  return { ok: true, state: { board, seq, status: 'playing', turn: otherColor(color), winner: null, win_cells: [] } };
}

// Estado canonico: exactamente las claves board, seq, status, turn, winner, win_cells.
export function canonicalState(state: GameState): GameState {
  return {
    board: state.board.slice(),
    seq: state.seq,
    status: state.status,
    turn: state.turn,
    winner: state.winner,
    win_cells: state.win_cells.map((p): Pos => [p[0], p[1]]),
  };
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v !== null && typeof v === 'object') {
    const src = v as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const k of Object.keys(src).sort()) out[k] = sortKeys(src[k]);
    return out;
  }
  return v;
}

// JSON con claves alfabeticas (anidadas incluidas), sin espacios, sin escapar Unicode.
export function canonicalJson(state: GameState): string {
  return JSON.stringify(sortKeys(canonicalState(state)));
}

// E1-RF-11: SHA-256 hex (64 caracteres) del JSON canonico.
export function stateHash(state: GameState): string {
  return createHash('sha256').update(canonicalJson(state), 'utf8').digest('hex');
}
