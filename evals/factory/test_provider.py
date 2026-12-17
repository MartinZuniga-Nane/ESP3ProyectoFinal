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


def test_unparseable_answer_keeps_the_measured_cost(monkeypatch, tmp_path):
    row = {"type": "result", "is_error": False, "result": "no es JSON", "total_cost_usd": 0.4,
           "usage": {"input_tokens": 10, "output_tokens": 5}, "duration_ms": 9}

    class Done:
        stdout = json.dumps(row)

    monkeypatch.setattr(subprocess, "run", lambda *a, **k: Done())
    with pytest.raises(models.InvalidModelOutput) as exc:
        models.generate({"provider": "claude_cli"}, tmp_path, "plan", 0, "{}", 1.0, 10)
    assert exc.value.metrics["cost_usd"] == 0.4


def test_qa_gate_demands_the_whole_bench_and_e2e(project, state):
    from FACTORY.harness import gates
    from FACTORY.harness.bench_e1 import CASES
    state.phase = "qa"
    every = [{"id": i, "passed": True} for i in [*CASES, "E1-TC-16"]]
    ok_tests = {"passed": True, "cases": every}
    partial = gates.evaluate(project, state, "critical", {"findings": []},
                             {"run_tests": [{"passed": True, "cases": every[:1]}], "e2e_browser": [{"passed": True}]})
    assert partial["error_code"] == "gate_failed" and "E1-TC-02" in partial["missing"]
    no_e2e = gates.evaluate(project, state, "critical", {"findings": []}, {"run_tests": [ok_tests]})
    assert no_e2e["error_code"] == "gate_failed" and no_e2e["missing"] == ["e2e_browser"]
    broken = gates.evaluate(project, state, "critical", {"findings": []},
                            {"run_tests": [ok_tests], "e2e_browser": [{"passed": False, "problems": ["E2E interrumpido"]}]})
    assert broken["error_code"] == "defects"
    assert gates.evaluate(project, state, "critical", {"findings": []},
                          {"run_tests": [ok_tests], "e2e_browser": [{"passed": True}]})["ok"]
