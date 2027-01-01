// Motor de reglas puro de Cuatro en Línea (Ex-RF-03, E1-RF-05, E1-RF-06, E1-RF-11).
// Sin E/S, sin tiempo y sin azar: misma secuencia => mismo estado y mismo hash (E1-RNF-01).
import { createHash } from 'node:crypto';

// E1-RF-03: dimensiones del tablero (única fuente para servidor, cliente y tests).
export const COLS = 8;
export const ROWS = 7;
export const WIN_LEN = 4;

export type Color = 'R' | 'A';
export type Status = 'playing' | 'win' | 'draw' | 'forfeit';
export type CellPos = [number, number];

export interface GameState {
  board: string[]; // board[0] es la fila superior; '.' vacío, 'R', 'A'
  seq: number;
  status: Status;
  turn: Color | null;
  winner: Color | null;
  win_cells: CellPos[];
}

export type MoveErrorCode =
  | 'game_over'
  | 'not_your_turn'
  | 'invalid_message'
  | 'invalid_column'
  | 'column_full';

export type MoveResult =
  | { ok: true; state: GameState; row: number }
  | { ok: false; code: MoveErrorCode };

export function otherColor(color: Color): Color {
  return color === 'R' ? 'A' : 'R';
}

export function initialState(): GameState {
  return {
    board: Array.from({ length: ROWS }, () => '.'.repeat(COLS)),
    seq: 0,
    status: 'playing',
    turn: 'R',
    winner: null,
    win_cells: [],
  };
}

function cellAt(board: string[], r: number, c: number): string {
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return '';
  return board[r]![c]!;
}

// E1-RF-05: todas las celdas de todas las líneas >= 4 que pasan por (r, c),
// ordenadas por (fila, col) y sin repetir.
function winningCells(board: string[], r: number, c: number, color: Color): CellPos[] {
  const directions: CellPos[] = [
    [0, 1], // horizontal
    [1, 0], // vertical
    [1, 1], // diagonal ↘
    [1, -1], // diagonal ↗
  ];
  const found = new Map<string, CellPos>();
  for (const [dr, dc] of directions) {
    const line: CellPos[] = [[r, c]];
    for (let k = 1; cellAt(board, r + dr * k, c + dc * k) === color; k++) {
      line.push([r + dr * k, c + dc * k]);
    }
    for (let k = 1; cellAt(board, r - dr * k, c - dc * k) === color; k++) {
      line.push([r - dr * k, c - dc * k]);
    }
    if (line.length >= WIN_LEN) {
      for (const cell of line) found.set(cell[0] + ',' + cell[1], cell);
    }
  }
  return Array.from(found.values()).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// E1-RF-03/04/05/06: aplica una jugada sin mutar el estado recibido.
// Orden: partida terminada, turno, col no entera, fuera de rango, columna llena.
export function applyMove(state: GameState, color: Color, col: unknown): MoveResult {
  if (state.status !== 'playing') return { ok: false, code: 'game_over' };
  if (state.turn !== color) return { ok: false, code: 'not_your_turn' };
  if (typeof col !== 'number' || !Number.isInteger(col)) {
    return { ok: false, code: 'invalid_message' };
  }
  if (col < 0 || col >= COLS) return { ok: false, code: 'invalid_column' };

  let row = -1;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (state.board[r]![col] === '.') {
      row = r;
      break;
    }
  }
  if (row < 0) return { ok: false, code: 'column_full' };

  const board = state.board.map((line, i) =>
    i === row ? line.slice(0, col) + color + line.slice(col + 1) : line,
  );
  const seq = state.seq + 1;
  const cells = winningCells(board, row, col, color);

  if (cells.length > 0) {
    return {
      ok: true,
      row,
      state: { board, seq, status: 'win', turn: null, winner: color, win_cells: cells },
    };
  }
  if (seq === ROWS * COLS) {
    return {
      ok: true,
      row,
      state: { board, seq, status: 'draw', turn: null, winner: null, win_cells: [] },
    };
  }
  return {
    ok: true,
    row,
    state: { board, seq, status: 'playing', turn: otherColor(color), winner: null, win_cells: [] },
  };
}

// E1-RF-11: JSON con claves en orden alfabético a todos los niveles, sin espacios
// y sin escapar Unicode (equivale a json.dumps(sort_keys=True, separators=(',',':'), ensure_ascii=False)).
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return '[' + value.map((v) => canonicalJson(v)).join(',') + ']';
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(obj[k])).join(',') + '}';
}

// Objeto canónico: exactamente las seis claves del contrato.
export function canonicalState(state: GameState): GameState {
  return {
    board: state.board,
    seq: state.seq,
    status: state.status,
    turn: state.turn,
    winner: state.winner,
    win_cells: state.win_cells,
  };
}

export function stateHash(state: GameState): string {
  return createHash('sha256').update(canonicalJson(canonicalState(state)), 'utf8').digest('hex');
}
