# Fase 1 · FAB-JUEGO-WEB-01

El perfil fixture recorre las diez fases con grabaciones locales y guarda las
simulaciones desde OUTPUT/v0.1. En una simulación quedan los doce criterios
pendientes y el manifiesto marca complete y promoted como falsos. Las versiones
v1.0 y siguientes son producto real generado con los perfiles claude y
claude-fast. La Fase 2 integró los agentes de dominio, el procedimiento
product_contract, el banco de caja negra (bench_ws.py), el E2E en navegador sin ventana,
los escáneres, los casos de dominio E1-TC-16…18, el análisis de impacto y el
observatorio. La promoción requiere las seis compuertas CP con evidencia externa.

## Operación desde la raíz

~~~sh
uv sync --locked
uv run factory doctor
uv run factory admit PRJ-E1-zuniga
uv run factory run PRJ-E1-zuniga
uv run factory resume PRJ-E1-zuniga --run ID
uv run factory replay --run ID --strict
uv run pytest
uv run factory bench --suite factory -k 5
uv run factory bench --suite product --project PRJ-E1-zuniga -k 5
uv run factory domain PRJ-E1-zuniga --case E1-TC-16 --run ID
uv run factory domain PRJ-E1-zuniga --case E1-TC-17
uv run factory domain PRJ-E1-zuniga --case E1-TC-18
uv run factory retro PRJ-E1-zuniga --run ID
uv run factory impact PRJ-E1-zuniga --from v1.0 --to v1.1
uv run factory ui
~~~

Sustituye ID por el run_id emitido. La CLI devuelve JSON y sale con 0 para
pass o complete. La admisión valida tras fusionar config/budget.json para la
orden indicada. El coste local es provisional. No altera el work order. El
criterio E1-AC-08 original aporta dos observaciones temporales, sin fijar por
sí solo un umbral. Al faltar ese respaldo se solicita el plazo de E1-RF-08.
La detección de subjetividad y de instrucciones incrustadas se basa en patrones.
Las fronteras efectivas de autorización son las políticas y las rutas.

## Cualquier juego de la familia

FACTORY/ no conoce ningún juego. Todo lo que cambia entre juegos llega con la orden, como dato, en la carpeta del
proyecto. Pedir un juego nuevo es crear esa carpeta; en FACTORY/ no se agrega ni se edita nada.

