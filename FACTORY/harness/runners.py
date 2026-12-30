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

from . import bench_ws, game
from .bench_ws import XSS_SHORT
from .storage import ROOT, digest, failure, read, write
from .taint import SECRET

SANDBOX = ROOT / ".factory-tmp" / "sandbox"
TOOLCHAIN = ROOT / ".factory-tmp" / "toolchain"
SAFE_ENV = {"PATH", "HOME", "LANG", "TMPDIR"}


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
        except ProcessLookupError:
            pass
        except subprocess.TimeoutExpired:
            try:
                os.killpg(proc.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass


def static_checks(box: Path, card: game.Game) -> list[str]:
    """Ejecuta los scripts deterministas de las skills sobre los archivos del sandbox."""
    from FACTORY.skills.game_ui.check import check as ui_check
    from FACTORY.skills.product_contract.check import check as contract_check

    files = {}
    for path in box.rglob("*"):
        if "node_modules" in path.parts or not path.is_file():
            continue
        if path.suffix in {".ts", ".js", ".mjs", ".html", ".css", ".json"}:
            files[path.relative_to(box).as_posix()] = path.read_text(errors="replace")
    return contract_check(files, card.id) + ui_check(files, card.id, card.colors, card["click"].split("{", 1)[0])


def precheck(project: Path, box: Path) -> list[str]:
    """Contrato estático y dependencias aprobadas: condición para ejecutar cualquier código generado."""
    return static_checks(box, game.load(project)) + dependency_audit(project)["issues"]


def run_tests(project: Path, run_id: str, seq: int, args: dict) -> dict:
    """Pruebas del implementador + typecheck + banco de caja negra contra el oráculo de la orden."""
    if not (project / "WORK" / "package.json").exists():
        return failure("no_product", "Prepara WORK/package.json antes de probar.")
    box = sandbox(project, run_id, seq)
    if not (box / "node_modules").exists():
        return failure("toolchain_missing", "Ejecuta `uv run factory provision <proyecto>` fuera de la corrida.", False)
    deps = dependency_audit(project)
    card = game.load(project)
    statics = static_checks(box, card)
    if statics or not deps["ok"]:
        # El código generado no se ejecuta si incumple el contrato estático o trae dependencias sin aprobar.
        return {"passed": False, "cases": [], "metrics": {}, "unit": {"code": None, "ms": 0}, "typecheck": {"code": None},
                "failures": precheck(project, box)[:30]}
    unit = sh(["npm", "test", "--silent"], box, 120)
    types = sh(["npm", "run", "typecheck", "--silent"], box, 120)
    oracle = read(project / card["oracle"])
    try:
        with server(box) as (port, log):
            bench = bench_ws.run(card, port, oracle, log, args.get("only"))
    except Exception as exc:
        bench = {"cases": [], "metrics": {}, "boot_error": str(exc)[:800]}
    if bench.get("frames"):
        write(project / "EVIDENCE" / run_id / str(seq) / "game.json", bench["frames"])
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
    """La partida del caso E2E de la ficha en dos navegadores reales + TC-12 (apodo con HTML como texto).

    Un fallo del producto (selector ausente, espera agotada, servidor caído) es un recibo negativo que
    vuelve a implement; solo la falta de infraestructura (Chrome) se propaga como error de herramienta.
    """
    from playwright.sync_api import Error as PlaywrightError, sync_playwright

    box = sandbox(project, run_id, seq)
    blocked = precheck(project, box)
    if blocked:  # misma condición que run_tests: nada se ejecuta sin pasar el contrato estático
        return {"passed": False, "elements": {}, "problems": blocked[:30], "screenshots": [], "external_requests": 0}
    shots = project / "EVIDENCE" / run_id / str(seq)
    shots.mkdir(parents=True, exist_ok=True)
    card = game.load(project)
    script, (first, second) = card["e2e"], card.colors
    exp = read(project / card["oracle"])[script["case"]]
    moves = card.moves(exp)
    turns = card.turns(exp, len(moves))
    ids = ("board", "status", f"player-{first}", f"player-{second}", "room-code", "spectators")
    label = f"player-{first}"
    problems, found, requests = [], {}, []

    # Esperas por locator, nunca por wait_for_function: la CSP del producto (script-src 'self') prohíbe evaluar strings.
    def seq_is(page, value: int) -> None:
        page.locator(f"[data-testid=board][data-seq='{value}']").wait_for(state="attached", timeout=5000)

    def counts(name: str, page, wanted: dict, when: str) -> dict:
        """Elementos que la ficha exige ver (celdas ganadoras, fichas, jugadas legales)."""
        for selector, count in wanted.values():
            if count:
                page.locator(selector).nth(count - 1).wait_for(state="visible", timeout=3000)
        seen = {key: page.locator(selector).count() for key, (selector, _) in wanted.items()}
        problems.extend(f"{name}: {key} = {seen[key]} {when} (esperado {count})"
                        for key, (_, count) in wanted.items() if seen[key] != count)
        return seen

    with sync_playwright() as p:
        browser = p.chromium.launch(channel="chrome", headless=True)
        try:
            with server(box, hooks=False) as (port, _):
                url = f"http://127.0.0.1:{port}/"
                pages = [browser.new_context(viewport={"width": 1280, "height": 860}).new_page() for _ in range(3)]
                ana, beto, x = pages
                for page in pages:
                    page.on("request", lambda r: requests.append(r.url))
                ana.goto(url); ana.get_by_test_id("nick").fill("Ana"); ana.get_by_test_id("create").click()
                chip = ana.get_by_test_id("room-code").filter(has_text=re.compile(r"\b[A-Z2-9]{6}\b"))
                chip.wait_for(timeout=5000)
                code = re.search(r"\b[A-Z2-9]{6}\b", chip.inner_text()).group(0)
                beto.goto(url); beto.get_by_test_id("nick").fill("Beto"); beto.get_by_test_id("join-code").fill(code)
                beto.get_by_test_id("join").click()
                beto.get_by_test_id("board").wait_for(timeout=5000)
                if script["start"]:
                    for name, page in (("ana", ana), ("beto", beto)):
                        seq_is(page, 0)
                        counts(name, page, script["start"], "al empezar")
                for i, (color, played) in enumerate(zip(turns, moves, strict=True)):
                    (ana if color == first else beto).get_by_test_id(card.control(played)).click()
                    for page in (ana, beto):  # el siguiente clic espera a que ambos navegadores tengan el estado
                        seq_is(page, i + 1)
                    if i + 1 == len(moves) // 2:
                        ana.screenshot(path=str(shots / f"{script['case'].lower()}-medio.png"), full_page=True)
                for name, page in (("ana", ana), ("beto", beto)):
                    seen = counts(name, page, script["final"], "al terminar")
                    found[name] = {t: page.get_by_test_id(t).first.is_visible() if page.get_by_test_id(t).count() else False
                                   for t in ids}
                    page.screenshot(path=str(shots / f"{script['case'].lower()}-{name}.png"), full_page=True)
                    if not all(found[name].values()):
                        problems.append(f"{name}: elementos ausentes u ocultos {[t for t in ids if not found[name][t]]}")
                    found[name] |= seen
                # TC-12: apodo con marcado HTML, siempre texto
                fired = []
                x.on("dialog", lambda d: (fired.append(d.message), d.dismiss()))
                x.goto(url); x.get_by_test_id("nick").fill(XSS_SHORT); x.get_by_test_id("create").click()
                x.get_by_test_id(label).wait_for(timeout=5000)
                literal = XSS_SHORT in x.get_by_test_id(label).inner_text()
                injected = x.locator(f"[data-testid={label}] img").count()
                x.screenshot(path=str(shots / f"{card.id.lower()}-tc-12.png"))
                if not literal or injected or fired:
                    problems.append(f"{card.id}-TC-12: el apodo con HTML no se mostró como texto literal")
        except (PlaywrightError, RuntimeError, AttributeError) as exc:
            problems.append(f"E2E interrumpido por el producto: {type(exc).__name__}: {str(exc)[:400]}")
            port = port if "port" in locals() else 0
        finally:
            browser.close()
    local = (f"http://127.0.0.1:{port}", f"ws://127.0.0.1:{port}")
    external = [u for u in requests if not u.startswith(local) and not u.startswith(("data:", "blob:", "about:"))]
    if external:
        problems.append(f"peticiones a red externa: {external[:3]}")
    return {"passed": not problems, "elements": found, "problems": problems,
            "screenshots": sorted(p.relative_to(project / "EVIDENCE").as_posix() for p in shots.glob("*.png")),
            "external_requests": len(external)}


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


__all__ = ["run_tests", "e2e_browser", "secret_scan", "dependency_audit", "provision", "toolchain_dir"]
