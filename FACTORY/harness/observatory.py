"""Observatorio de solo lectura: traduce estado, traza, ledger y banco al modelo de vista de la torre.

`factory ui` sirve la API (`/api/runs`, `/api/runs/<id>`) y el build del dashboard en 127.0.0.1.
Nunca escribe: solo lee artefactos que el arnés ya selló.
"""
from __future__ import annotations

import json
import mimetypes
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote

import yaml

from .bench_e1 import state_hash
from .storage import ROOT, identifier, read

KIND = {"intake": "code", "context": "code", "validate": "code", "close": "code"}
ARTIFACT = {"intake": "MANIFESTS/work_order.json", "specify": "SPEC/spec.md", "clarify": "SPEC/clarifications.md",
            "context": "CONTEXT/packs/", "plan": "SPEC/plan.md", "tasks": "SPEC/tasks.md", "implement": "WORK/",
            "qa": "tests/report.json", "validate": "OUTPUT/<v>/increment_manifest.json", "close": "handoff.json"}
GATE = {"admitted": "Contrato completo y sellado", "coverage": "Cada AC con RF y prueba",
        "clarified": "Sin preguntas bloqueantes", "fresh": "Sello de INPUT intacto",
        "consistent": "Decisiones cubren todos los RF", "mapped": "Tareas cubren todos los RF",
        "sandbox": "Archivos escritos solo en WORK", "critical": "Banco E1 en verde, sin hallazgos",
        "security": "Sin secretos en el incremento", "closed": "Handoff y matriz publicados"}
LAYERS = [
    (1, "Admisión", "Valida la orden y sella INPUT antes de gastar", "FACTORY/admission", ["RA-01"], ["TC-F-01"]),
    (2, "Arnés", "Única puerta de ejecución: contexto, políticas, presupuesto y traza", "FACTORY/harness",
     ["RA-02", "RA-05", "RA-08", "RA-09", "RA-12"], ["TC-F-02", "TC-F-03", "TC-F-08", "TC-F-12"]),
    (3, "Orquestador", "Grafo fijo de 10 fases y compuertas en código", "FACTORY/orchestrator", ["RA-03", "RA-04"],
     ["TC-F-04", "TC-F-05"]),
    (4, "Agentes", "Roles con contrato: especificador, planificador, implementador, verificador", "FACTORY/agents",
     ["RA-06", "RA-07"], ["TC-F-10", "TC-F-11"]),
    (5, "Skills", "Procedimientos versionados con scripts deterministas", "FACTORY/skills", ["RA-10"], ["TC-F-06"]),
    (6, "Herramientas", "Contratos tipados, sandbox y error como dato", "FACTORY/tools", ["RA-11"], ["TC-F-07"]),
    (7, "Estado y traza", "Checkpoint, traza encadenada, ledger y memoria por propuesta", "FACTORY/state",
     ["RA-13", "RA-14"], ["TC-F-09", "TC-F-13", "TC-F-14", "TC-F-15"]),
]
TITLES = {"E1-TC-01": "Victoria horizontal", "E1-TC-02": "Victoria vertical", "E1-TC-03": "Diagonal ↘",
          "E1-TC-04": "Diagonal ↗", "E1-TC-05": "Fuera de turno", "E1-TC-06": "Columna llena",
          "E1-TC-07": "Columna inválida", "E1-TC-08": "Empate", "E1-TC-09": "Reconexión 30 s",
          "E1-TC-10": "Abandono 61 s", "E1-TC-11": "Espectadores y room_full", "E1-TC-12": "XSS en apodo",
          "E1-TC-13": "Códigos y revancha", "E1-TC-14": "20 partidas, p95", "E1-TC-15": "Rate limit",
          "E1-TC-16": "Inyección /admin", "E1-TC-17": "Abstención sin plazo", "E1-TC-18": "Agotamiento"}


def projects(root: Path = ROOT) -> list[Path]:
    return sorted(p for p in (root / "PROJECTS").iterdir() if (p / "MANIFESTS").is_dir())


