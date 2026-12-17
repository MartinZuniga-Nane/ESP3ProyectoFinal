"""Construcción reproducible. Ningún historial entra al contexto de QA."""
from pathlib import Path

from FACTORY.state.run_state import RunState
from .models import estimate
from .storage import canonical, digest, safe
from .taint import clean, sanitize


def build(project: Path, state: RunState, spec: dict, limits: dict, quarantine: list) -> tuple[dict, str]:
    prefix = canonical({"role": spec, "factory": state.order["factory_ref"]}) + "\n"
    selected = set(spec["context"])
    fragments, data = [], {}
    usage = {"prefix": estimate(prefix), "data": 0}

    def add(name: str, value: object, include: bool) -> None:
        if include:
            data[name] = sanitize(value, name, quarantine)
        fragments.append({"source": name, "included": include,
                          "reason": "contrato del nodo" if include else "fuera del contexto mínimo"})

    add("order", state.order, "order" in selected)
    for name in sorted(state.seal):
        include = name in state.order["scope"]["include"] and ("input" in selected or name in selected)
        add(name, safe(project, name).read_text() if include else "", include)
    for name, value in state.outputs.items():
        add(name, value, name in selected and not (state.phase == "qa" and name == "implement"))
    for name in sorted(state.artifacts):
        if name.startswith("WORK/"):
            include = "work" in selected
            add(name, safe(project, name).read_text() if include else "", include)
    body = canonical(data)
    usage["data"] = estimate(body)
    prompt = prefix + body
    pack = {"phase": state.phase, "prefix_hash": digest(prefix.encode()), "context_hash": digest(prompt.encode()),
            "fragments": fragments, "tokens": usage, "within_budget": all(usage[k] <= limits[k] for k in usage)}
    return pack, prompt
