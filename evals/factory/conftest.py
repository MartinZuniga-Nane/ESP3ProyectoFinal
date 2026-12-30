import shutil

import pytest
import yaml

from FACTORY.harness import Harness
from FACTORY.harness.intake import admit
from FACTORY.harness.storage import ROOT, read
from FACTORY.state.run_state import RunState


def before_implement(root):
    """Reserva acumulada hasta tasks: el presupuesto alcanza justo para llegar a implement."""
    reserve = read(root / "budgets.manifest.json")["reserve_usd"]
    return round(sum(reserve[p] for p in ("specify", "clarify", "plan", "tasks")), 6)


@pytest.fixture
def root(tmp_path):
    base = tmp_path.resolve()
    for name in ("config", "FACTORY", "schemas", "evals/fixtures"):
        if (ROOT / name).exists():
            shutil.copytree(ROOT / name, base / name, ignore=shutil.ignore_patterns("__pycache__"))
    for path in ROOT.glob("*.json"):
        shutil.copy(path, base)
    # El banco local nunca puede consumir sesiones reales aunque cambie el perfil de producción.
    graph = base / "FACTORY/orchestrator/graph.yaml"
    config = yaml.safe_load(graph.read_text())
    for node in config["phases"].values():
        if node["type"] == "model":
            node["profile"] = "fixture"
    graph.write_text(yaml.safe_dump(config))
    return base


@pytest.fixture
def project(root):
    dest = root / "PROJECTS/demo"
    for name in ("INPUT", "MANIFESTS"):
        shutil.copytree(ROOT / "PROJECTS/PRJ-E1-zuniga-f2" / name, dest / name,
                        ignore=shutil.ignore_patterns("state-*", "run-*"))
    return dest


@pytest.fixture
def state(root, project):
    result = admit(project, root)
    return RunState(project.name, result["order"], result["seal"], phase="implement")


@pytest.fixture
def harness(root, project):
    return Harness(project, root)
