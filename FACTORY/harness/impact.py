"""Análisis de impacto entre dos incrementos (CP-6): qué cambió en la entrada, en los requisitos,
en el oráculo y en el producto, derivado solo de artefactos sellados."""
from __future__ import annotations

import difflib
import json
import re
from pathlib import Path

from .storage import read, safe, write


def state_for(project: Path, version: str) -> dict:
    for path in project.glob("MANIFESTS/state-*.json"):
        state = read(path)
        if state["version"] == version and state["status"] == "complete":
            return state
    raise ValueError(f"No hay corrida completa para {version}")


def admitted(project: Path, state: dict, name: str) -> Path:
    """Un archivo de INPUT/raw tal como lo admitió la corrida (copia congelada en TRACE si existe)."""
    frozen = project / "TRACE" / f"inputs-{state['run_id']}" / "INPUT" / "raw" / name
    return frozen if frozen.exists() else project / "INPUT" / "raw" / name


def oracle_of(project: Path, state: dict) -> dict:
    return read(admitted(project, state, "e1_esperado.json"))


def table_rows(project: Path, state: dict) -> dict[str, str]:
    """Filas RF/RNF/AC/TC del enunciado admitido: la base determinista del análisis (la SPEC la redacta un modelo)."""
    text = admitted(project, state, "enunciado_e1.md").read_text()
    return {line.split("|")[1].strip(): line for line in text.splitlines() if re.match(r"\| E1-(RF|RNF|AC|TC)-\d+", line)}


def impact(project: Path, old: str, new: str) -> dict:
    a, b = state_for(project, old), state_for(project, new)
    oa, ob = oracle_of(project, a), oracle_of(project, b)
    ta, tb = table_rows(project, a), table_rows(project, b)
    rows_changed = sorted(k for k in ta.keys() | tb.keys() if ta.get(k) != tb.get(k))
    cases_changed = sorted(k for k in oa.keys() | ob.keys()
                           if k.startswith("E1-TC-") and json.dumps(oa.get(k), sort_keys=True) != json.dumps(ob.get(k), sort_keys=True))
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
    requirements = [k for k in rows_changed if "-TC-" not in k]
    tests_changed = sorted({k for k in rows_changed if "-TC-" in k} | set(cases_changed))
    result = {"from": old, "to": new, "input_changed": inputs, "requirements_changed": requirements,
              "tests_changed": tests_changed, "spec_text_changed": changed_rf,
              "oracle_cases_changed": cases_changed, "product_files_changed": product, "bench_after": tests,
              "all_green_after": all(tests.values()) and len(tests) >= 16}
    # CP-6: la predicción se escribe ANTES de correr v1.1; toda diferencia con lo observado es una divergencia.
    prediction = project / "EVIDENCE" / f"impact-prediction-{new}.json"
    if prediction.exists():
        said = read(prediction)
        seen = {"requirements": set(requirements), "tests": set(tests_changed)}
        result["divergences"] = {key: {"listed_not_touched": sorted(set(said.get(key, [])) - seen[key]),
                                       "touched_not_listed": sorted(seen[key] - set(said.get(key, [])))}
                                 for key in seen}
        result["prediction_matches"] = not any(v for d in result["divergences"].values() for v in d.values())
    lines = [f"# Análisis de impacto {old} → {new}", "",
             f"- Entradas cambiadas: {', '.join(inputs) or 'ninguna'}",
             f"- Requisitos cambiados en el enunciado: {', '.join(requirements) or 'ninguno'}",
             f"- Pruebas con entrada, salida o hash distinto: {', '.join(tests_changed) or 'ninguna'}",
             f"- Requisitos que la SPEC redactó distinto (informativo, redacción del modelo): {', '.join(changed_rf) or 'ninguno'}",
             f"- Archivos del producto modificados: {len(product)}", "",
             "| Archivo | + | − |", "|---|---|---|"]
    lines += [f"| {p['file']} | {p['added']} | {p['removed']} |" for p in product]
    lines += ["", f"Banco E1 sobre {new}: {sum(tests.values())}/{len(tests)} casos en verde."]
    if "divergences" in result:
        lines += ["", "## Predicción previa frente a lo observado",
                  f"Coincide: {'sí' if result['prediction_matches'] else 'no'}"]
        for key, d in result["divergences"].items():
            lines.append(f"- {key}: listado y no tocado {d['listed_not_touched'] or '∅'}; "
                         f"tocado y no listado {d['touched_not_listed'] or '∅'}")
    write(safe(project, f"EVIDENCE/impact-{old}-{new}.md"), "\n".join(lines) + "\n")
    write(safe(project, f"EVIDENCE/impact-{old}-{new}.json"), result)
    ok = result["all_green_after"] and result.get("prediction_matches") is True  # CP-6 exige predicción previa
    return {"status": "pass" if ok else "fail", **result}
