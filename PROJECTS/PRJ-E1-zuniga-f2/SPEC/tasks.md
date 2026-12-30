# Tareas · Cuatro en Línea (WO-PA-E1-01)

| ID | RF | Título | Archivos |
|---|---|---|---|
| T-01 | E1-RF-03, 05, 06 | Proyecto base y motor de reglas puro con pruebas del oráculo | package.json, tsconfig.json, server/engine.ts, test/engine.test.ts |
| T-02 | E1-RF-04, 12 | Protocolo de mensajes, validación de apodo y límite de tasa | server/protocol.ts, server/ratelimit.ts, test/protocol.test.ts |
| T-03 | E1-RF-01, 02, 08, 09 | Salas, roles, espectadores, revancha, tokens, reloj inyectable y abandono | server/rooms.ts, server/sessions.ts, test/rooms.test.ts |
| T-04 | E1-RF-07, 11 | Registro JSONL, HTTP y composición del servidor WebSocket | server/movelog.ts, server/http.ts, server/main.ts, test/movelog.test.ts |
| T-05 | E1-RF-10, 12 | Cliente: estructura, estado y red | client/index.html, client/net.ts, client/state.ts, client/styles/tokens.css |
| T-06 | E1-RF-10, 12 | Cliente: presentación, tablero e interacción | client/main.ts, client/board.ts, client/styles/app.css |

## Orden y dependencias
El motor y sus pruebas van primero (T-01). Después vienen el protocolo (T-02), las salas y sesiones (T-03) y la composición del servidor (T-04). El cliente cierra la secuencia en dos tareas: estructura, estado y red (T-05), y presentación e interacción (T-06).

## Cobertura de RF
E1-RF-01 (T-03), 02 (T-03), 03 (T-01), 04 (T-02), 05 (T-01), 06 (T-01), 07 (T-04), 08 (T-03), 09 (T-03), 10 (T-05, T-06), 11 (T-04) y 12 (T-02, T-05, T-06).

## Notas
- La primera tarea crea package.json y tsconfig.json exactamente como fija product_contract, sin dependencias nuevas.
- Las pruebas embeben solo las secuencias y hashes que usan y nunca leen INPUT/.
- El orden de validación de move sigue clarify D-05: col no entera es invalid_message y se comprueba primero.