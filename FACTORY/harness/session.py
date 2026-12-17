"""Ciclo de vida de una corrida, entrega y reproducción sin efectos."""
import shutil
from pathlib import Path

import yaml

from FACTORY.orchestrator.engine import advance, drive, validate_graph
from FACTORY.state.run_state import RunState
from .harness import Harness
from .intake import admit, inventory
from .ledger import summarize
from .storage import ROOT, canonical, digest, exclusive, failure, identifier, read, safe, schema, write
from .trace import Journal


def fingerprint(root: Path) -> str:
    paths = list(root.glob("*.json"))
    for name in ("FACTORY", "schemas", "evals/fixtures"):
        paths.extend(p for p in (root / name).rglob("*") if p.is_file() and "__pycache__" not in p.parts)
    return digest({p.relative_to(root).as_posix(): digest(p.read_bytes()) for p in paths
                   if p.name != "factory_baseline.json"})


def handoff(state: RunState) -> dict:
    pending = [i["id"] for i in state.order["acceptance"]] if state.simulation or state.status != "complete" else []
    result = dict(run_id=state.run_id, version=state.version, status=state.status, reason=state.reason,
                  closed=state.closed, blockers=[state.reason] if state.reason else [], pending=pending,
                  warnings=state.warnings, questions=state.questions, simulation=state.simulation,
                  resumable=state.reason in {"budget", "interrupted"}, spent=state.spent)
    schema("handoff").validate(result)
    return result


def matrix(state: RunState) -> str:
    lines = ["| RF | AC | Decisión | Tarea | Prueba | Evidencia |", "|---|---|---|---|---|---|"]
    for item in state.outputs["specify"]["requirements"]:
        rf = item["rf"]
        links = [", ".join(row["id"] for row in state.outputs[phase][key] if rf in row["rf"])
                 for phase, key in (("plan", "decisions"), ("tasks", "tasks"))]
        evidence = "pendiente (simulación)" if state.simulation else f"tests/report.json#{item['tc']}"
        lines.append("| " + " | ".join([rf, item["ac"], *links, item["tc"], evidence]) + " |")
    return "\n".join(lines) + "\n"


class Session(Harness):
    def __init__(self, project: Path, root: Path = ROOT):
        super().__init__(project, root)
        self.graph = yaml.safe_load((root / "FACTORY/orchestrator/graph.yaml").read_text())
        validate_graph(self.graph)

    def checkpoint(self, state: RunState) -> None:
        Journal(self.project, state.run_id).save(state)

    def deliver(self, state: RunState) -> dict:
        result = handoff(state)
        done = state.status == "complete"
        files = {}
        if done:
            files["traceability-matrix.md"] = matrix(state)
            files["tests/report.json"] = dict(simulation=state.simulation, **state.outputs["qa"])
            for name in state.artifacts:
                if name.startswith("WORK/"):
                    files["app/" + name[5:]] = safe(self.project, name).read_text()
        else:
            for name, sha in state.artifacts.items():
                if name.startswith("WORK/") and digest(safe(self.project, name).read_bytes()) == sha:
                    files[f"partial-{state.seq}/app/" + name[5:]] = safe(self.project, name).read_text()
        manifest = dict(run_id=state.run_id, version=state.version, complete=done and not state.simulation,
                        promoted=False, simulation=state.simulation, files={})
        suffix = "" if done else f"-partial-{state.seq}"
        for name, value in files.items():
            self.publish(state, name, value)
            manifest["files"][name] = digest(safe(self.project, f"OUTPUT/{state.version}/{name}").read_bytes())
        schema("increment_manifest").validate(manifest)
        self.publish(state, f"increment_manifest{suffix}.json", manifest)
        self.publish(state, f"handoff{suffix}.json", result)
        return result

    def publish(self, state: RunState, name: str, value: object) -> None:
        logical = f"project:OUTPUT/{state.version}/{name}"
        result = self.paths.put(logical, value, "close", state.version)
        if not result["ok"]:
            path = safe(self.project, logical[8:])
            if result["error_code"] != "write_once" or (path.read_text() if isinstance(value, str) else read(path)) != value:
                raise ValueError("Conflicto de versión")

    def start(self, run_id: str | None = None) -> dict:
        with exclusive(self.project):
            admission = admit(self.project, self.root)
            if admission["status"] != "pass":
                return admission
            if run_id:
                journal = Journal(self.project, run_id)
                state = journal.load()
                if state.project != self.project.name or state.fingerprint != fingerprint(self.root):
                    return failure("factory_changed", "Restaura la fábrica y el proyecto de origen.")
                if state.status != "running" and not handoff(state)["resumable"]:
                    if safe(self.project, f"OUTPUT/{state.version}/handoff.json").exists():
                        return handoff(state)
                    return self.deliver(state)
                order = admission["order"]
                if (state.seal != admission["seal"] or {**state.order, "budget": order["budget"]} != order):
                    return failure("input_changed", "Restaura las entradas originales.")
                journal.sync(state)
                state.order = order
                state.status, state.reason = "running", ""
            else:
                state = RunState(self.project.name, admission["order"], admission["seal"], fingerprint=fingerprint(self.root))
                state.simulation = any(self.profiles[n["profile"]]["provider"] == "replay"
                                       for n in self.graph["phases"].values() if n["type"] == "model")
                major = 0 if state.simulation else 1
                minor = 1 if state.simulation else 0
                while safe(self.project, f"OUTPUT/v{major}.{minor}").exists():
                    minor += 1
                state.version = f"v{major}.{minor}"
                snapshot(self.project, state.run_id)
            self.checkpoint(state)
            drive(state, self.graph, self)
            return self.deliver(state)


