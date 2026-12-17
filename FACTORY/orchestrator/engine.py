"""El motor solo interpreta veredictos y delega la ejecución."""
import signal
from typing import Protocol

from FACTORY.state.run_state import FINAL, RunState

PHASES = ("intake", "specify", "clarify", "context", "plan", "tasks", "implement", "qa", "validate", "close")
GATES = ("admitted", "coverage", "clarified", "fresh", "consistent", "mapped", "sandbox", "critical", "security", "closed")


class Port(Protocol):
    def run(self, node: dict, state: RunState) -> dict: ...
    def checkpoint(self, state: RunState) -> None: ...


def validate_graph(graph: dict) -> None:
    phases = graph["phases"]
    if (set(phases) != set(PHASES) or not 0 <= graph["max_revisits"] <= 2
            or graph["stop_on_no_progress"] is not True):
        raise ValueError("Grafo T2 inválido")
    for index, key in enumerate(PHASES):
        node = phases[key]
        kind = "code" if key in {"intake", "context", "validate", "close"} else "model"
        if (node["next"] != (PHASES + ("complete",))[index + 1] or node["gate"] != GATES[index]
                or node["type"] != kind or not node["node"] or {"tool", "write"} & node.keys()):
            raise ValueError(f"Nodo inválido en {key}")
    if phases["qa"]["node"] == phases["implement"]["node"] or phases["qa"]["on_defects"] != "implement":
        raise ValueError("Verificación sin aislamiento")


def advance(state: RunState, graph: dict) -> None:
    node = graph["phases"][state.phase]
    result = state.pending["output"]
    state.pending = {}
    if result["ok"] and result.get("more"):
        # Bucle acotado de implement: una iteración por tarea; la cota es el número de tareas.
        state.task_cursor += 1
        return
    if result["ok"]:
        state.closed.append(state.phase)
        if node["next"] == "complete":
            state.status = "complete"
        else:
            state.phase = node["next"]
        return
    code = result["error_code"]
    if code == "defects" and state.phase == "qa":
        target = node["on_defects"]
        count = state.revisits.get("qa", 0)
        evidence = {"findings": result["findings"], "files": state.artifacts.copy()}
        if state.failures.get("qa") == evidence:
            code = "no_progress"
        elif count >= graph["max_revisits"]:
            code = "revisit_limit"
        else:
            state.failures["qa"] = evidence
            state.outputs["feedback"] = result["findings"]
            state.revisits.update(qa=count + 1, implement=count + 1)
            state.closed.remove(target)
            state.phase = target
            return
    state.status = code if code in FINAL else "error"
    state.reason = code


def drive(state: RunState, graph: dict, port: Port) -> RunState:
    validate_graph(graph)
    stop = False

    def interrupt(*_: object) -> None:
        nonlocal stop
        stop = True

    previous = signal.signal(signal.SIGTERM, interrupt)
    try:
        while state.status == "running":
            if state.pending:
                advance(state, graph)
                port.checkpoint(state)
            elif stop:
                state.status, state.reason = "error", "interrupted"
                port.checkpoint(state)
            else:
                port.run(graph["phases"][state.phase], state)
        return state
    finally:
        signal.signal(signal.SIGTERM, previous)
