"""Calcula el oráculo de E4 (Reversi) con el motor de referencia. Lo corre una persona, fuera de toda corrida.

Uso: uv run python oracles/reversi_oracle.py PROJECTS/PRJ-E4-zuniga/INPUT/raw/e4_esperado.json
"""
import json
import sys
from pathlib import Path

from reversi import DIRECTIONS, SIZE, flips, initial, legal, move, play, state_hash

OPENING = "f5 d6 c3 d3 c4"
WIPEOUT = "e6 f4 e3 f6 g5 d6 e7 f5 c5"
GAMES = json.loads(Path(__file__).with_name("reversi_games.json").read_text())


def cells(text: str) -> list[list[int]]:
    """Notación usual (columna a–h, fila 1–8 desde arriba) → [fila, columna]."""
    return [[int(sq[1]) - 1, "abcdefgh".index(sq[0])] for sq in text.split()]


def perft(state: dict, depth: int) -> int:
    if not depth or state["status"] != "playing":
        return 1
    return sum(perft(move(state, cell)[0], depth - 1) for cell in state["legal_moves"])


def directions(moves: list) -> list[int]:
    """En cuántas direcciones captura cada jugada."""
    state, found = initial(), []
    for r, c in moves:
        turned = set(flips(state["board"], r, c, state["turn"]))
        found.append(sum((r + dr, c + dc) in turned for dr, dc in DIRECTIONS))
        state, _ = move(state, [r, c])
    return found


def rejected(moves: list, before: int) -> dict:
    state = initial()
    for cell in moves[:before]:
        state, _ = move(state, cell)
    answers = [{"ok": False, "code": move(state, cell, "N")[1]} for cell in moves[before:]]
    return {"input_moves": moves, "respuestas": answers, "estado_final": state, "sha256": state_hash(state)}


def oracle() -> dict:
    # Conteos de posiciones publicados para Reversi: si el motor falla en una regla, no coinciden.
    assert [perft(initial(), d) for d in range(1, 6)] == [4, 12, 56, 244, 1396]
    out = {"_calculado_por": "oracles/reversi.py", "estado_inicial": {"estado": initial(), "sha256": state_hash(initial())},
           "E4-TC-01": play(cells(OPENING)), "E4-TC-02": play(cells(GAMES["multiple"])), "E4-TC-03": play(cells(WIPEOUT)),
           "E4-TC-04": play(cells(GAMES["pase"])), "E4-TC-05": rejected([[5, 4], [2, 3]], 1),
           "E4-TC-06": rejected([[3, 3], [0, 0]], 0), "E4-TC-07": rejected([[SIZE, 0], [0, -1], ["x", 0]], 0),
           "E4-TC-08": play(cells(GAMES["empate"]))}
    state = initial()
    for i, cell in enumerate(out["E4-TC-04"]["input_moves"], 1):
        state, _ = move(state, cell)
        if state["passed"]:
            out["E4-TC-04"].setdefault("hitos", {})[str(i)] = state_hash(state)
    assert all(not row.get("errores") for row in out.values() if isinstance(row, dict))
    assert max(directions(out["E4-TC-02"]["input_moves"])) >= 4 and out["E4-TC-04"]["hitos"]
    assert out["E4-TC-04"]["estado_final"]["winner"] == "B" and out["E4-TC-08"]["estado_final"]["status"] == "draw"
    assert not legal(out["E4-TC-03"]["estado_final"]["board"], "N")
    return out


if __name__ == "__main__":
    rows = [f"  {json.dumps(k)}: {json.dumps(v, ensure_ascii=False)}" for k, v in oracle().items()]  # una línea por caso
    Path(sys.argv[1]).write_text("{\n" + ",\n".join(rows) + "\n}\n")
