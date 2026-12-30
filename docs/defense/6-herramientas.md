# Capa 6 · Herramientas y MCP

**Requisitos:** RA-06 · **Pruebas:** TC-F-07, TC-F-08

## ¿Qué hace y qué no hace?
Cada herramienta tiene ToolSpec completa en `tools.manifest.json` (esquemas de entrada y salida, efecto, límite de tamaño y tiempo) y devuelve el error como dato con `suggestion`. MCP está cerrado: `mcp.policy.json` tiene `default: deny` y ningún servidor. **No** hay shell ni red para los agentes.

## ¿Dónde vive y cómo se ejecuta?
`tools.manifest.json`, `FACTORY/harness/registry.py` (`invoke` con temporizador y validación de salida), `FACTORY/tools/` (hash del estado canónico, puro) y `mcp.policy.json`.

## ¿Qué falla cierra y qué prueba lo demuestra?
Errores opacos o respuestas ilimitadas. TC-F-07 (`test_tc_f_07_tool_contract`, `test_tc_f_07_domain_tools`), TC-F-08 (`test_tc_f_08_crash_as_data`: un controlador que explota vuelve como `tool_error`).
Veredicto en la última corrida del banco: ver `factory_baseline.json` (k = 5).

## ¿Qué principio implementa?
12P·P07 (lo computable va al código), 12P·P08 (MCP gobernado como dependencia), 15P·3 y 15P·4. Prohibición: una herramienta fuera del registro se deniega sin ejecutarse.

## Dónde se observa operando
En `PROJECTS/PRJ-E1-zuniga/TRACE/run-3cc33c1478fd4320b5b01a2ae501e530.jsonl`, **seq 7–12**: 20 llamadas `fs_work` (todas a `project:WORK/…`), cada una con `args_hash` y `result_hash`. **seq 13**: `run_tests`, `e2e_browser`, `secret_scan`, `dep_audit`. Las cuatro dependencias del producto quedan aprobadas en `MANIFESTS/approvals.json` y la corrida no instaló nada por su cuenta.
