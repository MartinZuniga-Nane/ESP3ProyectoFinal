"""Compuertas SDD deterministas. Las grabaciones no acreditan pruebas del producto."""
import re
from pathlib import Path

from FACTORY.state.run_state import RunState
from . import game
from .storage import canonical, digest, failure, safe, write
from .taint import SECRET

DOCUMENTS = {"specify": "spec", "clarify": "clarifications", "plan": "plan", "tasks": "tasks"}


def artifact(project: Path, state: RunState, name: str, text: str) -> None:
    path = safe(project, name)
    write(path, text)
    state.artifacts[name] = digest(path.read_bytes())


def covered(rows: list, key: str, expected: set) -> bool:
    return len(rows) == len(expected) and {row[key] for row in rows} == expected


def evaluate(project: Path, state: RunState, gate: str, data: dict, receipts: dict) -> dict:
    checks = {item["id"].replace("-AC-", "-RF-"): item for item in state.order["acceptance"]}
    refs = set(checks)
    ok = False
    if gate == "admitted":
        ok = bool(state.seal)
    elif gate == "coverage":
        rows = data["requirements"]
        ok = (covered(rows, "rf", refs) and data["excluded"] == state.order["scope"]["exclude"]
              and all(row["ac"] == checks[row["rf"]]["id"] and
                      row["tc"] == checks[row["rf"]]["verification"].removeprefix("test:") for row in rows))
    elif gate == "clarified":
        if data["questions"]:
            state.questions = data["questions"][:state.order["question_budget"]["max_blocking_questions"]]
            return failure("needs_user_input", "Resuelve las preguntas bloqueantes.")
        ok = bool(data["decisions"])
    elif gate == "fresh":
        ok = bool(state.seal)  # La comparación de los hashes ocurre antes de cada despacho.
    elif gate in ("consistent", "mapped"):
        rows = data["decisions" if gate == "consistent" else "tasks"]
        kind = "D" if gate == "consistent" else "T"
        ok = (all(re.fullmatch(fr"{kind}-\d+", row["id"]) and row["rf"] for row in rows)
              and len({row["id"] for row in rows}) == len(rows)
              and {rf for row in rows for rf in row["rf"]} == refs)
        if gate == "consistent":
            ok = ok and bool(data["contracts"] and data["risks"])
    elif gate == "sandbox":
        ok = bool(receipts.get("fs_work"))
        tasks = state.outputs.get("tasks", {}).get("tasks", [])
        fixing = state.revisits.get("implement", 0) > 0
        if ok and not fixing and state.task_cursor + 1 < len(tasks):
            return {"ok": True, "gate": gate, "more": True, "task": tasks[state.task_cursor]["id"]}
    elif gate == "critical":
        findings = [f for f in data["findings"] if isinstance(f, (str, dict))]
        if state.simulation:
            if findings:
                return failure("defects", "Corrige los hallazgos y repite QA.", findings=findings)
            ok = data.get("suite") == "pass"
        else:
            tests, e2e = receipts.get("run_tests", []), receipts.get("e2e_browser", [])
            if not tests:
                return failure("gate_failed", "El verificador debe ejecutar run_tests.")
            for t in tests:
                findings += [] if t.get("passed") is True else (t.get("failures") or ["run_tests sin detalle"])
            for e in e2e:
                findings += [] if e.get("passed") is True else (e.get("problems") or ["e2e sin detalle"])
            data["suite"] = "fail" if findings else "pass"
            data["evidence"] = {"run_tests": tests, "e2e_browser": e2e}
            if findings:
                return failure("defects", "Corrige los hallazgos y repite QA.", findings=findings[:40])
            # Sin defectos, la aprobación exige la evidencia completa: el banco entero y el E2E.
            name = game.prefix(state.order)
            expected = game.cases(name)
            seen = {c.get("id") for t in tests for c in t.get("cases", []) if c.get("passed") is True}
            if not e2e or not expected <= seen:
                return failure("gate_failed", f"QA debe ejecutar el banco {name} completo y e2e_browser.",
                               missing=sorted(expected - seen) + ([] if e2e else ["e2e_browser"]))
            ok = True
    elif gate == "security":
        work = [safe(project, name) for name in state.artifacts if name.startswith("WORK/")]
        ok = bool(work) and all(not SECRET.search(p.read_text()) for p in work)
    elif gate == "closed":
        ok = len(state.closed) == 9 and "validate" in state.closed
    if not ok:
        return failure("gate_failed", f"Revisa la evidencia de la compuerta {gate}.")
    if state.phase in DOCUMENTS:
        name = DOCUMENTS[state.phase]
        body = data["markdown"] if isinstance(data.get("markdown"), str) and data["markdown"].strip() else (
            f"# {name}\n\n" + canonical(data) + "\n")
        artifact(project, state, f"SPEC/{name}.md", body)
    return {"ok": True, "gate": gate}
