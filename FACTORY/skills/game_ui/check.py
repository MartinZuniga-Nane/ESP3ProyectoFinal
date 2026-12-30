"""Script determinista de la skill game_ui: reglas de la interfaz que no dependen del gusto."""
import re

HTML_SINKS = re.compile(r"\.(innerHTML|outerHTML)\s*=|insertAdjacentHTML|document\.write\s*\(")
EXTERNAL_URL = re.compile(r"""(?:src|href|url\(|import\s+[^'"]*from|@import)\s*=?\s*['"(]?\s*(?:https?:)?//""", re.I)
TEST_IDS = ("board", "status", "room-code", "spectators", "nick", "create", "join-code", "join")


def check(files: dict[str, str], order: str, colors: tuple, control: str) -> list[str]:
    issues = []
    client = {rel: text for rel, text in files.items() if rel.startswith("client/")}
    if "client/index.html" not in client:
        return ["client/index.html ausente"]
    for rel, text in client.items():
        if HTML_SINKS.search(text):
            issues.append(f"{rel}: sumidero HTML prohibido; usa textContent ({order}-RF-12)")
        if EXTERNAL_URL.search(text):
            issues.append(f"{rel}: recurso de red externo ({order}-RNF-03)")
    blob = "\n".join(client.values())
    wanted = (*TEST_IDS, *(f"player-{c}" for c in colors))
    missing = [t for t in wanted if f'"{t}"' not in blob and f"'{t}'" not in blob and f"={t}" not in blob]
    if missing:
        issues.append(f"faltan data-testid en el cliente: {missing}")
    if control not in blob:
        issues.append(f"faltan los controles de jugada data-testid={control}…")
    if "prefers-reduced-motion" not in blob:
        issues.append("la interfaz no respeta prefers-reduced-motion")
    return issues
