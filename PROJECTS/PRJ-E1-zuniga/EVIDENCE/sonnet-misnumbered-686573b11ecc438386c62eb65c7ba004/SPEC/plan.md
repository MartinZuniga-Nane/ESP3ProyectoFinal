# Plan

## Arquitectura
Servidor Node 24 + TypeScript con type stripping y `ws`. Módulos puros y separados: `engine.ts`, `rooms.ts`, `sessions.ts`, `protocol.ts`, `ratelimit.ts`, `movelog.ts`, `http.ts` y `main.ts` (composición). Cliente vanilla TS en `client/` según game_ui, que solo renderiza el estado del servidor.

## Decisiones
| ID | RF | Decisión |
|---|---|---|
| D-01 | E1-RF-03, 05, 06 | Motor puro con COLS=8 y ROWS=7, líneas en 4 direcciones y empate |
| D-02 | E1-RF-05, 11 | Estado canónico, `win_cells` ordenado y hash SHA-256 con claves alfabéticas |
| D-03 | E1-RF-01, 02, 09 | Salas con `crypto.randomInt`, roles, 8 espectadores y revancha con colores intercambiados |
| D-04 | E1-RF-04, 12 | Validación con orden fijo, `col` entero y apodo de 1 a 16 caracteres |
| D-05 | E1-RF-07 | Difusión del estado completo y límite de 10 mensajes por 1000 ms |
| D-06 | E1-RF-08 | Tokens, reloj inyectable, reconexión de 60 s y `forfeit` |
| D-07 | E1-RF-11 | Registro JSONL con append síncrono |
| D-08 | E1-RF-10, 12 | HTTP con 404 por defecto y cliente sin reglas ni sumideros HTML |

## Contratos
- Paquete y `tsconfig` exactamente como fija product_contract, con dependencias pinneadas.
- Entorno: PORT, HOST, MOVES_LOG y TEST_HOOKS.
- HTTP: `/`, `/client/…`, `/healthz`; el resto 404.
- WebSocket `/ws` con los mensajes create, join, move, resume y rematch, y las respuestas session, state y error.
- Estado canónico y hash. Estado inicial `7b96c000e195af76…`; empate `6e62606fa227564a…`.
- Registro JSONL síncrono.

## Discrepancias de las fuentes
- 7×6 (enunciado base) frente a 8×7 (v1.1 y oráculo): se aplica 8×7.
- E1-AC-09 cita `c0ed0d6305ed39d5`, pero el oráculo da `7b96c000e195af76`: se aplica el oráculo.

## Riesgos
| Riesgo | Mitigación | TC |
|---|---|---|
| Dimensiones mal aplicadas | Constantes únicas | E1-TC-01 |
| Hash distinto del oráculo | Claves alfabéticas y `win_cells` ordenado | E1-TC-04 |
| Orden de validación incorrecto | Validación centralizada | E1-TC-07 |
| Reconexión dependiente de tiempo real | Reloj inyectable y `__clock` | E1-TC-10 |
| XSS o ruta `/admin` | textContent, validación y 404 | E1-TC-12 |
| Colisión de códigos o revancha errónea | Unicidad y `session` nuevo | E1-TC-13 |
| Límite de tasa mal implementado | Ventana deslizante sin cerrar el socket | E1-TC-15 |
| Latencia o clientes desincronizados | Difusión síncrona del estado completo | E1-TC-14 |
