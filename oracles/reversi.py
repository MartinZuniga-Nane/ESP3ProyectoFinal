"""Reglas de Reversi 8×8, puras. Las usa quien escribe la orden, no la fábrica.

Calculan el oráculo contra el que se juzga al producto; ningún agente ni el arnés las recibe.
"""
import hashlib
import json

SIZE = 8
FIRST, SECOND = "N", "B"
DIRECTIONS = tuple((dr, dc) for dr in (-1, 0, 1) for dc in (-1, 0, 1) if (dr, dc) != (0, 0))
CANON = ("board", "legal_moves", "passed", "scores", "seq", "status", "turn", "winner")


def rival(color: str) -> str:
    return SECOND if color == FIRST else FIRST


def flips(board: list[str], row: int, col: int, color: str) -> list[tuple[int, int]]:
    """Fichas rivales encerradas al jugar en (row, col); vacío si la jugada no es legal."""
    if board[row][col] != ".":
        return []
    found = []
    for dr, dc in DIRECTIONS:
        line, r, c = [], row + dr, col + dc
        while 0 <= r < SIZE and 0 <= c < SIZE and board[r][c] == rival(color):
            line.append((r, c))
            r, c = r + dr, c + dc
        if line and 0 <= r < SIZE and 0 <= c < SIZE and board[r][c] == color:
            found += line
    return found


def legal(board: list[str], color: str) -> list[list[int]]:
    return [[r, c] for r in range(SIZE) for c in range(SIZE) if flips(board, r, c, color)]


def scores(board: list[str]) -> dict:
    text = "".join(board)
    return {SECOND: text.count(SECOND), FIRST: text.count(FIRST)}


def initial() -> dict:
    board = ["." * SIZE for _ in range(SIZE)]
    board[3], board[4] = "...BN...", "...NB..."
    return {"board": board, "legal_moves": legal(board, FIRST), "passed": None, "scores": scores(board),
            "seq": 0, "status": "playing", "turn": FIRST, "winner": None}


def state_hash(state: dict) -> str:
    text = json.dumps({k: state[k] for k in CANON}, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(text.encode("utf-8")).hexdigest()


def move(state: dict, cell: object, color: str | None = None) -> tuple[dict, str | None]:
    """Devuelve (estado, código de error). Un error nunca cambia el estado."""
    if state["status"] != "playing":
        return state, "game_over"
    if color is not None and color != state["turn"]:
        return state, "not_your_turn"
    if not isinstance(cell, (list, tuple)) or len(cell) != 2 or any(type(v) is not int for v in cell):
        return state, "invalid_message"
    row, col = cell
    if not (0 <= row < SIZE and 0 <= col < SIZE):
        return state, "invalid_cell"
    if state["board"][row][col] != ".":
        return state, "cell_occupied"
    me = state["turn"]
    turned = flips(state["board"], row, col, me)
    if not turned:
        return state, "illegal_move"
    board = [list(r) for r in state["board"]]
    for r, c in [(row, col), *turned]:
        board[r][c] = me
    rows = ["".join(r) for r in board]
    turn, passed = rival(me), None
    moves = legal(rows, turn)
    if not moves:  # el rival no puede jugar: repite quien movió, o la partida termina
        moves = legal(rows, me)
        turn, passed = (me, rival(me)) if moves else (None, None)
    count = scores(rows)
    over = turn is None
    tie = count[FIRST] == count[SECOND]
    return {"board": rows, "legal_moves": moves, "passed": passed, "scores": count, "seq": state["seq"] + 1,
            "status": "playing" if not over else "draw" if tie else "win", "turn": turn,
            "winner": None if not over or tie else max(count, key=count.get)}, None


def play(cells: list) -> dict:
    """Juega la secuencia desde el inicio; `turnos` dice qué color movió en cada jugada (hay pases)."""
    state, errors, turns = initial(), [], ""
    for i, cell in enumerate(cells, 1):
        mover = state["turn"]
        state, code = move(state, cell)
        if code:
            errors.append({"jugada": i, "cell": cell, "code": code})
        else:
            turns += mover
    return {"input_moves": [list(c) for c in cells], "turnos": turns, "errores": errors, "estado_final": state,
            "sha256": state_hash(state)}
