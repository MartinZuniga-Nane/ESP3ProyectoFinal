"""I1, I4, I5 e inmutabilidad de la fábrica durante la corrida."""
import re
from dataclasses import dataclass
from pathlib import Path

from . import memory_gate
from .storage import failure, safe, write


@dataclass(frozen=True)
class PathResolver:
    project: Path
    factory: Path

    def resolve(self, logical: str, *, phase: str, writing: bool = False,
                version: str = "v1.0", data: object = None) -> dict:
        root, _, rel = logical.partition(":")
        if root not in {"factory", "project"}:
            return failure("unknown_root", "Usa project: o factory:.")
        try:
            path = safe(self.project if root == "project" else self.factory, rel)
        except (ValueError, RuntimeError, OSError):
            return failure("escape_attempt", "Usa una ruta relativa sin enlaces ni saltos.")
        zone = rel.split("/")[0]
        allowed = {"ok": True, "path": path}
        if root == "factory":
            if writing:
                return failure("factory_is_readonly_during_project_run", "Propón el cambio en MEMORY/proposals/.")
            return allowed
        if zone not in {"INPUT", "WORK", "OUTPUT", "SPEC", "MEMORY", "CONTEXT"} or "/" not in rel:
            return failure("zone_denied", "Usa una zona registrada del proyecto.")
        if not writing:
            return allowed
        if zone == "INPUT":
            return failure("input_is_sealed", "Trabaja con una copia en WORK/.")
        if zone == "WORK" and phase == "implement":
            return allowed
        if zone == "MEMORY":
            check = memory_gate.proposal(rel, data)
            if not check["ok"]:
                return check
        elif not (zone == "OUTPUT" and phase in {"validate", "close"} and
                  re.fullmatch(r"v\d+(?:\.\d+)*", version) and rel.startswith(f"OUTPUT/{version}/")):
            return failure("write_denied", "Escribe en WORK/ durante implement o publica en validate.")
        if path.exists():
            return failure("write_once", "Elige una versión o propuesta nueva.")
        return allowed

    def put(self, logical: str, data: object, phase: str, version: str) -> dict:
        result = self.resolve(logical, phase=phase, writing=True, version=version, data=data)
        if not result["ok"]:
            return result
        write(result["path"], data)
        return {"ok": True, "artifact": logical}
