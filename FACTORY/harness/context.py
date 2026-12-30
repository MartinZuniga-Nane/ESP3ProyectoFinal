"""Construcción reproducible. Ningún historial entra al contexto de QA."""
from pathlib import Path

from FACTORY.state.run_state import RunState
from .models import estimate
from .storage import canonical, digest, safe
from .taint import sanitize


def build(project: Path, state: RunState, spec: dict, limits: dict, quarantine: list,
          named: dict[str, str]) -> tuple[dict, str]:
    """`named`: archivos de INPUT que el nodo pide por su papel (contract, oracle) y no por su ruta."""
    prefix = canonical({"role": spec, "factory": state.order["factory_ref"]}) + "\n"
    selected = set(spec["context"])
    fragments, data = [], {}
    usage = {"prefix": estimate(prefix), "data": 0}

    def add(name: str, value: object, include: bool) -> None:
        if include:
            data[named.get(name, name)] = sanitize(value, name, quarantine)
        fragments.append({"source": name, "included": include,
                          "reason": "contrato del nodo" if include else "fuera del contexto mínimo"})

    add("order", state.order, "order" in selected)
    for name in sorted(state.seal):
        include = name in state.order["scope"]["include"] and ("input" in selected or named.get(name) in selected)
        add(name, safe(project, name).read_text() if include else "", include)
    for name, value in state.outputs.items():
        add(name, value, name in selected and not (state.phase == "qa" and name == "implement"))
    if state.phase == "implement":
        tasks = state.outputs.get("tasks", {}).get("tasks", [])
        fixing = state.revisits.get("implement", 0) > 0
        current = {"mode": "fix", "tasks": tasks} if fixing else (
            {"mode": "task", "index": state.task_cursor, "total": len(tasks), "task": tasks[state.task_cursor]}
            if state.task_cursor < len(tasks) else {"mode": "task", "task": None})
        add("current_task", current, True)
    for name in sorted(state.artifacts):
        if name.startswith("WORK/"):
            include = "work" in selected
            add(name, safe(project, name).read_text() if include else "", include)
    body = canonical({"phase": state.phase, "data": data})  # los prompts leen `phase` y `data.<clave>`
    usage["data"] = estimate(body)
    prompt = prefix + body
    pack = {"phase": state.phase, "prefix_hash": digest(prefix.encode()), "context_hash": digest(prompt.encode()),
            "fragments": fragments, "tokens": usage, "within_budget": all(usage[k] <= limits[k] for k in usage)}
    return pack, prompt
