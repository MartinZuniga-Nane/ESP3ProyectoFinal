"""Funciones puras de dominio. El arnés materializa las escrituras."""
from collections.abc import Callable

HANDLERS: dict[str, Callable[[dict], dict]] = {}
