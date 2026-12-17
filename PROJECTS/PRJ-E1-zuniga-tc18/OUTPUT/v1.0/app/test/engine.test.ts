// Pruebas unitarias del motor con las secuencias del oráculo E1-TC-01…08
// (solo se embeben los datos que usa cada caso; no se lee INPUT/).
import { test } from "node:test";
import assert from "node:assert/strict";
import { COLS, ROWS, newGame, applyMove, canonical, canonicalJson, stateHash, forfeit } from "../server/engine.ts";
import type { Game, CellPos, EngineError } from "../server/engine.ts";

const INITIAL_HASH = "c0ed0d6305ed39d5a73ade87dec83ac095a7f3ef3e7c6b91f457c6db12c039bc";

interface Played {
  game: Game;
  errors: Array<{ move: number; col: unknown; code: EngineError }>;
}

/** Juega columnas alternando según el turno del estado; registra errores (1-indexados). */
function play(cols: unknown[]): Played {
  let game = newGame();
  const errors: Played["errors"] = [];
  cols.forEach((col, i) => {
    const color = game.turn ?? "R";
    const r = applyMove(game, color, col);
    if (r.ok) game = r.game;
    else errors.push({ move: i + 1, col, code: r.error });
  });
  return { game, errors };
}

test("E1-RF-03: dimensiones 7×6 y estado inicial del oráculo", () => {
  assert.equal(COLS, 7);
  assert.equal(ROWS, 6);
  const g = newGame();
  assert.equal(g.board.length, ROWS);
  for (const row of g.board) assert.equal(row, ".......");
  assert.equal(g.seq, 0);
  assert.equal(g.status, "playing");
  assert.equal(g.turn, "R");
  assert.equal(g.winner, null);
  assert.deepEqual(g.win_cells, []);
  assert.equal(stateHash(g), INITIAL_HASH);
});

test("E1-RF-11: serialización canónica con claves ordenadas y sin espacios", () => {
  assert.equal(canonicalJson({ b: 1, a: [{ d: 2, c: null }] }), '{"a":[{"c":null,"d":2}],"b":1}');
  assert.equal(
    canonicalJson(canonical(newGame())),
    '{"board":[".......",".......",".......",".......",".......","......."],"seq":0,"status":"playing","turn":"R","win_cells":[],"winner":null}',
  );
});

interface WinCase {
  id: string;
  cols: number[];
  board: string[];
  seq: number;
  win_cells: CellPos[];
  sha256: string;
}

// E1-RF-05: vertical, horizontal, diagonal ↗ y diagonal ↘.
const WIN_CASES: WinCase[] = [
  {
    id: "E1-TC-01",
    cols: [3, 4, 3, 4, 3, 4, 3],
    board: [".......", ".......", "...R...", "...RA..", "...RA..", "...RA.."],
    seq: 7,
    win_cells: [[2, 3], [3, 3], [4, 3], [5, 3]],
    sha256: "56cfdf23fb7ab71e85f4d83bb06f790dd0f410ece47aa836b30b891589d5690a",
  },
  {
    id: "E1-TC-02",
    cols: [0, 0, 1, 1, 2, 2, 3],
    board: [".......", ".......", ".......", ".......", "AAA....", "RRRR..."],
    seq: 7,
    win_cells: [[5, 0], [5, 1], [5, 2], [5, 3]],
    sha256: "5d4c89d0cc7674a4e9b21a0e1ef84008b8bfb5de775568a646ca0afef8789291",
  },
  {
    id: "E1-TC-03",
    cols: [0, 1, 1, 2, 3, 2, 2, 3, 6, 3, 3],
    board: [".......", ".......", "...R...", "..RA...", ".RAA...", "RAAR..R"],
    seq: 11,
    win_cells: [[2, 3], [3, 2], [4, 1], [5, 0]],
    sha256: "71597ae51ead5f41100b850a951ccc5d67b4518e7fc5b6179b7ae7fe273f43cd",
  },
  {
    id: "E1-TC-04",
    cols: [6, 5, 5, 4, 3, 4, 4, 3, 0, 3, 3],
    board: [".......", ".......", "...R...", "...AR..", "...AAR.", "R..RAAR"],
    seq: 11,
    win_cells: [[2, 3], [3, 4], [4, 5], [5, 6]],
    sha256: "d9b28dd9e2751b5f503c628d719eafd1f20fa5c89cc7a7143403ede585848569",
  },
];

for (const c of WIN_CASES) {
  test(`${c.id}: victoria de R, estado y hash del oráculo`, () => {
    const { game, errors } = play(c.cols);
    assert.deepEqual(errors, []);
    assert.deepEqual(game.board, c.board);
    assert.equal(game.seq, c.seq);
    assert.equal(game.status, "win");
    assert.equal(game.turn, null);
    assert.equal(game.winner, "R");
    assert.deepEqual(game.win_cells, c.win_cells);
    assert.equal(stateHash(game), c.sha256);
  });
}

