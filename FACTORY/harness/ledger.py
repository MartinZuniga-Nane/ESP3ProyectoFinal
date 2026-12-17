"""Una sola fuente para mediciones, también después de resume."""
def summarize(events: list[dict]) -> dict:
    phases = {}
    for event in events:
        row = phases.setdefault(event["phase"], dict(input=0, output=0, cached=0, cost_usd=0,
                                                     latency_ms=0, estimated=False))
        for key, value in event["tokens"].items():
            row[key] += value
        row["cost_usd"] = round(row["cost_usd"] + event["cost_usd"], 9)
        row["latency_ms"] += event["latency_ms"]
        row["estimated"] |= event["estimated"]
    tokens = sum(p["input"] for p in phases.values())
    return {"phases": phases, "cache_hit_ratio": sum(p["cached"] for p in phases.values()) / max(tokens, 1),
            "cost_usd": round(sum(p["cost_usd"] for p in phases.values()), 9)}