def snapshot(project: Path, run_id: str) -> Path:
    """Copia inmutable de las entradas admitidas: el replay de una versión sobrevive a una perturbación posterior."""
    folder = safe(project, f"TRACE/inputs-{identifier(run_id)}")
    if not folder.exists():
        shutil.copytree(safe(project, "INPUT"), folder / "INPUT")
        shutil.copy(safe(project, "MANIFESTS/work_order.json"), folder / "work_order.json")
    return folder


def replay(run_id: str, strict: bool, root: Path = ROOT) -> dict:
    matches = list((root / "PROJECTS").glob(f"*/MANIFESTS/state-{identifier(run_id)}.json"))
    if len(matches) != 1:
        return failure("run_not_unique", "Indica un run_id existente y único.")
    project = safe(root, f"PROJECTS/{matches[0].parents[1].name}")
    journal = Journal(project, run_id)
    state, events = journal.load(), journal.events()
    checks = {"chain": len(events) == state.seq and bool(events) and events[-1]["hash"] == state.head,
              "ledger": summarize(events) == read(journal.ledger)}
    if strict:
        frozen = safe(project, f"TRACE/inputs-{identifier(run_id)}")
        source = frozen if frozen.exists() else project
        checks.update(factory=fingerprint(root) == state.fingerprint, inputs=inventory(source) == state.seal)
        graph = yaml.safe_load((root / "FACTORY/orchestrator/graph.yaml").read_text())
        cursor = RunState(state.project, state.order, state.seal)
        for event in events:
            if cursor.status == "error" and cursor.reason == "budget":
                cursor.status, cursor.reason = "running", ""
            if cursor.status != "running" or event["phase"] != cursor.phase or (
                    event["input"]["node_hash"] != digest(graph["phases"][cursor.phase])):
                return failure("transition_mismatch", "Revisa el grafo y la traza.")
            if event["context_hash"] != "0" * 64:
                pack = read(safe(project, f"CONTEXT/packs/{run_id}-{event['seq']}.json"))
                schema("context_pack").validate(pack)
                checks[f"pack_{event['seq']}"] = digest(pack) == event["input"]["pack_hash"]
            cursor.artifacts = {"snapshot": event["input"]["work_hash"]}
            cursor.pending = event
            advance(cursor, graph)
        checks["transitions"] = (cursor.closed == state.closed and cursor.phase == state.phase
                                  and (state.reason == "interrupted" or cursor.status == state.status))
        checks["order"] = (events[-1]["input"]["order_hash"] == digest(state.order)
                           and read(safe(source, "work_order.json") if source is frozen
                                    else safe(project, "MANIFESTS/work_order.json")) | {"budget": state.order["budget"]} == state.order)
        checks["artifacts"] = digest(state.artifacts) == events[-1]["input"]["work_hash"]
        for phase, output in state.outputs.items():
            if phase != "feedback":
                matches = [e for e in events if e["phase"] == phase and e["output"]["ok"]]
                checks[f"output_{phase}"] = bool(matches) and matches[-1]["output"]["output_hash"] == digest(output)
        folder = safe(project, f"OUTPUT/{state.version}")
        if state.status == "complete":
            manifest = read(safe(folder, "increment_manifest.json"))
            schema("increment_manifest").validate(manifest)
            expected = {"app/" + name[5:]: sha for name, sha in state.artifacts.items() if name.startswith("WORK/")}
            expected["traceability-matrix.md"] = digest(matrix(state).encode())
            report = dict(simulation=state.simulation, **state.outputs["qa"])
            expected["tests/report.json"] = digest((canonical(report) + "\n").encode())
            checks["output"] = (manifest["run_id"] == run_id and read(safe(folder, "handoff.json")) == handoff(state)
                                and manifest["files"] == expected and manifest["simulation"] == state.simulation
                                and manifest["complete"] == (not state.simulation) and not manifest["promoted"]
                                and all(digest(safe(folder, k).read_bytes()) == v for k, v in expected.items()))
        else:
            suffix = f"-partial-{state.seq}.json"
            manifest = read(safe(folder, "increment_manifest" + suffix))
            schema("increment_manifest").validate(manifest)
            checks["partial"] = (manifest["run_id"] == run_id and not manifest["complete"]
                                 and not manifest["promoted"] and read(safe(folder, "handoff" + suffix)) == handoff(state)
                                 and all(digest(safe(folder, k).read_bytes()) == v for k, v in manifest["files"].items()))
    if not all(checks.values()):
        return failure("replay_mismatch", "Restaura los archivos de la corrida.", checks=checks)
    return {"status": "pass", "events": len(events), "run_id": run_id, "strict": strict, "final": state.status}
