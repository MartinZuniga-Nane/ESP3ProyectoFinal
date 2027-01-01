"""La misma fábrica para cualquier juego: lo que cambia llega en la orden y FACTORY no se toca."""
import json
import re
from types import SimpleNamespace

import pytest
import yaml

from evals.factory import gato
from evals.factory.tiny_product import running
from FACTORY.harness import bench_ws, game
from FACTORY.harness.context import build
from FACTORY.harness.harness import Harness
from FACTORY.harness.intake import admit
from FACTORY.harness.storage import ROOT, canonical, read, write
from oracles import cuatro_en_linea, reversi

ORDERS = [ROOT / "PROJECTS" / name for name in ("PRJ-E1-zuniga-f2", "PRJ-E4-zuniga")]
INPUTS = ORDERS + sorted(p for order in ORDERS for p in order.glob("TRACE/inputs-*"))  # la orden vigente y la sellada en cada corrida
RULES = {"E1": cuatro_en_linea, "E4": reversi, "E7": gato}
GRAPH = yaml.safe_load((ROOT / "FACTORY/orchestrator/graph.yaml").read_text())


@pytest.fixture
def unknown(root):
    """Proyecto de un juego que la fábrica nunca vio."""
    project = root / "PROJECTS/gato"
    gato.write_order(project, read(ORDERS[0] / "MANIFESTS/work_order.json"))
    return project


def test_every_game_gets_the_same_instructions(unknown):
    """Rol, reglas, herramientas y skills de cada fase son idénticos; solo cambian los datos de la orden."""
    seen = {}
    for project in (*ORDERS, unknown):
        order = read(project / "MANIFESTS/work_order.json")
        for phase, node in GRAPH["phases"].items():
            text = canonical(Harness(project, ROOT).role(node, SimpleNamespace(order=order)))
            assert seen.setdefault(phase, text) == text, phase


def test_the_factory_names_no_game():
    names = re.compile(r"\breversi\b|cuatro en l[ií]nea|\bgato\b|\bE\d+-(AC|RF|RNF|TC)-|oracles", re.I)
    files = [p for p in (ROOT / "FACTORY").rglob("*") if p.suffix in {".py", ".yaml", ".md"}]
    assert len(files) > 40 and not [p.name for p in files if names.search(p.read_text())]


def test_an_unknown_game_is_admitted_with_only_its_project_folder(unknown, root):
    assert admit(unknown, root)["status"] == "pass"


def test_agents_receive_the_contract_and_the_oracle_of_the_order(unknown):
    result = admit(unknown, ROOT)
    state = SimpleNamespace(order=result["order"], seal=result["seal"], outputs={}, artifacts={}, phase="qa", revisits={})
    role = Harness(unknown, ROOT).role(GRAPH["phases"]["qa"], state)
    _, prompt = build(unknown, state, role, {"prefix": 12000, "data": 96000}, [], game.load(unknown).files)
    data = json.loads(prompt.split("\n", 1)[1])["data"]
    assert set(data) == {"contract", "oracle"} and "3 × 3" in data["contract"] and "E7-TC-01" in data["oracle"]


@pytest.mark.parametrize("bug, caught", [("", set()), ("turno", {"05"}), ("codigo", {"06", "07"}), ("limite", {"15"}), ("admin", {"16"})])
def test_the_bench_judges_an_unknown_game(tmp_path, bug, caught):
    only = None if not bug else [f"E7-TC-{n}" for n in ("01", "05", "06", "07", "15", "16")]
    with running(gato.GAME, gato, tmp_path / "moves.jsonl", bug) as port:
        result = bench_ws.run(gato.GAME, port, gato.oracle(), tmp_path / "moves.jsonl", only)
    failed = {c["id"][-2:] for c in result["cases"] if not c["passed"]}
    assert caught <= failed and (bug or not failed), result["cases"]
    assert bug or ({c["id"] for c in result["cases"]} == game.cases("E7") and len(result["frames"]) == 6)


@pytest.mark.parametrize("damage, field", [
    (lambda p: (p / "INPUT/game.yaml").unlink(), "INPUT/game.yaml"),
    (lambda p: write(p / "INPUT/game.yaml", json.dumps({**gato.CARD, "colors": ["X"]})), "INPUT/game.yaml"),
    (lambda p: write(p / "INPUT/game.yaml", json.dumps({**gato.CARD, "id": "E8"})), "acceptance"),
    (lambda p: (p / gato.CARD["contract"]).unlink(), gato.CARD["contract"]),
    (lambda p: write(p / gato.CARD["oracle"], {**gato.oracle(), "E7-TC-03": gato.oracle()["E7-TC-04"] | {"sha256": "0" * 64}}), gato.CARD["oracle"]),
    (lambda p: write(p / gato.CARD["oracle"], {k: v for k, v in gato.oracle().items() if k != "E7-TC-08"}), gato.CARD["oracle"]),
])
def test_an_incomplete_game_is_asked_not_guessed(unknown, root, damage, field):
    damage(unknown)
    result = admit(unknown, root)
    assert result["status"] == "needs_user_input" and field in {q["campo"] for q in result["questions"]}


@pytest.mark.parametrize("project", INPUTS, ids=lambda p: p.name)
def test_the_oracle_of_each_order_is_what_its_rules_compute(project):
    card = game.load(project)
    rules, oracle = RULES[card.id], read(project / card["oracle"])
    for name in [k for k in oracle if "-TC-" in k]:
        board = oracle[name]["estado_final"]["board"]
        size = (len(board[0]), len(board)) if card.id == "E1" else ()  # 7×6 en v1.0 y 8×7 en v1.1
        row, state, codes = oracle[name], rules.initial(*size), []
        for played in card.moves(row):
            state, code = rules.move(state, played)
            codes += [code] if code else []
        if name[-2:] != "05":  # fuera de turno: lo decide el servidor, no las reglas
            assert card.hash(state) == row["sha256"] and codes == game.codes(row), name


def test_reversi_rules_match_the_published_position_counts():
    def perft(state, depth):
        if not depth or state["status"] != "playing":
            return 1
        return sum(perft(reversi.move(state, cell)[0], depth - 1) for cell in state["legal_moves"])

    assert [perft(reversi.initial(), d) for d in range(1, 6)] == [4, 12, 56, 244, 1396]
