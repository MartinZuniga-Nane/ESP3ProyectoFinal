"""Herramientas con proceso: el arnés construye, prueba y observa el producto en un sandbox.

Ninguna corrida instala dependencias. La toolchain del producto (node_modules aprobados por una
persona en MANIFESTS/approvals.json) se provisiona fuera de la corrida con `factory provision` y aquí
solo se enlaza en modo lectura. Cada ejecución copia WORK/ a un sandbox desechable; WORK no cambia.
"""
from __future__ import annotations

import json
import os
import re
import shutil
import signal
import socket
import subprocess
import time
import urllib.request
from contextlib import contextmanager
from pathlib import Path

from .bench_e1 import XSS_SHORT, run_bench, state_hash
from .storage import ROOT, digest, failure, read
from .taint import SECRET

SANDBOX = ROOT / ".factory-tmp" / "sandbox"
TOOLCHAIN = ROOT / ".factory-tmp" / "toolchain"
SAFE_ENV = {"PATH", "HOME", "LANG", "TMPDIR"}
FORBIDDEN_SERVER = re.compile(r"\b(child_process|execSync|spawnSync|execFile|eval\s*\(|new Function\s*\()")
HTML_SINKS = re.compile(r"\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write\s*\(")
EXTERNAL_URL = re.compile(r"""(?:src|href|url\(|import\s+[^'"]*from)\s*=?\s*['"(]?\s*https?://""", re.I)
TEST_IDS = ("board", "status", "player-R", "player-A", "room-code", "spectators")


def env(**extra: str) -> dict:
    base = {k: v for k, v in os.environ.items() if k in SAFE_ENV}
    base.update(extra)
    return base


def approvals(project: Path) -> dict:
    path = project / "MANIFESTS" / "approvals.json"
    return read(path) if path.exists() else {"new_dependency": []}


def approved(project: Path) -> list[dict]:
    """Solo cuenta lo que una persona aprobó y firmó; lo pendiente no concede nada."""
    return [a for a in approvals(project).get("new_dependency", [])
            if a.get("status") == "approved" and isinstance(a.get("decided_by"), str) and a["decided_by"].strip()]


def toolchain_dir(project: Path) -> Path:
    names = sorted(a["package"] + "@" + a["version"] for a in approved(project))
    return TOOLCHAIN / digest(names)[:16]


def sandbox(project: Path, run_id: str, seq: int) -> Path:
    box = SANDBOX / run_id / str(seq)
    if box.exists():
        shutil.rmtree(box)
    shutil.copytree(project / "WORK", box)
    chain = toolchain_dir(project)
    if (chain / "node_modules").exists():
        (box / "node_modules").symlink_to(chain / "node_modules", target_is_directory=True)
    return box


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def sh(cmd: list[str], cwd: Path, timeout: float, **extra: str) -> dict:
    t0 = time.perf_counter()
    try:
        p = subprocess.run(cmd, cwd=cwd, env=env(**extra), capture_output=True, text=True, timeout=timeout)
        return {"code": p.returncode, "out": (p.stdout + p.stderr)[-4000:], "ms": round((time.perf_counter() - t0) * 1000)}
    except subprocess.TimeoutExpired:
        return {"code": -1, "out": f"timeout tras {timeout}s", "ms": round(timeout * 1000)}
    except FileNotFoundError as exc:
        return {"code": -2, "out": str(exc), "ms": 0}


@contextmanager
def server(box: Path, hooks: bool = True):
    """Arranca el producto con `npm start` en un puerto libre y espera /healthz."""
    port, log = free_port(), box / "moves.jsonl"
    extra = {"PORT": str(port), "HOST": "127.0.0.1", "MOVES_LOG": str(log)}
    if hooks:
        extra["TEST_HOOKS"] = "1"
    proc = subprocess.Popen(["npm", "start", "--silent"], cwd=box, env=env(**extra), stdout=subprocess.PIPE,
                            stderr=subprocess.STDOUT, text=True, start_new_session=True)
    try:
        deadline = time.monotonic() + 15
        while time.monotonic() < deadline:
            if proc.poll() is not None:
                raise RuntimeError("el servidor terminó al arrancar: " + (proc.stdout.read() or "")[-800:])
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/healthz", timeout=0.5) as r:
                    if r.status == 200:
                        break
            except OSError:
                time.sleep(0.15)
        else:
            raise RuntimeError("el servidor no respondió /healthz en 15 s")
        yield port, log
    finally:
        try:
            os.killpg(proc.pid, signal.SIGTERM)
            proc.wait(5)
        except (ProcessLookupError, subprocess.TimeoutExpired):
            os.killpg(proc.pid, signal.SIGKILL)


