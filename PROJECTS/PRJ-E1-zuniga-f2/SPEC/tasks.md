# Tareas · Cuatro en Línea multiusuario (WO-PA-E1-01)

| ID | RF | Título | Archivos |
|---|---|---|---|
| T-01 | E1-RF-03, 05, 06, 11 | Proyecto base y motor puro con hash canónico | package.json, tsconfig.json, server/engine.ts, test/engine.test.ts |
| T-02 | E1-RF-04, 12 | Protocolo, validación de move, apodo y límite de ritmo | server/protocol.ts, server/ratelimit.ts, test/protocol.test.ts |
| T-03 | E1-RF-01, 02, 07, 09, 11 | Salas, roles, difusión, revancha y registro JSONL | server/movelog.ts, server/rooms.ts, test/rooms.test.ts |
| T-04 | E1-RF-08 | Sesiones, reloj inyectable, reconexión y abandono | server/sessions.ts, test/sessions.test.ts |
| T-05 | E1-RF-03, 07, 08 | Servidor HTTP/WebSocket y composición | server/http.ts, server/main.ts |
| T-06 | E1-RF-10, 12 | Cliente: estructura, estado y red | client/index.html, client/net.ts, client/state.ts, client/styles/tokens.css |
| T-07 | E1-RF-10, 12, 05 | Cliente: presentación, tablero e interacción | client/main.ts, client/board.ts, client/styles/app.css |

## Orden y dependencias
Motor y pruebas primero (T-01), después protocolo (T-02), salas (T-03), sesiones (T-04) y composición del servidor (T-05). El cliente va al final en dos tareas: estructura, estado y red (T-06) y presentación e interacción (T-07).

## Cobertura
Las 12 RF (E1-RF-01…E1-RF-12) están cubiertas por al menos una tarea. Ninguna tarea añade dependencias ni cambia las decisiones cerradas en clarify.