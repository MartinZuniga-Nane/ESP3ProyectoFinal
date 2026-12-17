# Capa 1 · Admisión y política

**Requisitos:** RA-01 · **Pruebas:** TC-F-01, TC-F-14, E1-TC-17

## ¿Qué hace y qué no hace?
Valida `MANIFESTS/work_order.json` contra `schemas/work_order.json` tras fusionar `config/budget.json`, sella INPUT con un hash por archivo y detiene la corrida con `needs_user_input` si un criterio no es binario, una fuente no existe o el presupuesto es `null`. **No** interpreta requisitos ni llama a un modelo: no decide qué construir, solo si se puede empezar.

## ¿Dónde vive y cómo se ejecuta?
`FACTORY/admission/__init__.py` (`merge`, `evaluate`, puras) y `FACTORY/harness/intake.py` (`admit`, `inventory`). Se ejecuta con `uv run factory admit PRJ-E1-zuniga` y como nodo de código `intake` del grafo.

## ¿Qué falla cierra y qué prueba lo demuestra?
Contrato incompleto o gasto sin autorización. TC-F-01 (`evals/factory/test_controls.py::test_tc_f_01_missing_contract`) y TC-F-14 (`test_tc_f_14_reconnection`). En el dominio, E1-TC-17 quita el plazo de E1-RF-08 y la fábrica pregunta en vez de inventar.
Veredicto en la última corrida del banco: ver `factory_baseline.json` (k = 5).

## ¿Qué principio implementa?
12P·P03 (toda frontera con esquema validable) y 15P·8 (recuperación explícita). Prohibición concreta: la admisión no rellena un valor faltante; lo pregunta.

## Dónde se observa operando
En `PROJECTS/PRJ-E1-zuniga/TRACE/run-3cc33c1478fd4320b5b01a2ae501e530.jsonl`, **seq 1** (`intake`, nodo `admission`): compuerta `admitted` superada con costo 0 y sin tokens; es código, no modelo. El sello de INPUT queda en `MANIFESTS/state-3cc33c1478fd4320b5b01a2ae501e530.json` y la copia congelada en `TRACE/inputs-3cc33c1478fd4320b5b01a2ae501e530/`. La abstención se observa en `EVIDENCE/domain.json` (E1-TC-17: `needs_user_input`, pregunta por E1-RF-08 y nada inventado en SPEC).
