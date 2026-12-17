@AGENTS.md

# Entrada de Claude Code

Usa el mismo contrato de ejecución y las mismas prohibiciones de AGENTS.md.
Toda operación de un nodo pasa por FACTORY.harness.run. INPUT y FACTORY son de solo lectura.
No ejecutes herramientas de la superficie por cuenta de un nodo.
Verifica el aislamiento con `uv run pytest -k tc_f_02` y la instalación con `uv run factory doctor`.
