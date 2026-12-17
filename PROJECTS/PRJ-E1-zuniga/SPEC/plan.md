# Plan

Orden de trabajo WO-PA-E1-01 · FAB-JUEGO-WEB-01@1.0.0 · fase PLAN.

## Arquitectura

Servidor Node 24 en TypeScript con type stripping y `ws`, dividido en módulos puros:

| Módulo | Responsabilidad |
|---|---|
| `server/engine.ts` | COLS=7 y ROWS=6, jugada, victoria, empate, estado canónico y hash |
| `server/rooms.ts` | Códigos, roles, espectadores y revancha |
| `server/sessions.ts` | Tokens, reloj inyectable y abandono a los 60 s |
| `server/protocol.ts` | Parseo, validación, apodos y orden de errores |
| `server/ratelimit.ts` | 10 mensajes por 1000 ms deslizantes (performance.now) |
| `server/movelog.ts` | Append síncrono a MOVES_LOG |
| `server/http.ts` | `/`, `/client/…`, `/healthz` y 404 para el resto |
| `server/main.ts` | Composición y difusión de state |

El cliente es vanilla TypeScript en `client/` según game_ui y solo presenta el estado del servidor.

## Decisiones

| ID | RF | Decisión |
|---|---|---|
| D-01 | RF-03, RF-05, RF-06 | Motor puro con constantes únicas |
| D-02 | RF-11 | Hash canónico y JSONL síncrono |
| D-03 | RF-04 | Validación con orden de checks fijo |
| D-04 | RF-01, RF-02, RF-09 | Salas, roles y revancha |
| D-05 | RF-08 | Tokens, reloj inyectado y 60 s |
| D-06 | RF-07 | Difusión autoritativa y límite de tasa |
| D-07 | RF-10 | Cliente con test ids y sin reglas |
| D-08 | RF-12 | Apodo de 1–16 caracteres y textContent |
| D-09 | RF-10, RF-12 | HTTP mínimo, sin /admin |

Las decisiones cubren E1-RF-01…12. Los RNF quedan cubiertos así: RNF-01 por D-01 y D-02, RNF-02 por D-06 y RNF-03 por D-07.

## Contratos

Son los mensajes, el estado canónico, el registro JSONL y la interfaz HTTP fijados por product_contract (ver `contracts`).

## Riesgos principales

| Riesgo | Test |
|---|---|
| Hash distinto del oráculo | TC-01 |
| `win_cells` incompleto o duplicado | TC-04 |
| Literales de dimensiones | TC-07 |
| Reloj no determinista | TC-10 |
| Rate limit incorrecto | TC-15 |
| XSS | TC-12 |
| Path traversal o /admin | TC-16 |
| Revancha inconsistente | TC-13 |
