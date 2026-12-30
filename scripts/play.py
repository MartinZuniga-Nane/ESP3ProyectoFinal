"""Abre un producto ya entregado para jugarlo o mostrarlo. No es una corrida: solo lee OUTPUT.

Copia OUTPUT/<versión>/app a .factory-tmp/play, enlaza las dependencias aprobadas y ejecuta `npm start`.
Uso: uv run python scripts/play.py PRJ-E1-zuniga-f2 --version v1.0 --port 8081
"""
import argparse
import os
import shutil
import socket
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from FACTORY.harness.runners import env, toolchain_dir  # noqa: E402
from FACTORY.harness.storage import identifier, safe  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Abre un producto entregado por la fábrica")
    parser.add_argument("project")
    parser.add_argument("--version", default="v1.0")
    parser.add_argument("--port", type=int, default=8081)
    args = parser.parse_args()
    project = safe(ROOT, f"PROJECTS/{identifier(args.project)}")
    app, chain = safe(project, f"OUTPUT/{identifier(args.version)}/app"), toolchain_dir(project) / "node_modules"
    if not app.is_dir():
        sys.exit(f"No existe {app.relative_to(ROOT)}")
    if not chain.is_dir():
        sys.exit(f"Faltan las dependencias: uv run factory provision {args.project}")
    with socket.socket() as probe:
        if probe.connect_ex(("127.0.0.1", args.port)) == 0:
            sys.exit(f"El puerto {args.port} está ocupado; quizás el juego ya está abierto en http://127.0.0.1:{args.port}/")
    box = ROOT / ".factory-tmp" / "play" / f"{args.project}-{args.version}-{args.port}"
    shutil.rmtree(box, ignore_errors=True)
    shutil.copytree(app, box)
    (box / "node_modules").symlink_to(chain, target_is_directory=True)
    print(f"Juego:    http://127.0.0.1:{args.port}/\nRegistro: {(box / 'moves.jsonl').relative_to(ROOT)}", flush=True)
    os.chdir(box)
    os.execvpe("npm", ["npm", "start", "--silent"],
               env(PORT=str(args.port), HOST="127.0.0.1", MOVES_LOG=str(box / "moves.jsonl")))


if __name__ == "__main__":
    main()