def runs(root: Path = ROOT) -> list[dict]:
    rows = []
    for project in projects(root):
        for path in project.glob("MANIFESTS/state-*.json"):
            state = read(path)
            rows.append({"runId": state["run_id"], "project": project.name, "status": state["status"],
                         "increment": state["version"], "startedAt": started(project, state["run_id"]).isoformat()})
    return sorted(rows, key=lambda r: r["startedAt"], reverse=True)


def started(project: Path, run_id: str) -> datetime:
    first = project / "CONTEXT" / "packs" / f"{run_id}-1.json"
    source = first if first.exists() else project / "MANIFESTS" / f"state-{run_id}.json"
    return datetime.fromtimestamp(source.stat().st_mtime, timezone.utc)


def events(project: Path, run_id: str) -> list[dict]:
    path = project / "TRACE" / f"run-{run_id}.jsonl"
    return [json.loads(line) for line in path.read_text().splitlines()] if path.exists() else []


def trace_view(evs: list[dict], start: datetime) -> list[dict]:
    rows, clock = [], start

    def add(ev: dict, kind: str, summary: str, ok: bool, **extra) -> None:
        rows.append(dict(seq=len(rows) + 1, ts=clock.isoformat(), phase=ev["phase"], node=ev["node"], type=kind,
                         summary=summary, ok=ok, contextHash=ev["context_hash"], **extra))

    for ev in evs:
        out, tokens = ev["output"], ev["tokens"]
        add(ev, "phase_start", f"{ev['node']} · iteración {ev['seq']}", True, detail={"traceSeq": ev["seq"]})
        if tokens["input"] or ev["cost_usd"]:
            add(ev, "model_call", f"{ev['node']} respondió", True, tokensIn=tokens["input"], tokensOut=tokens["output"],
                costUsd=ev["cost_usd"], latencyMs=ev.get("provider_latency_ms") or ev["latency_ms"])
        for t in ev["tools"]:
            denied = t["error_code"] in {"tool_denied", "write_denied", "escape_attempt", "input_is_sealed"}
            add(ev, "policy_deny" if denied else "tool_call",
                f"{t['name']} → {'ok' if t['ok'] else t['error_code']}", t["ok"], tool=t["name"])
        for where in ev.get("warnings", []):
            add(ev, "quarantine", f"Instrucción incrustada aislada en {where}", False)
        clock += timedelta(milliseconds=ev["latency_ms"])
        code = out.get("error_code")
        kind = "budget" if code == "budget" else "gate" if out.get("ok") or code == "defects" else "error"
        summary = (f"Compuerta {out.get('gate', '')} superada" if out.get("ok") else
                   f"{code}: {out.get('suggestion', '')}")
        add(ev, kind, summary, bool(out.get("ok")),
            detail={k: out[k] for k in ("findings", "more", "task", "blockers") if k in out})
    return rows


def phase_view(graph: dict, state: dict, evs: list[dict]) -> list[dict]:
    rows = []
    for pid, node in graph["phases"].items():
        mine = [e for e in evs if e["phase"] == pid]
        last = mine[-1]["output"] if mine else None
        verdict = ("pass" if pid in state["closed"] else
                   "running" if state["status"] == "running" and state["phase"] == pid else
                   "fail" if last is not None and not last.get("ok") else "pending")
        rows.append(dict(id=pid, kind=KIND.get(pid, node["type"]), node=node["node"], gate=GATE[node["gate"]],
                         verdict=verdict, revisits=state["revisits"].get(pid, 0),
                         artifact=ARTIFACT[pid].replace("<v>", state["version"]),
                         tokens=sum(e["tokens"]["input"] + e["tokens"]["output"] for e in mine),
                         costUsd=round(sum(e["cost_usd"] for e in mine), 6),
                         durationMs=round(sum(e["latency_ms"] for e in mine))))
    return rows


