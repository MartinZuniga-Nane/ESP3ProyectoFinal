# Herramientas

1. Declara la ToolSpec en tools.manifest.json dentro de tools. Usa el esquema
   schemas/tool_spec.json, un id único, roles y esquemas de entrada y salida
   Draft 2020-12. El tope se mide sobre el JSON canónico en bytes UTF-8.
2. Para read_only registra en HANDLERS de FACTORY/tools/__init__.py una función
   tipada que reciba un dict de argumentos y devuelva un dict de datos. No abras
   archivos ni lances procesos. El arnés valida, aplica timeout, cuarentena y
   truncate_and_flag. Los errores incluyen ok, error_code, recoverable y suggestion.
3. Habilita el id en constraints.allowed_tools de la orden, AgentSpec, nodo y
   skill activa. Para permisos nuevos revisa la orden fuera de la corrida.
4. Añade a TC-F-07 casos de éxito, argumento inválido y desborde por herramienta
   y comprueba que doctor y el banco queden en verde.

fs_work es la única operación write_work del núcleo. Acepta path lógico y text
durante implement. Para integrar un ejecutor de pruebas, navegador u otro efecto
local en Fase 2 implementa el adaptador de E/S en FACTORY/harness/registry.py,
con autorización explícita, argumentos restringidos y límite temporal. Mantén
el análisis de resultados en funciones puras. La aceptación de QA exige un recibo
de run_tests con {"passed":true}. No hay shell genérica ni servidores MCP habilitados.
