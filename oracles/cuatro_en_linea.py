"""Reglas de Cuatro en Línea, puras y parametrizadas por dimensiones. Las usa quien escribe la orden, no la fábrica.

Sirven para dos cosas: comprobar que se entiende el oráculo docente (reproduce sus hashes en
7×6) y derivar el oráculo de una perturbación (8×7) cuando el docente no lo entrega. La derivación
solo es válida si la reproducción del oráculo original es exacta.
"""
import hashlib
import json

DIRECTIONS = ((0, 1), (1, 0), (1, 1), (1, -1))


def initial(cols: int = 7, rows: int = 6) -> dict:
    return {"board": ["." * cols for _ in range(rows)], "seq": 0, "status": "playing", "turn": "R",
            "winner": None, "win_cells": []}


def state_hash(state: dict) -> str:
    canon = {k: state[k] for k in ("board", "seq", "status", "turn", "winner", "win_cells")}
    text = json.dumps(canon, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def move(state: dict, col: object, color: str | None = None) -> tuple[dict, str | None]:
    """Devuelve (estado, código de error). Un error nunca cambia el estado."""
    rows, cols = len(state["board"]), len(state["board"][0])
    if state["status"] != "playing":
        return state, "game_over"
    if color is not None and color != state["turn"]:
        return state, "not_your_turn"
    if type(col) is not int:
        return state, "invalid_message"
    if not 0 <= col < cols:
        return state, "invalid_column"
    free = [r for r in range(rows) if state["board"][r][col] == "."]
    if not free:
        return state, "column_full"
    row, me = max(free), state["turn"]
    board = [list(r) for r in state["board"]]
    board[row][col] = me
    cells = set()
    for dr, dc in DIRECTIONS:
        line = [(row, col)]
        for sign in (1, -1):
            r, c = row + dr * sign, col + dc * sign
            while 0 <= r < rows and 0 <= c < cols and board[r][c] == me:
                line.append((r, c))
                r, c = r + dr * sign, c + dc * sign
        if len(line) >= 4:
            cells.update(line)
    seq = state["seq"] + 1
    full = all(ch != "." for ch in board[0])
    status = "win" if cells else "draw" if full else "playing"
    return {"board": ["".join(r) for r in board], "seq": seq, "status": status,
            "turn": None if status != "playing" else ("A" if me == "R" else "R"),
            "winner": me if cells else None, "win_cells": [list(c) for c in sorted(cells)]}, None


def play(cols_seq: list, cols: int = 7, rows: int = 6) -> dict:
    state, errors = initial(cols, rows), []
    for i, col in enumerate(cols_seq, 1):
        state, code = move(state, col)
        if code:
            errors.append({"jugada": i, "col": col, "code": code})
    return {"input_cols": cols_seq, "errores": errors, "estado_final": state, "sha256": state_hash(state)}


def draw_sequence(cols: int, rows: int, seed: int = 7) -> list[int]:
    """Busca en profundidad, con orden pseudoaleatorio fijo, una partida completa sin cuatro en línea."""
    order = list(range(cols))
    state0 = initial(cols, rows)

    def search(state: dict, path: list[int], budget: list[int]) -> list[int] | None:
        if state["status"] == "draw":
            return path
        budget[0] -= 1
        if budget[0] < 0:
            return None
        n = len(path)
        for k in range(cols):
            col = order[(k * 3 + n * 5 + seed) % cols]
            nxt, code = move(state, col)
            if code or nxt["status"] == "win":
                continue
            found = search(nxt, path + [col], budget)
            if found:
                return found
        return None

    for attempt in range(64):
        result = search(state0, [], [200_000])
        if result:
            return result
        seed += 1
    raise ValueError("sin secuencia de empate")


def derive_oracle(oracle: dict, cols: int, rows: int) -> dict:
    """Recalcula cada caso de secuencia con nuevas dimensiones; los casos de turno y rango se reescriben."""
    out = {"_derivado_de": "e1_esperado.json", "_dimensiones": {"cols": cols, "rows": rows},
           "estado_inicial": {"estado": initial(cols, rows), "sha256": state_hash(initial(cols, rows))}}
    for case, row in oracle.items():
        if "input_cols" in row:
            out[case] = play(row["input_cols"], cols, rows)
    out["E1-TC-06"] = play([0] * (rows + 1), cols, rows)  # la (filas+1).ª jugada da column_full
    out["E1-TC-06"]["estado_final"] = play([0] * rows, cols, rows)["estado_final"]
    out["E1-TC-06"]["sha256"] = state_hash(out["E1-TC-06"]["estado_final"])
    if out["E1-TC-08"]["estado_final"]["status"] != "draw":  # sin empate el caso dejaría de cubrir E1-RF-06
        out["E1-TC-08"] = play(draw_sequence(cols, rows), cols, rows)
    s, _ = move(initial(cols, rows), 3)
    out["E1-TC-05"] = {"input": "R:3 ; R:4", "respuesta_2": {"ok": False, "code": "not_your_turn"},
                       "estado_final": s, "sha256": state_hash(s)}
    s = initial(cols, rows)
    out["E1-TC-07"] = {"input": f"R:{cols} ; R:-1 ; R:'x'", "respuestas": [
        {"ok": False, "code": "invalid_column"}, {"ok": False, "code": "invalid_column"},
        {"ok": False, "code": "invalid_message"}], "estado_final": s, "sha256": state_hash(s)}
    return out