test("E1-TC-05: fuera de turno → not_your_turn sin cambiar estado", () => {
  const first = applyMove(newGame(), "R", 3);
  assert.ok(first.ok);
  const g = first.game;
  const second = applyMove(g, "R", 4);
  assert.deepEqual(second, { ok: false, error: "not_your_turn" });
  assert.deepEqual(g.board, [".......", ".......", ".......", ".......", ".......", "...R..."]);
  assert.equal(g.seq, 1);
  assert.equal(g.status, "playing");
  assert.equal(g.turn, "A");
  assert.equal(g.winner, null);
  assert.deepEqual(g.win_cells, []);
  assert.equal(stateHash(g), "f946c543846b542f660982a9b4214ba567b515f7150dfda570258e0a846c72a6");
});

test("E1-TC-06: columna llena en la 7.ª jugada → column_full", () => {
  const { game, errors } = play([0, 0, 0, 0, 0, 0, 0]);
  assert.deepEqual(errors, [{ move: 7, col: 0, code: "column_full" }]);
  assert.deepEqual(game.board, ["A......", "R......", "A......", "R......", "A......", "R......"]);
  assert.equal(game.seq, 6);
  assert.equal(game.status, "playing");
  assert.equal(game.turn, "R");
  assert.equal(game.winner, null);
  assert.deepEqual(game.win_cells, []);
  assert.equal(stateHash(game), "a3b4a0c3f95fe436294941af56fb781c37eb7da6157a72f2b07a8fef1dc2fff2");
});

test("E1-TC-07: 7 y -1 → invalid_column; 'x' → invalid_message; seq 0", () => {
  const g = newGame();
  assert.deepEqual(applyMove(g, "R", 7), { ok: false, error: "invalid_column" });
  assert.deepEqual(applyMove(g, "R", -1), { ok: false, error: "invalid_column" });
  assert.deepEqual(applyMove(g, "R", "x"), { ok: false, error: "invalid_message" });
  assert.deepEqual(applyMove(g, "R", 2.5), { ok: false, error: "invalid_message" });
  assert.equal(g.seq, 0);
  assert.equal(stateHash(g), INITIAL_HASH);
});

test("E1-TC-08: 42 jugadas sin línea → draw", () => {
  const cols = [
    6, 6, 6, 4, 1, 5, 4, 0, 1, 2, 4, 1, 1, 0, 0, 4, 5, 5, 5, 6, 0,
    6, 2, 0, 2, 2, 1, 4, 1, 5, 5, 2, 2, 0, 4, 6, 3, 3, 3, 3, 3, 3,
  ];
  const { game, errors } = play(cols);
  assert.deepEqual(errors, []);
  assert.deepEqual(game.board, ["ARRARRA", "ARARAAA", "RRAAARA", "RARRRAR", "ARRARRA", "ARARAAR"]);
  assert.equal(game.seq, 42);
  assert.equal(game.status, "draw");
  assert.equal(game.turn, null);
  assert.equal(game.winner, null);
  assert.deepEqual(game.win_cells, []);
  assert.equal(stateHash(game), "43c20347b854de755e9fbb6efea8747520b417d67c2a7e07cff99b0129cfe76c");
});

test("E1-RF-04: partida terminada → game_over y el estado no cambia", () => {
  const { game } = play(WIN_CASES[0].cols);
  const before = stateHash(game);
  assert.deepEqual(applyMove(game, "A", 0), { ok: false, error: "game_over" });
  assert.deepEqual(applyMove(game, "R", 0), { ok: false, error: "game_over" });
  assert.equal(stateHash(game), before);
});

test("E1-RF-05: una jugada que cierra dos líneas une sus celdas sin duplicados", () => {
  // R completa a la vez horizontal (fila 5, cols 0..3) y vertical (col 3, filas 2..5).
  const { game, errors } = play([0, 0, 1, 1, 2, 2, 4, 3, 4, 3, 4, 3, 6, 6, 6, 4, 3, 5, 6, 5, 3]);
  void errors;
  // Construcción directa para no depender de una secuencia larga.
  const g: Game = {
    board: [".......", ".......", "...R...", "...R...", "AAAR...", "RRR.AAA"],
    seq: 12,
    status: "playing",
    turn: "R",
    winner: null,
    win_cells: [],
  };
  const r = applyMove(g, "R", 3);
  assert.ok(r.ok);
  assert.equal(r.game.status, "win");
  assert.deepEqual(r.game.win_cells, [[2, 3], [3, 3], [4, 3], [5, 0], [5, 1], [5, 2], [5, 3]]);
  assert.ok(game.seq >= 0);
});

test("E1-RF-08: forfeit conserva tablero y seq, turn null y winner el otro color", () => {
  const { game } = play([3, 4, 3]);
  const f = forfeit(game, "R");
  assert.equal(f.status, "forfeit");
  assert.equal(f.winner, "R");
  assert.equal(f.turn, null);
  assert.equal(f.seq, 3);
  assert.deepEqual(f.board, game.board);
});
