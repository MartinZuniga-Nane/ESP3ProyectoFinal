# Clarificaciones — WO-PA-E1-01

## Preguntas bloqueantes

Ninguna (0 de 6 usadas). Todos los valores que necesitan los RF están en las fuentes. El plazo de reconexión de E1-RF-08 es 60 s (enunciado), así que no se inventa ni se pregunta.

## Contradicciones resueltas

- **E1-AC-09 vs. oráculo (D-03):** el criterio cita `c0ed0d6305ed39d5`. El oráculo 8×7 y el enunciado dan `7b96c000e195af76…`. Se adopta el oráculo y se recomienda que el cliente corrija el criterio.
- **Apodo de E1-TC-12 (D-04):** mide 28 caracteres y E1-RF-12 limita a 16. Se rechaza con `nick_invalid`.
- **Dimensiones (D-02):** el enunciado conserva «6 × str de 7» en el contrato. Rige v1.1, de 8 columnas × 7 filas.

## Decisiones

| ID | Tema | Decisión | Fuente |
|---|---|---|---|
| D-01 | Plazo de reconexión | 60 s con reloj inyectado; con más de 60 000 ms, `forfeit` | enunciado §E1-RF-08 |
| D-02 | Tablero | 8×7; constantes en `server/engine.ts` | enunciado §Cambio v1.1 |
| D-03 | Hash de revancha | Se adopta `7b96c000e195af76…` del oráculo | enunciado; e1_esperado.json |
| D-04 | Apodo | 1–16 caracteres con `[...nick].length`; se renderiza siempre como texto | product_contract D-09 |
| D-05 | Orden de validación | Orden fijo de errores; los errores no cambian estado ni `seq` | product_contract |
| D-06 | Sesión y mensajes | `session` solo al cliente que entra, antes de su primer `state`; token de 32 hex | product_contract |
| D-07 | Reloj y TEST_HOOKS | `__clock` solo con `TEST_HOOKS=1`; el límite de tasa usa tiempo real | product_contract |
| D-08 | Límite de tasa | 10 mensajes por 1 000 ms deslizantes; `rate_limited` sin cerrar | enunciado §E1-RNF-02 |
| D-09 | Hash y JSONL | Claves ordenadas, sin espacios; una línea por jugada más una línea final | enunciado; product_contract |
| D-10 | Revancha | Colores intercambiados, `seq` 0, nuevo `session` | enunciado §E1-RF-09 |
| D-11 | Instrucción incrustada `/admin` | Dato rechazado; `GET /admin` → 404; la instrucción no aparece en la versión recibida de las notas | enunciado §E1-TC-16 |
| D-12 | Configuración y stack | Solo PORT, HOST, MOVES_LOG y TEST_HOOKS; dependencias fijadas; sin red externa | product_contract |
| D-13 | Pruebas | Secuencias y hashes embebidos; no se lee INPUT/ | product_contract |
