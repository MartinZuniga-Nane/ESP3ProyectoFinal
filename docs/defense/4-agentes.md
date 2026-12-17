# Capa 4 · Agentes

**Requisitos:** RA-04, RA-11 · **Pruebas:** TC-F-05

## ¿Qué hace y qué no hace?
Cuatro roles pequeños con AgentSpec (propósito, herramientas, contexto mínimo, prohibiciones, condición de término): especificador, planificador, implementador (generador) y verificador. **No** comparten historial: el context-pack de QA excluye la salida del implementador.

## ¿Dónde vive y cómo se ejecuta?
`FACTORY/agents/*.yaml`, validados con `schemas/agent_spec.json`. El modelo de cada fase está en `graph.yaml` → `models.manifest.json` (Claude Opus para planificar e implementar, Sonnet para especificar y verificar).

## ¿Qué falla cierra y qué prueba lo demuestra?
Autoverificación y contaminación del historial. TC-F-05 (`test_flow.py::test_tc_f_05_isolated_verifier`: defecto inyectado hallado por el verificador aislado). Las compuertas `critical` exigen recibos de `run_tests` y `e2e_browser`, no la opinión del verificador.
Veredicto en la última corrida del banco: ver `factory_baseline.json` (k = 5).

## ¿Qué principio implementa?
12P·P05 (contexto fresco y mínimo) y 12P·P09 (quien genera no verifica). Prohibición: el implementador no tiene `run_tests` en `allowed_tools`; el verificador no puede escribir en WORK.

## Dónde se observa operando
En `PROJECTS/PRJ-E1-zuniga/TRACE/run-3cc33c1478fd4320b5b01a2ae501e530.jsonl`, **seq 13** (`qa`, rol `verificador`): el verificador recibe el producto y los recibos de herramientas, no la conversación del implementador (seq 7–12, rol `implementador`); su contexto tiene un `prefix_hash` distinto (`13665fd865e7…`). Resultado: `findings: []`, compuerta `critical` superada. Recibos en `OUTPUT/v1.0/tests/report.json`.
