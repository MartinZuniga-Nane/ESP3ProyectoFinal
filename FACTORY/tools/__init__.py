"""Funciones puras de dominio. El arnés materializa las escrituras."""
from collections.abc import Callable

HANDLERS: dict[str, Callable[[dict], dict]] = {}


import hashlib
import json

CANONICAL_FIELDS = ("board", "seq", "status", "turn", "winner", "win_cells")


def state_hash(args: dict) -> dict:
    """SHA-256 del estado canónico de E1 (Listado E1-2), idéntico al del oráculo."""
    state = args["state"]
    canon = {k: state[k] for k in CANONICAL_FIELDS}
    text = json.dumps(canon, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return {"sha256": hashlib.sha256(text.encode("utf-8")).hexdigest()}


HANDLERS["state_hash"] = state_hash
