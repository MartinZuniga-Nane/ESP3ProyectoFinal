# Plan · Reversi multiusuario (WO-PA-E4-01)

## Arquitectura
Servidor Node 24 + TypeScript con type stripping y `ws`, en módulos puros y separados:
- `server/engine.ts`: reglas, estado canónico y hash (constantes 8×8).
- `server/rooms.ts`: salas, roles, espectadores, revancha, códigos.
- `server/sessions.ts`: tokens, reloj inyectable, abandono.
- `server/protocol.ts`: validación de mensajes y errores.
- `server/ratelimit.ts`: 10 mensajes por 1000 ms.
- `server/movelog.ts`: registro JSONL síncrono.
- `server/http.ts`: estáticos, `/healthz`, 404.
- `server/main.ts`: composición.

Cliente vanilla TS en `client/`, que solo pinta el estado autoritativo.

## Decisiones
| ID | RF | Decisión |
|---|---|---|
| D-01 | RF-03, RF-05 | Motor puro y determinista con constantes 8×8 |
| D-02 | RF-04 | Validación de move en orden fijo; los errores no cambian estado ni seq |
| D-03 | RF-06 | Pase sin incrementar seq; fin en win o draw |
| D-04 | RF-01, RF-02 | Códigos con crypto.randomInt; roles N/B y hasta 8 espectadores |
| D-05 | RF-07 | Un único objeto state difundido a toda la sala |
| D-06 | RF-08 | Reconexión 60 s inclusive con reloj inyectado y __clock |
| D-07 | RF-09 | Revancha con colores intercambiados, seq 0 y nuevo session |
| D-08 | RF-11 | Estado canónico, hash SHA-256 y registro JSONL |
| D-09 | RF-12 | Apodo 1–16 con `[...nick].length`; límite de tasa |
| D-10 | RF-10 | Cliente que solo pinta; teclado; sin recursos externos |
| D-11 | RF-04, RF-07 | HTTP, WebSocket y composición; 404 por defecto |

## Riesgos
| Riesgo | Mitigación | TC |
|---|---|---|
| Hash distinto al oráculo | Serializador canónico único y pruebas con hash completo | TC-04 |
| Volteo o pase erróneo | Pruebas con las secuencias del oráculo | TC-02 |
| Error que cambia seq | Validación sin mutación previa | TC-06 |
| Plazo de reconexión mal evaluado | Reloj inyectado, 60 000 ms inclusive | TC-10 |
| Inyección HTML por apodo | textContent y validación en servidor | TC-12 |
| Ráfagas de mensajes | Ventana deslizante con performance.now | TC-15 |
| Colisión de códigos | randomInt y unicidad | TC-13 |
| Rutas no previstas | Lista cerrada y 404 | TC-16 |
| Latencia o divergencia | Difusión síncrona de un único state | TC-14 |
