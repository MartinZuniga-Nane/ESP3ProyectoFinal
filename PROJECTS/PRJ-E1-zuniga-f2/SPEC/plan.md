# Plan · Cuatro en Línea (WO-PA-E1-01)

## Arquitectura
Servidor Node 24 + TypeScript con type stripping, `ws` como única dependencia de ejecución, y módulos separados y puros:

- `server/engine.ts`: reglas, constantes 7×6, estado canónico y hash.
- `server/rooms.ts`: salas, roles, espectadores, códigos y revancha.
- `server/sessions.ts`: tokens, reloj inyectable y abandono.
- `server/protocol.ts`: validación de mensajes y errores.
- `server/ratelimit.ts`: 10 mensajes por ventana de 1000 ms.
- `server/movelog.ts`: registro JSONL síncrono.
- `server/http.ts`: estáticos, `/healthz` y 404.
- `server/main.ts`: composición.
- `client/`: vanilla TS que solo renderiza el estado del servidor.

## Decisiones
| ID | RF | Decisión |
|---|---|---|
| D-01 | E1-RF-03, 05, 06 | Motor puro con constantes COLS/ROWS, detección de línea en 4 direcciones, win_cells ordenada y sin duplicados, empate y hash canónico |
| D-02 | E1-RF-04 | Orden de validación del contrato; col no entera es invalid_message y va primero |
| D-03 | E1-RF-01, 02, 09 | Códigos con crypto.randomInt, roles R/A/espectador (máx. 8) y revancha con colores intercambiados |
| D-04 | E1-RF-08 | Token de 32 hex, reloj inyectable, ventana de 60 s, forfeit y `__clock` solo con TEST_HOOKS |
| D-05 | E1-RF-07 | Difusión del estado completo con seq creciente a toda la sala |
| D-06 | E1-RF-11 | Registro JSONL síncrono por jugada y línea final |
| D-07 | E1-RF-12 | Apodo de 1–16 caracteres y render con textContent |
| D-08 | E1-RF-10 | Cliente con data-testid estables, data-win, teclado y animaciones solo de presentación |
| D-09 | E1-RF-04 | Límite de tasa con performance.now() |
| D-10 | E1-RF-10 | HTTP, estáticos con anti-traversal, `/healthz` y 404 en el resto |

## Discrepancia detectada
La SPECIFY previa sitúa la comprobación de `col` entera después de `not_your_turn`. El contrato y clarify D-05 la tratan como malformación, que va primero. El plan sigue el contrato; los resultados de TC-05..07 no cambian.

## Contratos
Proceso y dependencias fijadas, mensajes WebSocket, orden de validación, estado canónico y hash, registro JSONL, reloj y reconexión, HTTP y módulos obligatorios (ver `contracts`).

## Riesgos
Orden de validación (TC-07), serialización del hash (TC-01..04), win_cells (TC-03), reloj en tests (TC-10), códigos de sala (TC-13), XSS (TC-12), `/admin` y path traversal (TC-16), latencia y consistencia (TC-14) y límite de tasa (TC-15).