// Motor de reglas puro y determinista (E1-RF-03, E1-RF-05, E1-RF-06, E1-RF-11, E1-RNF-01).
// Sin E/S y sin lectura del tiempo: misma secuencia => mismo estado y mismo hash.
import { createHash } from "node:crypto";

// E1-RF-03 (clarify D-02): dimensiones del tablero, usadas por servidor, cliente y pruebas.
export const COLS = 7;
export const ROWS = 6;
/** Fichas consecutivas necesarias para ganar (E1-RF-05). */
export const CONNECT = 4;

export const EMPTY = ".";

export type Color = "R" | "A";
export type Status = "playing" | "win" | "draw" | "forfeit";
export type CellPos = [number, number];

/** Estado canónico de la partida; board[0] es la fila SUPERIOR. */
export interface Game {
  board: string[];
  seq: number;
  status: Status;
  turn: Color | null;
  winner: Color | null;
  win_cells: CellPos[];
}

export type EngineError =
  | "invalid_message"
  | "game_over"
  | "not_your_turn"
  | "invalid_column"
  | "column_full";

export type MoveResult =
  | { ok: true; game: Game; row: number }
  | { ok: false; error: EngineError };

/** Color contrario. */
export function otherColor(c: Color): Color {
  return c === "R" ? "A" : "R";
}

/** Partida nueva: tablero vacío, seq 0, turno de R. */
export function newGame(): Game {
  const row = EMPTY.repeat(COLS);
  return {
    board: Array.from({ length: ROWS }, () => row),
    seq: 0,
    status: "playing",
    turn: "R",
    winner: null,
    win_cells: [],
  };
}

/** Fila libre más baja de la columna, o -1 si está llena. */
function dropRow(board: string[], col: number): number {
  for (let r = ROWS - 1; r >= 0; r--) {
    if (board[r][col] === EMPTY) return r;
  }
  return -1;
}

// E1-RF-05: unión de todas las líneas >= 4 que pasan por la última jugada,
// sin duplicados y ordenada por (fila, col).
function winningCells(board: string[], row: number, col: number, color: Color): CellPos[] {
  const dirs: Array<[number, number]> = [
    [0, 1], // horizontal
    [1, 0], // vertical
    [1, 1], // diagonal ↘
    [1, -1], // diagonal ↙ / ↗
  ];
  const at = (r: number, c: number): string | undefined =>
    r >= 0 && r < ROWS && c >= 0 && c < COLS ? board[r][c] : undefined;
  const found = new Map<number, CellPos>();
  for (const [dr, dc] of dirs) {
    const line: CellPos[] = [[row, col]];
    for (let k = 1; at(row - dr * k, col - dc * k) === color; k++) line.push([row - dr * k, col - dc * k]);
    for (let k = 1; at(row + dr * k, col + dc * k) === color; k++) line.push([row + dr * k, col + dc * k]);
    if (line.length >= CONNECT) {
      for (const cell of line) found.set(cell[0] * COLS + cell[1], cell);
    }
  }
  return [...found.values()].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
}

/**
 * Aplica una jugada. Nunca muta `g`; ante error devuelve el código y el estado no cambia.
 * Orden (product_contract): no entero -> invalid_message; terminada -> game_over;
 * fuera de turno -> not_your_turn; rango -> invalid_column; llena -> column_full (E1-RF-04).
 */
export function applyMove(g: Game, color: Color, col: unknown): MoveResult {
  if (typeof col !== "number" || !Number.isInteger(col)) return { ok: false, error: "invalid_message" };
  if (g.status !== "playing") return { ok: false, error: "game_over" };
  if (g.turn !== color) return { ok: false, error: "not_your_turn" };
  if (col < 0 || col >= COLS) return { ok: false, error: "invalid_column" };
  const row = dropRow(g.board, col);
  if (row < 0) return { ok: false, error: "column_full" };

  // E1-RF-03: la ficha cae a la fila libre más baja.
  const board = g.board.slice();
  const line = board[row];
  board[row] = line.slice(0, col) + color + line.slice(col + 1);
  const seq = g.seq + 1;

  const cells = winningCells(board, row, col, color);
  if (cells.length > 0) {
    // E1-RF-05: victoria.
    return { ok: true, row, game: { board, seq, status: "win", turn: null, winner: color, win_cells: cells } };
  }
  if (seq >= ROWS * COLS) {
    // E1-RF-06: tablero lleno sin línea => empate.
    return { ok: true, row, game: { board, seq, status: "draw", turn: null, winner: null, win_cells: [] } };
  }
  return {
    ok: true,
    row,
    game: { board, seq, status: "playing", turn: otherColor(color), winner: null, win_cells: [] },
  };
}

/** E1-RF-08: abandono; gana `winner`, turn null. No cambia tablero ni seq. */
export function forfeit(g: Game, winner: Color): Game {
  return { ...canonical(g), status: "forfeit", turn: null, winner, win_cells: [] };
}

/** Copia del estado canónico {board, seq, status, turn, winner, win_cells} (E1-RF-11). */
export function canonical(g: Game): Game {
  return {
    board: g.board.slice(),
    seq: g.seq,
    status: g.status,
    turn: g.turn,
    winner: g.winner,
    win_cells: g.win_cells.map((c): CellPos => [c[0], c[1]]),
  };
}

/**
 * JSON con claves en orden alfabético recursivo y sin espacios; equivale a
 * json.dumps(sort_keys=True, separators=(",",":"), ensure_ascii=False).
 */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v);
  if (Array.isArray(v)) return "[" + v.map((x) => canonicalJson(x)).join(",") + "]";
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o)
    .filter((k) => o[k] !== undefined)
    .sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(o[k])).join(",") + "}";
}

/** SHA-256 hex del estado canónico (E1-RF-11, E1-RNF-01). */
export function stateHash(g: Game): string {
  return createHash("sha256").update(canonicalJson(canonical(g)), "utf8").digest("hex");
}
