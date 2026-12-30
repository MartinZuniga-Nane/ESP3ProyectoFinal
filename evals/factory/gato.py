"""Gato (tres en raya): un juego que la fábrica no conoce, escrito solo para probar que no hace falta conocerlo."""
import json

from FACTORY.harness.game import Game

COLORS = ("X", "O")
LINES = [[(r, c) for c in range(3)] for r in range(3)] + [[(r, c) for r in range(3)] for c in range(3)] + [
    [(i, i) for i in range(3)], [(i, 2 - i) for i in range(3)]]
CARD = {"id": "E7", "title": "Gato", "brief": "INPUT/raw/enunciado.md", "contract": "INPUT/raw/contrato.md",
        "oracle": "INPUT/raw/esperado.json", "colors": list(COLORS), "canonical": ["board", "seq", "status", "turn", "winner"],
        "moves": "jugadas", "message": ["fila", "columna"], "click": "casilla-{0}-{1}", "finished": "E7-TC-01",
        "e2e": {"case": "E7-TC-01", "start": {}, "final": {}}, "titles": {}, "factory_cases": ["E7-TC-16", "E7-TC-17"]}
GAME = Game(CARD)


def initial() -> dict:
    return {"board": ["..."] * 3, "seq": 0, "status": "playing", "turn": "X", "winner": None}


def move(state: dict, cell: list) -> tuple[dict, str | None]:
    row, col = cell
    if type(row) is not int or type(col) is not int:
        return state, "invalid_message"
    if not (0 <= row < 3 and 0 <= col < 3):
        return state, "fuera_del_tablero"
    if state["board"][row][col] != ".":
        return state, "casilla_usada"
    me, board = state["turn"], [list(r) for r in state["board"]]
    board[row][col] = me
    won = any(all(board[r][c] == me for r, c in line) for line in LINES)
    full = not any("." in r for r in board)
    over = won or full
    return {"board": ["".join(r) for r in board], "seq": state["seq"] + 1, "winner": me if won else None,
            "status": "win" if won else "draw" if full else "playing",
            "turn": None if over else COLORS[me == "X"]}, None


def case(moves: str, *errors: str) -> dict:
    """«00 10 …»: fila y columna de cada jugada; las últimas son las que el servidor debe rechazar."""
    cells, state = [[int(m[0]), int(m[1])] for m in moves.split()], initial()
    for cell in cells[:len(cells) - len(errors)]:
        state, _ = move(state, cell)
    return {"jugadas": cells, "respuestas": [{"code": e} for e in errors], "estado_final": state, "sha256": GAME.hash(state)}


def oracle() -> dict:
    rows = {"01": case("00 10 01 11 02"), "02": case("00 01 10 11 22 21"), "03": case("00 01 11 02 22"),
            "04": case("02 00 11 01 20"), "05": case("00 01", "not_your_turn"), "06": case("00 00", "casilla_usada"),
            "07": case("30", "fuera_del_tablero"), "08": case("00 01 02 11 10 12 21 20 22")}
    return {"estado_inicial": {"estado": initial(), "sha256": GAME.hash(initial())}} | {f"E7-TC-{n}": r for n, r in rows.items()}


def write_order(project, order: dict) -> None:
    """La carpeta de proyecto completa, a partir de la orden de otro juego. Nada se escribe en FACTORY."""
    raw = project / "INPUT/raw"
    raw.mkdir(parents=True)
    (project / "MANIFESTS").mkdir()
    (project / "INPUT/game.yaml").write_text(json.dumps(CARD))  # JSON es YAML válido
    (raw / "enunciado.md").write_text("# Gato\n\nQuien vuelve dentro de 60 s recupera el estado.\n")
    (raw / "contrato.md").write_text("# Contrato\n\nTablero de 3 × 3.\n")
    (raw / "esperado.json").write_text(json.dumps(oracle()))
    text = json.dumps(order, ensure_ascii=False).replace("E1-", "E7-")
    order = json.loads(text)
    order["budget"]["run"]["cost_usd"] = 25
    order["scope"]["include"] = [CARD["brief"], CARD["contract"], CARD["oracle"]]
    (project / "MANIFESTS/work_order.json").write_text(json.dumps(order, ensure_ascii=False))
