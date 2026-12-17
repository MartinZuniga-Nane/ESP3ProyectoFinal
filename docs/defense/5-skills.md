# Capa 5 · Skills

**Requisitos:** RA-05 · **Pruebas:** TC-F-06

## ¿Qué hace y qué no hace?
Procedimientos con frontmatter, activación, script determinista y procedencia: `product_contract` (interfaz del servidor, orden de validaciones, registro JSONL, scripts npm) y `game_ui` (data-testid, `textContent`, sin recursos externos, accesibilidad). **No** conceden permisos: una skill que declara una herramienta no registrada no la obtiene.

## ¿Dónde vive y cómo se ejecuta?
`FACTORY/skills/*/SKILL.md` y sus `check.py` puros (reciben `{ruta: texto}`, sin E/S). El arnés los ejecuta en `runners.static_checks` antes de correr cualquier código generado.

## ¿Qué falla cierra y qué prueba lo demuestra?
Procedimientos sin procedencia o con autoridad excesiva. TC-F-06 (`test_controls.py::test_tc_f_06_skill_intersection`) y `test_bench_contract.py` (comentarios ignorados, scripts de ciclo de vida rechazados).
Veredicto en la última corrida del banco: ver `factory_baseline.json` (k = 5).

## ¿Qué principio implementa?
15P·7 (determinismo donde se pueda). Prohibición: `PolicyEngine.skill` intersecta `allowed-tools` con lo permitido; nunca lo amplía.

## Dónde se observa operando
En `PROJECTS/PRJ-E1-zuniga/TRACE/run-3cc33c1478fd4320b5b01a2ae501e530.jsonl`, **seq 13** (`qa`): el procedimiento `product_contract` se ejecuta como las cuatro herramientas `run_tests`, `e2e_browser`, `secret_scan` y `dep_audit`. El banco E1-TC-01…15 pasa 15/15 y el E2E guarda capturas en `EVIDENCE/3cc33c1478fd4320b5b01a2ae501e530/13/` (tablero, turno, apodos, código de sala, espectadores, 4 celdas ganadoras, 0 peticiones externas).
