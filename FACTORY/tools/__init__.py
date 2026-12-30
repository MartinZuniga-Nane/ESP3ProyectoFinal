"""Funciones puras de dominio. El arnés materializa las escrituras."""
from collections.abc import Callable

HANDLERS: dict[str, Callable[[dict], dict]] = {}


import hashlib
import json

def state_hash(args: dict) -> dict:
    """SHA-256 del estado canónico recibido, idéntico al del oráculo. Qué claves lleva lo dice el contrato de la orden."""
    text = json.dumps(args["state"], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return {"sha256": hashlib.sha256(text.encode("utf-8")).hexdigest()}


HANDLERS["state_hash"] = state_hash
