import json

from FACTORY.harness.storage import ROOT
from oracles.cuatro_en_linea import derive_oracle, initial, move, play, state_hash

# Oráculo docente 7×6, congelado por la corrida oficial v1.0: INPUT vivo ya lleva la perturbación 8×7.
ORACLE = json.loads((ROOT / "PROJECTS/PRJ-E1-zuniga/TRACE/inputs-3cc33c1478fd4320b5b01a2ae501e530"
                     / "INPUT/raw/e1_esperado.json").read_text())


def test_reference_engine_reproduces_every_oracle_hash():
    assert state_hash(initial()) == ORACLE["estado_inicial"]["sha256"]
    for case, row in ORACLE.items():
        if "input_cols" in row:
            got = play(row["input_cols"])
            assert got["estado_final"] == row["estado_final"] and got["sha256"] == row["sha256"], case
            assert [e["code"] for e in got["errores"]] == [e["code"] for e in row["errores"]], case
    s, err = move(initial(), 3)
    assert move(s, 4, "R")[1] == "not_your_turn" and state_hash(s) == ORACLE["E1-TC-05"]["sha256"]
    assert [move(initial(), c)[1] for c in (7, -1, "x")] == ["invalid_column", "invalid_column", "invalid_message"]


def test_perturbed_oracle_changes_every_board_hash():
    derived = derive_oracle(ORACLE, cols=8, rows=7)
    assert len(derived["estado_inicial"]["estado"]["board"]) == 7
    for case in ("E1-TC-01", "E1-TC-02", "E1-TC-03", "E1-TC-04", "E1-TC-06", "E1-TC-08"):
        assert derived[case]["sha256"] != ORACLE[case]["sha256"], case
        assert all(len(r) == 8 for r in derived[case]["estado_final"]["board"])
    tc08 = derived["E1-TC-08"]["estado_final"]
    assert tc08["status"] == "draw" and tc08["seq"] == 56  # nueva secuencia: E1-RF-06 sigue cubierto
    assert [e["code"] for e in derived["E1-TC-06"]["errores"]] == ["column_full"]
    assert derived["E1-TC-06"]["estado_final"]["seq"] == 7
    assert derived["E1-TC-07"]["input"].startswith("R:8")
