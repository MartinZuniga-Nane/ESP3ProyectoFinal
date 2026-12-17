import shutil

import pytest

from FACTORY.harness import Harness
from FACTORY.harness.intake import admit
from FACTORY.harness.storage import ROOT
from FACTORY.state.run_state import RunState


@pytest.fixture
def root(tmp_path):
    base = tmp_path.resolve()
    for name in ("config", "FACTORY", "schemas", "evals/fixtures"):
        if (ROOT / name).exists():
            shutil.copytree(ROOT / name, base / name, ignore=shutil.ignore_patterns("__pycache__"))
    for path in ROOT.glob("*.json"):
        shutil.copy(path, base)
    return base


@pytest.fixture
def project(root):
    dest = root / "PROJECTS/demo"
    for name in ("INPUT", "MANIFESTS"):
        shutil.copytree(ROOT / "PROJECTS/PRJ-E1-zuniga" / name, dest / name,
                        ignore=shutil.ignore_patterns("state-*", "run-*"))
    return dest


@pytest.fixture
def state(root, project):
    result = admit(project, root)
    return RunState(project.name, result["order"], result["seal"], phase="implement")


@pytest.fixture
def harness(root, project):
    return Harness(project, root)
