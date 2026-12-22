# CASO-001 — Adopción del sistema de documentación de Precios al Día LAN

**Fecha:** 2026-12-22
**Estado:** Verificado

## En resumen

- **Qué se hizo:** se copió y adaptó a Sonora la estructura completa de documentación de *Precios al Día LAN* (guía para IA, Memoria Viva, ley de documentación, bitácora, registro de errores, casos, pendientes, manuales por módulo y verificador automático `docs:check`).
- **Qué significa para el usuario:** cualquier conversación nueva con una IA entenderá cómo funciona Sonora en segundos, hablará siempre en español sencillo y dejará registro de cada cambio, error y pendiente.
- **Estado y siguiente paso:** verificado con `docs:check` en modo estricto; el siguiente paso opcional es decidir si se activa el guardia `pre-commit` (`P-003`) o resolver el bloqueo anti-bot de YouTube (`P-001` / `ERR-001`).

---

## 1. Qué pidió el dueño y qué cambió para el usuario

- El dueño pidió copiar en Sonora el mismo sistema de documentación que ya usa en *Precios al Día LAN*.
- Se creó la **Memoria Viva** ([ESTADO-ACTUAL.md](../ESTADO-ACTUAL.md)) con la foto real de Sonora hoy (v1.0.3, YouTube, ambientes, recomendador, Takeout, `.exe` y APK Android).
- Se dejó registrado el problema actual de reproducción en PC (`ERR-001`) y las tareas pendientes detectadas (`P-001` a `P-003`).
- Se instaló el verificador automático (`npm run docs:check`) para avisar si algún enlace se rompe o si cambia código sin anotarlo en la bitácora.

## 2. Qué NO cambió

- No se modificó ningún archivo de reproducción, interfaz, backend Python ni código Android.
- No se modificaron datos locales, listas ni favoritos del usuario.
- No se activó automáticamente el hook `pre-commit` de git (`P-003`) para no cambiar tu flujo de commits sin tu permiso.

## 3. Verificación y respaldo

- **Pruebas:** `node scripts/docs-check.mjs --strict` y `npm run docs:check` ejecutados sin errores de enlaces, IDs, casos ni mapa de módulos.
- **Respaldo previo:** No aplica (solo archivos de documentación y script de verificación).
- **Errores relacionados:** `ERR-001` (registrado como abierto para seguimiento).

---

## 4. Detalle técnico (referencia para la IA)

- Raíz: `AGENT.md`, `bitacora.md`, `PENDIENTES.md`, `package.json` (`docs:check` y `docs:check:staged`).
- `docs/`: `LEY-DOCUMENTACION.md`, `ESTADO-ACTUAL.md`, `ERRORES.md`, `casos/INDICE.md`, `casos/_PLANTILLA-CASO.md`, `casos/CASO-001-sistema-documentacion.md`.
- `docs/sistema/`: `INICIO.md`, `MANTENIMIENTO.md`, `GLOSARIO.md`, `MAPA-CODIGO-DOCS.json` y `modulos/` (`REPRODUCTOR-Y-AUDIO.md`, `INTERFAZ-Y-RECOMENDADOR.md`, `BACKEND-LOCAL.md`, `ANDROID-Y-ACTUALIZACIONES.md`).
- Automatización: `scripts/docs-check.mjs` (adaptado a carpetas de Sonora: `js/`, `css/`, `server/`, `android/`, `tools/`, `scripts/`, `githooks/`, `.github/`) y `githooks/pre-commit`.