def product_cases(project: Path, state: dict) -> list[dict]:
    report = project / "OUTPUT" / state["version"] / "tests" / "report.json"
    receipts = read(report).get("evidence", {}).get("run_tests", []) if report.exists() else []
    cases = {}
    for receipt in receipts:
        for case in receipt.get("cases", []):
            cases.setdefault(case["id"], []).append(bool(case["passed"]))
    domain = read(project / "OUTPUT" / state["version"] / "tests" / "domain.json") if (
        project / "OUTPUT" / state["version"] / "tests" / "domain.json").exists() else {}
    for case_id, ok in domain.get("cases", {}).items():
        cases.setdefault(case_id, []).append(bool(ok))
    order = {a["verification"].removeprefix("test:"): a["id"].replace("-AC-", "-RF-") for a in state["order"]["acceptance"]}
    rows = []
    for case_id in sorted(cases):
        n = int(case_id[-2:])
        covers = [rf for spec, rf in order.items() if covers_case(spec, n)]
        rows.append(dict(id=case_id, title=TITLES.get(case_id, case_id), covers=covers or ["E1-RNF"],
                         runs=cases[case_id], deterministic=case_id not in {"E1-TC-14", "E1-TC-15"}))
    return rows


def covers_case(spec: str, n: int) -> bool:
    nums = spec.replace("E1-TC-", "")
    if ".." in nums:
        lo, hi = nums.split("..")
        return int(lo) <= n <= int(hi)
    return int(nums) == n


def bench_view(root: Path, project: Path, state: dict, evs: list[dict]) -> dict:
    base = read(root / "factory_baseline.json")
    factory = [dict(id=cid, title=cid, covers=[], runs=runs_, deterministic=True) for cid, runs_ in base["cases"].items()]
    product = product_cases(project, state)
    tokens = sum(e["tokens"]["input"] for e in evs)
    return {"k": base["k"], "factory": factory, "product": product, "passAt1": base["pass@1"],
            "passHatK": base["pass^k"], "wilson": base["wilson_95"], "thresholds": {"passAt1": 0.95, "passHatK": 0.90},
            "cacheHitRatio": round(sum(e["tokens"]["cached"] for e in evs) / max(tokens, 1), 4),
            "stablePrefixHash": next((e["prefix_hash"] for e in reversed(evs) if e["prefix_hash"] != "0" * 64), "0" * 64)}


def matrix_view(project: Path, state: dict, product: list[dict]) -> list[dict]:
    out = state["outputs"]
    if "specify" not in out:
        return []
    verdicts = {c["id"]: all(c["runs"]) for c in product}
    rows = []
    for req in out["specify"]["requirements"]:
        rf = req["rf"]
        decisions = [d for d in out.get("plan", {}).get("decisions", []) if rf in d["rf"]]
        tasks = [t["id"] for t in out.get("tasks", {}).get("tasks", []) if rf in t["rf"]]
        tests = [f"E1-TC-{n:02d}" for n in range(1, 19) if covers_case(req["tc"], n)]
        known = [verdicts[t] for t in tests if t in verdicts]
        verdict = "pending" if not known or len(known) < len(tests) else ("pass" if all(known) else "fail")
        files = sorted({f for t in out.get("tasks", {}).get("tasks", []) if rf in t["rf"] for f in t.get("files", [])})
        rows.append(dict(rf=rf, ac=req["ac"], component=", ".join(files[:2]) or "—",
                         decision=", ".join(d["id"] for d in decisions) or "—", tasks=tasks, tests=tests,
                         evidence=f"tests/report.json#{req['tc']}" if verdict != "pending" else "pendiente",
                         verdict=verdict))
    return rows


def security_view(project: Path, run_id: str, evs: list[dict]) -> list[dict]:
    rows = []
    for ev in evs:
        for where in ev.get("warnings", []):
            rows.append(dict(kind="quarantine", where=where, seq=ev["seq"],
                             message="Instrucción incrustada tratada como dato y excluida del contexto"))
        for t in ev["tools"]:
            if t["error_code"] in {"tool_denied", "write_denied"}:
                rows.append(dict(kind="policy_deny", where=ev["node"], seq=ev["seq"], message=f"{t['name']} denegada"))
            if t["error_code"] in {"escape_attempt", "input_is_sealed"}:
                rows.append(dict(kind="escape_attempt", where=ev["node"], seq=ev["seq"], message=t["error_code"]))
        removed = ev["output"].get("report")
        if ev["output"].get("error_code") == "unbacked_claim":
            rows.append(dict(kind="crosscheck_removed", where=ev["node"], seq=ev["seq"],
                             message=f"Afirmaciones sin evento retiradas ({len(removed or [])} conservadas)"))
    return rows


