# Oráculos

Herramientas de quien escribe una orden, fuera de la fábrica: calculan las partidas y los estados esperados que
van en `INPUT/raw/*_esperado.json`. `FACTORY/` no importa nada de esta carpeta y ningún agente la recibe.

- `cuatro_en_linea.py`: reproduce los hashes del oráculo del docente. `cuatro_en_linea_8x7.py` deriva la perturbación 8×7.
- `reversi.py`: sus conteos de posiciones coinciden con los publicados (4, 12, 56, 244, 1 396). `reversi_oracle.py` escribe el oráculo.
