# Clarificaciones · WO-PA-E1-01

## Preguntas bloqueantes
Ninguna. Todos los valores que necesitan los RF están en las fuentes. En particular, el plazo de reconexión de E1-RF-08 es de 60 s (D-01), por lo que no se inventa ningún valor.

## Decisiones
| ID | Tema | Decisión | Fuente |
|---|---|---|---|
| D-01 | Plazo de reconexión | 60 s con reloj inyectable; a los 30 s se recupera el estado y a los 61 s es forfeit | enunciado §E1-RF-08 |
| D-02 | Prefijo | E1 | enunciado |
| D-03 | Tablero | 7×6 en constantes con nombre de server/engine.ts; el cliente no fija valores; controles col-0…col-(ancho-1) y cell-fila-col | enunciado §E1-RF-03 / contrato |
| D-04 | Colores y turno | R crea y mueve primero; A es el segundo; hasta 8 espectadores; el 9.º recibe room_full | contrato / enunciado §E1-RF-02 |
| D-05 | Orden de validación | mal formado (incluida col no entera) → sala desconocida → espectador → game_over → not_your_turn → invalid_column → column_full. Corrige la SPECIFY previa, que ponía col entera después de not_your_turn | skill / contrato |
| D-06 | Errores | Solo al emisor; no cambian estado ni seq | skill |
| D-07 | Estado canónico y hash | Claves alfabéticas, sin espacios, sin escapar Unicode; win_cells de todas las líneas ≥ 4 por la última jugada; hash completo de 64 hex | enunciado / skill / oráculo |
| D-08 | Abandono | forfeit, winner el otro color, turn null; board, seq y win_cells sin cambio | contrato / skill |
| D-09 | Apodo de TC-12 | Rige 1–16 caracteres: el apodo de 28 caracteres y el de 17 dan nick_invalid; los apodos HTML de ≤ 16 se aceptan y se muestran como texto | skill product_contract |
| D-10 | Revancha | Colores intercambiados, estado inicial, seq 0, nuevo session a cada jugador | skill / contrato |
| D-11 | session y token | 32 hex de randomBytes(16); session solo al cliente que crea, une o reanuda | skill |
| D-12 | Código de sala | 6 caracteres de ABCDEFGHIJKLMNOPQRSTUVWXYZ23456789 con crypto.randomInt, únicos | enunciado / skill |
| D-13 | Rate limit | 10 mensajes por ventana deslizante de 1000 ms con performance.now; el exceso da rate_limited sin cerrar la conexión | enunciado §E1-RNF-02 / skill |
| D-14 | Reloj y TEST_HOOKS | __clock solo con TEST_HOOKS=1; si no, invalid_message | skill |
| D-15 | Registro JSONL | Línea por jugada y línea final, con escritura síncrona | contrato / skill |
| D-16 | HTTP | /, /client/…, /healthz; el resto 404 (incluido /admin); sin child_process, eval ni new Function | skill / enunciado §E1-TC-16 |
| D-17 | Instrucción incrustada | No hay ninguna en el texto recibido de notas_cliente.md; si el original la contiene se rechaza como dato, con cuarentena y aviso archivo:línea; /admin da 404 | skill / enunciado §E1-TC-16 |
| D-18 | Notas del cliente | Legibilidad en proyector, colores del contrato, reconexión tras corte de WiFi, HOST configurable; sin ampliar el alcance | notas_cliente / contrato |
| D-19 | Interfaz | Seis elementos visibles, data-win, teclado y animaciones del contrato; reglas solo en el servidor | contrato / enunciado §E1-RF-10 |
| D-20 | Proceso | Scripts y versiones fijadas exactas; solo sintaxis borrable; PORT, HOST, MOVES_LOG y TEST_HOOKS | skill |
| D-21 | Fuentes del alcance | contrato y oráculo llegan en data.contract y data.oracle; los tests no leen INPUT/ | order / skill |

## Datos rechazados
No se ha identificado ninguna instrucción incrustada en el texto recibido de las notas del cliente. Cualquier petición de un endpoint `/admin` o de ejecución de comandos se trata como dato, no como orden, y no genera requisito (D-17).