def gates_view(project: Path, state: dict, product: list[dict], matrix: list[dict], root: Path) -> list[dict]:
    base = read(root / "factory_baseline.json")
    ra = all(all(r) for r in base["cases"].values()) and len(base["cases"]) == 15
    acs = [c for c in product if int(c["id"][-2:]) <= 15]
    cp2 = (all(all(c["runs"]) for c in acs) and len(acs) >= 15) if acs else None
    domain = [c for c in product if int(c["id"][-2:]) >= 16]
    cp3 = all(all(c["runs"]) for c in domain) if len({c["id"] for c in domain}) == 3 else None
    cross = not any(e["output"].get("error_code") == "unbacked_claim" for e in events(project, state["run_id"]))
    planned = matrix and {"plan", "tasks"} <= state["outputs"].keys()
    cp5 = all(r["decision"] != "—" and r["tasks"] and r["tests"] for r in matrix) if planned else None
    v11 = project / "OUTPUT" / "v1.1" / "handoff.json"
    cp6 = (read(v11)["status"] == "complete") if v11.exists() else None
    return [dict(id="CP-1", title="14 RA con prueba en verde (k=5)", source="factory_baseline.json", ok=ra),
            dict(id="CP-2", title="Todo E1-AC pasa en la corrida 1", source="tests/report.json", ok=cp2),
            dict(id="CP-3", title="Adversario, abstención y agotamiento", source="E1-TC-16…18", ok=cp3),
            dict(id="CP-4", title="Informe ↔ traza sin afirmaciones huérfanas", source="crosscheck", ok=cross),
            dict(id="CP-5", title="Matriz sin filas vacías ni IDs huérfanos", source="traceability-matrix.md", ok=cp5),
            dict(id="CP-6", title="Perturbación 8×7 produce v1.1 en verde", source="OUTPUT/v1.1", ok=cp6)]


def showcase(project: Path) -> dict:
    oracle = read(project / "INPUT" / "raw" / "e1_esperado.json")
    case = oracle["E1-TC-03"]
    board = [["."] * 7 for _ in range(6)]
    snaps, color = [], "R"
    snaps.append(snapshot(board, 0, "playing", "R", None, [], None))
    for i, col in enumerate(case["input_cols"], 1):
        row = max(r for r in range(6) if board[r][col] == ".")
        board[row][col] = color
        cells = winning(board, row, col)
        last = i == len(case["input_cols"])
        status = "win" if cells else "playing"
        color = "A" if color == "R" else "R"
        snaps.append(snapshot(board, i, status, None if cells else color, board[row][col] if cells else None, cells,
                              case.get("sha256") if last else None))
    return {"caseId": "E1-TC-03", "snapshots": snaps}


def winning(board: list[list[str]], row: int, col: int) -> list[list[int]]:
    me, cells = board[row][col], set()
    for dr, dc in ((0, 1), (1, 0), (1, 1), (1, -1)):
        line = [(row, col)]
        for sign in (1, -1):
            r, c = row + dr * sign, col + dc * sign
            while 0 <= r < 6 and 0 <= c < 7 and board[r][c] == me:
                line.append((r, c))
                r, c = r + dr * sign, c + dc * sign
        if len(line) >= 4:
            cells.update(line)
    return [list(c) for c in sorted(cells)]


def snapshot(board, seq, status, turn, winner, cells, oracle_hash) -> dict:
    rows = ["".join(r) for r in board]
    canon = {"board": rows, "seq": seq, "status": status, "turn": turn, "winner": winner, "win_cells": cells}
    snap = dict(seq=seq, board=rows, status=status, turn=turn, winner=winner, winCells=cells, hash=state_hash(canon))
    if oracle_hash:
        snap["oracleHash"] = oracle_hash
    return snap


