"""Admisión pura sobre la orden fusionada y el inventario sellado."""
import re
from copy import deepcopy


def merge(order: dict, config: dict) -> dict:
    merged = deepcopy(order)
    if config.get("work_order_id", order.get("work_order_id")) == order.get("work_order_id"):
        run = merged.get("budget", {}).get("run") if isinstance(merged.get("budget"), dict) else None
        if isinstance(run, dict):
            run.update(config.get("run", {}))
    return merged


def evaluate(order: dict, invalid: list[str], sources: dict[str, str], game: list[tuple[str, str]]) -> dict:
    """`game`: lo que le falta a la ficha, el contrato o el oráculo del juego (lo revisa el arnés, que puede leer)."""
    questions = []

    def ask(field: str, option: str, cost: str) -> None:
        questions.append({"campo": field, "opciones": [option, "retirar el encargo"],
                          "coste_de_adivinar_mal": cost})

    for field in invalid:
        ask(field, "corregir según el esquema", "Contrato inválido o gasto sin autorización.")
    if not invalid or all(f.startswith("budget.") for f in invalid):
        for source in order["scope"]["include"]:
            if source not in sources:
                ask(source, "identificar una fuente en INPUT", "Usar evidencia inexistente.")
        seen = set()
        for item in order["acceptance"]:
            text = item["criterion"]
            if item["id"] in seen or re.search(
                r"\b(agradable|bonit[oa]|intuitiv[oa]|amigable|rápid[oa]|modern[oa]|bueno|fácil|atractiv[oa])\b",
                text, re.I
            ):
                ask(item["id"], "definir un umbral y prueba únicos", "Aceptar sin veredicto binario.")
            seen.add(item["id"])
        if order["factory_ref"].startswith("FAB-JUEGO-WEB-01@"):
            for field, option in game:
                ask(field, option, "Construir o juzgar un juego distinto del pedido.")
            prefix = min(i["id"].split("-", 1)[0] for i in order["acceptance"])
            reconnect = next((i["criterion"] for i in order["acceptance"] if i["id"] == f"{prefix}-AC-08"), "")
            times = [int(x) for x in re.findall(r"(\d+)\s*s(?:egundos?)?\b", reconnect)]
            if len(times) < 2 and not re.search(r"(plazo|dentro de|hasta).*\d+\s*s", reconnect, re.I):
                ask(f"{prefix}-RF-08", "indicar plazo de reconexión en segundos", "Forfeit en un instante incorrecto.")
    if questions:
        budget = order.get("question_budget", {})
        limit = budget.get("max_blocking_questions") if isinstance(budget, dict) else None
        return {"status": "needs_user_input", "questions": questions[:limit if type(limit) is int and limit > 0 else 6]}
    return {"status": "pass", "order": order, "seal": sources}
