"""Análisis de impacto entre dos incrementos (CP-6): qué cambió en la entrada, en los requisitos,
en el oráculo y en el producto, derivado solo de artefactos sellados."""
from __future__ import annotations

import difflib
import json
from pathlib import Path

from .storage import read, safe, write


def state_for(project: Path, version: str) -> dict:
    for path in project.glob("MANIFESTS/state-*.json"):
        state = read(path)
        if state["version"] == version and state["status"] == "complete":
            return state
    raise ValueError(f"No hay corrida completa para {version}")


def impact(project: Path, old: str, new: str) -> dict:
    a, b = state_for(project, old), state_for(project, new)
    inputs = sorted(k for k in set(a["seal"]) | set(b["seal"]) if a["seal"].get(k) != b["seal"].get(k))
    reqs_a = {r["rf"]: r for r in a["outputs"]["specify"]["requirements"]}
    reqs_b = {r["rf"]: r for r in b["outputs"]["specify"]["requirements"]}
    changed_rf = sorted(rf for rf in reqs_a.keys() | reqs_b.keys()
                        if json.dumps(reqs_a.get(rf), sort_keys=True) != json.dumps(reqs_b.get(rf), sort_keys=True))
    files = {}
    for side, version in (("old", old), ("new", new)):
        root = project / "OUTPUT" / version / "app"
        files[side] = {p.relative_to(root).as_posix(): p.read_text() for p in root.rglob("*") if p.is_file()}
    product = []
    for name in sorted(files["old"].keys() | files["new"].keys()):
        before, after = files["old"].get(name, ""), files["new"].get(name, "")
        if before != after:
            diff = list(difflib.unified_diff(before.splitlines(), after.splitlines(), lineterm="", n=0))
            product.append({"file": name, "added": sum(1 for d in diff if d.startswith("+") and not d.startswith("+++")),
                            "removed": sum(1 for d in diff if d.startswith("-") and not d.startswith("---"))})
    report = lambda v: read(project / "OUTPUT" / v / "tests" / "report.json")["evidence"]["run_tests"][-1]["cases"]
    tests = {c["id"]: c["passed"] for c in report(new)}
    result = {"from": old, "to": new, "input_changed": inputs, "requirements_changed": changed_rf,
              "product_files_changed": product, "bench_after": tests,
              "all_green_after": all(tests.values()) and len(tests) >= 16}
    lines = [f"# Análisis de impacto {old} → {new}", "",
             f"- Entradas cambiadas: {', '.join(inputs) or 'ninguna'}",
             f"- Requisitos con texto distinto en SPEC: {', '.join(changed_rf) or 'ninguno'}",
             f"- Archivos del producto modificados: {len(product)}", "",
             "| Archivo | + | − |", "|---|---|---|"]
    lines += [f"| {p['file']} | {p['added']} | {p['removed']} |" for p in product]
    lines += ["", f"Banco E1 sobre {new}: {sum(tests.values())}/{len(tests)} casos en verde."]
    write(safe(project, f"EVIDENCE/impact-{old}-{new}.md"), "\n".join(lines) + "\n")
    write(safe(project, f"EVIDENCE/impact-{old}-{new}.json"), result)
    return {"status": "pass" if result["all_green_after"] else "fail", **result}
