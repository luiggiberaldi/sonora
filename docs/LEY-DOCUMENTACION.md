# Ley de documentación — Sonora

> Vigente desde 2026-12-22. Copiada y adaptada del sistema de documentación de *Precios al Día LAN*. Obligatoria para cualquier persona o agente que trabaje en este repositorio.

## El principio

Si no está escrito, no pasó. Es como el cuaderno de un taller: si no se anota qué se cambió y por qué, a la semana nadie sabe qué pasó ni por qué algo dejó de sonar. Todo cambio y todo error queda anotado para saber **qué se hizo, por qué y cómo se arregló**.

## Qué se escribe y dónde

| Qué ocurrió | Dónde | Obligatorio |
|---|---|---|
| Cualquier cambio de código, configuración o empaquetado | Entrada en [bitacora.md](../bitacora.md) | Sí |
| Trabajo grande: varios archivos, visible para el usuario, o que toca audio, backend, Android o datos del usuario | Caso `CASO-NNN` en [docs/casos/](casos/INDICE.md) usando [_PLANTILLA-CASO.md](casos/_PLANTILLA-CASO.md) | Sí |
| Cambio en una regla o función importante (pantallas, reproducción, backend, Android, respaldos) | Actualizar 2–3 líneas en [ESTADO-ACTUAL.md](ESTADO-ACTUAL.md) en el mismo cambio | Sí |
| Error encontrado (bug, reproducción rota, build o test caído, error que afecte al usuario) | Ficha `ERR-NNN` en [docs/ERRORES.md](ERRORES.md), **con su solución** | Sí |
| Decisión del dueño (diseño o producto) | Bitácora o caso, con la razón | Sí |
| Algo por hacer que no se hizo ahora | [PENDIENTES.md](../PENDIENTES.md) (`P-NNN`) | Sí |
| Plan antes de hacer algo grande | `docs/plans/AAAA-MM-DD-slug.md` | Recomendado |
| Auditoría | `docs/auditorias/AUDITORIA-TEMA-AAAA-MM-DD.md` | Recomendado |
| Informe o postmortem | `docs/reports/AAAA-MM-DD-slug.md` | Recomendado |
| Propuesta (idea o diagnóstico antes de un plan) | `docs/propuestas/AAAA-MM-DD-slug.md` | Recomendado |
| Mockup (maqueta de pantalla en HTML) | `docs/mockups/AAAA-MM-DD-slug.html` | Recomendado |

Un cambio pequeño (un texto, un color, un ajuste puntual) solo lleva bitácora. No hace falta un caso por cada botón.

## Reglas

1. **Cada error tiene su solución.** Se escribe qué lo causó y cómo se arregló. Si aún no hay solución, estado `Abierto` y `**Solución pendiente:**` o `**Solución temporal:**` explicando qué se intentó y qué falta.
2. **Los IDs son correlativos y no se reutilizan.** `CASO-001`, `ERR-001`, `P-001`… Si algo está mal, se corrige con una nota; nunca se borra. **Antes de crear uno, vuelve a leer cuál es el último**: dos sesiones a la vez pueden elegir el mismo número.
3. **La documentación entra en el mismo commit que el cambio.**
4. **Antes de cerrar una tarea,** se revisa que bitácora, caso (si aplica) y errores (si hubo) reflejen lo que realmente quedó.
5. **Se escribe el resultado real.** Si una prueba no se corrió, se escribe `"no verificado"`.
6. **Lenguaje sencillo.** Todo término técnico se explica en la misma frase con una comparación cotidiana (ver "Perfil del dueño" en [AGENT.md](../AGENT.md)).
7. **Lo que no cuadra o se puede mejorar se propone, aunque sea una ley.** Quien vea algo inconsistente, riesgoso o mejorable lo dice con una propuesta de cuatro líneas: qué vio y dónde; por qué importa; qué propone y cuánto cuesta; qué pasa si no se hace. Máximo tres por tarea. Decide el dueño, ya informado. Si no se decide en el momento, va a `PENDIENTES.md`. Si lo que pide el dueño llevaría a un resultado peor, se le dice con evidencia y se propone la alternativa; no se obedece en silencio.
8. **Filas cortas en índices:** cada fila en `docs/casos/INDICE.md` y `docs/ERRORES.md` ocupa máximo 1–2 líneas; el detalle completo va dentro de su ficha.
9. **Estado real arriba del caso:** al publicar o verificar un caso, se actualiza también la línea `**Estado:**` al principio del archivo (nunca dejar *"En curso"* en algo ya verificado).
10. **En resumen primero:** todo caso nuevo (desde `CASO-001`) incluye un bloque `## En resumen` al inicio en español llano y deja el detalle técnico al final, separado para la IA.

## Orden en los archivos

- **`bitacora.md`:** las entradas se **agregan al final** (la más nueva abajo). Fecha siempre `AAAA-MM-DD`.
- **`ERRORES.md`, índice de casos y `PENDIENTES.md`:** la fila nueva va al final de la tabla.

## Versiones

No es obligatorio poner versión en cada entrada de bitácora. Cuando haya una entrega nueva (APK o `.exe`), la entrada lo dice en el título (por ejemplo `"release v1.0.4"`).

## Revisión automática

`npm run docs:check` (o `node scripts/docs-check.mjs`) revisa enlaces rotos, fichas de error sin solución, tablas-resumen desactualizadas, `ESTADO-ACTUAL.md`, `_PLANTILLA-CASO.md` y `## En resumen` en casos nuevos. En `githooks/pre-commit` corre en modo estricto (`--strict`) si se activa el hook (ver `P-003`). Detalle en [docs/sistema/MANTENIMIENTO.md](sistema/MANTENIMIENTO.md).

## Plantillas

### Entrada de bitácora

```markdown
## AAAA-MM-DD — Título corto

**Contexto:** por qué se hizo.
**Cambios:** qué cambió y en qué archivo.
**Casos y errores:** CASO-NNN, ERR-NNN (si aplica).
**Verificación:** tests o prueba manual, con resultado ("no verificado" si no se probó).
```

### Ficha de error

```markdown
## ERR-NNN — Título del síntoma

- **Fecha:** AAAA-MM-DD
- **Estado:** Resuelto | Abierto | Descartado
- **Dónde:** pantalla, archivo o comando
- **Síntoma:** qué se vio.
- **Causa:** por qué pasó.
- **Solución:** qué se hizo (obligatorio si está resuelto; si está abierto usar **Solución pendiente:**).
- **Cómo comprobarlo:** cómo saber que ya no pasa.
- **Relacionados:** CASO-NNN, informe, archivo.
```

### Caso

Ver la plantilla oficial en [docs/casos/_PLANTILLA-CASO.md](casos/_PLANTILLA-CASO.md).

## Dónde está cada cosa

- [ESTADO-ACTUAL.md](ESTADO-ACTUAL.md): **Memoria Viva** (cómo funciona Sonora hoy en 2 páginas).
- [bitacora.md](../bitacora.md) · [docs/casos/INDICE.md](casos/INDICE.md) · [docs/casos/_PLANTILLA-CASO.md](casos/_PLANTILLA-CASO.md) · [docs/ERRORES.md](ERRORES.md) · [PENDIENTES.md](../PENDIENTES.md)
- [docs/sistema/INICIO.md](sistema/INICIO.md): pantallas y carpetas · [docs/sistema/MANTENIMIENTO.md](sistema/MANTENIMIENTO.md): guardia automático.
- [AGENT.md](../AGENT.md): guía rápida para asistentes de IA.
