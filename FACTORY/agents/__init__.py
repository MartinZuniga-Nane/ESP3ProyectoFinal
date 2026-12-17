"""Carga declarativa, sin importar código ni leer archivos."""
import yaml


def parse(text: str) -> dict:
    spec = yaml.safe_load(text)
    return spec.get("agent", spec)