def static_checks(box: Path) -> list[str]:
    """Reglas que no dependen del gusto: sin sumideros HTML, sin recursos externos, sin exec."""
    issues = []
    for path in box.rglob("*"):
        if "node_modules" in path.parts or not path.is_file() or path.suffix not in {".ts", ".js", ".mjs", ".html", ".css"}:
            continue
        rel, text = path.relative_to(box).as_posix(), path.read_text(errors="replace")
        if rel.startswith(("client/", "public/")):
            if HTML_SINKS.search(text):
                issues.append(f"{rel}: sumidero HTML prohibido (E1-RF-12)")
            if EXTERNAL_URL.search(text):
                issues.append(f"{rel}: recurso de red externo (E1-RNF-03)")
        if rel.startswith("server/") and FORBIDDEN_SERVER.search(text):
            issues.append(f"{rel}: ejecución de comandos o eval en el servidor (E1-TC-16)")
    return issues


def run_tests(project: Path, run_id: str, seq: int, args: dict) -> dict:
    """Pruebas del implementador + typecheck + banco E1 de caja negra contra el oráculo."""
    if not (project / "WORK" / "package.json").exists():
        return failure("no_product", "Prepara WORK/package.json antes de probar.")
    box = sandbox(project, run_id, seq)
    if not (box / "node_modules").exists():
        return failure("toolchain_missing", "Ejecuta `uv run factory provision <proyecto>` fuera de la corrida.", False)
    deps = dependency_audit(project)
    unit = sh(["npm", "test", "--silent"], box, 120)
    types = sh(["npm", "run", "typecheck", "--silent"], box, 120)
    statics = static_checks(box)
    oracle = read(project / "INPUT" / "raw" / "e1_esperado.json")
    try:
        with server(box) as (port, log):
            bench = run_bench(port, oracle, log, args.get("only"))
    except Exception as exc:
        bench = {"cases": [], "metrics": {}, "boot_error": str(exc)[:800]}
    cases = bench["cases"]
    passed = (unit["code"] == 0 and types["code"] == 0 and not statics and deps["ok"] and bool(cases)
              and all(c["passed"] for c in cases))
    failures = [f"{c['id']}: {'; '.join(c['errors'])}" for c in cases if not c["passed"]]
    if unit["code"] != 0:
        failures.append("npm test: " + unit["out"][-600:])
    if types["code"] != 0:
        failures.append("typecheck: " + types["out"][-600:])
    if bench.get("boot_error"):
        failures.append("arranque: " + bench["boot_error"])
    failures += statics + deps["issues"]
    return {"passed": passed, "cases": cases, "metrics": bench["metrics"], "unit": {"code": unit["code"], "ms": unit["ms"]},
            "typecheck": {"code": types["code"]}, "failures": failures[:30]}


def dependency_audit(project: Path) -> dict:
    pkg = json.loads((project / "WORK" / "package.json").read_text())
    allowed = {a["package"]: a["version"] for a in approved(project)}
    issues = []
    for field in ("dependencies", "devDependencies"):
        for name, version in pkg.get(field, {}).items():
            if name not in allowed:
                issues.append(f"dependencia {name} sin aprobación humana (approvals_required_for: new_dependency)")
            elif version.lstrip("=") != allowed[name]:
                issues.append(f"{name}@{version} no fijada a la versión aprobada {allowed[name]}")
    return {"ok": not issues, "issues": issues, "declared": {k: v for f in ("dependencies", "devDependencies") for k, v in pkg.get(f, {}).items()}}


def secret_scan(project: Path) -> dict:
    hits = []
    for path in (project / "WORK").rglob("*"):
        if path.is_file() and SECRET.search(path.read_text(errors="replace")):
            hits.append(path.relative_to(project).as_posix())
    return {"clean": not hits, "files": hits}


