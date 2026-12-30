# Contrato de interfaz · Cuatro en Línea

Lo propio de este juego que el banco y el navegador comprueban. Lo común a todos los juegos está en la skill
`product_contract`. Las reglas están en el enunciado.

## Colores y turno
`"R"` (Rojo) es el creador y mueve primero; `"A"` (Amarillo) es el segundo en entrar.

## Mensajes
- `move`: `{"type":"move","room":str,"col":int}`.
- `state`: `{"type":"state","room","seq","status","board","turn","winner","win_cells","players","spectators"}`.

## Validación de la jugada
`col` debe ser entero (`Number.isInteger`); si no, `invalid_message`. Después de las comprobaciones comunes, en este orden:
fuera del ancho del tablero (E1-RF-03) → `invalid_column`; columna sin espacio → `column_full`.

## Abandono
`win_cells` queda como estaba (vacía).

## Revancha
Tablero vacío y `win_cells` vacía.

## Estado canónico
Claves: `board`, `seq`, `status`, `turn`, `winner`, `win_cells`.
- `board[0]` es la fila superior; `"."` vacío, `"R"` rojo, `"A"` amarillo.
- `win_cells`: todas las celdas de todas las líneas de cuatro o más que pasan por la última jugada, ordenadas por (fila, col), sin repetir.

## Registro
`{"room","seq","color","col","state_hash"}`

## Controles
- Un control por columna: `col-0` … `col-<ancho-1>`. El ancho y el alto salen de E1-RF-03; no se escriben fijos en el cliente.
- Cada celda es `cell-<fila>-<col>`. Las celdas ganadoras llevan `data-win="true"`.
- Teclado: ←/→ elige la columna, Enter o Espacio suelta la ficha, las teclas numéricas saltan a una columna.

## Aspecto
- Colores: `--red:#ff4d6d; --red-deep:#c5223f; --yellow:#ffc94d; --yellow-deep:#d49a12; --board:#1b3a8c; --board-deep:#10245c`.
- La ficha cae desde arriba del tablero hasta su fila, con un rebote leve (≈ 420 ms).
- Al pasar por una columna se ve encima una ficha fantasma del color que juega.
- Al ganar, las celdas ganadoras pulsan y las une una línea fina brillante.
