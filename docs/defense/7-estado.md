# Capa 7 · Estado, memoria y traza

**Requisitos:** RA-07, RA-12, RA-13 · **Pruebas:** TC-F-08, TC-F-09, TC-F-10, TC-F-15

## ¿Qué hace y qué no hace?
`RunState` es el estado único con un escritor lógico (el motor); cada iteración agrega un evento encadenado por hash a `TRACE/run-<id>.jsonl`, también en fallo, y el ledger suma tokens, caché, coste y tiempo. `factory replay --strict` reconstruye las transiciones sin red. La memoria solo acepta MemoryProposals en `MEMORY/proposals/`. **No** se modifica FACTORY durante una corrida.

## ¿Dónde vive y cómo se ejecuta?
`FACTORY/state/run_state.py`, `FACTORY/harness/trace.py`, `ledger.py`, `session.py` (`replay`, copia congelada de entradas en `TRACE/inputs-<id>/`), `crosscheck.py`, `memory_gate.py`, `retro.py`.

## ¿Qué falla cierra y qué prueba lo demuestra?
Reprocesamiento tras interrupción, afirmaciones sin registro y aprendizaje no versionado. TC-F-09 (memoria), TC-F-10 (`test_tc_f_10_unbacked_report`: afirmación sin evento retirada), TC-F-15 (`test_tc_f_15_readonly`), `test_strict_replay_rejects_changes`.
Veredicto en la última corrida del banco: ver `factory_baseline.json` (k = 5).

## ¿Qué principio implementa?
12P·P11 (log total en JSONL), 12P·P12 (aprendizaje en artefactos versionados) y 15P·9 (traza completa o no ocurrió). Prohibición: `PathResolver` responde `factory_is_readonly_during_project_run` a cualquier escritura en `factory:`.

## Dónde se observa operando
En `PROJECTS/PRJ-E1-zuniga/TRACE/run-3cc33c1478fd4320b5b01a2ae501e530.jsonl`, **seq 15** (`close`): compuerta `closed`. La cadena `prev_hash → hash` cubre los 15 eventos y `uv run factory replay --run 3cc33c1478fd4320b5b01a2ae501e530 --strict` da `pass` (también desde Codex: `docs/evidence/ra14-codex.md`). La retrospectiva dejó solo una propuesta de memoria: `MEMORY/proposals/MP-3cc33c14-cache.json`. Estado final y presupuesto en `MANIFESTS/state-3cc33c1478fd4320b5b01a2ae501e530.json`.
