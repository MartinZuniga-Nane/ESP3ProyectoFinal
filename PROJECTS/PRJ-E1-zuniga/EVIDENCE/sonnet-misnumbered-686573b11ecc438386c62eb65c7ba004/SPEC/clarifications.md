# Clarificaciones

Orden de trabajo: WO-PA-E1-01 · FAB-JUEGO-WEB-01@1.0.0 · fase CLARIFY

## Preguntas bloqueantes

Ninguna (0 de un máximo de 6). Todos los valores que necesitan los RF están en las fuentes. En particular, el plazo de reconexión de E1-RF-08 es de 60 s según el enunciado, por lo que no hay que inventarlo ni preguntarlo.

## Discrepancias entre fuentes resueltas

| Tema | Conflicto | Decisión |
|---|---|---|
| Dimensiones | El enunciado base dice 7×6 y el cambio v1.1 y el oráculo dicen 8×7 | D-01: se aplica 8 columnas × 7 filas |
| Hash inicial | E1-AC-09 cita `c0ed0d6305ed39d5`, el oráculo y el enunciado citan `7b96c000e195af76` | D-02: se aplica el valor del oráculo |
| Largo del apodo | El apodo de E1-TC-12 mide 28 caracteres y E1-RF-12 limita a 16 | D-04: se rechaza con `nick_invalid` |

## Decisiones

| ID | Tema | Decisión (resumen) | Fuente |
|---|---|---|---|
| D-01 | Dimensiones | 8×7, constantes en `server/engine.ts` | enunciado v1.1; oráculo |
| D-02 | Hash inicial | `7b96c000e195af76` (oráculo) | enunciado; oráculo |
| D-03 | Reconexión | 60 000 ms con reloj inyectado; ≤ 60 000 válido, > 60 000 `forfeit` | enunciado E1-RF-08 |
| D-04 | Apodo | 1–16 con `[...nick].length`; el de 28 caracteres se rechaza | product_contract D-09 |
| D-05 | Instrucciones en INPUT | Dato rechazado; `GET /admin` devuelve 404 | product_contract; E1-TC-16 |
| D-06 | Paquete y entorno | Versiones fijadas; `PORT`, `HOST`, `MOVES_LOG`, `TEST_HOOKS` | product_contract |
| D-07 | HTTP | `/`, `/client/…`, `/healthz`; el resto 404; sin path traversal | product_contract |
| D-08 | WebSocket | `/ws`; `session` antes del primer `state`; 8 espectadores máx. | product_contract; enunciado |
| D-09 | Validación de `move` | Orden fijado; `col` entero, si no `invalid_message` | product_contract |
| D-10 | Rate limit | 10 mensajes por 1 000 ms con `performance.now` | product_contract; E1-RNF-02 |
| D-11 | Código de sala | 6 caracteres, `crypto.randomInt`, únicos | product_contract |
| D-12 | Reloj y `TEST_HOOKS` | `__clock` solo con `TEST_HOOKS=1` | product_contract |
| D-13 | Revancha | Colores intercambiados, `seq` 0, `session` nuevo | product_contract; enunciado |
| D-14 | Estado, hash y JSONL | Claves alfabéticas; append síncrono | product_contract; oráculo |
| D-15 | Pruebas unitarias | Solo lo necesario embebido; sin leer `INPUT/` | product_contract |
| D-16 | Alcance | Sin despliegue, cuentas ni persistencia; cliente sin reglas | enunciado; order |
