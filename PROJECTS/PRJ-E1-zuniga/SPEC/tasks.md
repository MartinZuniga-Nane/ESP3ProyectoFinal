# Tareas — WO-PA-E1-01

| ID | RF | Título | Archivos |
|---|---|---|---|
| T-01 | E1-RF-03, 05, 06, 11 | Proyecto base y motor puro con hash canónico | package.json, tsconfig.json, server/engine.ts, test/engine.test.ts |
| T-02 | E1-RF-04, 12 | Protocolo, apodos y límite de tasa | server/protocol.ts, server/ratelimit.ts, test/protocol.test.ts |
| T-03 | E1-RF-01, 02, 09 | Salas, códigos, roles y revancha | server/rooms.ts, test/rooms.test.ts |
| T-04 | E1-RF-08, 11 | Sesiones, reloj inyectable, abandono y JSONL | server/sessions.ts, server/movelog.ts, test/sessions.test.ts, test/movelog.test.ts |
| T-05 | E1-RF-07, 10, 12 | Servidor HTTP/WebSocket y composición | server/http.ts, server/main.ts, test/server.test.ts |
| T-06 | E1-RF-10, 12 | Cliente: estructura, estado y red | client/index.html, client/net.ts, client/state.ts, client/styles/tokens.css |
| T-07 | E1-RF-08, 09, 10, 12 | Cliente: presentación e interacción | client/main.ts, client/board.ts, client/styles/app.css |

Orden: motor y pruebas primero, luego protocolo, salas, sesiones, servidor y, al final, el cliente en dos tareas. La unión de RF cubre E1-RF-01 a E1-RF-12.
