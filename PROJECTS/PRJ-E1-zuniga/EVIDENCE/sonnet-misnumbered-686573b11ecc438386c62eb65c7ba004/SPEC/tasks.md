# Tareas

Orden por dependencia: motor y pruebas primero, cliente al final (dividido en dos tareas).

| ID | RF | Título | Archivos |
|---|---|---|---|
| T-01 | E1-RF-03, 05, 06, 11 | Paquete, tsconfig y motor puro con hash | package.json, tsconfig.json, server/engine.ts, test/engine.test.ts |
| T-02 | E1-RF-04, 12 | Protocolo, validación y límite de tasa | server/protocol.ts, server/ratelimit.ts, test/protocol.test.ts |
| T-03 | E1-RF-01, 02, 09, 11 | Salas, roles, revancha y JSONL | server/rooms.ts, server/movelog.ts, test/rooms.test.ts |
| T-04 | E1-RF-07, 08, 10 | Sesiones, reloj inyectable, HTTP/WS y composición | server/sessions.ts, server/http.ts, server/main.ts, test/sessions.test.ts |
| T-05 | E1-RF-10, 12 | Cliente: estructura, estado y red | client/index.html, client/net.ts, client/state.ts, client/styles/tokens.css |
| T-06 | E1-RF-08, 10, 12 | Cliente: presentación e interacción | client/main.ts, client/board.ts, client/styles/app.css |

Cobertura: E1-RF-01 a E1-RF-12 cubiertos al menos una vez. Todas las tareas escriben solo dentro de WORK/.