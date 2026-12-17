"""Una skill solo puede reducir el conjunto de capacidades."""
import yaml


def parse(text: str, allowed: set[str]) -> dict:
    head, sep, rest = text.partition("\n")
    header, end, body = rest.partition("\n---\n")
    if head != "---" or not sep or not end or not body.strip():
        raise ValueError("Falta frontmatter o procedimiento")
    spec = yaml.safe_load(header)
    for key in ("name", "description", "version", "provenance"):
        if not isinstance(spec.get(key), str) or not spec[key].strip():
            raise ValueError(f"Falta {key}")
    tools = spec["allowed-tools"]
    if not isinstance(tools, list) or not all(isinstance(t, str) for t in tools):
        raise ValueError("allowed-tools debe ser una lista")
    return {**spec, "allowed-tools": sorted(allowed.intersection(tools)), "body": body.strip()}
