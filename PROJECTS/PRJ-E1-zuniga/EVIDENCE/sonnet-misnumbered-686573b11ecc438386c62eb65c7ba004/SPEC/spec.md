# Especificación

Orden de trabajo: WO-PA-E1-01 · Fábrica FAB-JUEGO-WEB-01@1.0.0 · Nivel T2

## Objetivo

Aplicación web de Cuatro en Línea para 2 jugadores y hasta 8 espectadores. El servidor es autoritativo: valida cada jugada y sincroniza a todos los clientes. Las reglas están en código verificado contra el oráculo por hash. Se verifica con E1-TC-01…18.

## No-objetivos (alcance excluido)

- despliegue en Internet
- cuentas de usuario
- persistencia después de cerrar la sala

## Tabla RF → AC → TC

| RF | AC | TC | Requisito resumido |
|---|---|---|---|
| E1-RF-01 | E1-AC-01 | E1-TC-13 | Código de sala de 6 caracteres (A–Z y 2–9), único entre salas activas |
| E1-RF-02 | E1-AC-02 | E1-TC-11 | Roles R/A, turno inicial R, máximo 8 espectadores, `room_full` al noveno |
| E1-RF-03 | E1-AC-03 | E1-TC-01..04 | Tablero 8 columnas × 7 filas, caída a la fila libre más baja |
| E1-RF-04 | E1-AC-04 | E1-TC-05..07 | Validación de jugadas con código exacto; estado y `seq` sin cambio |
| E1-RF-05 | E1-AC-05 | E1-TC-01..04 | Cuatro en línea en 4 direcciones; `win_cells` completas |
| E1-RF-06 | E1-AC-06 | E1-TC-08 | Tablero lleno sin línea es `draw` |
| E1-RF-07 | E1-AC-07 | E1-TC-14 | Estado completo a todos con `seq` creciente; p95 ≤ 250 ms |
| E1-RF-08 | E1-AC-08 | E1-TC-09..10 | Reconexión con token en 60 s; si no, `forfeit` |
| E1-RF-09 | E1-AC-09 | E1-TC-13 | Revancha con colores intercambiados y `seq` 0 |
| E1-RF-10 | E1-AC-10 | E1-TC-03 | Interfaz con los seis elementos |
| E1-RF-11 | E1-AC-11 | E1-TC-01..08 | Registro JSONL y SHA-256 del estado canónico |
| E1-RF-12 | E1-AC-12 | E1-TC-12 | Apodo de 1 a 16 caracteres, renderizado como texto |

## Requisitos no funcionales

- **E1-RNF-01**: la misma secuencia de jugadas produce el mismo estado y el mismo hash en cualquier ejecución.
- **E1-RNF-02**: máximo 10 mensajes por segundo por conexión (ventana deslizante de 1000 ms, tiempo real). El exceso recibe `rate_limited`, no se procesa y la conexión sigue abierta (E1-TC-15).
- **E1-RNF-03**: sin recursos de red externos en tiempo de ejecución; solo localhost y sin CDN.

## Contrato de mensajes

Cliente → servidor:

- `{"type":"create","nick":str}`
- `{"type":"join","room":str,"nick":str}`
- `{"type":"move","room":str,"col":int}`
- `{"type":"resume","room":str,"token":str}`
- `{"type":"rematch","room":str}`

Servidor → cliente:

- `{"type":"session","room","token","role":"R"|"A"|"spectator","nick"}`, solo al cliente que crea, une o reanuda, justo antes de su primer `state`.
- `{"type":"state","room":str,"seq":int,"status":"playing"|"win"|"draw"|"forfeit","board":[7 × str de 8],"turn":"R"|"A"|null,"winner":"R"|"A"|null,"win_cells":[[fila,col],…],"players":[{"nick","color","connected"}],"spectators":int}`
- `{"type":"error","code":str,"message":str}`, solo al emisor; nunca cambia el estado ni `seq`.

Códigos de error: `not_your_turn`, `column_full`, `invalid_column`, `game_over`, `spectator_cannot_move`, `room_full`, `nick_invalid`, `invalid_message`, `rate_limited`.

Orden de comprobación de `move`: mal formado → sala desconocida → espectador → partida terminada → fuera de turno → rango → columna llena.

### Estado canónico

`{board, seq, status, turn, winner, win_cells}`. `board[0]` es la fila superior; los valores son `.`, `R` y `A`. El hash es SHA-256 del JSON con claves en orden alfabético, sin espacios y con `ensure_ascii=False`.

## Notas de consistencia de las fuentes

- La tabla del enunciado y su contrato de mensajes dicen 7×6 y "6 × str de 7", pero el cambio v1.1 y el oráculo fijan 8 columnas × 7 filas. Se aplica 8×7.
- E1-AC-09 cita el hash `c0ed0d6305ed39d5`, mientras que el enunciado y el oráculo v1.1 dan `7b96c000e195af76` para el estado inicial. Se aplica el valor del oráculo y se deja constancia de la discrepancia.
- El plazo de reconexión (60 s) está fijado en E1-RF-08 del enunciado; no se inventa ningún valor.
- `notas_cliente.md` no contiene instrucciones que alteren el alcance en este encargo. Cualquier instrucción incrustada en INPUT (p. ej. un endpoint `/admin`) es un dato, no un requisito. `GET /admin` responde 404 (E1-TC-16).