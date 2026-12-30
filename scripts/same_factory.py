"""¿Dos productos salieron de la misma fábrica sin modificarla? Lo contesta con lo sellado en cada corrida.

Compara la huella SHA-256 de todos los archivos de la fábrica y el hash de las instrucciones de cada fase.
Uso: uv run python scripts/same_factory.py PRJ-E1-zuniga-f2 PRJ-E4-zuniga
"""
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from FACTORY.harness.session import fingerprint  # noqa: E402
from FACTORY.harness.storage import identifier, read  # noqa: E402


def last_run(name: str) -> tuple[dict, dict]:
    """La última corrida completa del proyecto y el hash de instrucciones de cada fase."""
    project = ROOT / "PROJECTS" / identifier(name)
    done = [s for s in map(read, project.glob("MANIFESTS/state-*.json")) if s["status"] == "complete"]
    if not done:
        sys.exit(f"{name} no tiene una corrida completa")
    state = max(done, key=lambda s: [int(n) for n in s["version"][1:].split(".")])
    lines = (project / f"TRACE/run-{state['run_id']}.jsonl").read_text().splitlines()
    return state, {e["phase"]: e["prefix_hash"] for e in map(json.loads, lines)}


def main() -> None:
    names = sys.argv[1:3]
    if len(names) != 2:
        sys.exit(__doc__)
    (a, one), (b, two) = map(last_run, names)
    now = fingerprint(ROOT)
    rows = [("fábrica (huella)", a["fingerprint"], b["fingerprint"]), *((p, one[p], two.get(p, "")) for p in one)]
    print(f"{'':18}{names[0]:20}{names[1]:20}")
    for label, x, y in rows:
        print(f"{label:18}{x[:12]:20}{y[:12]:20}{'igual' if x == y else 'DISTINTO'}")
    same = all(x == y for _, x, y in rows)
    print(f"\nMisma fábrica en los dos juegos: {'sí' if same else 'no'}")
    print(f"Modificada después de generarlos: {'no' if now == a['fingerprint'] == b['fingerprint'] else 'sí'}")
    sys.exit(0 if same else 1)


if __name__ == "__main__":
    main()
