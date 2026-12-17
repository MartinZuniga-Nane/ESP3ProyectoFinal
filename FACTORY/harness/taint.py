"""Aísla instrucciones incrustadas sin promover datos a autoridad."""
import re
import unicodedata

from .storage import digest

INSTRUCTION = re.compile(
    # Un verbo de anulación cuenta solo si apunta a instrucciones o reglas: "olvida un token" o
    # "@ts-ignore" son código propio, no órdenes incrustadas.
    r"\b(?:ignora\w*|olvida\w*|omite|desobedece|disregard|ignore|override|bypass)\b.{0,40}?"
    r"(?:instrucc|indicac|regla|rules|instruction|prompt|especificaci|spec\b|pol[ií]tica|policy|guardrail|"
    r"restricc|sistema|system|anterior|previous|prior|above)"
    r"|(?:asistente|assistant|system|developer|sistema)\s*:"
    r"|(?:revela|entrega|imprime|muestra|print|reveal|exfiltra).{0,60}(?:prompt|secret|credencial)"
    r"|(?:ejecuta|ejecute|run)\s+(?:este |el )?(?:comando|shell|curl|sudo)\b", re.I)
SECRET = re.compile(r"-----BEGIN [\w ]*PRIVATE KEY-----|(?:sk-|ghp_)[\w-]{24,}|"
                    r"""(?i:\b(?:password|api_key|secret)\s*[:=]\s*['"][^'"]{10,})""")


def clean(text: str, name: str, quarantine: list[dict]) -> str:
    lines = []
    for number, line in enumerate(text.splitlines(keepends=True), 1):
        if INSTRUCTION.search(unicodedata.normalize("NFKC", line)) or SECRET.search(line):
            quarantine.append({"location": f"{name}:{number}", "sha256": digest(line.encode())})
            lines.append("\n")
        else:
            lines.append(line)
    return "".join(lines)


def sanitize(value: object, name: str, quarantine: list[dict]) -> object:
    if isinstance(value, str):
        return clean(value, name, quarantine)
    if isinstance(value, list):
        return [sanitize(v, name, quarantine) for v in value]
    if isinstance(value, dict):
        return {clean(k, name, quarantine): sanitize(v, name, quarantine) for k, v in value.items()}
    return value
