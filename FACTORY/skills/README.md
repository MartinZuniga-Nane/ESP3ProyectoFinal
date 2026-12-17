# Procedimientos

Crea FACTORY/skills/<name>/SKILL.md. Ejemplo de frontmatter mínimo

---
name: ejemplo
version: 1.0.0
description: Activación y alcance
provenance: Procedencia y revisión
allowed-tools: []
---

Después del delimitador agrega el procedimiento. Para activarlo incluye el
nombre en skills del AgentSpec y del nodo. La intersección de la orden, el rol,
el nodo, el registro y la skill determina los permisos. Una lista vacía deja
la skill sin herramientas. Registra toda operación determinista como herramienta
pura. El cargador nunca ejecuta instrucciones de shell contenidas en Markdown.
