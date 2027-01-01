# Plan · Cuatro en Línea multiusuario (WO-PA-E1-01)

## Arquitectura
Servidor Node 24 + TypeScript con type stripping y `ws`, en módulos separados y puros:
- `server/engine.ts`: reglas, constantes COLS=8 y ROWS=7, y hash canónico.
- `server/rooms.ts`: salas, códigos, roles, espectadores, difusión y revancha.
- `server/sessions.ts`: tokens, reloj inyectable, reconexión y abandono.
- `server/protocol.ts`: validación de mensajes, apodos y errores.
- `server/ratelimit.ts`: 10 mensajes por 1000 ms con performance.now().
- `server/movelog.ts`: registro JSONL síncrono.
- `server/http.ts`: estáticos, /healthz y 404.
- `server/main.ts`: composición.

Cliente vanilla TS en `client/`. Solo renderiza el estado autoritativo y nunca calcula reglas.

## Decisiones
| ID | RF | Decisión |
|---|---|---|
| D-01 | E1-RF-03, 05, 06 | Motor puro: tablero 8×7, caída, 4 direcciones, win_cells y empate |
| D-02 | E1-RF-04 | Orden de validación fijo de move en protocol.ts |
| D-03 | E1-RF-01, 02 | Códigos con crypto.randomInt, roles R/A y hasta 8 espectadores |
| D-04 | E1-RF-07 | Difusión síncrona del state completo con seq creciente; session solo a quien entra |
| D-05 | E1-RF-08 | Reloj inyectable, plazo de 60 s, resume y forfeit |
| D-06 | E1-RF-09 | Revancha con ambos de acuerdo, colores intercambiados y seq 0 |
| D-07 | E1-RF-11 | Hash SHA-256 canónico y registro JSONL síncrono |
| D-08 | E1-RF-12 | Apodo de 1–16 caracteres en el servidor y textContent en el cliente |
| D-09 | E1-RF-10 | Cliente en dos fases, data-testid estables, teclado y aspecto del contrato |
| D-10 | E1-RF-03, 07 | HTTP con 404 por defecto, límite de ritmo y composición |
| D-11 | E1-RF-11, 03 | package.json y tsconfig exactos, dependencias fijadas y tests autocontenidos |

## Contratos
- WebSocket `/ws`: create, join, move, resume y rematch; session, state y error. Un error nunca cambia el estado ni seq.
- Estado canónico con 6 claves y hash SHA-256 de claves ordenadas. Estado inicial `7b96c000e195af76…`.
- Registro JSONL: una línea por jugada válida y una línea final al terminar.
- HTTP: `/`, `/client/…`, `/healthz`; el resto 404.
- Reloj: plazo de 60 000 ms, `__clock` solo con `TEST_HOOKS=1`.

## Riesgos
| Riesgo | Mitigación | Test |
|---|---|---|
| Hash distinto al oráculo | Serializador canónico único | E1-TC-01..08 |
| win_cells incompleto | Todas las líneas ≥4 por la última ficha, ordenadas | E1-TC-01..04 |
| Orden de errores incorrecto | Validador único con orden fijo | E1-TC-05..07 |
| Colisión de códigos | randomInt con reintento hasta ser único | E1-TC-13 |
| Reconexión con tiempo real | Reloj inyectado y límite ≤ 60 000 ms | E1-TC-09..10 |
| Desincronización o latencia | Difusión síncrona del estado completo | E1-TC-14 |
| XSS por apodo | Límite de 16 y textContent | E1-TC-12 |
| Ruta administrativa o traversal | 404 por defecto y ruta resuelta dentro de client/ | E1-TC-16 |
| Espectador 9 o espectador que mueve | Límite de 8 y spectator_cannot_move | E1-TC-11 |
| Revancha con restos del estado | Reconstruir desde initialState() y comparar hash | E1-TC-13 |
| Elementos de UI ausentes | Controles desde COLS y ROWS; check.py y E2E | E1-TC-03 |

## Cobertura
Las 12 RF (E1-RF-01…E1-RF-12) están cubiertas por las decisiones D-01…D-11.