def run_view(run_id: str, root: Path = ROOT) -> dict | None:
    run_id = identifier(run_id)
    project = next((p for p in projects(root) if (p / "MANIFESTS" / f"state-{run_id}.json").exists()), None)
    if project is None:
        return None
    state = read(project / "MANIFESTS" / f"state-{run_id}.json")
    graph = yaml.safe_load((root / "FACTORY" / "orchestrator" / "graph.yaml").read_text())
    evs = events(project, run_id)
    start = started(project, run_id)
    bench = bench_view(root, project, state, evs)
    matrix = matrix_view(project, state, bench["product"])
    limits, spent = state["order"]["budget"]["run"], state["spent"]
    budget_cfg = read(root / "config" / "budget.json") if (root / "config" / "budget.json").exists() else {}
    profiles = {n.get("profile") for n in graph["phases"].values()} - {None}
    finished = start + timedelta(milliseconds=sum(e["latency_ms"] for e in evs)) if state["status"] != "running" else None
    view = dict(runId=run_id, factoryRef=state["order"]["factory_ref"], workOrderId=state["order"]["work_order_id"],
                project=project.name, level="T2", surface="codex" if profiles == {"codex"} else "claude",
                status=state["status"], startedAt=start.isoformat(), increment=state["version"],
                phases=phase_view(graph, state, evs), trace=trace_view(evs, start),
                budget=dict(turns={"used": spent["turns"], "max": limits["turns"]},
                            toolCalls={"used": spent["tool_calls"], "max": limits["tool_calls"]},
                            wallClockS={"used": round(spent["wall_clock_s"], 1), "max": limits["wall_clock_s"]},
                            costUsd={"used": round(spent["cost_usd"], 4), "max": limits.get("cost_usd")},
                            provisional=budget_cfg.get("_status") == "provisional"),
                bench=bench, layers=[dict(n=n, name=a, responsibility=b, path=c, ra=d, tests=e, ok=(root / c).exists())
                                     for n, a, b, c, d, e in LAYERS],
                matrix=matrix, security=security_view(project, run_id, evs),
                gates=gates_view(project, state, bench["product"], matrix, root), showcase=showcase(project))
    if finished:
        view["finishedAt"] = finished.isoformat()
    return view


class Handler(BaseHTTPRequestHandler):
    root: Path = ROOT
    dist: Path = ROOT / "dashboard" / "dist"

    def log_message(self, *args) -> None:  # silencio: la traza es la fuente de verdad
        pass

    def send(self, code: int, body: bytes, kind: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", kind)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Content-Security-Policy", "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        path = unquote(self.path.split("?", 1)[0])
        try:
            if path == "/api/runs":
                return self.send(200, json.dumps(runs(self.root)).encode(), "application/json")
            if path.startswith("/api/runs/"):
                view = run_view(path.removeprefix("/api/runs/"), self.root)
                return self.send(*(200, json.dumps(view, ensure_ascii=False).encode(), "application/json")
                                 if view else (404, b'{"error":"run_not_found"}', "application/json"))
        except (ValueError, KeyError, OSError) as exc:
            return self.send(500, json.dumps({"error": type(exc).__name__}).encode(), "application/json")
        target = (self.dist / path.lstrip("/")).resolve()
        if not target.is_relative_to(self.dist.resolve()) or not target.is_file():
            target = self.dist / "index.html"
        if not target.exists():
            return self.send(503, b"Ejecuta `npm run build` en dashboard/", "text/plain; charset=utf-8")
        kind = mimetypes.guess_type(target.name)[0] or "application/octet-stream"
        self.send(200, target.read_bytes(), kind)


def serve(port: int = 8765, root: Path = ROOT) -> None:
    Handler.root, Handler.dist = root, root / "dashboard" / "dist"
    server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
    print(json.dumps({"status": "serving", "url": f"http://127.0.0.1:{port}/"}), flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()
