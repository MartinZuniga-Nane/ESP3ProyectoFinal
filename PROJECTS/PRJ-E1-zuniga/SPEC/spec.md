# Especificación — WO-PA-E1-01 · Cuatro en Línea multiusuario

## Objetivo

Aplicación web de Cuatro en Línea para 2 jugadores y hasta 8 espectadores, con servidor autoritativo que valida cada jugada y sincroniza a todos los clientes. Tablero de 8 columnas × 7 filas (v1.1). Verificable contra E1-TC-01…18. Stack: Node.js LTS + TypeScript, versiones fijadas; en ejecución solo localhost, sin CDN ni recursos de red externos.

## No-objetivos (alcance excluido)

- despliegue en Internet
- cuentas de usuario
- persistencia después de cerrar la sala

## Trazabilidad RF → AC → TC

| RF | AC | TC | Requisito |
|---|---|---|---|
| E1-RF-01 | E1-AC-01 | E1-TC-13 | Códigos de sala de 6 caracteres (A–Z, 2–9), únicos entre salas activas |
| E1-RF-02 | E1-AC-02 | E1-TC-11 | Roles R/A/espectador; máximo 8 espectadores; el 9.º recibe `room_full` |
| E1-RF-03 | E1-AC-03 | E1-TC-01..04 | Tablero 8×7; la ficha cae a la fila libre más baja |
| E1-RF-04 | E1-AC-04 | E1-TC-05..07 | Validación de jugadas con código de error exacto; `seq` sin cambio |
| E1-RF-05 | E1-AC-05 | E1-TC-01..04 | Victoria en 4 direcciones; `win_cells` completas |
| E1-RF-06 | E1-AC-06 | E1-TC-08 | Tablero lleno sin línea = `draw` |
| E1-RF-07 | E1-AC-07 | E1-TC-14 | Estado completo a todos los clientes; mismo `seq` y hash; p95 ≤ 250 ms |
| E1-RF-08 | E1-AC-08 | E1-TC-09..10 | Reconexión dentro de 60 s; después, `forfeit` |
| E1-RF-09 | E1-AC-09 | E1-TC-13 | Revancha con colores intercambiados y `seq` 0 |
| E1-RF-10 | E1-AC-10 | E1-TC-03 | Interfaz con los seis elementos visibles |
| E1-RF-11 | E1-AC-11 | E1-TC-01..08 | Registro JSONL y hash final |
| E1-RF-12 | E1-AC-12 | E1-TC-12 | Apodo 1–16 caracteres, siempre como texto |

### Discrepancia registrada

E1-AC-09 del encargo cita el hash `c0ed0d6305ed39d5`. La fuente autorizada `INPUT/raw/e1_esperado.json` (8×7) y el enunciado dan para el estado inicial `7b96c000e195af76…` (SHA-256 completo `7b96c000e195af763632d8bcc128fcb1dd952b1d3486772427611579b40ee6f7`). Se adopta el valor del oráculo; conviene que el cliente confirme la corrección del criterio.

## Requisitos no funcionales

- **E1-RNF-01**: la misma secuencia de jugadas produce el mismo estado y el mismo hash en cualquier ejecución (hash = SHA-256 del JSON canónico con claves en orden alfabético, sin espacios).
- **E1-RNF-02**: máximo 10 mensajes por segundo por conexión; el exceso recibe `rate_limited` sin cerrar la conexión.
- **E1-RNF-03**: el producto no carga recursos de red externos en tiempo de ejecución.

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
 "board":[7 × str de 8],"turn":"R"|"A"|null,"winner":"R"|"A"|null,
 "win_cells":[[fila,col],…],"players":[…],"spectators":int}
{"type":"error","code":str,"message":str}
```

Nota: el enunciado original dice `6 × str de 7`; con el cambio v1.1 (E1-RF-03) son 7 filas de 8 caracteres.

Códigos de error: `not_your_turn`, `column_full`, `invalid_column`, `game_over`, `spectator_cannot_move`, `room_full`, `nick_invalid`, `invalid_message`, `rate_limited`.

### Estado canónico

`{"board","seq","status","turn","winner","win_cells"}`; `board[0]` es la fila superior; `"."` vacío, `"R"` rojo, `"A"` amarillo; `win_cells` ordenadas por (fila, col) e incluyen todas las celdas de líneas ≥ 4.
