# Cómo se mantiene al día la documentación

> Revisado 2026-12-22. Funciona con `scripts/docs-check.mjs`, el mapa `MAPA-CODIGO-DOCS.json` y el hook opcional `githooks/pre-commit`.

## La idea

Como el cuaderno de un taller: el guardia no escribe por ti, solo te avisa si falta una anotación o si un enlace quedó roto. El mapa conecta cada archivo de código con el documento que lo explica; cuando cambias código, te dice qué documento revisar.

## Las piezas

| Pieza | Qué hace |
|---|---|
| [LEY-DOCUMENTACION.md](../LEY-DOCUMENTACION.md) | Las reglas |
| [MAPA-CODIGO-DOCS.json](MAPA-CODIGO-DOCS.json) | Qué archivos de código describe cada documento |
| `scripts/docs-check.mjs` | La revisión automática |
| `githooks/pre-commit` | La corre antes de cada commit si se activa `core.hooksPath` (ver `P-003`) |

## Qué revisa

- Enlaces rotos entre los documentos vivos (`README.md`, `AGENT.md`, `bitacora.md`, `PENDIENTES.md`, ley, errores, `ESTADO-ACTUAL.md`, casos y esta carpeta).
- Existencia de `docs/ESTADO-ACTUAL.md` (Memoria Viva) y `docs/casos/_PLANTILLA-CASO.md`.
- Sección `## En resumen` obligatoria en todos los casos (desde `CASO-001`).
- `ERR-NNN` o `CASO-NNN` nombrado que no existe.
- Ficha de error resuelta sin **Solución**, o abierta sin **Solución pendiente** / **Solución temporal**.
- Tabla-resumen de errores o de casos que no coincide con las fichas.
- Documento de módulo sin regla en el mapa, o regla que apunta a un documento inexistente.
- Siempre solo aviso: código cambiado sin entrada nueva en `bitacora.md`, tamaño de `bitacora.md` (>45 KB), archivos citados que ya no existen y qué documentos de módulo revisar.

**No revisa** (son históricos): `docs/plans/`, `docs/reports/`, `docs/auditorias/`, `docs/propuestas/`, `docs/mockups/`, `docs/archivo/`.

## Cómo se usa

```bash
npm run docs:check
```

Revisa el trabajo actual y avisa. Termina bien aunque haya problemas (modo suave).

```bash
node scripts/docs-check.mjs --strict
```

Igual, pero falla (código de salida `1`) si hay errores objetivos (enlaces rotos, IDs repetidos, fichas incompletas).

## Cuando agregas algo nuevo

- **Un módulo nuevo:** documento en `docs/sistema/modulos/` y una regla en `MAPA-CODIGO-DOCS.json`.
- **Archivos nuevos de un módulo:** agrégalos a su regla del mapa si no entran ya por carpeta.
- **Un error nuevo:** ficha en `docs/ERRORES.md` con el siguiente número y fila en su tabla.
- **Un caso nuevo:** archivo `docs/casos/CASO-NNN-nombre.md` y fila en `docs/casos/INDICE.md`.

## Límites honestos

- La revisión comprueba **consistencia, no verdad**: no sabe si un documento dice algo correcto.
- Los avisos de "revisa este documento" dependen del mapa; si el mapa está incompleto, no avisa.
- **Dos sesiones a la vez pueden elegir el mismo número** de `ERR`/`CASO`; la revisión lo detecta como "ID repetido". Antes de escribir un ID, vuelve a leer el último.
