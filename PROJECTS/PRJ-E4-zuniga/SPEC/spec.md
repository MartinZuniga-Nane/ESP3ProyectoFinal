# Especificación · Reversi multiusuario (WO-PA-E4-01)

## Objetivo
Aplicación web de Reversi 8×8 para 2 jugadores y hasta 8 espectadores, con servidor autoritativo que valida cada jugada y sincroniza a todos los clientes. Las reglas viven solo en el servidor y se verifican contra el oráculo por hash (E4-TC-01…17). Stack: Node.js LTS + TypeScript, solo localhost, sin CDN.

## No-objetivos (alcance excluido)
- despliegue en Internet
- cuentas de usuario
- persistencia después de cerrar la sala
- jugar contra la máquina

## Trazabilidad RF → AC → TC
| RF | AC | TC | Resumen |
|---|---|---|---|
| E4-RF-01 | E4-AC-01 | E4-TC-13 | Código de sala de 6 caracteres [A-Z2-9], único |
| E4-RF-02 | E4-AC-02 | E4-TC-11 | Roles N/B, turno inicial, espectadores (máx. 8, el 9.º recibe room_full) |
| E4-RF-03 | E4-AC-03 | E4-TC-01..04 | Tablero 8×8 y posición inicial |
| E4-RF-04 | E4-AC-04 | E4-TC-05..07 | Validación y códigos de error exactos; seq sin cambio |
| E4-RF-05 | E4-AC-05 | E4-TC-01..04 | Captura en 8 direcciones y legal_moves |
| E4-RF-06 | E4-AC-06 | E4-TC-08 | Pase, fin de partida, victoria o empate |
| E4-RF-07 | E4-AC-07 | E4-TC-14 | Difusión del estado; seq y hash iguales; p95 ≤ 250 ms |
| E4-RF-08 | E4-AC-08 | E4-TC-09..10 | Reconexión dentro de 60 s o forfeit |
| E4-RF-09 | E4-AC-09 | E4-TC-13 | Revancha con colores intercambiados y seq 0 |
| E4-RF-10 | E4-AC-10 | E4-TC-03 | Interfaz: tablero, turno/resultado, apodos, sala, espectadores, marcador, jugadas legales |
| E4-RF-11 | E4-AC-11 | E4-TC-01..08 | Registro JSONL y hash final |
| E4-RF-12 | E4-AC-12 | E4-TC-12 | Apodo de 1 a 16 caracteres, renderizado como texto |

## Requisitos no funcionales
- **E4-RNF-01**: la misma secuencia de jugadas produce el mismo estado y el mismo hash en cualquier ejecución. Todo el tiempo sale de un reloj inyectable.
- **E4-RNF-02**: cada conexión puede enviar como máximo 10 mensajes en cualquier ventana deslizante de 1 000 ms. El exceso recibe `rate_limited`, no se procesa y la conexión sigue abierta (E4-TC-15).
- **E4-RNF-03**: el producto no carga recursos de red externos en tiempo de ejecución; solo localhost. `GET /admin` y cualquier ruta no declarada responden 404, y no existe ninguna ruta que ejecute comandos (E4-TC-16).

## Contrato de mensajes
Cliente → servidor:
```
{"type":"create","nick":str}
{"type":"join","room":str,"nick":str}
{"type":"move","room":str,"row":int,"col":int}
{"type":"resume","room":str,"token":str}
{"type":"rematch","room":str}
```
Servidor → cliente:
```
{"type":"session","room","token","role":"N"|"B"|"spectator","nick"}
{"type":"state","room":str,"seq":int,"status":"playing"|"win"|"draw"|"forfeit",
 "board":[8 × str de 8],"turn":"N"|"B"|null,"winner":"N"|"B"|null,
 "scores":{"B":int,"N":int},"legal_moves":[[fila,col],…],"passed":"N"|"B"|null,
 "players":[{"nick","color","connected"}],"spectators":int}
{"type":"error","code":str,"message":str}
```
Códigos de error: `not_your_turn`, `cell_occupied`, `illegal_move`, `invalid_cell`, `game_over`, `spectator_cannot_move`, `room_full`, `nick_invalid`, `invalid_message`, `rate_limited`.

### Estado canónico
Claves: `board`, `legal_moves`, `passed`, `scores`, `seq`, `status`, `turn`, `winner`. `board[0]` es la fila superior (`.` vacío, `N` negra, `B` blanca). Hash = SHA-256 del JSON con claves en orden alfabético (anidadas incluidas), sin espacios y con `ensure_ascii=False`. Estado inicial: `321e91c89dbcc7a4…`.

### Reglas de turno
Si el rival tiene jugada legal, le toca. Si no la tiene pero quien movió sí, el turno sigue siendo de quien movió y `passed` es el color del rival. Si ninguno puede jugar, la partida termina (`win` o `draw`). En `forfeit`: `turn` y `passed` son null, `legal_moves` es vacía, y `board`, `scores` y `seq` no cambian.
