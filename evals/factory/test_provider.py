import json
import subprocess

import pytest

from FACTORY.harness import models
from FACTORY.harness.session import Session, replay
from FACTORY.harness.trace import Journal

QUOTA = {"type": "result", "is_error": True, "api_error_status": 429, "api_error": "usage_limit_reached",
         "result": "limit reached", "total_cost_usd": 0}


def test_quota_refusal_is_a_typed_provider_block():
    with pytest.raises(models.ProviderUnavailable) as exc:
        models.decode("claude_cli", json.dumps(QUOTA))
    assert exc.value.kind == "provider_quota" and exc.value.cost == 0
    assert models.refusal({"is_error": True, "subtype": "error_max_budget_usd"}).kind == "provider_reserve"
    assert models.refusal({"is_error": True}).kind == "provider_error"


def test_cli_exit_code_carries_the_refusal(monkeypatch, tmp_path):
    def fail(cmd, **kwargs):
        raise subprocess.CalledProcessError(1, cmd, output=json.dumps(QUOTA))

    monkeypatch.setattr(subprocess, "run", fail)
    with pytest.raises(models.ProviderUnavailable) as exc:
        models.generate({"provider": "claude_cli"}, tmp_path, "implement", 0, "{}", 2.5, 10)
    assert exc.value.kind == "provider_quota"


def test_provider_quota_pauses_the_run_and_resumes(project, root, monkeypatch):
    original, state = models.generate, {"refused": False}

    def quota(*args):
        if args[2] == "implement" and not state["refused"]:
            state["refused"] = True
            raise models.ProviderUnavailable("provider_quota", 0)
        return original(*args)

    monkeypatch.setattr(models, "generate", quota)
    partial = Session(project, root).start()
    run_id = partial["run_id"]
    assert partial["reason"] == "budget" and partial["resumable"]
    last = Journal(project, run_id).events()[-1]
    assert last["output"]["blockers"] == ["provider_quota"] and last["cost_usd"] == 0
    final = Session(project, root).start(run_id)
    assert final["status"] == "complete"
    assert replay(run_id, True, root)["status"] == "pass"
