# Tareas · Reversi multiusuario (WO-PA-E4-01)

| ID | RF | Título | Archivos |
|---|---|---|---|
| T-01 | E4-RF-03, 05, 06, 11 | Configuración del proyecto, motor de reglas y hash canónico | package.json, tsconfig.json, server/engine.ts, test/engine.test.ts |
| T-02 | E4-RF-04, 11, 12 | Protocolo, límite de tasa y registro JSONL | server/protocol.ts, server/ratelimit.ts, server/movelog.ts, test/protocol.test.ts |
| T-03 | E4-RF-01, 02, 04, 07, 08, 09 | Salas, roles, sesiones, reconexión con reloj inyectado y revancha | server/sessions.ts, server/rooms.ts, test/rooms.test.ts |
| T-04 | E4-RF-04, 07, 08 | Servidor HTTP, WebSocket y composición | server/http.ts, server/main.ts |
| T-05 | E4-RF-10, 12 | Cliente: estructura, estado y red | client/index.html, client/net.ts, client/state.ts, client/styles/tokens.css |
| T-06 | E4-RF-10, 12 | Cliente: presentación e interacción | client/main.ts, client/board.ts, client/styles/app.css |

## Orden y dependencias
1. **T-01** fija package.json y tsconfig.json exactamente como product_contract y entrega el motor puro con pruebas contra el oráculo (TC-01..04, TC-08).
2. **T-02** añade protocolo, límite de tasa y registro, que no dependen de las salas.
3. **T-03** compone motor, protocolo y registro en salas, sesiones y revancha, con el reloj inyectado.
4. **T-04** expone todo por HTTP y WebSocket, con `__clock` solo bajo TEST_HOOKS=1.
5. **T-05** y **T-06** construyen el cliente, que solo pinta el estado autoritativo.

## Cobertura de RF
RF-01 (T-03), RF-02 (T-03), RF-03 (T-01), RF-04 (T-02, T-03, T-04), RF-05 (T-01), RF-06 (T-01), RF-07 (T-03, T-04), RF-08 (T-03, T-04), RF-09 (T-03), RF-10 (T-05, T-06), RF-11 (T-01, T-02), RF-12 (T-02, T-05, T-06). Todos llevan el prefijo E4-RF-.