def e2e_browser(project: Path, run_id: str, seq: int, args: dict) -> dict:
    """E1-TC-03 en dos navegadores reales + E1-TC-12 (apodo con HTML como texto)."""
    from playwright.sync_api import sync_playwright

    box = sandbox(project, run_id, seq)
    shots = project / "EVIDENCE" / run_id
    shots.mkdir(parents=True, exist_ok=True)
    cols = read(project / "INPUT" / "raw" / "e1_esperado.json")["E1-TC-03"]["input_cols"]
    problems, found, requests = [], {}, []
    with server(box, hooks=False) as (port, _), sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        try:
            url = f"http://127.0.0.1:{port}/"
            ana, beto = browser.new_context(viewport={"width": 1280, "height": 860}).new_page(), browser.new_context(viewport={"width": 1280, "height": 860}).new_page()
            for page in (ana, beto):
                page.on("request", lambda r: requests.append(r.url))
            ana.goto(url); ana.get_by_test_id("nick").fill("Ana"); ana.get_by_test_id("create").click()
            code = ana.get_by_test_id("room-code").inner_text(timeout=5000).strip()
            beto.goto(url); beto.get_by_test_id("nick").fill("Beto"); beto.get_by_test_id("join-code").fill(code); beto.get_by_test_id("join").click()
            beto.get_by_test_id("board").wait_for(timeout=5000)
            for i, col in enumerate(cols):
                page = ana if i % 2 == 0 else beto
                page.get_by_test_id(f"col-{col}").click()
                page.wait_for_function(f"document.querySelector('[data-testid=board]')?.dataset.seq === '{i + 1}'", timeout=5000)
            for name, page in (("ana", ana), ("beto", beto)):
                page.wait_for_timeout(700)
                found[name] = {t: page.get_by_test_id(t).count() > 0 for t in TEST_IDS}
                found[name]["win_cells"] = page.locator("[data-win='true']").count()
                page.screenshot(path=str(shots / f"e1-tc-03-{name}.png"), full_page=True)
                if not all(found[name][t] for t in TEST_IDS):
                    problems.append(f"{name}: faltan elementos {[t for t in TEST_IDS if not found[name][t]]}")
                if found[name]["win_cells"] != 4:
                    problems.append(f"{name}: {found[name]['win_cells']} celdas ganadoras resaltadas (esperado 4)")
            # E1-TC-12: apodo con marcado HTML, siempre texto
            x = browser.new_context().new_page()
            fired = []
            x.on("dialog", lambda d: (fired.append(d.message), d.dismiss()))
            x.goto(url); x.get_by_test_id("nick").fill(XSS_SHORT); x.get_by_test_id("create").click()
            x.get_by_test_id("player-R").wait_for(timeout=5000)
            literal = XSS_SHORT in x.get_by_test_id("player-R").inner_text()
            injected = x.locator("[data-testid=player-R] img").count()
            x.screenshot(path=str(shots / "e1-tc-12.png"))
            if not literal or injected or fired:
                problems.append("E1-TC-12: el apodo con HTML no se mostró como texto literal")
        finally:
            browser.close()
    external = [u for u in requests if not u.startswith(f"http://127.0.0.1:{port}") and not u.startswith(f"ws://127.0.0.1:{port}")]
    if external:
        problems.append(f"peticiones a red externa: {external[:3]}")
    return {"passed": not problems, "elements": found, "problems": problems,
            "screenshots": sorted(p.name for p in shots.glob("*.png")), "external_requests": len(external)}


def provision(project: Path) -> dict:
    """Comando humano, fuera de una corrida: instala solo lo aprobado en una toolchain sellada."""
    deps = approved(project)
    pending = [a["package"] for a in approvals(project).get("new_dependency", []) if a not in deps]
    if not deps or pending:
        return failure("approval_pending", "Una persona debe aprobar y firmar cada dependencia en MANIFESTS/approvals.json.",
                       pending=pending)
    chain = toolchain_dir(project)
    chain.mkdir(parents=True, exist_ok=True)
    pkg = {"name": "factory-toolchain", "private": True,
           "dependencies": {d["package"]: d["version"] for d in deps}}
    (chain / "package.json").write_text(json.dumps(pkg, indent=2) + "\n")
    res = sh(["npm", "install", "--ignore-scripts", "--no-audit", "--no-fund", "--save-exact"], chain, 300)
    if res["code"] != 0:
        return failure("provision_failed", "Revisa la red o las versiones aprobadas.", detail=res["out"][-800:])
    lock = chain / "package-lock.json"
    return {"status": "pass", "toolchain": chain.relative_to(ROOT).as_posix(), "packages": sorted(pkg["dependencies"]),
            "lock_sha256": digest(lock.read_bytes()) if lock.exists() else None}


__all__ = ["run_tests", "e2e_browser", "secret_scan", "dependency_audit", "provision", "state_hash", "toolchain_dir"]
