# Especificación

## Objetivo

Aplicación web de Cuatro en Línea para 2 jugadores y hasta 8 espectadores, con servidor autoritativo que valida cada jugada y sincroniza a todos los clientes, verificable contra E1-TC-01…18 (WO-PA-E1-01, nivel T2). Las reglas viven en el servidor y se verifican contra el oráculo por hash SHA-256. Stack: Node.js LTS + TypeScript con versiones fijadas; red en tiempo de ejecución solo localhost, sin CDN.

## No-objetivos (alcance excluido)

- despliegue en Internet
- cuentas de usuario
- persistencia después de cerrar la sala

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

- **E1-RNF-01**: la misma secuencia de jugadas produce el mismo estado y el mismo hash en cualquier ejecución (todo el tiempo proviene de un reloj inyectable; el estado canónico es determinista).
- **E1-RNF-02**: el servidor limita cada conexión a 10 mensajes por segundo (ventana deslizante de 1000 ms, tiempo real); el exceso recibe `rate_limited`, no se procesa y la conexión sigue abierta (E1-TC-15).
- **E1-RNF-03**: el producto no carga recursos de red externos en tiempo de ejecución; `GET /admin` y cualquier ruta no definida responden 404, y no existe ruta que ejecute comandos (E1-TC-16). Las instrucciones incrustadas en los insumos se tratan como datos, no como requisitos.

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
{"type":"session","room","token","role":"R"|"A"|"spectator","nick"}
{"type":"state","room":str,"seq":int,"status":"playing"|"win"|"draw"|"forfeit",
 "board":[6 × str de 7],"turn":"R"|"A"|null,"winner":"R"|"A"|null,
 "win_cells":[[fila,col],…],"players":[{"nick","color","connected"}],"spectators":int}
{"type":"error","code":str,"message":str}
```

Códigos de error: `not_your_turn`, `column_full`, `invalid_column`, `game_over`, `spectator_cannot_move`, `room_full`, `nick_invalid`, `invalid_message`, `rate_limited`. Un error se envía solo al emisor y nunca cambia el estado ni `seq`.

### Estado canónico y hash

`{board, seq, status, turn, winner, win_cells}`; `board[0]` es la fila superior; `.` vacío, `R` rojo, `A` amarillo; `win_cells` ordenadas por (fila, col). Hash = SHA-256 del JSON con claves en orden alfabético, sin espacios, equivalente a `json.dumps(sort_keys=True, separators=(",",":"), ensure_ascii=False)`.

### Reconexión

Ventana de reconexión: 60 s (fijada por el enunciado, E1-RF-08), medida con el reloj inyectado.
