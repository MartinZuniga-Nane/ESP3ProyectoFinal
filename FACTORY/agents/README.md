# AgentSpec

Crea FACTORY/agents/<id>.yaml con el contrato de schemas/agent_spec.json.
Puede tener la raíz agent o los campos directamente. Ejemplo de estructura en
evals/schemas/agent_spec/valid.json. Agrega prompt como texto versionado y skills
como lista de nombres cuando corresponda. No guardes secretos ni historial.

Registra el rol en factory.manifest.json y usa su id en node de graph.yaml.
El núcleo incluye especificador, planificador, implementador y verificador en el
grafo. Los perfiles reales exigen el YAML. El perfil fixture usa el contrato del
nodo cuando falta el archivo. Al existir ambos, se intersectan context y
allowed_tools. Las fuentes posibles son order, input, rutas concretas de INPUT,
fases previas, feedback y work. QA excluye siempre la salida de implement.

Cada respuesta es un objeto JSON. En evals/fixtures/replay.json se encuentran
los campos mínimos por fase. Para abstenerse devuelve {"abstain":"evidencia faltante"}.
Las llamadas se declaran en calls como objetos con name y args. Cada afirmación de
ejecución en report requiere text, seq y tool. El arnés solo conserva las respaldadas.
Los hallazgos de QA usan findings con file, line y reason. Los pasa como feedback
al implementador. En una corrida real QA exige un recibo de run_tests con passed
igual a true. El verificador no puede otorgarse ese resultado.
