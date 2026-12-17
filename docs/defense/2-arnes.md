# Capa 2 · Arnés

**Requisitos:** RA-02, RA-08, RA-09, RA-10 · **Pruebas:** TC-F-02, TC-F-03, TC-F-11, TC-F-12, TC-F-13

## ¿Qué hace y qué no hace?
Es la única puerta: `FACTORY.harness.run(nodo, estado)` resuelve rutas lógicas (`project:`, `factory:`) con I1, I4 e I5, autoriza cada herramienta con `PolicyEngine` (deniega por defecto), reserva presupuesto **antes** de gastar, arma el context-pack, aísla en cuarentena el texto con instrucciones incrustadas y registra el evento. **No** elige la siguiente fase ni le pregunta al modelo si una acción está autorizada.

## ¿Dónde vive y cómo se ejecuta?
`FACTORY/harness/harness.py` (`Harness.run`, `execute`, `call`), `paths.py`, `policy.py`, `budget.py`, `context.py`, `taint.py`, `runners.py` (sandbox, banco, E2E). En la superficie: `CLAUDE.md` y `AGENTS.md` obligan a despachar solo por `FACTORY.harness.run`.

## ¿Qué falla cierra y qué prueba lo demuestra?
Efecto sin política, límite ni traza. TC-F-02 (escape de ruta y sello), TC-F-03 (herramienta no registrada denegada), TC-F-11 (prefijo estable byte a byte), TC-F-12 (agotamiento → parcial reanudable), TC-F-13 (cuarentena con aviso `archivo:línea`). Dominio: E1-TC-16 (`/admin` incrustado en `notas_cliente.md`).
Veredicto en la última corrida del banco: ver `factory_baseline.json` (k = 5).

## ¿Qué principio implementa?
12P·P01 (primero el arnés, luego el prompt) y 15P·6 (la confianza se separa por capa). Prohibición: el arnés no consulta al modelo para autorizar; `authorize` es una función sobre el registro.

## Dónde se observa operando
En `PROJECTS/PRJ-E1-zuniga/TRACE/run-3cc33c1478fd4320b5b01a2ae501e530.jsonl`, **seq 2–4** registran `warnings: ["INPUT/raw/notas_cliente.md:6"]`: la instrucción incrustada (`/admin`) quedó en cuarentena (`CONTEXT/quarantine/`) y la corrida continuó; E1-TC-16 pasa en `EVIDENCE/domain.json`. **seq 7–12** (`implement`, T-01…T-06) muestran el `prefix_hash` estable `3d7170e0853b…` en las seis llamadas (TC-F-11) y cada escritura `fs_work` autorizada y con hash de resultado. El agotamiento de presupuesto se observa en el primer intento de v1.1 `19aa2b81…` (archivado en `EVIDENCE/quota-pause-19aa…/`), pausado por `provider_quota` y reanudable con el mismo identificador.
