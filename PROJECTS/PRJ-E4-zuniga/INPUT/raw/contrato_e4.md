# Contrato de interfaz · Reversi

Lo propio de este juego que el banco y el navegador comprueban. Lo común a todos los juegos está en la skill
`product_contract`. Las reglas están en el enunciado.

## Colores y turno
`"N"` (Negras) es el creador y mueve primero; `"B"` (Blancas) es el segundo en entrar.

## Mensajes
- `move`: `{"type":"move","room":str,"row":int,"col":int}`.
- `state`: `{"type":"state","room","seq","status","board","turn","winner","scores","legal_moves","passed","players","spectators"}`.

## Validación de la jugada
`row` y `col` deben ser enteros (`Number.isInteger`); si no, `invalid_message`. Después de las comprobaciones comunes, en
este orden: fuera del tablero (E4-RF-03) → `invalid_cell`; casilla con ficha → `cell_occupied`; no captura → `illegal_move`.

Una jugada legal pone la ficha y voltea a la vez todas las filas de fichas rivales encerradas en las ocho direcciones. Después:
si el rival tiene jugada legal, le toca; si no la tiene pero quien movió sí, el turno sigue siendo de quien movió y `passed` es
el color del rival; si ninguno puede jugar, la partida termina (`win` para quien tiene más fichas, `draw` si hay igual cantidad).

## Abandono
`legal_moves` vacía y `passed` en `null`. `scores` no cambia.

## Revancha
Las cuatro fichas iniciales de E4-RF-03, con sus `scores` y sus `legal_moves`, y `passed` en `null`.

## Estado canónico
Claves: `board`, `legal_moves`, `passed`, `scores`, `seq`, `status`, `turn`, `winner`.
- `board[0]` es la fila superior; `"."` vacío, `"N"` negra, `"B"` blanca.
- `legal_moves`: `[[fila,col],…]`, todas las jugadas legales del color en `turn`, ordenadas por (fila, col); `[]` si la partida terminó.
- `passed`: color que tuvo que pasar justo después de la última jugada, o `null`.
- `scores`: `{"B":int,"N":int}`, fichas en el tablero; sus claves también se serializan en orden alfabético.

## Registro
`{"room","seq","color","row","col","state_hash"}`

## Controles
- Cada casilla `cell-<fila>-<col>` (fila 0 arriba; el tamaño sale de E4-RF-03) es el control donde se juega.
- Lleva `data-piece="N"` o `data-piece="B"` si tiene ficha, y ningún `data-piece` si está vacía.
- Lleva `data-legal="true"` si está en `legal_moves` del último estado, y ningún `data-legal` si no. Lo ven jugadores y espectadores.
- `score-N` y `score-B` muestran la cantidad de fichas.
- Teclado: las flechas mueven el foco por las casillas, Enter o Espacio juega en la casilla con foco.

## Aspecto
- Colores: `--black:#11151f; --black-edge:#4a556f; --white:#f4f6ff; --white-deep:#b9c2dc; --board:#12704f; --board-deep:#0a4632`.
- Las fichas negras llevan un borde claro para distinguirse sobre el tablero verde. Las casillas legales muestran un punto hueco pequeño.
- Cada ficha volteada gira (≈ 320 ms) y la ficha nueva aparece creciendo.
- Al pasar por una casilla legal se ve una ficha fantasma del color que juega.
- Si `passed` no es `null`, el texto de estado dice qué color no tenía jugada y quién vuelve a jugar.
- El resultado muestra también el marcador final.
