# RA-14 · La misma fábrica desde una segunda superficie (Codex)

La corrida oficial v1.0 se ejecutó desde Claude Code. Para demostrar que la fábrica no depende de
la superficie, Codex (modelo `gpt-6.3-astra`, esfuerzo medio) leyó `AGENTS.md` y ejecutó la misma
CLI sobre el mismo repositorio, sin modificar archivos, sin instalar nada y sin lanzar corridas.

- **Fecha:** 2026-12-17
- **Commit:** `543df75`
- **Entorno:** uv 0.13.0 y Python 3.12.15
- **Variables:** `UV_OFFLINE=1`, `UV_NO_SYNC=1`, `PYTHONDONTWRITEBYTECODE=1` y `PYTEST_ADDOPTS='-p no:cacheprovider'`, para que la ejecución sea de solo lectura.

## 1. Diagnóstico de la instalación

```bash
uv run factory doctor
```

Código de salida: `0`

```text
{"errors":[],"files":40,"manifests":6,"schemas":10,"status":"pass"}
```

## 2. Aislamiento (TC-F-02)

```bash
uv run pytest -k tc_f_02 -q
```

Código de salida: `0`

```text
.                                                                        [100%]
1 passed, 64 deselected in 0.07s
```

## 3. Replay estricto de la corrida oficial v1.0

```bash
uv run factory replay --run 3cc33c1478fd4320b5b01a2ae501e530 --strict
```

Código de salida: `0`

```text
{"events":15,"final":"complete","run_id":"3cc33c1478fd4320b5b01a2ae501e530","status":"pass","strict":true}
```

## Lectura

Las dos superficies comparten la misma entrada: `CLAUDE.md` importa `AGENTS.md`. Ambas despachan
solo por `FACTORY.harness.run` y llegan a los mismos resultados. El replay reproduce la cadena de
hashes de los 15 eventos con la huella de la fábrica y la copia congelada de INPUT. Como todo replay,
es una simulación: no acredita la aceptación del producto, que se basa en
`OUTPUT/v1.0/tests/report.json` y en el banco del producto con k=5.