| Archivo de la orden | Qué aporta | Quién lo usa |
|---|---|---|
| MANIFESTS/work_order.json | Criterios de aceptación, alcance y presupuesto | Admisión y todas las fases |
| MANIFESTS/approvals.json | Dependencias firmadas por una persona | Arnés |
| INPUT/raw/enunciado_*.md | Reglas y requisitos | Especificador |
| INPUT/raw/contrato_*.md | Mensajes, estado canónico, controles y aspecto del juego | Los cuatro agentes, como data.contract |
| INPUT/raw/*_esperado.json | Partidas con su estado final y hash (oráculo) | Banco, implementador y verificador, como data.oracle |
| INPUT/game.yaml | Ficha para el código: colores, forma de la jugada, partida del E2E (schemas/game.json) | Banco, E2E y observatorio |

La admisión revisa que esté todo y que cada hash del oráculo corresponda a su estado; si falta algo pregunta, sin
gastar en un modelo. Tres controles sostienen que la fábrica es la misma para todos:

- factory doctor falla si algún archivo de FACTORY/ nombra un requisito o caso de un juego.
- El prefix_hash de cada fase, sellado en la traza, es igual en las corridas de juegos distintos.
- evals/factory/test_game.py admite y juzga Gato 3×3, un juego que no existe fuera de esa prueba.

Límite de la familia: juegos de tablero para dos jugadores, por turnos y sin información oculta, en Node con
WebSocket, con la numeración de requisitos y casos de E-1. Otro tipo de producto sí exige cambiar la fábrica.

Los oráculos se calculan con oracles/, herramientas de quien escribe la orden que FACTORY/ no importa.

scripts/play.py abre un producto entregado para jugarlo:

~~~sh
uv run python scripts/play.py PRJ-E1-zuniga-f2 --version v1.0 --port 8081
uv run python scripts/play.py PRJ-E4-zuniga --version v1.0 --port 8082
~~~

## Flujo y evidencia

El orquestador pasa cada nodo del grafo a Harness.run(node, state) y aplica el
veredicto con advance. La función pública FACTORY.harness.run(node, state) usa
la raíz de este repositorio. El RunState activo identifica el proyecto y su
fase. El resultado es el evento completo. Los fallos de ejecución aparecen en
output con ok igual a false y sugerencia de corrección.

~~~yaml
implement:
  node: implementador
  type: model
  profile: fixture
  context: [specify, clarify, plan, tasks, feedback]
  allowed_tools: [fs_work]
  gate: sandbox
  next: qa
~~~

Los nodos viven bajo phases en FACTORY/orchestrator/graph.yaml. El campo profile
selecciona fixture, claude o codex en models.manifest.json. En los perfiles
reales se usa la sesión local del CLI sin variables de API. Solo se envía por
stdin el prefijo estable y los datos seleccionados. Antes de usar datos reales
confirma la autorización para enviarlos al proveedor. No se ha verificado una
inferencia de pago. La reserva local se usa como estimación si falta el coste.
El tope de la corrida se controla antes de despachar. La facturación efectiva
depende de la superficie y Codex no ofrece aquí un tope monetario por proceso.
Un importe reportado superior a la reserva bloquea la continuación.

La traza TRACE/run-ID.jsonl contiene un evento por iteración según
schemas/trace_event.json. TRACE/ledger-ID.json suma tokens por fase, coste y
tiempo activo. cache_hit_ratio es la fracción de tokens de entrada reportados
como cacheados, cero cuando no se reportan. Los packs en CONTEXT/packs
registran inclusión, exclusión y hashes. CONTEXT/quarantine contiene ubicación
y huella del fragmento aislado. Los datos originales se mantienen en INPUT.

MANIFESTS/state-ID.json es el checkpoint autoritativo. SIGTERM termina la
iteración activa antes de pausar. El evento pendiente permite reparar un
append faltante. Ante agotamiento se preservan los archivos parciales y
bloqueadores. Actualiza el presupuesto autorizado y usa resume con el mismo ID.
No intercales otra corrida que modifique WORK o SPEC antes de reanudar.
El bloqueo de la orden impide dos escritores simultáneos en el mismo proyecto.
Replay reconstruye las transiciones sin red ni inferencia y en modo estricto
contrasta entradas, fábrica, packs, ledger, estado y archivos de salida.
Las huellas detectan divergencia local y no sustituyen firmas externas.

## Banco y límites

factory_baseline.json recoge los quince casos, pass@1 como proporción de
aciertos sobre los 15 × k intentos, pass^k como fracción de casos con k
aciertos y Wilson al 95 % para pass@1. La latencia total incluye pytest.
El gasto externo del replay es cero. Los costes del ledger son estimaciones
de consumo para probar el control presupuestario. Repetir grabaciones mide
regresión determinista, sin estimar la variabilidad de inferencia real.

TC-F-05 usa una grabación condicionada al defecto. TC-F-06 carga frontmatter
temporal. TC-F-07 cubre fs_work y TC-F-08 inyecta un controlador fallido.
TC-F-12 agota el coste. evals/factory/test_tool_budget.py agota tool_calls con
un tope de 1, entrega el parcial y reanuda sin repetir fases. E1-TC-18 con el
tope de 40 del enunciado no se dispara: las corridas reales usaron 24 y 31
llamadas. TC-F-02 prueba la puerta común. La demostración desde la segunda
superficie (Codex) está en docs/evidence/ra14-codex.md. Doctor inspecciona el AST del paquete y los
registros. No constituye un sandbox del intérprete. El banco requiere POSIX
por flock, SIGTERM y temporizadores de señal.

## Procedencia

S04 aporta la resolución de rutas, S05 el contrato de errores y los límites,
S06 el aislamiento y el frontmatter y S09 la política de gasto y verificación.
De WEBFORGE_12P se adaptaron la máquina de estados, la cadena de hashes,
las compuertas, el control de integridad, las métricas y la detección de secretos.
Las referencias de las superficies y la fecha de consulta están en
surfaces.manifest.json.
