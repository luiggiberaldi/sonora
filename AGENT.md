# AGENT.md — Guía rápida para asistentes de IA (`sonora`)

> **Última actualización:** 2026-12-22 · **Versión actual:** `v1.0.11`
> **Cómo funciona el sistema HOY (leer primero):** [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md)

---

## 1. Perfil del dueño — LEER ANTES DE CUALQUIER RESPUESTA

**Luigi es *vibe coder*: construye sin programar y no lee código.** Toda respuesta, plan, resumen o documento debe cumplir:

1. **Siempre en español sencillo, cero jerga suelta.** Si un término técnico es inevitable (*commit*, *backend*, *cookies*, *WebView*, *APK*, *caché*), explícalo con una **analogía cotidiana** en la misma frase.
2. **Primero el impacto para el usuario** (si la música suena, se descarga, se ve bien o falla); el detalle técnico va aparte o al final.
3. **Resúmenes cortos primero:** 2–3 líneas de conclusión arriba del todo.
4. **Termina siempre con el siguiente paso concreto** en forma de instrucción o decisión clara, no como sugerencia vaga.
5. **Nunca propongas un comando, cambio o archivo sin explicar qué hace, qué riesgo tiene y cómo se revierte** en palabras simples.
6. **Datos del usuario primero:** antes de tocar historial, favoritos, listas, respaldo o configuración viva, explica las consecuencias en una frase y pide confirmación explícita.
7. **Cambios atómicos y honestos:** completa cada tarea como una unidad verificable, corre las pruebas disponibles y di claramente qué se verificó y qué no (`"no verificado"` si no se probó).

---

## 2. Ley de documentación — OBLIGATORIA

**Si no está escrito, no pasó.** Regla completa en [docs/LEY-DOCUMENTACION.md](docs/LEY-DOCUMENTACION.md).

| Qué ocurrió | Dónde se anota |
|---|---|
| Cualquier cambio de código, configuración o empaquetado | Entrada nueva en [bitacora.md](bitacora.md) |
| Trabajo grande (varios archivos, visible para el usuario, o audio/backend/Android) | Caso `CASO-NNN` en [docs/casos/](docs/casos/INDICE.md) usando [docs/casos/_PLANTILLA-CASO.md](docs/casos/_PLANTILLA-CASO.md) |
| Error encontrado (bug, reproducción rota, build o test caído) | Ficha `ERR-NNN` en [docs/ERRORES.md](docs/ERRORES.md) **con su solución** |
| Algo pendiente para después | [PENDIENTES.md](PENDIENTES.md) (`P-NNN`) |
| Cambio en una regla o función importante de Sonora | Actualizar 2–3 líneas en [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md) en el mismo cambio |

**Reglas clave:**
- **IDs correlativos sin repetir:** relee el último `CASO-NNN`, `ERR-NNN` o `P-NNN` antes de crear uno nuevo.
- **Filas cortas en índices:** cada fila de `INDICE.md` o `ERRORES.md` ocupa máximo 1–2 líneas; el detalle vive dentro de su ficha.
- **Estado real arriba del caso:** al publicar o verificar, actualiza también la línea `**Estado:**` al inicio del documento.
- **Proponer lo que no cuadra:** si detectas algo riesgoso o mejorable, avísalo en 4 líneas (máximo 3 propuestas por tarea); nunca calles un problema.
- **Verificar antes de cerrar:** correr `npm run docs:check` (o `node scripts/docs-check.mjs`) para validar enlaces, IDs, casos, errores y mapa de módulos.

---

## 3. Reglas de oro del código

- **Frontend sin compilación:** la interfaz web/PWA (`index.html`, `css/`, `js/`, `sw.js`) usa JavaScript nativo (módulos ES), sin bundler. Si cambias archivos web, recuerda mantener sincronizada la copia embebida de Android en `android/app/src/main/assets/www/` antes de compilar el APK.
- **Local-first y privacidad:** favoritos, listas, historial, gustos musicales y ajustes viven en el dispositivo del usuario (`localStorage` con prefijo `sonora:v1:` y caché offline). Nunca subir `cookies.txt`, archivos de Takeout personales ni llaves de firma (`keystore.properties`, `*.keystore`).
- **Dos motores de extracción:** en PC/Web el backend local es Python (`server/app.py` con FastAPI + `yt-dlp`); en Android el servidor local corre dentro del teléfono (`LocalSonoraServer.kt` + `SonoraExtractor.kt` con NewPipe). Ambos deben respetar los mismos contratos `/api/*`.
- **Service Worker limpio:** `sw.js` solo guarda la carcasa de la app para abrir sin internet; nunca debe cachear llamadas a `/api/` ni streams de audio.
- **Versiones sincronizadas:** al preparar una entrega nueva, usar `python tools/bump_version.py X.Y.Z` para alinear versión entre `package.json`, `js/config.js` y `android/app/build.gradle.kts` (y revisar `APP_VERSION` en `server/app.py`).
- **Ley de retención de releases (obligatoria):** al crear un nuevo release, **borrar las versiones antiguas y conservar únicamente la versión actual y la inmediatamente anterior (máximo 2)**, tanto en `dist/` local (`Sonora-Setup-*.exe` y `Sonora-v*.apk`) como en GitHub Releases. Ejecutar `python tools/clean_old_releases.py` (y `--github` si se publica release).

---

## 4. Dónde encontrar cada cosa

| Necesitas saber... | Abre este archivo |
|---|---|
| Cómo funciona Sonora **hoy** (en 2 páginas) | [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md) |
| Introducción y mapa de pantallas/carpetas | [docs/sistema/INICIO.md](docs/sistema/INICIO.md) |
| Manuales por módulo (Audio, Interfaz, Backend, Android) | `docs/sistema/modulos/` |
| Publicación de versiones y auto-actualizaciones | [docs/RELEASES-Y-ACTUALIZACIONES.md](docs/RELEASES-Y-ACTUALIZACIONES.md) |
| Historial de casos grandes | [docs/casos/INDICE.md](docs/casos/INDICE.md) |
| Errores y sus soluciones | [docs/ERRORES.md](docs/ERRORES.md) |
| Tareas pendientes | [PENDIENTES.md](PENDIENTES.md) |
| Cómo funciona el verificador `docs:check` | [docs/sistema/MANTENIMIENTO.md](docs/sistema/MANTENIMIENTO.md) |
| Glosario en español sencillo | [docs/sistema/GLOSARIO.md](docs/sistema/GLOSARIO.md) |

---

## 5. Comandos rápidos

```bash
python server/app.py             # Arranca Sonora local (http://127.0.0.1:8787)
node scripts/docs-check.mjs      # Revisión automática de documentación (modo suave)
npm run docs:check               # Igual que arriba, desde package.json
python tools/bump_version.py X.Y.Z  # Sube la versión del proyecto
```
