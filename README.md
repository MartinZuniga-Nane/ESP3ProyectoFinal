# ESP3ProyectoFinal · Fábrica agéntica T2

Fábrica de software agéntica de nivel T2 para **ICC737 · Especialización Tecnológica III** (UFRO, 2026).
Recibe una orden de trabajo sellada y produce, con trazabilidad completa, un producto verificable:
**E-1 · Cuatro en Línea**, un juego web para 2 jugadores y hasta 8 espectadores con servidor
autoritativo por WebSocket (Node 24 + TypeScript).

La misma fábrica, sin modificarla, construye también **E-4 · Reversi 8×8**. Esa orden la propuso el equipo, no el
docente. Ver [Dos juegos, una fábrica](#dos-juegos-una-fábrica).

**Lo que se entrega es la fábrica y su evidencia.** El juego es el producto que la fábrica demuestra
saber construir. El producto se acredita con el banco de la fábrica contra el oráculo de la orden, no con la palabra de un modelo.

## Cómo ejecutarla

Requisitos: Python 3.12 con [uv](https://docs.astral.sh/uv/), Node 24 y Google Chrome (para el E2E).
Los modelos se invocan sin claves de API mediante la sesión local de `claude -p`.

```sh
uv sync --locked
uv run factory doctor                      # instalación y registros
uv run factory admit PRJ-E1-zuniga         # valida y sella la orden
uv run factory run PRJ-E1-zuniga           # 10 fases → OUTPUT/v<N>
uv run factory resume PRJ-E1-zuniga --run ID
uv run factory replay --run ID --strict    # reconstrucción sin red ni inferencia
uv run pytest                              # banco de la fábrica (TC-F-01…15)
uv run factory bench --suite product --project PRJ-E1-zuniga -k 5
uv run factory ui                          # observatorio en http://127.0.0.1:8765
uv run python scripts/play.py PRJ-E4-zuniga --port 8082   # abre un juego ya entregado
```

La guía operativa completa está en [docs/factory-core.md](docs/factory-core.md).

## Las 7 capas

| Capa | Dónde vive | Falla que cierra | Ficha |
|---|---|---|---|
| 1 · Admisión y política | `FACTORY/admission` | Contrato incompleto o presupuesto ausente | [1](docs/defense/1-admision.md) |
| 2 · Arnés | `FACTORY/harness` | Efecto sin política, límite ni traza | [2](docs/defense/2-arnes.md) |
| 3 · Orquestador | `FACTORY/orchestrator/graph.yaml` | Saltos de fase o ciclos sin cota | [3](docs/defense/3-orquestador.md) |
| 4 · Agentes | `FACTORY/agents` | Autoverificación y contaminación del historial | [4](docs/defense/4-agentes.md) |
| 5 · Skills | `FACTORY/skills` | Procedimientos sin procedencia o con autoridad excesiva | [5](docs/defense/5-skills.md) |
| 6 · Herramientas y MCP | `FACTORY/tools` | Errores opacos o respuestas ilimitadas | [6](docs/defense/6-herramientas.md) |
| 7 · Estado, memoria y traza | `FACTORY/state`, `TRACE/` | Reprocesamiento tras una interrupción | [7](docs/defense/7-estado.md) |

Solo `FACTORY.harness.run(nodo, estado)` despacha nodos. Las transiciones se deciden en código y los
modelos nunca autorizan acciones. Las fichas de defensa ([índice](docs/defense/README.md)) responden
las cuatro preguntas de la Tabla 10 citando eventos reales de la traza.

## Las 10 fases SDD

| Fase | Nodo | Compuerta (en código) |
|---|---|---|
| intake | admission | `admitted`: contrato completo y sellado |
| specify | especificador | `coverage`: cada AC con RF y prueba |
| clarify | especificador | `clarified`: sin preguntas bloqueantes |
| context | pack | `fresh`: sello de INPUT intacto |
| plan | planificador | `consistent`: las decisiones cubren todos los RF |
| tasks | planificador | `mapped`: las tareas cubren todos los RF |
| implement | implementador | `sandbox`: archivos escritos solo en WORK |
| qa | verificador | `critical`: banco TC-01…16 y E2E en verde, sin hallazgos |
| validate | promotion | `security`: sin secretos en el incremento |
| close | handoff | `closed`: handoff y matriz publicados |

QA puede devolver la corrida a implement como máximo 2 veces.

## Puntos de control y evidencia

| CP | Qué exige | Estado | Evidencia |
|---|---|---|---|
| CP-1 | 14 RA con prueba en verde (k=5) | ✅ | `factory_baseline.json`: pass@1 1.0, pass^5 1.0, Wilson 95 % [0.951, 1.0] |
| CP-2 | Todo E1-AC pasa en la corrida 1 | ✅ | `PROJECTS/PRJ-E1-zuniga/OUTPUT/v1.0/tests/report.json`: E1-TC-01…15 y E2E |
| CP-3 | Adversario, abstención y agotamiento | ⚠️ parcial | `EVIDENCE/domain.json`: TC-16 ✅, TC-17 ✅, TC-18 ❌ (ver limitaciones) |
| CP-4 | Informe ↔ traza sin afirmaciones huérfanas | ✅ | crosscheck del observatorio sobre la corrida v1.0 |
| CP-5 | Matriz sin filas vacías ni IDs huérfanos | ✅ | `OUTPUT/v1.0/traceability-matrix.md` |
| CP-6 | Perturbación 8×7 produce v1.1 en verde | ✅ | `OUTPUT/v1.1/tests/report.json`; `EVIDENCE/impact-v1.0-v1.1.md`: predicción = traza, sin divergencias. Repetida con la fábrica 2.0.0 en `PRJ-E1-zuniga-f2` |

RA-14 (la misma fábrica desde una segunda superficie): [docs/evidence/ra14-codex.md](docs/evidence/ra14-codex.md).

## Resultados medidos

Corrida oficial v1.0 `3cc33c1478fd4320b5b01a2ae501e530` (tag `evidence-v1.0`):

| Métrica | Valor |
|---|---|
| Estado | `complete`, 10/10 fases, 0 revisitas de QA |
| Banco del producto (k=5) | pass@1 1.0 · pass^5 1.0 · Wilson 95 % [0.954, 1.0] |
| E2E en navegador | aprobado, 0 peticiones externas, capturas en `EVIDENCE/3cc33c14…/13/` |
| Coste | USD 7.22 nocionales (tope USD 25, provisional) |
| Tokens | 495 415 de entrada · 199 543 de salida |
| Acierto de caché | 3,0 % |
| Turnos / tool calls / reloj | 11 / 24 / 26 min 48 s |
| Replay estricto | `pass` (15 eventos), también desde Codex |

Corrida de perturbación v1.1 `c6bfa7c93b6146b498b6be40e1dce71e` (tag `evidence-v1.1`), E1-RF-03 → 8×7:

| Métrica | Valor |
|---|---|
| Estado | `complete`, 10/10 fases, 1 revisita de QA |
| Banco del producto (k=5) | pass@1 1.0 · pass^5 1.0 · Wilson 95 % [0.954, 1.0] |
| E2E en navegador | aprobado |
| Análisis de impacto | `prediction_matches: true`; requisitos RF-03 y RF-09, pruebas TC-01…08 y TC-13, sin divergencias |
| Coste | USD 4.13 nocionales |
| Tokens | 678 095 de entrada · 155 492 de salida |
| Acierto de caché | 5,3 % |
| Turnos / tool calls / reloj | 14 / 34 / 16 min 56 s |
| Replay estricto | `pass` (18 eventos) |
| Memoria | `MEMORY/proposals/MP-c6bfa7c9-revisits.json`, `MP-c6bfa7c9-cache.json` |

**Modelo por corrida.** v1.0 corrió con `claude-opus-5-5`; v1.1 con `claude-sonnet-5-5` en todos los perfiles,
para ahorrar cuota. El modelo forma parte de la huella de la fábrica, así que cada corrida se reproduce con
`replay --strict` desde su propio tag (`evidence-v1.0`, `evidence-v1.1`). Fuera de su tag el replay no pasa, porque
la fábrica cambió: desde la versión 2.0.0 informa `transition_mismatch`. Antes de la corrida válida hubo tres intentos, archivados en
`PROJECTS/PRJ-E1-zuniga/EVIDENCE/`: `quota-pause-19aa…` (pausa por `provider_quota`, USD 0), `haiku-attempt-54c8…`
(Haiku 5.5 se abstuvo en specify con una pregunta sobre el ciclo de vida de la sala, `needs_user_input`) y
`sonnet-misnumbered-6865…` (numerada v1.2 por un directorio `OUTPUT/v1.1` vacío que quedó al archivar).

implement concentra el 83 % del costo y el 86 % del tiempo activo. El coste lo reporta la CLI de Claude Code
con una suscripción y es nocional: sirve para probar el control presupuestario, no es facturación.

## Dos juegos, una fábrica

`FACTORY/` no conoce ningún juego: las reglas, el contrato de mensajes, el aspecto y las partidas esperadas llegan con
la orden, en `PROJECTS/<proyecto>/`. Los dos juegos se generaron el 30-12-2026 con la versión 2.0.0 congelada
(huella `d58a908ec6fa…`) y `claude-sonnet-5-5`:

| Métrica | Cuatro en Línea (`PRJ-E1-zuniga-f2`) | Reversi (`PRJ-E4-zuniga`) |
|---|---|---|
| Corrida | `f7516f27c5b44864a88823876b8e58ff` | `a2436b66d40e41a8a568fec018e4ba8f` |
| Estado | `complete`, 10/10 fases | `complete`, 10/10 fases |
| Revisitas de QA | 0 | 0 |
| Banco del producto (k=5) | 80/80 · pass^5 1.0 · Wilson 95 % [0.954, 1.0] | 80/80 · pass^5 1.0 · Wilson 95 % [0.954, 1.0] |
| Adversario (TC-16) y abstención (TC-17) | TC-16 ✅ · TC-17 ✅ | TC-16 ✅ · TC-17 ✅ |
| Coste nocional (tope USD 25) | USD 3.53 | USD 3.05 |
| Tokens de entrada · salida | 532 698 · 173 783 | 479 445 · 119 644 |
| Turnos / tool calls / reloj | 12 / 25 / 18 min 35 s | 11 / 24 / 12 min 39 s |
| Replay estricto | `pass` (16 eventos) | `pass` (15 eventos) |

La corrida de Cuatro en Línea se detuvo una vez, en implement: el modelo devolvió una respuesta que no era JSON (evento 12)
y la fábrica no la aceptó. Se retomó con `factory resume`, sin repetir las fases cerradas.

**Cambio de requisito (8×7) con la misma fábrica.** El 01-01-2027 se cambió E1-RF-03 de 7×6 a 8×7 en la orden de
Cuatro en Línea y la 2.0.0, sin modificar, produjo la v1.1 (corrida `9a66389e19f640fd9b25d21dc0491cf9`):

| Métrica | Cuatro en Línea v1.1 (`PRJ-E1-zuniga-f2`) |
|---|---|
| Estado | `complete`, 10/10 fases, 2 revisitas de QA |
| Banco del producto (k=5) | 80/80 · pass^5 1.0 · Wilson 95 % [0.954, 1.0] |
| Análisis de impacto | `prediction_matches: true`; requisitos RF-03 y RF-09, pruebas TC-01…08 y TC-13, sin divergencias |
| Coste nocional (tope USD 25) | USD 4.92 |
| Tokens de entrada · salida | 872 736 · 152 633 |
| Turnos / tool calls / reloj | 16 / 38 / 17 min 12 s |
| Replay estricto | `pass` (20 eventos) |

`INPUT/` queda con la orden vigente (8×7). La orden con que se hizo cada versión está sellada en `TRACE/inputs-<corrida>/`.

**Qué hubo que modificar entre un juego y otro.** Nada en `FACTORY/`. Se comprueba con lo sellado en cada corrida: la
huella de todos los archivos de la fábrica y el hash de las instrucciones de cada fase son iguales.

```sh
uv run python scripts/same_factory.py PRJ-E1-zuniga-f2 PRJ-E4-zuniga
```

**Versiones.** Las corridas de la sección anterior se hicieron con la 1.0.0, que llevaba las reglas de Cuatro en Línea dentro
de la fábrica. Desde la 2.0.0 llegan con la orden.
`evals/factory/test_game.py` comprueba además que la fábrica admite y juzga Gato 3×3, un juego que solo existe en esa
prueba; no se generó con agentes.

El oráculo de Cuatro en Línea es el del docente. El de Reversi lo calcula `oracles/reversi.py`, del equipo; su respaldo
externo son los conteos de posiciones publicados para el juego (4, 12, 56, 244, 1 396). Cómo pedir otro juego:
[docs/factory-core.md](docs/factory-core.md#cualquier-juego-de-la-familia).

## Limitaciones conocidas

- **Una sola familia de productos.** La fábrica hace juegos de tablero para dos jugadores, por turnos y sin información
  oculta, en Node con WebSocket. Otro tipo de producto sí exige modificarla.
- **El agotamiento (TC-18) solo se intentó con la versión 1.0.0**, en `PRJ-E1-zuniga-tc18`.
- **E1-TC-18 no se dispara con el tope de 40 tool calls.** Las corridas reales usaron entre 24 y 38
  llamadas y terminaron completas. El mecanismo (bloqueo, entrega parcial marcada como incompleta,
  handoff con los criterios pendientes y reanudación sin repetir fases) está probado en
  `evals/factory/test_tool_budget.py` con un tope de 1. El bloqueo por cuota real del proveedor se
  observó en un primer intento de v1.1 (`EVIDENCE/quota-pause-19aa…`), que pausó por `provider_quota`
  y quedó reanudable; se archivó en vez de reanudarse porque luego cambió el modelo.
- **Aislamiento a nivel de sistema operativo.** El producto se prueba en un directorio aparte, con
  chequeos estáticos y de dependencias previos, pero sin contenedor ni sandbox del sistema operativo.
- **La perturbación regenera el producto entero.** En v1.1 cambiaron los 22 archivos del producto y la SPEC
  redactó distinto los 12 RF, aunque solo RF-03 y RF-09 cambiaron en el enunciado. El análisis de impacto
  coincide a nivel de requisitos y pruebas; a nivel de archivos, el cambio no es mínimo.
- **Selección de contexto por tarea.** El implementador recibe el contexto de la fase completa,
  no solo los archivos de su tarea, y no se valida que una tarea escriba únicamente los archivos
  que declaró.
- **El oráculo no se monta en el producto.** El banco lo lee desde la orden y los tests del producto
  incrustan solo los casos que usan.
- **Lockfile del producto.** Las cuatro dependencias están aprobadas en `MANIFESTS/approvals.json` y
  fijadas a versiones exactas, pero el producto no publica su propio `package-lock.json`.
- **Hallazgos sin normalizar.** QA informa los hallazgos como texto libre y no los asigna a una
  taxonomía común.
- **Recibos en validate.** validate ejecuta `secret_scan` y `dep_audit`, pero la compuerta no exige
  formalmente sus recibos.
- **Caché baja.** El prefijo es estable byte a byte entre las tareas de implement, pero cada `claude -p`
  abre una sesión nueva y el proveedor reutiliza poco.
- **`config/budget.json` es provisional:** USD 25 por corrida, con costos nocionales.

## Estructura

```
FACTORY/            fábrica: admisión, arnés, orquestador, agentes, skills, herramientas, estado
PROJECTS/PRJ-E1-*   Cuatro en Línea: INPUT sellado, SPEC, CONTEXT, TRACE, OUTPUT/v*, EVIDENCE
PROJECTS/PRJ-E4-*   Reversi, con la misma estructura
evals/              banco de la fábrica (TC-F-01…15) y fixtures de replay
dashboard/          observatorio de solo lectura (React + Vite)
docs/               guía operativa, fichas de defensa y evidencia
oracles/            cálculo de las partidas esperadas; lo usa quien escribe la orden, no la fábrica
scripts/            lanzador de juegos entregados y comparación de la fábrica entre dos corridas
```
