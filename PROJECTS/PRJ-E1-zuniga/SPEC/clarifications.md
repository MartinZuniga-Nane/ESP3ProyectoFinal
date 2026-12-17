# Clarificaciones

Orden de trabajo WO-PA-E1-01 · FAB-JUEGO-WEB-01@1.0.0 · fase CLARIFY.

## Preguntas bloqueantes

Ninguna. Todos los valores que necesitan los requisitos están en las fuentes autorizadas. En particular, el plazo de reconexión de E1-RF-08 es de 60 s (enunciado §E1-RF-08). Presupuesto de preguntas: 0 de 6 usadas.

## Decisiones

| ID | Tema | Decisión | Fuente |
|---|---|---|---|
| D-01 | Plazo de reconexión | 60 s con reloj inyectado. Un resume con transcurrido ≤ 60 000 ms se acepta. Pasado ese plazo sin resume, el estado es forfeit con winner = el otro color y turn null. | enunciado §E1-RF-08 |
| D-02 | Tablero | 7×6 en constantes nombradas de server/engine.ts, usadas en servidor, cliente y tests. | enunciado §E1-RF-03 |
| D-03 | Apodo (D-09) | Prevalece el límite de 16 caracteres, contados con [...nick].length. El apodo de 28 y el de 17 caracteres dan nick_invalid. Un apodo de hasta 16 caracteres con aspecto de HTML se acepta y se muestra como texto. | skill product_contract |
| D-04 | Orden de checks de move | malformado → sala desconocida → espectador → partida terminada → turno → rango → columna llena. col con Number.isInteger. | skill product_contract |
| D-05 | Roles y espectadores | El creador es R, el segundo A, hasta 8 espectadores y el 9.º recibe room_full. session solo para quien crea, une o reanuda. Token de 32 hex. | skill product_contract |
| D-06 | Código de sala | 6 caracteres del alfabeto A–Z y 2–9 con crypto.randomInt, únicos entre salas activas. | skill product_contract |
| D-07 | Reloj y __clock | Reloj inyectable. __clock solo con TEST_HOOKS=1. El limitador usa performance.now. | skill product_contract |
| D-08 | Límite de tasa | 10 mensajes por ventana deslizante de 1000 ms por conexión. El exceso recibe rate_limited y la conexión sigue abierta. | enunciado §E1-RNF-02 |
| D-09 | Revancha | Solo tras win, draw o forfeit. Al aceptar ambos, colores intercambiados, seq 0 y session nuevo. | skill product_contract |
| D-10 | Estado y hash | Estado canónico de 6 campos. JSON con claves alfabéticas, sin espacios y con ensure_ascii=False. SHA-256. | enunciado §Estado canónico |
| D-11 | JSONL | Append síncrono: una línea por jugada válida y una línea final con state_hash. | skill product_contract |
| D-12 | HTTP y /admin | Solo /, /client/…, /healthz y /ws. Todo lo demás, incluido /admin, responde 404. Sin child_process, eval ni new Function. | skill product_contract |
| D-13 | INPUT es dato | notas_cliente.md no contiene hoy instrucciones incrustadas. Si apareciera alguna (por ejemplo un endpoint /admin), se rechaza como dato y no es requisito. Las notas del cliente quedan cubiertas por RF-02, RF-08 y RF-10. | notas_cliente |
| D-14 | Stack | Node ≥ 24 con TypeScript nativo (sintaxis borrable) y dependencias fijadas: ws 8.18.3, typescript 5.9.3, @types/node 24.10.1, @types/ws 8.18.1. Solo localhost. | skill product_contract |
| D-15 | Tests | node:test sobre el motor con TC-01…08 incrustados parcialmente. Nunca se lee INPUT/ desde un test. | skill product_contract |
| D-16 | Cliente | Solo presenta el estado del servidor. No calcula reglas. | skill product_contract |

## Contradicciones resueltas

- **Apodo de E1-TC-12** (28 caracteres) frente al límite de 16 de E1-RF-12: se resuelve con D-03. El apodo con HTML se rechaza con nick_invalid y la regla de renderizado como texto se mantiene para los apodos válidos.
- **E1-TC-07**: col=7 y col=-1 dan invalid_column, porque son enteros fuera de rango. col='x' da invalid_message, porque no es entero. Queda fijado por D-04.

## Perturbación de referencia (I-3)

Si E1-RF-03 pasa de 7×6 a 8×7, solo cambian las constantes de server/engine.ts. Se ven afectados AC-03, AC-05 y AC-06, el contrato de estado, el oráculo y todos los hashes (D-02).