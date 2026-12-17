# Clarificaciones

## Preguntas bloqueantes

Ninguna (0 de un máximo de 6). El plazo de reconexión de E1-RF-08 está fijado por el enunciado en 60 s y no se inventó ningún valor.

## Decisiones

| ID | Tema | Decisión | Fuente |
|---|---|---|---|
| D-01 | Plazo de reconexión | 60 s con reloj inyectado; 30 s recupera estado, 61 s forfeit con turn null | enunciado §E1-RF-08 |
| D-02 | Tablero | 7×6 en constantes de server/engine.ts; col fuera de 0..6 = invalid_column | enunciado §E1-RF-03 |
| D-03 | Toolchain | Versiones fijadas (ws 8.18.3, typescript 5.9.3, @types/node 24.10.1, @types/ws 8.18.1); TS borrable; scripts exactos | skill product_contract |
| D-04 | Entorno | PORT, HOST, MOVES_LOG, TEST_HOOKS; nada más | skill product_contract |
| D-05 | HTTP | /, /client/…, /healthz; todo lo demás 404 (incluye /admin); sin traversal ni ejecución de comandos | skill product_contract; E1-TC-16 |
| D-06 | session y roles | Token de 32 hex; R, A, spectator (máx. 8; el 9.º recibe room_full); código de 6 con randomInt | skill product_contract; E1-RF-01/02 |
| D-07 | Orden de validación | malformado, sala, espectador, game_over, turno, rango, columna llena; col entero | skill product_contract; E1-TC-07 |
| D-08 | Rate limit | 10 mensajes por 1000 ms por conexión; rate_limited sin cerrar; tiempo real | E1-RNF-02 |
| D-09 | Apodo | 1–16 caracteres con [...nick].length; el de 28 caracteres de TC-12 se rechaza; siempre como texto | skill product_contract |
| D-10 | Reloj y hooks | now() inyectable; __clock solo con TEST_HOOKS=1 | skill product_contract |
| D-11 | Revancha | Solo tras win/draw/forfeit; colores intercambiados; seq 0; nuevo session | E1-RF-09 |
| D-12 | Estado y registro | Hash con claves alfabéticas; JSONL síncrono por jugada y línea final | enunciado; skill product_contract |
| D-13 | Pruebas | node:test con TC-01…08 embebidos; sin leer INPUT/ | skill product_contract |
| D-14 | Instrucciones incrustadas | Dato rechazado, nunca requisito; /admin = 404 | E1-TC-16 |
| D-15 | Interfaz | Solo renderiza; seis elementos visibles; sin recursos externos | E1-RF-10, RNF-03; notas_cliente |
| D-16 | Correcciones al SPECIFY | Regex de E1-AC-01 y hash de E1-AC-06 se rehacen con el alfabeto y el hash completo del oráculo | enunciado; e1_esperado.json |
