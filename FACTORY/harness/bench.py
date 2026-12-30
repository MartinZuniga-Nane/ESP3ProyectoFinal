"""Banco de fábrica en procesos independientes con casos identificados por JUnit."""
import math
import re
import subprocess
import sys
import xml.etree.ElementTree as ET
from pathlib import Path
from tempfile import TemporaryDirectory
from time import monotonic

from .storage import ROOT, failure, read, schema, write


def wilson(hits: int, count: int) -> list[float]:
    p, z = hits / count, 1.95996398454
    mid = p + z**2 / (2 * count)
    radius = z * math.sqrt((p * (1 - p) + z**2 / (4 * count)) / count)
    return [round((mid + sign * radius) / (1 + z**2 / count), 6) for sign in (-1, 1)]


def promote(metrics: dict, thresholds: dict, gates: dict) -> bool:
    return (metrics["k"] == 5 and metrics["pass@1"] >= thresholds["min_pass_at_1"]
            and metrics["pass^k"] >= thresholds["min_pass_hat_5"]
            and all(gates.get(f"CP-{i}") is True for i in range(1, 7)))


def bench(k: int) -> dict:
    if k < 1:
        return failure("invalid_k", "Indica al menos una repetición.")
    cases = {f"TC-F-{n:02}": [] for n in range(1, 16)}
    start = monotonic()
    for _ in range(k):
        with TemporaryDirectory() as scratch:
            xml = Path(scratch) / "report.xml"
            proc = subprocess.run([sys.executable, "-m", "pytest", "-q", "evals/factory", "-k", "tc_f_",
                                   f"--junitxml={xml}"], cwd=ROOT, capture_output=True)
            if proc.returncode not in (0, 1) or not xml.exists():
                return failure("bench_failed", "Ejecuta pytest evals/factory para ver el fallo.")
            results = {}
            for item in ET.parse(xml).iter("testcase"):
                match = re.search(r"tc_f_(\d+)", item.get("name", ""))
                if match:
                    key = "TC-F-" + match[1]
                    results[key] = results.get(key, True) and not any(
                        item.find(tag) is not None for tag in ("failure", "error", "skipped"))
            if set(results) != set(cases):
                return failure("incomplete_suite", "Comprueba que estén los quince TC-F.")
            for key, value in results.items():
                cases[key].append(value)
    hits = sum(map(sum, cases.values()))
    total = k * len(cases)
    metrics = {"suite": "factory", "provider": "replay", "k": k, "cases": cases, "pass@1": hits / total,
               "pass^k": sum(map(all, cases.values())) / len(cases), "wilson_95": wilson(hits, total),
               "latency_ms": round((monotonic() - start) * 1000, 2), "cost_usd": 0}
    metrics["promotable"] = promote(metrics, read(ROOT / "factory.manifest.json")["promotion_gate"],
                                    {"CP-1": hits == total})
    metrics[f"pass^{k}"] = metrics["pass^k"]
    schema("factory_baseline").validate(metrics)
    write(ROOT / "factory_baseline.json", metrics)
    return {"status": "pass" if hits == total else "fail", **metrics}


def bench_product(project: Path, k: int) -> dict:
    """Banco de caja negra del juego k veces sobre el incremento publicado (no sobre WORK)."""
    import shutil

    from . import bench_ws, game, runners

    versions = sorted((p for p in (project / "OUTPUT").glob("v[1-9]*") if (p / "handoff.json").exists()
                       and read(p / "handoff.json")["status"] == "complete"), key=lambda p: p.name)
    if not versions:
        return failure("no_increment", "Completa una corrida real antes del banco de producto.")
    folder = versions[-1]
    chain = runners.toolchain_dir(project) / "node_modules"
    if not chain.exists():
        return failure("toolchain_missing", "Ejecuta `uv run factory provision <proyecto>`.")
    card, folder_in = game.of_run(project, read(folder / "handoff.json")["run_id"])  # las entradas de esa corrida
    oracle = read(folder_in / card["oracle"])
    cases, metrics, start = {}, [], monotonic()
    for i in range(k):
        box = runners.SANDBOX / f"bench-{folder.name}" / str(i)
        if box.exists():
            shutil.rmtree(box)
        shutil.copytree(folder / "app", box)
        (box / "node_modules").symlink_to(chain, target_is_directory=True)
        with runners.server(box) as (port, log):
            result = bench_ws.run(card, port, oracle, log)
        for case in result["cases"]:
            cases.setdefault(case["id"], []).append(case["passed"])
        metrics.append(result["metrics"])
        write(project / "EVIDENCE" / f"game-{folder.name}.json", result["frames"])
    hits, total = sum(map(sum, cases.values())), sum(map(len, cases.values()))
    out = {"suite": "product", "increment": folder.name, "k": k, "cases": cases, "pass@1": hits / total,
           "pass^k": sum(map(all, cases.values())) / len(cases), "wilson_95": wilson(hits, total),
           "latency_ms": round((monotonic() - start) * 1000, 2), "runs": metrics}
    write(project / "EVIDENCE" / f"product_baseline-{folder.name}.json", out)
    return {"status": "pass" if hits == total else "fail", **{k_: v for k_, v in out.items() if k_ != "runs"}}
