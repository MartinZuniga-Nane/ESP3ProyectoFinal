"""Perturbación de referencia I-3 (cambio humano de INPUT, fuera de cualquier corrida).

E1-RF-03: el tablero 7×6 pasa a 8×7. Reescribe el enunciado y deriva el oráculo con el motor de
referencia, que antes debe reproducir exactamente el oráculo docente (si no, se aborta).
Uso: uv run python oracles/cuatro_en_linea_8x7.py PROJECTS/PRJ-E1-zuniga-f2
"""
import json
import re
import sys
from pathlib import Path

from cuatro_en_linea import derive_oracle, play, state_hash, initial

COLS, ROWS = 8, 7


def main(project: Path) -> None:
    raw = project / "INPUT" / "raw"
    oracle = json.loads((raw / "e1_esperado.json").read_text())
    assert state_hash(initial()) == oracle["estado_inicial"]["sha256"]
    for case, row in oracle.items():
        if "input_cols" in row:
            assert play(row["input_cols"])["sha256"] == row["sha256"], f"el motor no reproduce {case}"
    derived = derive_oracle(oracle, COLS, ROWS)
    text = (raw / "enunciado_e1.md").read_text()
    lines, out = text.splitlines(), []
    for line in lines:
        case = line.split("|")[1].strip() if line.startswith("| E1-TC-0") else ""
        if case in ("E1-TC-01", "E1-TC-02", "E1-TC-03", "E1-TC-04"):
            fin = derived[case]["estado_final"]
            cells = ",".join(f"({r},{c})" for r, c in fin["win_cells"])
            line = re.sub(r"celdas [^;]+;", f"celdas {cells};", line)
            line = line.replace(oracle[case]["sha256"][:16], derived[case]["sha256"][:16])
        elif case == "E1-TC-05":
            line = line.replace(oracle[case]["sha256"][:16], derived[case]["sha256"][:16])
        elif case == "E1-TC-06":
            fin = derived[case]["estado_final"]
            line = (f"| E1-TC-06 | Ocho jugadas alternadas en la columna 0 | la 8.ª da `column_full`; seq {fin['seq']}, "
                    f"turno {fin['turn']}; `{derived[case]['sha256'][:16]}` | RF-04 |")
        elif case == "E1-TC-07":
            line = line.replace("col = 7", f"col = {COLS}").replace(
                oracle[case]["sha256"][:16], derived[case]["sha256"][:16])
        elif case == "E1-TC-08":
            row = derived[case]
            line = (f"| E1-TC-08 | {','.join(map(str, row['input_cols']))} | draw; seq {row['estado_final']['seq']}; "
                    f"turno null; `{row['sha256'][:16]}` | RF-06, 11 |")
        out.append(line)
    text = "\n".join(out) + "\n"
    text = text.replace("Tablero de 7 columnas por 6 filas; una jugada indica la columna 0–6",
                        "Tablero de 8 columnas por 7 filas; una jugada indica la columna 0–7")
    initial_old, initial_new = oracle["estado_inicial"]["sha256"][:16], derived["estado_inicial"]["sha256"][:16]
    text = text.replace(initial_old, initial_new)
    text = text.replace('"board":[6 × str de 7]', f'"board":[{ROWS} × str de {COLS}]')
    text += ("\n## Cambio v1.1 (perturbación I-3 aplicada)\n\nE1-RF-03 pasa a 8 columnas × 7 filas. "
             "El oráculo `e1_esperado.json` se derivó con el motor de reglas del equipo, que reproduce "
             "byte a byte los ocho hashes del oráculo docente 7×6 antes de derivar.\n")
    (raw / "enunciado_e1.md").write_text(text)
    (raw / "e1_esperado.json").write_text(json.dumps(derived, ensure_ascii=False, indent=2) + "\n")
    order = project / "MANIFESTS" / "work_order.json"  # E1-AC-09 cita el hash del tablero vacío
    order.write_text(order.read_text().replace(initial_old, initial_new))
    print(json.dumps({"status": "pass", "dims": [COLS, ROWS],
                      "hashes": {c: derived[c]["sha256"][:16] for c in derived if c.startswith("E1-")}}))


if __name__ == "__main__":
    main(Path(sys.argv[1]))
