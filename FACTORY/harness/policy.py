"""Registro estático, sin importaciones desde el manifiesto."""
from pathlib import Path

from jsonschema import Draft202012Validator

from FACTORY import agents, skills
from .storage import ROOT, failure, identifier, read, safe, schema


class PolicyEngine:
    def __init__(self, root: Path = ROOT):
        self.root = root
        self.tools = {}
        if read(root / "mcp.policy.json")["default"] != "deny":
            raise ValueError("Se requiere default deny")
        for spec in read(root / "tools.manifest.json")["tools"]:
            schema("tool_spec").validate(spec)
            for key in ("input_schema", "output_schema"):
                Draft202012Validator.check_schema(spec[key])
            if spec["id"] in self.tools:
                raise ValueError("Herramienta duplicada")
            self.tools[spec["id"]] = spec

    def agent(self, name: str) -> dict:
        path = safe(self.root, f"FACTORY/agents/{identifier(name)}.yaml")
        spec = agents.parse(path.read_text())
        schema("agent_spec").validate(spec)
        if spec["id"] != name:
            raise ValueError("AgentSpec no coincide con el nombre")
        return spec

    def skill(self, name: str, allowed: set[str]) -> dict:
        path = safe(self.root, f"FACTORY/skills/{identifier(name)}/SKILL.md")
        spec = skills.parse(path.read_text(), allowed.intersection(self.tools))
        if spec["name"] != name:
            raise ValueError("Skill no coincide con el directorio")
        return spec

    def authorize(self, name: str, role: str, allowed: list[str], phase: str) -> dict:
        spec = self.tools.get(name)
        if not spec or role not in spec["roles"] or name not in allowed:
            return failure("tool_denied", "Selecciona una herramienta autorizada para este rol.")
        if spec["effect"] == "write_work" and phase != "implement":
            return failure("write_denied", "Solo implement puede preparar archivos.")
        return {"ok": True}
