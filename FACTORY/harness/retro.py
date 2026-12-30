"""Retrospectiva determinista: la traza de una corrida terminada produce propuestas de memoria medibles.

Nada se aplica: cada propuesta queda en MEMORY/proposals/ con métrica anterior, valor esperado, cómo
evaluarla y cómo revertirla. Una persona decide si entra en FACTORY en una versión nueva de la fábrica.
"""
from __future__ import annotations

from pathlib import Path

from . import game
from .models import estimate
from .paths import PathResolver
from .storage import ROOT, safe
from .trace import Journal


def proposals(project: Path, run_id: str) -> list[dict]:
    journal = Journal(project, run_id)
    state, events = journal.load(), journal.events()
    found = []
    inputs = {p.read_text(): p.relative_to(project).as_posix()
              for p in (project / "INPUT").rglob("*") if p.is_file()}
    copies = [name for name in state.artifacts if name.startswith("WORK/")
              and safe(project, name).read_text() in inputs]
    implement = [e for e in events if e["phase"] == "implement"]
    if copies and implement:
        wasted = sum(estimate(safe(project, name).read_text()) for name in copies)
        heaviest = max(implement, key=lambda e: e["tokens"]["output"])
        found.append(dict(
            id=f"MP-{run_id[:8]}-fixtures",
            metric=f"tokens de salida de implement en la iteración {heaviest['seq']} (copia de {', '.join(copies)})",
            before=heaviest["tokens"]["output"], expected=max(heaviest["tokens"]["output"] - wasted, 0),
            evaluation=f"Montar {game.load(project)['oracle']} de solo lectura en test/fixtures del sandbox; repetir la "
                       "corrida y comparar ledger.phases.implement.output con el mismo banco en verde.",
            rollback="Retirar el montaje del sandbox en runners.sandbox y la línea de product_contract que lo anuncia."))
    revisits = state.revisits.get("implement", 0)
    if revisits:
        cost = sum(e["cost_usd"] for e in implement[-revisits:])
        found.append(dict(
            id=f"MP-{run_id[:8]}-revisits",
            metric="revisitas de implement causadas por QA en la corrida", before=revisits, expected=0,
            evaluation=f"Agregar a product_contract la causa de los hallazgos que provocaron la revisita (coste {cost:.2f} USD); "
                       "repetir la corrida y contar revisitas con el mismo banco.",
            rollback="Revertir la versión de la skill product_contract a la anterior."))
    model = [e for e in events if e["tokens"]["input"]]
    total = sum(e["tokens"]["input"] for e in model)
    ratio = sum(e["tokens"]["cached"] for e in model) / max(total, 1)
    if model and ratio < 0.5:
        found.append(dict(
            id=f"MP-{run_id[:8]}-cache",
            metric="proporción de tokens de entrada servidos desde caché", before=round(ratio, 4), expected=0.5,
            evaluation="Pasar el prefijo estable (rol + skills) como prompt de sistema del proveedor y los datos como "
                       "mensaje; repetir la corrida y medir cache_hit_ratio en el ledger.",
            rollback="Volver a enviar prefijo y datos en un único mensaje (models.generate)."))
    return found


def retro(project: Path, run_id: str) -> dict:
    state = Journal(project, run_id).load()
    resolver = PathResolver(project, ROOT)
    written, skipped = [], []
    for item in proposals(project, run_id):
        result = resolver.put(f"project:MEMORY/proposals/{item['id']}.json", item, "close", state.version)
        (written if result["ok"] else skipped).append(item["id"] if result["ok"] else [item["id"], result["error_code"]])
    return {"status": "pass", "run_id": run_id, "written": written, "skipped": skipped}
