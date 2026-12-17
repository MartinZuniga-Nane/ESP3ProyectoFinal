"""E/S interna del arnés. Los nombres de proyecto y corrida nunca son rutas."""
import hashlib
import json
import os
import re
from contextlib import contextmanager
from functools import lru_cache
from pathlib import Path
from tempfile import NamedTemporaryFile
from typing import Iterator

import fcntl
from jsonschema import Draft202012Validator

ROOT = Path(__file__).resolve().parents[2]


def canonical(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False)


def digest(value: object) -> str:
    raw = value if isinstance(value, bytes) else canonical(value).encode()
    return hashlib.sha256(raw).hexdigest()


def failure(code: str, suggestion: str, recoverable: bool = True, **info: object) -> dict:
    return dict(ok=False, error_code=code, suggestion=suggestion, recoverable=recoverable, **info)


def identifier(name: str) -> str:
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_.-]{0,99}", name):
        raise ValueError("Identificador inválido")
    return name


def safe(base: Path, relative: str) -> Path:
    """Rechaza alias, enlaces y saltos incluso si el destino vuelve a la raíz."""
    parts = relative.split("/")
    if any(p in ("", ".", "..") or ":" in p or "\\" in p or not p.isprintable() for p in parts):
        raise ValueError("Ruta inválida")
    path = base / relative
    if path.resolve() != path or path.is_symlink() or (path.is_file() and path.stat().st_nlink > 1):
        raise ValueError("Enlace fuera del contrato")
    return path


def read(path: Path) -> dict:
    return json.loads(path.read_text(encoding="utf-8"))


def write(path: Path, value: object) -> None:
    text = value if isinstance(value, str) else canonical(value) + "\n"
    path.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile("w", encoding="utf-8", dir=path.parent, delete=False) as tmp:
        tmp.write(text)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)


@contextmanager
def exclusive(project: Path) -> Iterator[None]:
    with safe(project, "MANIFESTS/work_order.json").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


@lru_cache
def schema(name: str) -> Draft202012Validator:
    return Draft202012Validator(read(ROOT / "schemas" / f"{identifier(name)}.json"))
