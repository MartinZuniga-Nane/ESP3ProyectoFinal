"""E1-TC-18 en miniatura: el mismo mecanismo con un tope de tool_calls que la corrida fixture sí agota.

Las corridas reales de E1 consumieron 24 y 31 tool_calls y no alcanza el tope de 40 del enunciado; esta prueba
demuestra el bloqueo, la entrega parcial y la reanudación sin repetir fases con un tope de 1 y dos escrituras.
"""
from FACTORY.harness.session import Session, replay
from FACTORY.harness.storage import read, write
from FACTORY.harness.trace import Journal

FIXTURE = "evals/fixtures/replay.json"


def cap(project, calls):
    path = project / "MANIFESTS/work_order.json"
    order = read(path)
    order["budget"]["run"]["tool_calls"] = calls
    write(path, order)


def test_tool_call_exhaustion_hands_off_and_resumes_without_repeating(project, root):
    # La copia de la fábrica del test pide dos escrituras en implement; el tope mínimo admitido (1) se agota.
    fixture = read(root / FIXTURE)
    calls = fixture["implement"][0]["output"]["calls"]
    calls.append({"name": "fs_work", "args": {"path": "project:WORK/second.txt", "text": "fixture: turno A\n"}})
    write(root / FIXTURE, fixture)
    cap(project, 1)
    first = Session(project, root).start()
    run_id = first["run_id"]
    assert first["status"] == "error" and first["reason"] == "budget" and first["resumable"]
    events = Journal(project, run_id).events()
    blocked = [e for e in events if e["output"].get("error_code") == "budget"]
    assert blocked and "tool_calls" in blocked[0]["output"]["blockers"]
    handoff = read(next((project / "OUTPUT").glob("*/handoff-partial-*.json")))
    manifest = read(next((project / "OUTPUT").glob("*/increment_manifest-partial-*.json")))
    assert manifest["complete"] is False and handoff["pending"] and handoff["resumable"] is True
    closed_before = list(handoff["closed"])

    cap(project, 400)  # ampliación humana del presupuesto antes de reanudar
    final = Session(project, root).start(run_id)
    assert final["status"] == "complete"
    phases = [e["phase"] for e in Journal(project, run_id).events()]
    assert not [p for p in closed_before if phases.count(p) > 1]
    assert replay(run_id, True, root)["status"] == "pass"
