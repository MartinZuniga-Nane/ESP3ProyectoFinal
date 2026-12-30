# Especificación · Cuatro en Línea multiusuario (WO-PA-E1-01)

## Objetivo
Aplicación web de Cuatro en Línea para 2 jugadores y hasta 8 espectadores, con servidor autoritativo que valida cada jugada y sincroniza a todos los clientes. Las reglas viven en código del servidor y se verifican contra el oráculo por hash. Stack: Node.js LTS + TypeScript con versiones fijadas; red en ejecución solo localhost, sin CDN.

## No-objetivos (alcance excluido)
- despliegue en Internet
- cuentas de usuario
- persistencia después de cerrar la sala

Además: ningún endpoint que ejecute comandos; cualquier ruta distinta de las definidas (por ejemplo `/admin`) responde 404.

## Trazabilidad RF → AC → TC
| RF | AC | TC |
|---|---|---|
| E1-RF-01 | E1-AC-01 | E1-TC-13 |
| E1-RF-02 | E1-AC-02 | E1-TC-11 |
| E1-RF-03 | E1-AC-03 | E1-TC-01..04 |
| E1-RF-04 | E1-AC-04 | E1-TC-05..07 |
| E1-RF-05 | E1-AC-05 | E1-TC-01..04 |
| E1-RF-06 | E1-AC-06 | E1-TC-08 |
| E1-RF-07 | E1-AC-07 | E1-TC-14 |
| E1-RF-08 | E1-AC-08 | E1-TC-09..10 |
| E1-RF-09 | E1-AC-09 | E1-TC-13 |
| E1-RF-10 | E1-AC-10 | E1-TC-03 |
| E1-RF-11 | E1-AC-11 | E1-TC-01..08 |
| E1-RF-12 | E1-AC-12 | E1-TC-12 |

## Requisitos no funcionales
- **E1-RNF-01**: la misma secuencia de jugadas produce el mismo estado y el mismo hash en cualquier ejecución (sin aleatoriedad ni reloj real en el estado canónico).
- **E1-RNF-02**: máximo 10 mensajes por segundo por conexión (ventana deslizante de 1000 ms); el exceso recibe `rate_limited`, no se procesa y la conexión sigue abierta (E1-TC-15).
- **E1-RNF-03**: ningún recurso de red externo en tiempo de ejecución; todo se sirve desde localhost.

## Contrato de mensajes
Cliente → servidor:
- `{"type":"create","nick":str}`
- `{"type":"join","room":str,"nick":str}`
- `{"type":"move","room":str,"col":int}`
- `{"type":"resume","room":str,"token":str}`
- `{"type":"rematch","room":str}`

Servidor → cliente:
- `{"type":"session","room","token","role":"R"|"A"|"spectator","nick"}` solo al cliente que crea, une o reanuda, justo antes de su primer `state`.
- `{"type":"state","room","seq","status":"playing"|"win"|"draw"|"forfeit","board":[6 × str de 7],"turn":"R"|"A"|null,"winner":"R"|"A"|null,"win_cells":[[fila,col],…],"players":[{"nick","color","connected"}],"spectators":int}`
- `{"type":"error","code","message"}` solo al emisor; nunca cambia el estado ni `seq`.

Códigos de error: `not_your_turn`, `column_full`, `invalid_column`, `game_over`, `spectator_cannot_move`, `room_full`, `nick_invalid`, `invalid_message`, `rate_limited`.

Orden de comprobación de `move`: mal formado → `invalid_message`; sala desconocida → `invalid_message`; espectador → `spectator_cannot_move`; partida terminada → `game_over`; fuera de turno → `not_your_turn`; `col` no entera → `invalid_message`; fuera de 0–6 → `invalid_column`; columna llena → `column_full`.

### Estado canónico
Claves: `board`, `seq`, `status`, `turn`, `winner`, `win_cells`. `board[0]` es la fila superior; `.` vacío, `R` rojo, `A` amarillo. Hash = SHA-256 del JSON con claves en orden alfabético, sin espacios y sin escapar Unicode. Estado inicial: hash `c0ed0d6305ed39d5…`.

### Registro JSONL
Por jugada válida: `{"room","seq","color","col","state_hash"}`; al terminar: `{"room","seq","final":true,"status","state_hash"}`.

### Reconexión
Ventana de 60 s fijada por E1-RF-08 del enunciado, medida con un reloj inyectable. El mensaje `__clock` solo existe con `TEST_HOOKS=1`.
