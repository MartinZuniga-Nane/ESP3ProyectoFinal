// Motor de reglas puro y determinista (E1-RNF-01). Sin E/S, sin reloj.
import { createHash } from "node:crypto";

// E1-RF-03: dimensiones únicas, usadas por servidor, cliente y pruebas.
export const COLS = 8;
export const ROWS = 7;
export const WIN_LENGTH = 4;

export type Color = "R" | "A";
export type Status = "playing" | "win" | "draw" | "forfeit";
export type Cell = [number, number];

// Estado canónico (E1-RF-11). board[0] es la fila superior.
export interface GameState {
  board: string[];
  seq: number;
  status: Status;
  turn: Color | null;
  winner: Color | null;
  win_cells: Cell[];
}

export type MoveResult =
  | { ok: true; state: GameState; row: number; color: Color }
  | { ok: false; code: "game_over" | "invalid_column" | "column_full" };

export function otherColor(c: Color): Color {
  return c === "R" ? "A" : "R";
}

export function initialState(): GameState {
  const row = ".".repeat(COLS);
  return {
    board: Array.from({ length: ROWS }, () => row),
    seq: 0,
    status: "playing",
    turn: "R",
    winner: null,
    win_cells: [],
  };
}

function cellAt(board: string[], r: number, c: number): string {
  if (r < 0 || r >= ROWS || c < 0 || c >= COLS) return "";
  return board[r].charAt(c);
}

// E1-RF-05: todas las celdas de toda línea >= 4 que pasa por (r,c), ordenadas y sin duplicados.
export function findWinCells(board: string[], r: number, c: number): Cell[] {
  const color = cellAt(board, r, c);
  if (color !== "R" && color !== "A") return [];
  const dirs: Cell[] = [
    [0, 1],
    [1, 0],
    [1, 1],
    [1, -1],
  ];
  const found = new Map<string, Cell>();
  for (const [dr, dc] of dirs) {
    const line: Cell[] = [[r, c]];
    for (let k = 1; cellAt(board, r + dr * k, c + dc * k) === color; k++) {
      line.push([r + dr * k, c + dc * k]);
    }
    for (let k = 1; cellAt(board, r - dr * k, c - dc * k) === color; k++) {
      line.push([r - dr * k, c - dc * k]);
    }
    if (line.length >= WIN_LENGTH) {
      for (const cell of line) found.set(`${cell[0]},${cell[1]}`, cell);
    }
  }
  return [...found.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

// E1-RF-03/04/05/06: aplica la jugada del color en turno. El orden de turno/espectador lo valida el protocolo.
export function applyMove(state: GameState, col: number): MoveResult {
  if (state.status !== "playing" || state.turn === null) {
    return { ok: false, code: "game_over" };
  }
  if (!Number.isInteger(col) || col < 0 || col >= COLS) {
    return { ok: false, code: "invalid_column" };
  }
  let row = -1;
  for (let r = ROWS - 1; r >= 0; r--) {
    if (cellAt(state.board, r, col) === ".") {
      row = r;
      break;
    }
  }
  if (row < 0) return { ok: false, code: "column_full" };

  const color = state.turn;
  const board = state.board.slice();
  const line = board[row];
  board[row] = line.slice(0, col) + color + line.slice(col + 1);
  const seq = state.seq + 1;

  const winCells = findWinCells(board, row, col);
  let next: GameState;
  if (winCells.length > 0) {
    next = { board, seq, status: "win", turn: null, winner: color, win_cells: winCells };
  } else if (seq >= ROWS * COLS) {
    // E1-RF-06: tablero lleno sin línea.
    next = { board, seq, status: "draw", turn: null, winner: null, win_cells: [] };
  } else {
    next = { board, seq, status: "playing", turn: otherColor(color), winner: null, win_cells: [] };
  }
  return { ok: true, state: next, row, color };
}

// Abandono (E1-RF-08): gana el otro color.
export function forfeitState(state: GameState, loser: Color): GameState {
  return {
    board: state.board.slice(),
    seq: state.seq,
    status: "forfeit",
    turn: null,
    winner: otherColor(loser),
    win_cells: [],
  };
}

// E1-RF-11: objeto canónico con claves en orden alfabético.
export function canonical(state: GameState): GameState {
  return {
    board: state.board.slice(),
    seq: state.seq,
    status: state.status,
    turn: state.turn,
    winner: state.winner,
    win_cells: state.win_cells.map((c): Cell => [c[0], c[1]]),
  };
}

// Equivale a json.dumps(sort_keys=True, separators=(",",":"), ensure_ascii=False).
export function canonicalJson(state: GameState): string {
  return JSON.stringify(canonical(state));
}

export function stateHash(state: GameState): string {
  return createHash("sha256").update(canonicalJson(state), "utf8").digest("hex");
}
