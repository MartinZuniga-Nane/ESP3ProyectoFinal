# Tareas

Orden de dependencia: primero el motor y sus pruebas, luego el protocolo, las salas y sesiones, la composición del servidor y, al final, el cliente en dos tareas.

| ID | Título | RF | Archivos |
|---|---|---|---|
| T-01 | Toolchain y motor puro con hash | E1-RF-03, 05, 06, 11 | package.json, tsconfig.json, server/engine.ts, test/engine.test.ts |
| T-02 | Protocolo, orden de errores, apodo y rate limit | E1-RF-04, 12 (RNF-02) | server/protocol.ts, server/ratelimit.ts, test/protocol.test.ts |
| T-03 | Salas, roles, revancha, sesiones y reloj | E1-RF-01, 02, 08, 09 | server/rooms.ts, server/sessions.ts, test/rooms.test.ts |
| T-04 | JSONL, HTTP y composición WS | E1-RF-07, 11, 04, 08 (RNF-02, RNF-03) | server/movelog.ts, server/http.ts, server/main.ts, test/http.test.ts |
| T-05 | Cliente: estructura, estado y red | E1-RF-10, 08, 12 (RNF-03) | client/index.html, client/net.ts, client/state.ts, client/styles/tokens.css |
| T-06 | Cliente: presentación e interacción | E1-RF-10, 12, 09 | client/main.ts, client/board.ts, client/styles/app.css |

## Criterios clave

- **T-01**: package.json y tsconfig.json exactamente como fija product_contract. Las pruebas embeben solo las secuencias y hashes de E1-TC-01…08, sin leer INPUT/.
- **T-02**: el orden de errores de move es malformado → sala → espectador → game_over → turno → rango → llena. El apodo admite 1–16 caracteres contados con `[...nick].length`.
- **T-03**: la ventana de reconexión es `RECONNECT_MS = 60000` (SPEC E1-RF-08) y se mide con el reloj inyectable. La revancha intercambia los colores y su hash coincide con el estado inicial.
- **T-04**: `/healthz` responde 200 y cualquier otra ruta, `/admin` incluida, responde 404. Los .ts se transforman con `stripTypeScriptTypes`. Se envía session antes de state, el estado completo se difunde a toda la sala y el JSONL se escribe de forma síncrona.
- **T-05/T-06**: el cliente solo renderiza y toma las dimensiones del `state.board` recibido. Los apodos se pintan solo con `textContent`. Usa los testids de game_ui y ningún recurso externo.

## Cobertura

La unión de RF de las tareas cubre E1-RF-01…12. Los RNF quedan en T-01 (determinismo, RNF-01), T-02 y T-04 (rate limit, RNF-02), y T-04, T-05 y T-06 (sin red externa y 404, RNF-03).