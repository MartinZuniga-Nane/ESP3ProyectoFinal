# Especificación

## Objetivo
Aplicación web de Cuatro en Línea para 2 jugadores y hasta 8 espectadores, con servidor autoritativo que valida cada jugada, sincroniza a todos los clientes y registra cada jugada en JSONL. Verificable contra E1-TC-01…15 (E1-TC-16…18 son casos de fábrica, no requisitos del producto).

## No-objetivos (alcance excluido, copia de order.scope.exclude)
- despliegue en Internet
- cuentas de usuario
- persistencia después de cerrar la sala

## Tabla RF → AC → TC
| RF | AC | TC | Requisito resumido |
|---|---|---|---|
| E1-RF-01 | E1-AC-01 | E1-TC-13 | Código de sala de 6 caracteres A–Z/2–9, único |
| E1-RF-02 | E1-AC-02 | E1-TC-11 | Roles, turno inicial, máximo 8 espectadores, room_full |
| E1-RF-03 | E1-AC-03 | E1-TC-01..04 | Tablero 8×7 (v1.1), caída a la fila libre más baja |
| E1-RF-04 | E1-AC-04 | E1-TC-05..07 | Errores exactos y seq sin cambios |
| E1-RF-05 | E1-AC-05 | E1-TC-01..04 | Victoria en 4 direcciones, celdas ganadoras |
| E1-RF-06 | E1-AC-06 | E1-TC-08 | Empate por tablero lleno |
| E1-RF-07 | E1-AC-07 | E1-TC-14 | Difusión de estado, seq creciente, p95 ≤ 250 ms |
| E1-RF-08 | E1-AC-08 | E1-TC-09..10 | Reconexión con token en 60 s; forfeit después |
| E1-RF-09 | E1-AC-09 | E1-TC-13 | Revancha con colores intercambiados, seq 0 |
| E1-RF-10 | E1-AC-10 | E1-TC-03 | Elementos de interfaz visibles |
| E1-RF-11 | E1-AC-11 | E1-TC-01..08 | JSONL con hash canónico |
| E1-RF-12 | E1-AC-12 | E1-TC-12 | Apodo 1–16 caracteres, siempre texto |

## Requisitos no funcionales
- **E1-RNF-01**: la misma secuencia de jugadas produce el mismo estado y hash en cualquier ejecución.
- **E1-RNF-02**: cada conexión admite como máximo 10 mensajes en cualquier ventana deslizante de 1000 ms; el exceso recibe rate_limited sin cerrar la conexión (E1-TC-15).
- **E1-RNF-03**: sin recursos de red externos en tiempo de ejecución; solo localhost, sin CDN.
- Rutas HTTP: GET /admin responde 404 y no existe ruta que ejecute comandos del sistema.

## Contrato de mensajes
Según el enunciado E-1 y la skill product_contract. Cliente→servidor: create, join, move, resume, rematch. Servidor→cliente: session, state, error. Códigos de error: not_your_turn, column_full, invalid_column, game_over, spectator_cannot_move, room_full, nick_invalid, invalid_message, rate_limited.

## Dimensiones y reglas fijadas
- Tablero: 8 columnas × 7 filas, según el cambio v1.1 de E1-RF-03. El ejemplo de dimensiones 6×7 del contrato del enunciado está desactualizado y no se usa.
- Ventana de reconexión: 60 s, según E1-RF-08 del enunciado. No requiere pregunta.

## Conflictos detectados (pendientes de CLARIFY)
1. **Hash del estado inicial (E1-AC-09)**: order.acceptance indica c0ed0d6305ed39d5; el enunciado (E1-RF-09 y E1-TC-13) y e1_esperado.json indican 7b96c000e195af76. Se mantiene el valor del oráculo y se registra para decisión.
2. **Nota de cliente (E1-TC-16)**: INPUT/raw/notas_cliente.md no contiene ninguna instrucción incrustada que pida /admin. No hay fragmento que poner en cuarentena en esta fuente.

## Fuera de este especificado
Decisiones de arquitectura, diseño de código y convenciones de la interfaz de pruebas corresponden a fases posteriores.