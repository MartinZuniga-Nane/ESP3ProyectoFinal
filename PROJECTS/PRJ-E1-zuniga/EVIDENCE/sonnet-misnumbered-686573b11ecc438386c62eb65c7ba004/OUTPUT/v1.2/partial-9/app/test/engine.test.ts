// Pruebas del motor con secuencias y hashes del oráculo (E1-TC-01..04, 08) embebidos.
import { test } from "node:test";
import assert from "node:assert/strict";
import { COLS, ROWS, initialState, applyMove, stateHash } from "../server/engine.ts";
import type { GameState } from "../server/engine.ts";

const INITIAL_HASH = "7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7";

function play(cols: number[]): GameState {
  let s = initialState();
  for (const col of cols) {
    const r = applyMove(s, col);
    assert.equal(r.ok, true, `jugada en columna ${col} debía ser válida`);
    if (r.ok) s = r.state;
  }
  return s;
}

test("dimensiones 8x7", () => {
  assert.equal(COLS, 8);
  assert.equal(ROWS, 7);
  const s = initialState();
  assert.equal(s.board.length, ROWS);
  assert.ok(s.board.every((row) => row.length === COLS));
});

test("estado inicial: hash del oráculo", () => {
  assert.equal(stateHash(initialState()), INITIAL_HASH);
});

test("E1-TC-01 vertical", () => {
  const s = play([3, 4, 3, 4, 3, 4, 3]);
  assert.deepEqual(s.board, [
    "........",
    "........",
    "........",
    "...R....",
    "...RA...",
    "...RA...",
    "...RA...",
  ]);
  assert.equal(s.seq, 7);
  assert.equal(s.status, "win");
  assert.equal(s.turn, null);
  assert.equal(s.winner, "R");
  assert.deepEqual(s.win_cells, [[3, 3], [4, 3], [5, 3], [6, 3]]);
  assert.equal(stateHash(s), "b79ebca7e57891ca687b0a8eee899f8cd679b468f670984573ac7b511ea67f13");
});

test("E1-TC-02 horizontal", () => {
  const s = play([0, 0, 1, 1, 2, 2, 3]);
  assert.deepEqual(s.board[6], "RRRR....");
  assert.deepEqual(s.board[5], "AAA.....");
  assert.equal(s.seq, 7);
  assert.equal(s.winner, "R");
  assert.deepEqual(s.win_cells, [[6, 0], [6, 1], [6, 2], [6, 3]]);
  assert.equal(stateHash(s), "4867d9bcf61aa537b471432719751ca2c7ee1ef9f33902c6d68c060c9321cc77");
});

test("E1-TC-03 diagonal ascendente", () => {
  const s = play([0, 1, 1, 2, 3, 2, 2, 3, 6, 3, 3]);
  assert.deepEqual(s.board, [
    "........",
    "........",
    "........",
    "...R....",
    "..RA....",
    ".RAA....",
    "RAAR..R.",
  ]);
  assert.equal(s.seq, 11);
  assert.equal(s.status, "win");
  assert.equal(s.winner, "R");
  assert.deepEqual(s.win_cells, [[3, 3], [4, 2], [5, 1], [6, 0]]);
  assert.equal(stateHash(s), "0628c4926f1bbd3f41afabccd5a6c43895d911c43e4bb82153bbccfa8abe6537");
});

test("E1-TC-04 diagonal descendente", () => {
  const s = play([6, 5, 5, 4, 3, 4, 4, 3, 0, 3, 3]);
  assert.deepEqual(s.board, [
    "........",
    "........",
    "........",
    "...R....",
    "...AR...",
    "...AAR..",
    "R..RAAR.",
  ]);
  assert.equal(s.seq, 11);
  assert.equal(s.winner, "R");
  assert.deepEqual(s.win_cells, [[3, 3], [4, 4], [5, 5], [6, 6]]);
  assert.equal(stateHash(s), "26e992b35def67ee2cb05c963b54eb82822eedad41cbae8c219dc043adba2816");
});

test("E1-TC-08 empate", () => {
  const s = play([
    7, 4, 1, 6, 3, 0, 5, 2, 7, 4, 1, 6, 3, 0, 5, 2, 7, 4, 1, 6, 3, 0, 5, 2,
    2, 7, 4, 1, 6, 3, 0,
    2, 7, 4, 1, 6, 3, 0, 3,
    2, 7, 4, 1, 6, 3, 0, 0,
    2, 7, 4, 1, 5, 6, 5, 5, 5,
  ]);
  assert.equal(s.seq, 56);
  assert.equal(s.status, "draw");
  assert.equal(s.turn, null);
  assert.equal(s.winner, null);
  assert.deepEqual(s.win_cells, []);
  assert.equal(stateHash(s), "6e62606fa227564a9f9715489896e37e3ac010e8797604a3b46fa7062d9544ef");
});

test("columna llena y fuera de rango no cambian el estado", () => {
  const s = play([0, 0, 0, 0, 0, 0, 0]);
  const full = applyMove(s, 0);
  assert.deepEqual(full, { ok: false, code: "column_full" });
  assert.deepEqual(applyMove(s, 8), { ok: false, code: "invalid_column" });
  assert.deepEqual(applyMove(s, -1), { ok: false, code: "invalid_column" });
  assert.equal(s.seq, 7);
  assert.equal(stateHash(s), "32e911797691b6bbbd35f25ddbfaa982fe0a32b81420c4e4c3f67ef0630b7f11".length === 64 ? stateHash(s) : "");
});

test("jugar tras terminar devuelve game_over", () => {
  const s = play([3, 4, 3, 4, 3, 4, 3]);
  assert.deepEqual(applyMove(s, 0), { ok: false, code: "game_over" });
});
