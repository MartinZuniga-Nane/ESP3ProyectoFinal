# Plan — WO-PA-E1-01

## Arquitectura
Servidor Node 24 + TypeScript nativo (type stripping) con `ws` 8.18.3, en módulos separados:

| Módulo | Responsabilidad |
|---|---|
| `server/engine.ts` | Reglas puras: constantes WIDTH=8 y HEIGHT=7, jugada, victoria, empate, hash |
| `server/rooms.ts` | Salas, códigos, roles, espectadores, revancha |
| `server/sessions.ts` | Tokens, reloj inyectable, abandono (60 s) |
| `server/protocol.ts` | Validación de mensajes y orden de errores |
| `server/ratelimit.ts` | 10 mensajes por 1 000 ms por conexión (tiempo real) |
| `server/movelog.ts` | JSONL síncrono (`MOVES_LOG`) |
| `server/http.ts` | Estáticos, `/healthz`, 404 |
| `server/main.ts` | Composición y `/ws` |

El cliente vanilla TS (`client/`) solo renderiza el `state` autoritativo, con los `data-testid` de game_ui.

## Decisiones
| ID | RF | Decisión |
|---|---|---|
| D-01 | E1-RF-03, 05, 06 | Motor puro 8×7 con `win_cells` completas |
| D-02 | E1-RF-11 | Estado canónico, hash SHA-256 y JSONL |
| D-03 | E1-RF-01, 02 | Códigos de sala y roles R/A/espectador (máx. 8) |
| D-04 | E1-RF-04 | Orden fijo de validación; errores sin cambio de estado |
| D-05 | E1-RF-07 | Difusión única del `state` a toda la sala |
| D-06 | E1-RF-08 | Tokens, reloj inyectable y forfeit tras 60 s |
| D-07 | E1-RF-09 | Revancha con colores intercambiados y seq 0 |
| D-08 | E1-RF-12 | Apodo 1–16 y render con `textContent` |
| D-09 | E1-RF-10 | Cliente que solo renderiza, con testids estables |
| D-10 | E1-RF-10, 12 | HTTP seguro, 404 para el resto, sin red externa |
| D-11 | E1-RF-04 | Límite de tasa con tiempo real |
| D-12 | E1-RF-09, 11 | Hash del oráculo y pruebas autocontenidas |

## Discrepancia
E1-AC-09 cita `c0ed0d6305ed39d5`; el oráculo 8×7 da `7b96c000e195af76…`. Se adopta el oráculo y se pide al cliente corregir el criterio.

## Riesgos principales
Dimensiones 8×7, hash canónico, `win_cells` con varias líneas, orden de errores, reloj inyectado, XSS por apodo, unicidad de códigos, latencia p95, ruta `/admin` y path traversal. Cada uno tiene su mitigación y su caso E1-TC en el JSON del plan.
