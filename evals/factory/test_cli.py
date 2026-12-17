from evals.factory.conftest import before_implement
"""Ejecuta la CLI de la copia temporal sin alterar el expediente del alumno."""
import json
import subprocess
import sys

from FACTORY.harness.storage import read, write


def test_cli_roundtrip(root, project):
    def command(*args, code=0):
        proc = subprocess.run([sys.executable, "-c", "from FACTORY.harness.cli import main; raise SystemExit(main())",
                               *args], capture_output=True, cwd=root, text=True)
        assert proc.returncode == code, proc.stderr + proc.stdout
        return json.loads(proc.stdout)

    budget = root / "config/budget.json"
    config = read(budget)
    config["run"]["cost_usd"] = before_implement(root) + 0.01
    write(budget, config)
    assert command("admit", "PROJECTS/demo")["status"] == "pass"
    partial = command("run", "demo", code=1)
    assert partial["reason"] == "budget"
    config["run"]["cost_usd"] = 100
    write(budget, config)
    run_id = partial["run_id"]
    final = command("resume", "demo", "--run", run_id)
    assert final["status"] == "complete" and final["simulation"]
    assert command("replay", "--run", run_id, "--strict")["events"] == 11
    assert command("admit", "../demo", code=1)["ok"] is False
