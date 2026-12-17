# Capa 3 · Orquestador

**Requisitos:** RA-03 · **Pruebas:** TC-F-04

## ¿Qué hace y qué no hace?
Interpreta veredictos y mueve el cursor del grafo de diez fases: `advance` aplica `next`, el bucle por tarea de implement (`more`) y la revisita QA → implement acotada a 2 con detección de no-progreso. **No** ejecuta herramientas, no llama modelos y no calcula nada del producto.

## ¿Dónde vive y cómo se ejecuta?
`FACTORY/orchestrator/engine.py` (`validate_graph`, `advance`, `drive`) y `FACTORY/orchestrator/graph.yaml`. Lo invoca `Session.start` en `FACTORY/harness/session.py`.

## ¿Qué falla cierra y qué prueba lo demuestra?
Saltos de fase, ciclos sin cota y reprocesamiento tras interrupción. TC-F-04 (`test_flow.py::test_tc_f_04_sigterm`: SIGTERM a mitad de implement y reanudación sin repetir eventos) y `test_integrity.py::test_two_revisits` / `test_no_progress`.
Veredicto en la última corrida del banco: ver `factory_baseline.json` (k = 5).

## ¿Qué principio implementa?
12P·P02 (workflow determinista antes que agente libre) y 12P·P04 (el orquestador delega, nunca calcula). Prohibición: `validate_graph` rechaza un nodo del grafo con `tool` o `write`.

## Dónde se observa operando
En `PROJECTS/PRJ-E1-zuniga/TRACE/run-3cc33c1478fd4320b5b01a2ae501e530.jsonl` las 10 fases aparecen en el orden del grafo (seq 1 → 15) y cada evento lleva la compuerta evaluada en código: `admitted`, `coverage`, `clarified`, `fresh`, `consistent`, `mapped`, `sandbox` (×6, una por tarea), `critical`, `security`, `closed`. **seq 13** (`qa`): `critical` exige el recibo de `run_tests` con E1-TC-01…16 y el de `e2e_browser`; ninguna revisita fue necesaria (0/2).
