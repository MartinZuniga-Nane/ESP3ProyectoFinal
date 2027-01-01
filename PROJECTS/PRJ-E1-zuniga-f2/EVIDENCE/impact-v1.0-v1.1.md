# Análisis de impacto v1.0 → v1.1

- Entradas cambiadas: INPUT/raw/e1_esperado.json, INPUT/raw/enunciado_e1.md
- Requisitos cambiados en el enunciado: E1-RF-03, E1-RF-09
- Pruebas con entrada, salida o hash distinto: E1-TC-01, E1-TC-02, E1-TC-03, E1-TC-04, E1-TC-05, E1-TC-06, E1-TC-07, E1-TC-08, E1-TC-13
- Requisitos que la SPEC redactó distinto (informativo, redacción del modelo): E1-RF-01, E1-RF-02, E1-RF-03, E1-RF-04, E1-RF-05, E1-RF-06, E1-RF-07, E1-RF-08, E1-RF-09, E1-RF-10, E1-RF-11, E1-RF-12
- Archivos del producto modificados: 22

| Archivo | + | − |
|---|---|---|
| client/board.ts | 224 | 182 |
| client/index.html | 40 | 37 |
| client/main.ts | 302 | 245 |
| client/net.ts | 139 | 143 |
| client/state.ts | 153 | 154 |
| client/styles/app.css | 426 | 416 |
| client/styles/tokens.css | 4 | 28 |
| package.json | 0 | 1 |
| server/engine.ts | 84 | 65 |
| server/http.ts | 50 | 54 |
| server/main.ts | 65 | 170 |
| server/movelog.ts | 21 | 29 |
| server/protocol.ts | 66 | 68 |
| server/ratelimit.ts | 18 | 22 |
| server/rooms.ts | 255 | 176 |
| server/sessions.ts | 94 | 79 |
| test/engine.test.ts | 146 | 139 |
| test/movelog.test.ts | 39 | 105 |
| test/protocol.test.ts | 147 | 140 |
| test/rematch_disconnect.test.ts | 66 | 0 |
| test/rooms.test.ts | 289 | 253 |
| test/sessions.test.ts | 187 | 0 |

Banco E1 sobre v1.1: 16/16 casos en verde.

## Predicción previa frente a lo observado
Coincide: sí
- requirements: listado y no tocado ∅; tocado y no listado ∅
- tests: listado y no tocado ∅; tocado y no listado ∅
