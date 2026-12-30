"""Análisis estático del límite de E/S y consistencia de registros."""
import ast
import re
from pathlib import Path

import yaml
from jsonschema import Draft202012Validator

from FACTORY.orchestrator.engine import validate_graph
from FACTORY.tools import HANDLERS
from .policy import PolicyEngine
from .storage import ROOT, read, safe

FORBIDDEN = {"os", "io", "pathlib", "shutil", "tempfile", "subprocess", "socket", "requests", "http",
             "urllib", "httpx", "aiohttp", "openai", "anthropic", "ftplib", "importlib", "builtins"}
IO = {"open", "read_text", "write_text", "read_bytes", "write_bytes", "mkdir", "rglob", "glob",
      "unlink", "urlopen", "popen", "system", "exec", "eval", "__import__", "generate"}


GAME_ID = re.compile(r"\bE\d+-(?:AC|RF|RNF|TC)-")  # la fábrica no nombra requisitos ni casos de ningún juego


def violations(path: Path) -> list[int]:
    found = set()
    for node in ast.walk(ast.parse(path.read_text())):
        names = []
        if isinstance(node, ast.Import):
            names = [item.name for item in node.names]
        if isinstance(node, ast.ImportFrom):
            names = [node.module or ""]
        if any(n.split(".")[0] in FORBIDDEN or "harness." in n for n in names):
            found.add(node.lineno)
        if isinstance(node, ast.Call) and (getattr(node.func, "id", "") in IO or getattr(node.func, "attr", "") in IO):
            found.add(node.lineno)
    return sorted(found)


def manifests(root: Path) -> list[str]:
    errors = []
    policy = PolicyEngine(root)
    config = read(root / "factory.manifest.json")
    components = config["componentes_incluidos"]
    discarded = config["componentes_evaluados_y_descartados"]
    expected = {"admission", "harness", "orchestrator", "agents", "skills", "tools", "state"}
    if (config["nivel"] != "T2" or not config["id"] or {r["id"] for r in components} != expected
            or not all(r["falla_que_cierra"] for r in components)
            or {r["id"] for r in discarded} != {"agente_seguridad", "agente_documentacion", "orquestador_con_modelo"}
            or not all(r["medicion_que_lo_reabre"] and r["motivo"] for r in discarded)
            or not all(0 < config["promotion_gate"][k] <= 1 for k in ("min_pass_at_1", "min_pass_hat_5"))):
        errors.append("factory.manifest.json")
    if read(root / "mcp.policy.json") != {"default": "deny", "servers": [], "version": "1.0.0"}:
        errors.append("mcp.policy.json")
    for name, spec in policy.tools.items():
        if (spec["effect"] == "write_work" and name != "fs_work") or (
                spec["effect"] == "read_only" and name not in HANDLERS):
            errors.append("handler:" + name)
    budgets = read(root / "budgets.manifest.json")
    if (set(budgets["dimensions"]) != {"cost_usd", "turns", "tool_calls", "wall_clock_s"}
            or budgets["on_exhaustion"] != "partial_resume"
            or not all(budgets["context_budget_tokens"][k] > 0 for k in ("data", "prefix"))):
        errors.append("budgets.manifest.json")
    profiles = read(root / "models.manifest.json")["profiles"]
    if {v["provider"] for v in profiles.values()} != {"replay", "claude_cli", "codex_cli"}:
        errors.append("models.manifest.json")
    graph = yaml.safe_load((root / "FACTORY/orchestrator/graph.yaml").read_text())
    validate_graph(graph)
    for phase, node in graph["phases"].items():
        if node["type"] == "model":
            profile = profiles[node["profile"]]
            if budgets["reserve_usd"][phase] <= 0 or node["node"] not in config["roles"]:
                errors.append(phase)
            if profile["provider"] == "replay":
                if not read(safe(root, profile["recording"]))[phase]:
                    errors.append("replay:" + phase)
            else:
                policy.agent(node["node"])
    for path in (root / "FACTORY/agents").glob("*.yaml"):
        agent = policy.agent(path.stem)
        for skill in agent.get("skills", []):
            policy.skill(skill, set(agent["allowed_tools"]))
    for path in (root / "FACTORY/skills").glob("*/SKILL.md"):
        policy.skill(path.parent.name, set(policy.tools))
    surfaces = read(root / "surfaces.manifest.json")
    if surfaces["harness"] != "FACTORY.harness.run":
        errors.append("surfaces.manifest.json")
    for name, file, provider in (("Codex", "AGENTS.md", "codex_cli"), ("Claude Code", "CLAUDE.md", "claude_cli")):
        row = surfaces["surfaces"][name]
        if (row["instructions"] != file or row["provider"] != provider or not row["url"].startswith("https://")
                or not row["verified"] or not row["limits"] or not (root / file).is_file()):
            errors.append(file)
    return errors


def doctor(root: Path = ROOT) -> dict:
    errors = []
    files = sorted((root / "FACTORY").rglob("*.py"))
    for path in files:
        if path.relative_to(root / "FACTORY").parts[0] != "harness":
            errors.extend(f"{path.relative_to(root)}:{line}" for line in violations(path))
    for path in sorted((root / "FACTORY").rglob("*")):
        if path.suffix in {".py", ".yaml", ".md"}:
            errors.extend(f"{path.relative_to(root)}:{n}: identificador de un juego"
                          for n, line in enumerate(path.read_text().splitlines(), 1) if GAME_ID.search(line))
    schemas = list((root / "schemas").glob("*.json"))
    required = {"agent_spec", "context_pack", "factory_baseline", "game", "handoff", "increment_manifest",
                "memory_proposal", "run_state", "tool_spec", "trace_event", "work_order"}
    errors.extend(f"schemas/{name}.json" for name in sorted(required - {p.stem for p in schemas}))
    for path in schemas:
        Draft202012Validator.check_schema(read(path))
    try:
        errors.extend(manifests(root))
    except Exception as exc:
        errors.append(f"Verifica las definiciones de manifiestos y grafo ({type(exc).__name__}).")
    return {"status": "fail" if errors else "pass", "files": len(files), "schemas": len(schemas),
            "manifests": 6, "errors": errors}
