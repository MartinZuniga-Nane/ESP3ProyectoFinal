# Plan

## Arquitectura

Servidor autoritativo en Node 24 con TypeScript ejecutado por type stripping y `ws` 8.18.3. Los módulos son puros y están separados:

| Módulo | Responsabilidad | RF |
|---|---|---|
| `server/engine.ts` | COLS=7, ROWS=6, jugada, victoria en 4 direcciones, empate, estado canónico y hash | E1-RF-03, 05, 06, 11 |
| `server/protocol.ts` | parseo, validación de mensajes, orden de errores, apodo | E1-RF-04, 12 |
| `server/rooms.ts` | códigos de sala, roles, espectadores (máx. 8), revancha | E1-RF-01, 02, 09 |
| `server/sessions.ts` | tokens, reloj inyectable, ventana de 60 s, forfeit | E1-RF-08 |
| `server/ratelimit.ts` | 10 msg / 1000 ms deslizante (tiempo real) | E1-RNF-02 |
| `server/movelog.ts` | JSONL síncrono por jugada y línea final | E1-RF-11 |
| `server/http.ts` | `/`, `/client/…`, `/healthz`, 404 | E1-RNF-03 |
| `server/main.ts` | composición, WS `/ws`, difusión del estado | E1-RF-07 |
| `client/*` | render del state, sin reglas, testids de game_ui | E1-RF-10, 12 |

## Decisiones

- **D-01** Motor puro y determinista con constantes de dimensión compartidas (RF-03, 05, 06, 11).
- **D-02** Validación y orden de errores del contrato (RF-04).
- **D-03** Salas, roles, espectadores y revancha con intercambio de colores (RF-01, 02, 09).
- **D-04** Sesiones, reloj inyectable, ventana de 60 s del enunciado, forfeit (RF-08).
- **D-05** Difusión del estado completo con seq a toda la sala (RF-07).
- **D-06** Registro JSONL síncrono (RF-11).
- **D-07** Apodo de 1–16 caracteres y render con textContent (RF-12).
- **D-08** Cliente vanilla TS según game_ui (RF-10).
- **D-09** Rate limit y superficie HTTP mínima (RF-04, RF-07; RNF-02, RNF-03).

## Contratos

Mensajes, estado canónico, hash, JSONL, HTTP y entorno exactamente como fija `product_contract` (ver `contracts`).

## Riesgos principales

- win_cells u ordenación distinta del oráculo → TC-01
- hash no equivalente a Python → TC-08
- orden de validación → TC-07
- reloj no inyectado → TC-10
- revancha → TC-13
- XSS → TC-12
- rate limit → TC-15
- rutas extra o traversal → TC-16
- latencia → TC-14
- dimensiones hardcodeadas en el cliente → TC-03
