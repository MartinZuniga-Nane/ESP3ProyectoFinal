"""Las propuestas son la única vía de aprendizaje durante una corrida."""
from .storage import failure, schema


def proposal(path: str, data: object) -> dict:
    if not path.startswith("MEMORY/proposals/") or not path.endswith(".json"):
        return failure("memory_denied", "Envía una propuesta en MEMORY/proposals/<id>.json.")
    if not schema("memory_proposal").is_valid(data):
        return failure("invalid_proposal", "Incluye métricas anterior y esperada, evaluación y reversión.")
    return {"ok": True}
