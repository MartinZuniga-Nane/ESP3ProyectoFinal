"""Sello por archivo del árbol INPUT y validación previa al primer nodo."""
from pathlib import Path

from FACTORY import admission
from .game import problems
from .storage import ROOT, digest, read, safe, schema


def inventory(project: Path) -> dict[str, str]:
    result = {}
    for path in sorted(safe(project, "INPUT").rglob("*")):
        name = path.relative_to(project).as_posix()
        if safe(project, name).is_file():
            result[name] = digest(path.read_bytes())
    return result


def admit(project: Path, root: Path = ROOT) -> dict:
    config = root / "config/budget.json"
    order = admission.merge(read(safe(project, "MANIFESTS/work_order.json")),
                            read(config) if config.exists() else {})
    invalid = [".".join(map(str, e.absolute_path)) or "work_order" for e in schema("work_order").iter_errors(order)]
    try:
        sources = inventory(project)
    except (OSError, ValueError, RuntimeError):
        sources = {}
    return admission.evaluate(order, invalid, sources, [] if invalid else problems(project, order))
