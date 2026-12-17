"""Envoltura común con validación antes del efecto y tope sobre bytes UTF-8."""
import signal
from collections.abc import Callable

from jsonschema import Draft202012Validator

from FACTORY.tools import HANDLERS
from .storage import canonical, failure
from .taint import sanitize


def limited(result: dict, cap: int) -> dict:
    if len(canonical(result).encode()) <= cap:
        return result
    data = canonical(result)
    preview = {"ok": result["ok"], "truncated": True, "preview": ""}
    low, high = 0, min(cap, len(data))
    while low < high:
        mid = (low + high + 1) // 2
        if len(canonical({**preview, "preview": data[:mid]}).encode()) <= cap:
            low = mid
        else:
            high = mid - 1
    return {**preview, "preview": data[:low]}


def timeout(*_: object) -> None:
    raise TimeoutError


def invoke(spec: dict, args: dict, put: Callable, quarantine: list[dict], remaining: float,
           runner: Callable | None = None) -> dict:
    name = spec["id"]
    if not Draft202012Validator(spec["input_schema"]).is_valid(args):
        return failure("invalid_arguments", "Corrige los argumentos según input_schema.")
    previous = signal.signal(signal.SIGALRM, timeout)
    try:
        signal.setitimer(signal.ITIMER_REAL, min(spec["timeout_ms"] / 1000, remaining))
        if spec["effect"] == "write_work":
            result = put(args["path"], args["text"])
            if not result["ok"]:
                return result
            data = {"artifact": result["artifact"]}
        elif spec["effect"] == "run_sandbox":
            if runner is None:
                return failure("runner_missing", "Solo el arnés ejecuta herramientas con proceso.", False)
            data = runner(name, args)
            if data.get("ok") is False and "error_code" in data:
                return data
        else:
            data = HANDLERS[name](args)
        if not Draft202012Validator(spec["output_schema"]).is_valid(data):
            return failure("invalid_output", "Comprueba output_schema de la herramienta.")
        result = {"ok": True, "data": sanitize(data, name, quarantine), "truncated": False}
        return limited(result, spec["response_cap"]["max_bytes"])
    except TimeoutError:
        return failure("timeout", "Reduce la entrada o revisa el tiempo disponible.")
    except Exception as exc:
        return failure("tool_error", f"Revisa el controlador de {name} ({type(exc).__name__}).")
    finally:
        signal.setitimer(signal.ITIMER_REAL, 0)
        signal.signal(signal.SIGALRM, previous)
