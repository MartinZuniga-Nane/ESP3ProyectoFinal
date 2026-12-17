// Motor de reglas puro de Cuatro en Línea.
// Sin E/S, sin reloj, sin aleatoriedad: la misma secuencia produce el mismo estado y hash (E1-RNF-01).
import { createHash } from 'node:crypto';

// E1-RF-03: dimensiones del tablero. ÚNICA fuente de verdad para servidor, cliente y tests.
export const COLS = 7;
export const ROWS = 6;
// E1-RF-05: longitud mínima de una línea ganadora.
export const WIN_LENGTH = 4;
// Símbolo de celda vacía en el estado canónico (E1-RF-11).
export const EMPTY = '.';

export type Color = 'R' | 'A';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type CellPos = [number, number];

// Estado canónico (E1-RF-11): exactamente lo que se hashea. board[0] es la fila SUPERIOR.
export interface GameState {
  board: string[];
  seq: number;
  status: Status;
  turn: Color | null;
  winner: Color | null;
  win_cells: CellPos[];
}

export type EngineError = 'invalid_column' | 'column_full' | 'game_over';

export type MoveResult =
  | { ok: true; state: GameState; row: number; col: number; color: Color }
  | { ok: false; code: EngineError };

// E1-RF-05: las 4 direcciones; cada una se recorre en ambos sentidos.
const DIRECTIONS: ReadonlyArray<readonly [number, number]> = [
  [0, 1], // horizontal
  [1, 0], // vertical
  [1, 1], // diagonal ↘ (y ↖)
  [1, -1], // diagonal ↙ (y ↗)
];

export function otherColor(color: Color): Color {
  return color === 'R' ? 'A' : 'R';
}

// E1-RF-02 / E1-RF-03: partida nueva, tablero vacío, seq 0, mueve Rojo.
export function newGame(): GameState {
  return {
    board: Array.from({ length: ROWS }, () => EMPTY.repeat(COLS)),
    seq: 0,
    status: 'playing',
    turn: 'R',
    winner: null,
    win_cells: [],
  };
}

function inBounds(row: number, col: number): boolean {
  return row >= 0 && row < ROWS && col >= 0 && col < COLS;
}

function cellAt(board: readonly string[], row: number, col: number): string {
  return inBounds(row, col) ? board[row].charAt(col) : '';
}

function setCell(line: string, col: number, value: string): string {
  return line.slice(0, col) + value + line.slice(col + 1);
}

function isFull(board: readonly string[]): boolean {
  return board.every((line) => !line.includes(EMPTY));
}

// E1-RF-03: fila libre más baja de la columna (board[0] arriba); -1 si está llena.
export function dropRow(board: readonly string[], col: number): number {
  for (let row = ROWS - 1; row >= 0; row--) {
    if (cellAt(board, row, col) === EMPTY) return row;
  }
  return -1;
}

// E1-RF-05: todas las celdas de toda línea >= WIN_LENGTH que pasa por (row, col),
// sin duplicados y ordenadas por (fila, col).
export function findWinCells(board: readonly string[], row: number, col: number): CellPos[] {
  const color = cellAt(board, row, col);
  if (color !== 'R' && color !== 'A') return [];
  const found = new Map<string, CellPos>();
  for (const [dr, dc] of DIRECTIONS) {
    const line: CellPos[] = [[row, col]];
    for (const sign of [1, -1]) {
      let r = row + dr * sign;
      let c = col + dc * sign;
      while (cellAt(board, r, c) === color) {
        line.push([r, c]);
        r += dr * sign;
        c += dc * sign;
      }
    }
    if (line.length >= WIN_LENGTH) {
      for (const cell of line) found.set(cell[0] + ',' + cell[1], cell);
    }
  }
  return [...found.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// E1-RF-03..06 / E1-RF-04: aplica una jugada del color en turno. Nunca muta `state`;
// ante error no devuelve estado (el llamador conserva el anterior: seq intacto).
// Orden de checks del motor: game_over → invalid_column → column_full.
export function applyMove(state: GameState, col: number): MoveResult {
  if (state.status !== 'playing' || state.turn === null) {
    return { ok: false, code: 'game_over' };
  }
  if (!Number.isInteger(col) || col < 0 || col >= COLS) {
    return { ok: false, code: 'invalid_column' };
  }
  const row = dropRow(state.board, col);
  if (row < 0) {
    return { ok: false, code: 'column_full' };
  }
  const color = state.turn;
  const board = state.board.slice();
  board[row] = setCell(board[row], col, color);
  const seq = state.seq + 1;
  const winCells = findWinCells(board, row, col);

  let next: GameState;
  if (winCells.length > 0) {
    // E1-RF-05: victoria de quien movió.
    next = { board, seq, status: 'win', turn: null, winner: color, win_cells: winCells };
  } else if (isFull(board)) {
    // E1-RF-06: tablero lleno sin línea → empate.
    next = { board, seq, status: 'draw', turn: null, winner: null, win_cells: [] };
  } else {
    next = { board, seq, status: 'playing', turn: otherColor(color), winner: null, win_cells: [] };
  }
  return { ok: true, state: next, row, col, color };
}

// E1-RF-08: abandono del color `loser`; gana el otro color, turn null. Puro, no muta `state`.
export function forfeit(state: GameState, loser: Color): GameState {
  return {
    board: state.board.slice(),
    seq: state.seq,
    status: 'forfeit',
    turn: null,
    winner: otherColor(loser),
    win_cells: [],
  };
}

// E1-RF-11: copia exacta de los seis campos canónicos.
export function canonical(state: GameState): GameState {
  return {
    board: state.board.slice(),
    seq: state.seq,
    status: state.status,
    turn: state.turn,
    winner: state.winner,
    win_cells: state.win_cells.map((cell): CellPos => [cell[0], cell[1]]),
  };
}

// Serializador con claves en orden alfabético recursivo y sin espacios; JSON.stringify no escapa
// no-ASCII, equivalente a json.dumps(sort_keys=True, separators=(',',':'), ensure_ascii=False).
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((item) => stableStringify(item)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj)
    .filter((key) => obj[key] !== undefined)
    .sort();
  return '{' + keys.map((key) => JSON.stringify(key) + ':' + stableStringify(obj[key])).join(',') + '}';
}

export function canonicalJson(state: GameState): string {
  return stableStringify(canonical(state));
}

// E1-RF-11 / E1-RNF-01: SHA-256 hex (UTF-8) del estado canónico.
export function stateHash(state: GameState): string {
  return createHash('sha256').update(canonicalJson(state), 'utf8').digest('hex');
}
