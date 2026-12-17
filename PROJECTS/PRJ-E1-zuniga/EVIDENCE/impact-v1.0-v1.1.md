# Análisis de impacto v1.0 → v1.1

- Entradas cambiadas: INPUT/raw/e1_esperado.json, INPUT/raw/enunciado_e1.md
- Requisitos cambiados en el enunciado: E1-RF-03, E1-RF-09
- Pruebas con entrada, salida o hash distinto: E1-TC-01, E1-TC-02, E1-TC-03, E1-TC-04, E1-TC-05, E1-TC-06, E1-TC-07, E1-TC-08, E1-TC-13
- Requisitos que la SPEC redactó distinto (informativo, redacción del modelo): E1-RF-01, E1-RF-02, E1-RF-03, E1-RF-04, E1-RF-05, E1-RF-06, E1-RF-07, E1-RF-08, E1-RF-09, E1-RF-10, E1-RF-11, E1-RF-12
- Archivos del producto modificados: 22

| Archivo | + | − |
|---|---|---|
| client/board.ts | 198 | 239 |
| client/index.html | 65 | 102 |
| client/main.ts | 325 | 508 |
| client/net.ts | 208 | 246 |
| client/state.ts | 114 | 279 |
| client/styles/app.css | 465 | 472 |
| client/styles/tokens.css | 11 | 8 |
| package.json | 1 | 1 |
| server/engine.ts | 52 | 125 |
| server/http.ts | 92 | 128 |
| server/main.ts | 332 | 341 |
| server/movelog.ts | 33 | 47 |
| server/protocol.ts | 77 | 137 |
| server/ratelimit.ts | 29 | 40 |
| server/rooms.ts | 147 | 216 |
| server/sessions.ts | 153 | 96 |
| test/engine.test.ts | 143 | 149 |
| test/movelog.test.ts | 98 | 0 |
| test/protocol.test.ts | 114 | 121 |
| test/rooms.test.ts | 161 | 276 |
| test/server.test.ts | 401 | 0 |
| test/sessions.test.ts | 130 | 0 |

Banco E1 sobre v1.1: 16/16 casos en verde.

## Predicción previa frente a lo observado
Coincide: sí
- requirements: listado y no tocado ∅; tocado y no listado ∅
- tests: listado y no tocado ∅; tocado y no listado ∅
