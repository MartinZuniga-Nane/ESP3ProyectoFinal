"""Script determinista de la skill product_contract: reglas verificables sobre el código, sin E/S.

Recibe {ruta_relativa: texto} y devuelve la lista de incumplimientos. El arnés le entrega los
archivos del sandbox; la skill no lee disco ni concede permisos.
"""
import json
import re

SCRIPTS = {"start": "node server/main.ts", "test": "node --test \"test/**/*.test.ts\"", "typecheck": "tsc --noEmit"}
FORBIDDEN = re.compile(r"\b(child_process|execSync|spawnSync|execFile|eval\s*\(|new Function\s*\()")
COMMENTS = re.compile(r"/\*.*?\*/|(?<![:\"'`])//[^\n]*", re.S)
NON_ERASABLE = re.compile(r"^\s*(export\s+)?(const\s+)?enum\s|^\s*(export\s+)?namespace\s", re.M)


def check(files: dict[str, str], order: str) -> list[str]:
    issues = []
    raw = files.get("package.json")
    if raw is None:
        return ["package.json ausente"]
    try:
        pkg = json.loads(raw)
    except json.JSONDecodeError:
        return ["package.json no es JSON válido"]
    for key, cmd in SCRIPTS.items():
        if pkg.get("scripts", {}).get(key) != cmd:
            issues.append(f"package.json: script {key} debe ser «{cmd}»")
    lifecycle = [k for k in pkg.get("scripts", {}) if k.startswith(("pre", "post")) or k in {"install", "prepare"}]
    if lifecycle:  # npm los ejecutaría implícitamente alrededor de test/start
        issues.append(f"package.json: scripts de ciclo de vida no permitidos {sorted(lifecycle)}")
    if pkg.get("type") != "module":
        issues.append('package.json: "type" debe ser "module"')
    for field in ("dependencies", "devDependencies"):
        for name, version in pkg.get(field, {}).items():
            if not re.fullmatch(r"\d+\.\d+\.\d+", version):
                issues.append(f"package.json: {name}@{version} debe fijarse a una versión exacta")
    for rel, text in files.items():
        if rel.startswith("server/") and FORBIDDEN.search(COMMENTS.sub("", text)):  # un comentario no ejecuta nada
            issues.append(f"{rel}: ejecución de comandos o eval en el servidor ({order}-TC-16)")
        if rel.endswith(".ts") and NON_ERASABLE.search(text):
            issues.append(f"{rel}: sintaxis no borrable (enum/namespace) incompatible con Node 24")
    if not any(rel.startswith("test/") and rel.endswith(".test.ts") for rel in files):
        issues.append("faltan pruebas unitarias en test/*.test.ts")
    return issues
