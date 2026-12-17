# Tareas

Orden de trabajo WO-PA-E1-01 · FAB-JUEGO-WEB-01@1.0.0 · fase TASKS.

Las tareas van en orden de dependencia: primero el motor y sus pruebas, luego protocolo, salas y sesiones, después la composición del servidor y por último el cliente, partido en dos tareas.

| ID | RF | Tarea | Archivos |
|---|---|---|---|
| T-01 | RF-03, RF-05, RF-06, RF-11 | Proyecto base y motor puro con hash canónico | package.json, tsconfig.json, server/engine.ts, test/engine.test.ts |
| T-02 | RF-04, RF-12 | Parseo, validación, apodos y rate limit | server/protocol.ts, server/ratelimit.ts, test/protocol.test.ts |
| T-03 | RF-01, RF-02, RF-04, RF-08, RF-09 | Salas, roles, revancha, tokens y reloj inyectable | server/rooms.ts, server/sessions.ts, test/rooms.test.ts |
| T-04 | RF-07, RF-10, RF-11, RF-12 | JSONL, HTTP mínimo y servidor WS | server/movelog.ts, server/http.ts, server/main.ts |
| T-05 | RF-08, RF-10, RF-12 | Cliente 1/2: estructura, estado y red | client/index.html, client/net.ts, client/state.ts, client/styles/tokens.css |
| T-06 | RF-02, RF-09, RF-10, RF-12 | Cliente 2/2: presentación e interacción | client/main.ts, client/board.ts, client/styles/app.css |

La unión de RF cubre E1-RF-01…12. Los RNF quedan así: RNF-01 (determinismo) en T-01 y T-03, RNF-02 (rate limit) en T-02 y T-04, y RNF-03 (sin red externa) en T-05 y T-06.

## Notas de implementación

- **Dimensiones.** COLS y ROWS solo existen en `server/engine.ts`, y servidor y tests los importan. El HTTP solo sirve `WORK/client/`, así que el cliente no puede importar `engine.ts`. Por eso deriva filas y columnas de `state.board`, que viene del servidor autoritativo. Así se cumple D-07 sin literales, y la perturbación a 8×7 solo toca `engine.ts`.
- **Plazo de reconexión.** Son 60 000 ms según E1-RF-08 (clarify D-01). Es una constante nombrada en `sessions.ts`, y el cliente solo la usa para la cuenta atrás visual.
- **Pruebas.** Cada test incrusta solo las secuencias y los hashes que usa, y ninguno lee INPUT/.
- **Sintaxis.** Solo TypeScript borrable (sin enum, namespace ni parameter properties), con imports locales con extensión `.ts`.
