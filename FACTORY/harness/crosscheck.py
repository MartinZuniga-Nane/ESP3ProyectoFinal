"""Las afirmaciones de ejecución exigen una llamada exitosa en la traza."""
import re


def crosscheck(report: list[dict], events: list[dict]) -> dict:
    evidence = {(ev["seq"], t["name"]) for ev in events for t in ev["tools"] if t["ok"]}
    kept = []
    for claim in report:
        name = claim.get("tool")
        if re.search(r"\be2e\b", claim["text"], re.I):
            name = "e2e_browser"
        if (claim.get("seq"), name) in evidence:
            kept.append(claim)
    return {"ok": len(kept) == len(report), "report": kept, "removed": len(report) - len(kept)}
