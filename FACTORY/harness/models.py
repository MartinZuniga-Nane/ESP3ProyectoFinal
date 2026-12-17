"""Proveedores sin claves. Las grabaciones nunca ejecutan procesos."""
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory

from .storage import canonical, read, safe


class ProviderUnavailable(Exception):
    """El proveedor rechazó la llamada (cuota, reserva o API). Bloquea la corrida sin cerrarla."""

    def __init__(self, kind: str, cost: float | None):
        super().__init__(kind)
        self.kind, self.cost = kind, cost


class InvalidModelOutput(Exception):
    """El proveedor respondió y cobró, pero el texto no es el objeto JSON del contrato."""

    def __init__(self, metrics: dict):
        super().__init__("invalid_model_output")
        self.metrics = metrics


def refusal(row: dict) -> ProviderUnavailable:
    if row.get("api_error_status") == 429 or "limit" in str(row.get("api_error", "")):
        kind = "provider_quota"
    elif "budget" in str(row.get("subtype", "")):
        kind = "provider_reserve"
    else:
        kind = "provider_error"
    cost = row.get("total_cost_usd")
    return ProviderUnavailable(kind, cost if isinstance(cost, (int, float)) and cost >= 0 else None)


def estimate(text: str) -> int:
    return (len(text.encode()) + 2) // 3


def parse_object(text: str) -> dict:
    """Acepta un objeto JSON, aunque el modelo lo envuelva en un bloque de código; nada más."""
    body = text.strip()
    if body.startswith("```"):
        body = body.split("\n", 1)[1] if "\n" in body else ""
        body = body.rsplit("```", 1)[0]
    data = json.loads(body)
    if not isinstance(data, dict):
        raise ValueError("La respuesta del modelo no es un objeto JSON")
    return data


def decode(provider: str, raw: str) -> tuple[str, dict, float | None, float | None]:
    if provider == "claude_cli":
        row = json.loads(raw)
        if row.get("is_error"):
            raise refusal(row)
        usage = row.get("usage", {})
        if "input_tokens" in usage:
            usage["input_tokens"] += usage.get("cache_read_input_tokens", 0) + usage.get("cache_creation_input_tokens", 0)
        return row["result"], usage, row.get("total_cost_usd"), row.get("duration_ms")
    text, usage = "", {}
    for line in raw.splitlines():
        row = json.loads(line)
        if row["type"] == "turn.completed":
            usage = row.get("usage", {})
        if row["type"] == "item.completed":
            item = row["item"]
            if item["type"] == "agent_message":
                text = item["text"]
            elif item["type"] != "reasoning":
                raise ValueError("Efecto de superficie no admitido")
    return text, usage, None, None


def generate(profile: dict, root: Path, phase: str, attempt: int, prompt: str,
             reserve: float, timeout: float) -> tuple[dict, dict]:
    provider = profile["provider"]
    if provider == "replay":
        rows = read(safe(root, profile["recording"]))[phase]
        row = rows[min(attempt, len(rows) - 1)]
        if "match" in row and row["match"] not in prompt:
            raise ValueError("La grabación no corresponde al contexto")
        text, usage = canonical(row["output"]), row.get("usage", {})
        cost, latency = row.get("cost_usd"), row.get("latency_ms")
        if cost is not None and not 0 <= cost <= reserve:
            raise ValueError("Grabación fuera de reserva")
    else:
        if provider == "claude_cli":
            cmd = ["claude", "-p", "--output-format", "json", "--safe-mode", "--tools", "",
                   "--no-session-persistence", "--strict-mcp-config", "--max-budget-usd", str(reserve)]
        elif provider == "codex_cli":
            cmd = ["codex", "exec", "--json", "--ephemeral", "--ignore-user-config", "--sandbox",
                   "read-only", "--skip-git-repo-check", "--disable", "shell_tool", "--disable",
                   "multi_agent", "-c", 'web_search="disabled"', "-"]
        else:
            raise ValueError("Proveedor no registrado")
        if profile.get("model"):
            index = 1 if provider == "claude_cli" else 2
            cmd[index:index] = ["--model", profile["model"]]
        env = {k: v for k, v in os.environ.items() if k in {"HOME", "PATH", "LANG", "TMPDIR", "USER", "CODEX_HOME"}}  # USER: llavero del sistema
        with TemporaryDirectory() as cwd:
            try:
                raw = subprocess.run(cmd, cwd=cwd, env=env, input=prompt, text=True, timeout=timeout,
                                     check=True, capture_output=True).stdout
            except subprocess.TimeoutExpired as exc:
                raise TimeoutError from exc
            except subprocess.CalledProcessError as exc:
                try:
                    row = json.loads(exc.stdout or "")
                except ValueError:
                    row = {}
                raise (refusal(row) if isinstance(row, dict) and row.get("is_error")
                       else ProviderUnavailable("provider_error", None)) from exc
        text, usage, cost, latency = decode(provider, raw)
    tokens = {"input": usage.get("input_tokens", estimate(prompt)),
              "output": usage.get("output_tokens", estimate(text)),
              "cached": usage.get("cached_input_tokens", usage.get("cache_read_input_tokens", 0))}
    metrics = {"tokens": tokens, "cost_usd": reserve if cost is None else cost,
               "provider_latency_ms": latency,
               "estimated": cost is None or not {"input_tokens", "output_tokens"} <= usage.keys()}
    if (not all(type(v) is int and v >= 0 for v in tokens.values()) or tokens["cached"] > tokens["input"]
            or not 0 <= metrics["cost_usd"] < float("inf") or (latency is not None and latency < 0)):
        raise ValueError("Métricas inválidas")
    try:
        return parse_object(text), metrics
    except ValueError as exc:  # JSONDecodeError es ValueError
        if provider == "replay":
            raise
        raise InvalidModelOutput(metrics) from exc
