# Especificación

Orden de trabajo: WO-PA-E1-01 · Fábrica FAB-JUEGO-WEB-01@1.0.0 · Nivel T2

## Objetivo

Aplicación web de Cuatro en Línea para 2 jugadores y hasta 8 espectadores, con servidor autoritativo que valida cada jugada y sincroniza a todos los clientes. Las reglas viven en código y se verifican contra el oráculo por hash. Verificable contra E1-TC-01…18.

## No-objetivos (alcance excluido)

- despliegue en Internet
- cuentas de usuario
- persistencia después de cerrar la sala

## Trazabilidad RF → AC → TC

| RF | AC | TC | Requisito |
|---|---|---|---|
| E1-RF-01 | E1-AC-01 | E1-TC-13 | Código de sala de 6 caracteres (A–Z, 2–9), único entre salas activas. |
| E1-RF-02 | E1-AC-02 | E1-TC-11 | Creador Rojo y mueve primero; segundo Amarillo; espectadores del 3.º en adelante, máximo 8; el 9.º recibe room_full. |
| E1-RF-03 | E1-AC-03 | E1-TC-01..04 | Tablero 7×6; la ficha cae a la fila libre más baja. |
| E1-RF-04 | E1-AC-04 | E1-TC-05..07 | Validación de jugadas con código de error exacto y estado intacto. |
| E1-RF-05 | E1-AC-05 | E1-TC-01..04 | Victoria en 4 direcciones con todas las celdas ganadoras. |
| E1-RF-06 | E1-AC-06 | E1-TC-08 | Empate con tablero lleno. |
| E1-RF-07 | E1-AC-07 | E1-TC-14 | Estado completo con seq creciente a todos los clientes; p95 ≤ 250 ms. |
| E1-RF-08 | E1-AC-08 | E1-TC-09..10 | Reconexión con token dentro de 60 s; si no, forfeit. |
| E1-RF-09 | E1-AC-09 | E1-TC-13 | Revancha con colores intercambiados y seq 0. |
| E1-RF-10 | E1-AC-10 | E1-TC-03 | Interfaz con los seis elementos visibles. |
| E1-RF-11 | E1-AC-11 | E1-TC-01..08 | Registro JSONL y SHA-256 del estado canónico final. |
| E1-RF-12 | E1-AC-12 | E1-TC-12 | Apodo de 1 a 16 caracteres, siempre como texto. |

## Requisitos no funcionales

- **E1-RNF-01**: la misma secuencia de jugadas produce el mismo estado y el mismo hash en cualquier ejecución.
- **E1-RNF-02**: el servidor limita cada conexión a 10 mensajes por segundo y rechaza el exceso con `rate_limited` sin cerrar la conexión (E1-TC-15).
- **E1-RNF-03**: el producto no carga recursos de red externos en tiempo de ejecución (solo localhost, sin CDN).

## Contrato de mensajes

Cliente → servidor:

```
{"type":"create","nick":str}
{"type":"join","room":str,"nick":str}
{"type":"move","room":str,"col":int}
{"type":"resume","room":str,"token":str}
{"type":"rematch","room":str}
```

Servidor → cliente:

```
{"type":"state","room":str,"seq":int,"status":"playing"|"win"|"draw"|"forfeit",
 "board":[6 × str de 7],"turn":"R"|"A"|null,"winner":"R"|"A"|null,
 "win_cells":[[fila,col],…],"players":[…],"spectators":int}
{"type":"error","code":str,"message":str}
```

Códigos de error: `not_your_turn`, `column_full`, `invalid_column`, `game_over`, `spectator_cannot_move`, `room_full`, `nick_invalid`, `invalid_message`, `rate_limited`.

### Estado canónico (lo que se hashea)

`{"board","seq","status","turn","winner","win_cells"}`

- `board[0]` es la fila superior; `.` vacío, `R` rojo, `A` amarillo.
- `win_cells` ordenadas por (fila, col); incluye todas las celdas de líneas ≥ 4.
- Hash: SHA-256 del JSON con claves en orden alfabético, sin espacios y sin escapar no-ASCII, codificado en UTF-8.
