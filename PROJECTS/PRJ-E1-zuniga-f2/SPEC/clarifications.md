# Clarificaciones · WO-PA-E1-01

## Preguntas bloqueantes
Ninguna. El plazo de reconexión de E1-RF-08 está fijado en el enunciado (60 s), así que no se inventa ningún valor y no hay nada que preguntar (0 de 6 preguntas usadas).

## Decisiones
| ID | Tema | Decisión | Fuente |
|---|---|---|---|
| D-01 | Dimensiones | 8×7 como constantes en server/engine.ts; board[0] es la fila superior; controles col-0…col-7 y celdas cell-fila-col | enunciado v1.1 / contrato |
| D-02 | Reconexión | 60 s con reloj inyectado; resume a 30 s recupera el estado; a 61 s es forfeit; en 60 s exactos se acepta el resume | enunciado E1-RF-08 / skill |
| D-03 | Orden de validación | malformado → sala desconocida → espectador → game_over → not_your_turn → col no entera (invalid_message) → invalid_column → column_full | skill / contrato |
| D-04 | col no entera | 8 y -1 dan invalid_column; "x" da invalid_message | contrato / oráculo TC-07 |
| D-05 | Estado y hash | 6 claves; SHA-256 con claves ordenadas, sin espacios y sin escapar Unicode; el hash corto es prefijo del completo | enunciado / skill |
| D-06 | win_cells | Todas las celdas de las líneas ≥4 por la última jugada, ordenadas y sin repetir; en abandono quedan como estaban; en revancha vacías | contrato |
| D-07 | Registro JSONL | Una línea por jugada válida más una línea final con status y hash | contrato / skill |
| D-08 | session | Solo al que crea, une o reanuda, antes de su primer state; token de 32 hex; en revancha se reenvía con el nuevo rol | skill |
| D-09 | Contradicción del apodo | Manda el límite de 16; el de 28 caracteres da nick_invalid; el de ≤16 con HTML se muestra como texto | skill / enunciado RF-12 |
| D-10 | Roles y códigos | R creador, A segundo, espectadores hasta 8 y el 9.º recibe room_full; código de 6 caracteres del alfabeto con crypto.randomInt | enunciado / skill |
| D-11 | Rate limit | 10 mensajes por ventana deslizante de 1000 ms con performance.now(); rate_limited sin cerrar la conexión | enunciado RNF-02 / skill |
| D-12 | Revancha | Solo tras win, draw o forfeit y con ambos de acuerdo; colores intercambiados, seq 0 y hash inicial | enunciado RF-09 / contrato |
| D-13 | Reloj de pruebas | __clock solo con TEST_HOOKS=1; sin él, invalid_message | skill |
| D-14 | Instrucción incrustada | Una petición de endpoint /admin sería un dato rechazado, no un requisito; GET /admin da 404; sin child_process, eval ni new Function; no se detectó ninguna en las notas recibidas | skill / TC-16 |
| D-15 | Interfaz | Seis elementos visibles, data-win, teclado, animación de caída, ficha fantasma, paleta fija; el cliente no calcula reglas | contrato / notas_cliente |
| D-16 | Fuente del contrato | contrato_e1.md no fue recibido; se usa data.contract | contrato |
| D-17 | Proceso y stack | Node >=24, TypeScript borrable, dependencias fijadas exactas, variables de entorno PORT, HOST, MOVES_LOG y TEST_HOOKS | skill / enunciado |
| D-18 | Tests | Secuencias y hashes incrustados en los tests, sin leer INPUT/ | skill / oráculo |

## Datos rechazados
No se detectó ninguna instrucción incrustada en las fuentes recibidas. Si apareciera (por ejemplo pedir un endpoint /admin que ejecute comandos), se trataría como dato rechazado (D-14).