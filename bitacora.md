# Bitácora de cambios — Sonora

> **Regla:** las entradas nuevas se agregan **al final** (la más reciente abajo). Fecha siempre `AAAA-MM-DD`.
> **Cómo funciona el sistema hoy:** [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).

---

## 2026-12-22 — Adopción del sistema de documentación de Precios al Día LAN

**Contexto:** el dueño pidió copiar en Sonora el mismo sistema de documentación de *Precios al Día LAN* para tener memoria viva, bitácora, registro de errores, casos, pendientes y revisión automática en español sencillo.
**Cambios:**
- Raíz: creados `AGENT.md`, `bitacora.md`, `PENDIENTES.md` y agregado `docs:check` / `docs:check:staged` en `package.json`.
- Ley y registros: creados `docs/LEY-DOCUMENTACION.md`, `docs/ESTADO-ACTUAL.md` (Memoria Viva), `docs/ERRORES.md` (con `ERR-001` abierto sobre el bloqueo anti-bot de YouTube en PC), `docs/casos/INDICE.md`, `docs/casos/_PLANTILLA-CASO.md` y `docs/casos/CASO-001-sistema-documentacion.md`.
- Manual del sistema: creados `docs/sistema/INICIO.md`, `docs/sistema/MANTENIMIENTO.md`, `docs/sistema/GLOSARIO.md`, `docs/sistema/MAPA-CODIGO-DOCS.json` y 4 fichas de módulos en `docs/sistema/modulos/` (`REPRODUCTOR-Y-AUDIO.md`, `INTERFAZ-Y-RECOMENDADOR.md`, `BACKEND-LOCAL.md`, `ANDROID-Y-ACTUALIZACIONES.md`).
- Verificador automático: creados `scripts/docs-check.mjs` (adaptado a las carpetas reales de Sonora) y `githooks/pre-commit`.
**Casos y errores:** CASO-001, ERR-001.
**Verificación:** `node scripts/docs-check.mjs --strict` y `npm run docs:check` ejecutados al cierre (sin errores de enlaces, IDs, casos ni mapa). No se tocó código de reproducción ni Android.

## 2026-12-22 — Auditoría de Sonora y propuesta de corrección general

**Contexto:** conservar el diagnóstico y ordenar las reparaciones por impacto en el oyente.  
**Cambios:** [auditoría](docs/auditorias/AUDITORIA-SONORA-2026-12-22.md), [propuesta](docs/propuestas/2026-12-22-correccion-general-sonora.md), índice, errores abiertos y P-004 pendiente de decisión. Sin cambios de aplicación ni datos.  
**Casos y errores:** [CASO-002](docs/casos/CASO-002-auditoria-sonora.md), ERR-001 previo y ERR-002 a ERR-013 nuevos.  
**Verificación:** revisión documental estricta, enlaces y distribución de los 20 puntos. Correcciones sin implementar. Android físico y ejecutable de Windows no verificados.

## 2026-12-22 — Skill `/auditar-sonora` exclusivo para Sonora

**Contexto:** crear un comando propio (`/auditar-sonora`) dentro del proyecto con reglas obligatorias de máxima calidad de audio, máxima velocidad en todas las versiones (con paginación donde corresponda), responsividad 100%, dropdowns con bordes redondeados y la mejor UI/UX, sin solaparse con el `/auditar-pestana` global.
**Cambios:** creados `.agents/skills/auditar-sonora/SKILL.md` y sus guías en `.agents/skills/auditar-sonora/references/` (`filtros-sonora.md`, `puntuacion.md` y `comparacion.md`). No se modificó código de la app ni datos del usuario.
**Casos y errores:** ninguno nuevo.
**Verificación:** `npm run docs:check` ejecutado al cierre.

## 2026-12-22 — Revisión de P-005 con `/auditar-sonora` y actualización del plan

**Contexto:** alinear la propuesta `P-005` de velocidad y calidad de audio con todas las reglas nuevas de `/auditar-sonora` antes de iniciar su implementación.
**Cambios:** archivada la revisión en [AUDITORIA-P005-SONORA-2026-12-22.md](docs/auditorias/AUDITORIA-P005-SONORA-2026-12-22.md), actualizada [P-005](docs/propuestas/2026-12-22-velocidad-y-calidad-audio.md) (sincronía obligatoria de `android/app/src/main/assets/www/`, paginación obligatoria en el punto 05, separación de bloqueos `P-001`, prueba de formato real en Android, arranque `.exe`/`sw.js` y criterios de responsividad 100% + dropdowns redondeados) y actualizado [PENDIENTES.md](PENDIENTES.md). Sin cambios de código ni datos del usuario.
**Casos y errores:** [CASO-003](docs/casos/CASO-003-velocidad-audio.md), ERR-001 y ERR-010 relacionados.
**Verificación:** `npm run docs:check` ejecutado al cierre.

## 2026-12-22 — Etapa 1 de P-005 (medición ligera, preparación compartida y caché acotado)

**Contexto:** ejecutar los puntos `12`, `03` y `10` de [P-005](docs/propuestas/2026-12-22-velocidad-y-calidad-audio.md) para reducir trabajo duplicado al preparar canciones, acotar la memoria del caché y medir tiempos sin tocar la calidad de audio ni los datos personales.
**Cambios:**
- Backend PC ([server/app.py](server/app.py)): resolución compartida por tarea en vuelo (`_resolve_inflight` con `asyncio.shield` para que cancelar `/api/audio-info` o `/api/prefetch` no corte el audio), caché LRU acotado (`RESOLVE_CACHE_MAX = 200`) con purga de vencidas y cabeceras/campos seguros de medición (`X-Sonora-Cache`, `X-Sonora-Resolve-Ms`, `X-Sonora-Verification`).
- Motor Android ([SonoraExtractor.kt](android/app/src/main/java/app/sonora/android/SonoraExtractor.kt) y [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt)): resolución compartida en vuelo (`CompletableFuture`), caché acotado (`STREAM_CACHE_MAX = 150`) con purga de vencidas y cabeceras/campos de tiempo.
- Interfaz Web y copia Android ([js/api.js](js/api.js), [js/audio.js](js/audio.js) y sus copias sincronizadas en `android/app/src/main/assets/www/js/`): promesas compartidas entre `prefetchLocalTrack` y `fetchAudioInfo`, caché LRU con vencimiento (sin borrados totales bruscos) y monitor local opcional `window.__sonoraPerf` apagado por defecto y sin datos privados.
**Casos y errores:** [CASO-003](docs/casos/CASO-003-velocidad-audio.md), [P-005](PENDIENTES.md).
**Verificación:** `node --check js/api.js`, `node --check js/audio.js`, `python -m py_compile server/app.py`, prueba automática aislada en PC (3 peticiones simultáneas = 1 extracción real, cancelación aislada, hit en `0 ms`, purga de vencidas y tope exacto en 200 entradas), paridad de hash en `android/app/src/main/assets/www/js/` y `npm run docs:check`. *No verificado:* compilación Gradle de Kotlin (no hay Gradle en este equipo), ejecutable `.exe` y pruebas físicas en teléfono Android.

## 2026-12-22 — Ajustes acotados de P-005 (04, 08 y 06)

**Contexto:** aplicar los tres ajustes de bajo riesgo de [P-005](docs/propuestas/2026-12-22-velocidad-y-calidad-audio.md): aplazar recomendaciones hasta que la canción actual suene estable (`04`), compartir búsquedas idénticas en curso (`08`) y conservar/reutilizar la información real de calidad de archivos descargados sin internet (`06`).
**Cambios:**
- Recomendaciones (`04`): en [js/audio.js](js/audio.js), `playTrackAsMix` espera a que la pista elegida arranque estable (`waitForPlaybackStable`) antes de pedir el mix de 20 canciones.
- Búsquedas (`08`): deduplicación en vuelo en [js/api.js](js/api.js) (respetando cancelación por llamador para no mostrar resultados antiguos), [server/app.py](server/app.py) (`_search_inflight` con `asyncio.shield`) y [SonoraExtractor.kt](android/app/src/main/java/app/sonora/android/SonoraExtractor.kt) (`searchInflight`).
- Descargas locales (`06`): [js/offline.js](js/offline.js) guarda la información real recibida por cabeceras (`X-Sonora-Codec`, `X-Sonora-Bitrate`, `X-Sonora-SampleRate`, `X-Sonora-Loudness`) al descargar, [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt) expone esas cabeceras en Android y [js/audio.js](js/audio.js) la reutiliza al reproducir sin red sin inventar calidad ni hacer consultas innecesarias.
- Copia web Android: sincronizados `js/api.js`, `js/audio.js` y `js/offline.js` hacia `android/app/src/main/assets/www/js/`.
**Casos y errores:** [CASO-003](docs/casos/CASO-003-velocidad-audio.md), [P-005](PENDIENTES.md).
**Verificación:** `node --check` en los 3 archivos JS, `py_compile` en `server/app.py`, prueba automática de búsqueda simultánea en PC (2 búsquedas equivalentes = 1 ejecución real), paridad de hash con Android `assets/www/js/` y `npm run docs:check`. *No verificado:* compilación Gradle de Kotlin, ejecutable `.exe` y pruebas físicas en teléfono Android.

## 2026-12-22 — Paginación obligatoria (`P-005` #05) y dropdown redondeado en Ajustes

**Contexto:** aplicar el punto `05` de [P-005](docs/propuestas/2026-12-22-velocidad-y-calidad-audio.md) (paginación en listas largas y Buscar) y eliminar el último selector nativo cuadrado (`<select>`) en Ajustes según `/auditar-sonora`.
**Cambios:**
- Paginación (`05`): en [js/views.js](js/views.js) añadida paginación con controles `Anterior / Siguiente` e indicador de rango en Favoritos, Biblioteca (Descargas, Favoritos, Artistas, Historial), Mis listas (Descargas, Historial y detalle de lista, 25 por página) y Buscar (hasta 30 resultados, 10 por página).
- Dropdown redondeado: en [index.html](index.html) y [js/overlays.js](js/overlays.js) reemplazado `<select id="cookiesBrowserSelect">` por un menú desplegable propio con bordes redondeados (`#cookiesBrowserDropdown`, cierre con Escape y clic fuera).
- Estilos responsivos: en [css/components.css](css/components.css) añadidos estilos de `.pagination-bar` y `.sonora-dropdown` con bordes redondeados, ancho acotado en móvil (`max-width: calc(100vw - 48px)`) y botones táctiles de `44 px` en pantallas `≤ 600 px`.
- Copia web Android: sincronizados `index.html`, `css/components.css`, `js/views.js` y `js/overlays.js` hacia `android/app/src/main/assets/www/`.
**Casos y errores:** [CASO-003](docs/casos/CASO-003-velocidad-audio.md), [P-005](PENDIENTES.md).
**Verificación:** `node --check` en `js/views.js` y `js/overlays.js`, comprobación de cero `<select>` nativos restantes en la interfaz, paridad de hash en `android/app/src/main/assets/www/` y `npm run docs:check`. *No verificado:* prueba visual interactiva en navegador/móvil físico ni compilación APK.

## 2026-12-22 — Anticipación acotada (`P-005` #02)

**Contexto:** aplicar el punto `02` de [P-005](docs/propuestas/2026-12-22-velocidad-y-calidad-audio.md) para evitar que re-renderizar vistas o resultados prepare todo el catálogo en segundo plano y compita con la canción activa.
**Cambios:**
- [js/app.js](js/app.js): `prewarmTrackList` inspecciona ahora únicamente los primeros `maxCount` candidatos probables (`2` en Principal, `1` en Buscar y Favoritos) en lugar de avanzar por todo el catálogo; cancela trabajo obsoleto al cambiar de vista (`cancelObsoletePrewarm`), no prepara nada mientras el reproductor está cargando (`state.player.buffering`) y eleva el retardo de hover de `100 ms` a `260 ms` con cancelación al retirar el puntero (manteniendo preparación inmediata al pulsar).
- [js/api.js](js/api.js): `prefetchLocalTrack` acepta señal de cancelación opcional `{ signal }` sin cortar consultas activas compartidas.
- Copia web Android: sincronizados `js/api.js` y `js/app.js` hacia `android/app/src/main/assets/www/js/`.
**Casos y errores:** [CASO-003](docs/casos/CASO-003-velocidad-audio.md), [P-005](PENDIENTES.md).
**Verificación:** `node --check` en `js/api.js` y `js/app.js`, comprobación lógica de 20 re-renders sobre 30 resultados (`1` sola pista preparada), paridad de hash en `android/app/src/main/assets/www/js/` y `npm run docs:check`. *No verificado:* pruebas en navegador/móvil físico.

## 2026-12-22 — Fase 1 de P-004 (protección de biblioteca, borrados y respaldos)

**Contexto:** cerrar la fase 1 de [P-004](docs/propuestas/2026-12-22-correccion-general-sonora.md) (`ERR-002`, `ERR-003`, `ERR-005`, `ERR-006`, `ERR-007`, `ERR-008` y `ERR-012`) para proteger favoritos, listas, historial, búsquedas y descargas contra falta de espacio y borrados accidentales.
**Cambios:**
- [js/overlays.js](js/overlays.js): `handleResetAll` ahora conserva la música descargada salvo que el usuario confirme explícitamente borrarla en un segundo aviso con cantidad y peso (`ERR-005`).
- [js/store.js](js/store.js): `resetAllData` limpia también `state.search` en memoria junto con `state.recentSearches` (`ERR-008`).
- [js/app.js](js/app.js): `scheduleTasteDiskBackup` respeta `isTasteResetPending()` y cancela el temporizador al restablecer el algoritmo (`ERR-007`).
- Copia web Android: sincronizados `js/utils.js`, `js/store.js`, `js/overlays.js` y `js/app.js` hacia `android/app/src/main/assets/www/js/`.
- Documentación: marcados como `Resuelto` en [docs/ERRORES.md](docs/ERRORES.md) los 7 errores de la fase 1 y actualizado [PENDIENTES.md](PENDIENTES.md).
**Casos y errores:** [CASO-002](docs/casos/CASO-002-auditoria-sonora.md), ERR-002, ERR-003, ERR-005, ERR-006, ERR-007, ERR-008, ERR-012.
**Verificación:** `node --check` en `js/store.js`, `js/overlays.js`, `js/app.js`; prueba automática aislada de `js/store.js` verificando rollback sin espacio (`ERR-002`), listas homónimas separadas y deduplicación (`ERR-003`/`ERR-012`), `keepOffline` (`ERR-005`), limpieza total de búsquedas (`ERR-008`) y bandera `tasteResetPending` (`ERR-007`); paridad de hash en Android `assets/www/js/`; y `npm run docs:check`. *No verificado:* pruebas en navegador real, `.exe` y teléfono Android físico.

## 2026-12-22 — Fase 2 de P-004 (validación de descargas reales y cancelaciones)

**Contexto:** cerrar los puntos técnicos de la fase 2 de [P-004](docs/propuestas/2026-12-22-correccion-general-sonora.md) (`ERR-004` y `ERR-011`) para garantizar que nunca se guarden archivos corruptos o truncados como música offline y que cancelar una descarga no se cuente como error.
**Cambios:**
- [js/offline.js](js/offline.js): añadida verificación contra descargas truncadas (`job.totalBytes > 0 && blob.size < job.totalBytes`) junto a la validación previa de MIME y firma binaria real (`ERR-004`), y confirmada la separación limpia de `downloaded / cancelled / failed` en `downloadTracksBatch` (`ERR-011`).
- Copia web Android: sincronizado `js/offline.js` hacia `android/app/src/main/assets/www/js/offline.js`.
- Documentación: marcados como `Resuelto` `ERR-004` y `ERR-011` en [docs/ERRORES.md](docs/ERRORES.md) y actualizado [PENDIENTES.md](PENDIENTES.md).
**Casos y errores:** [CASO-002](docs/casos/CASO-002-auditoria-sonora.md), ERR-004, ERR-011.
**Verificación:** `node --check js/offline.js`; prueba automática aislada rechazando `text/html`, MIME falso, y archivo WebM truncado (`2048 / 4096 B`), aceptando WebM/Opus y M4A/AAC válidos, y confirmando `2 completadas, 1 cancelada, 0 fallidas` al cancelar 1 de 3 descargas; paridad de hash con Android; y `npm run docs:check`. *No verificado:* reproducción física en navegador/teléfono Android.

## 2026-12-22 — Fase 3 de P-004 (confirmación QR, textos en Android y versiones alineadas)

**Contexto:** cerrar los puntos técnicos de la fase 3 de [P-004](docs/propuestas/2026-12-22-correccion-general-sonora.md) (`ERR-009`, `ERR-010` y `ERR-013`).
**Cambios:**
- [js/app.js](js/app.js): ampliada la confirmación previa al abrir enlaces QR (`checkIncomingBackupToken`) con historial y aviso claro de combinación sin borrado (`ERR-009`).
- [js/overlays.js](js/overlays.js): `handleResetTaste` detecta Android (`isAndroidRuntime()`) para mostrar textos propios del teléfono y no invocar `/api/taste/reset` de PC (`ERR-010`).
- [tools/bump_version.py](tools/bump_version.py): añadido modo `--check` y soporte para actualizar también `android/app/src/main/assets/www/js/config.js` (`ERR-013`).
- Copia web Android: sincronizados `js/app.js`, `js/overlays.js` y `js/config.js` hacia `android/app/src/main/assets/www/js/`.
- Documentación: marcados como `Resuelto` `ERR-009`, `ERR-010` y `ERR-013` en [docs/ERRORES.md](docs/ERRORES.md) y actualizado [PENDIENTES.md](PENDIENTES.md).
**Casos y errores:** [CASO-002](docs/casos/CASO-002-auditoria-sonora.md), ERR-009, ERR-010, ERR-013.
**Verificación:** `node --check` en `js/app.js` y `js/overlays.js`, `py_compile` y `python tools/bump_version.py --check` (`1.0.3` alineado en los 5 archivos), paridad de hash con Android `assets/www/js/` y `npm run docs:check`. *No verificado:* prueba física en teléfono Android y `.exe` de Windows.

## 2026-12-22 — Actualización de README.md y cierre de P-002

**Contexto:** cerrar [P-002](PENDIENTES.md) quitando referencias viejas a Audius/SoundCloud y reflejando el estado real de Sonora (`v1.0.3`, YouTube, Web/PWA, Windows `.exe`, Android `.apk`, EQ de 10 bandas, offline y QR).
**Cambios:** reescrito [README.md](README.md) alineado con [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md) y movido `P-002` a la sección **Hechos** de [PENDIENTES.md](PENDIENTES.md). Sin cambios de código ni datos del usuario.
**Casos y errores:** ERR-013 previo cerrado, P-002 cerrado.
**Verificación:** `npm run docs:check` y `python tools/bump_version.py --check` ejecutados al cierre.

## 2026-12-22 — Verificación de cookies de YouTube en PC y cierre de P-001 / ERR-001

**Contexto:** comprobar el estado real de `P-001` / `ERR-001` en PC sin exponer datos de sesión.
**Cambios:** cerrados `ERR-001` en [docs/ERRORES.md](docs/ERRORES.md) y `P-001` en [PENDIENTES.md](PENDIENTES.md), y actualizada la línea correspondiente en [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md). Sin cambios de código ni modificación de archivos de cookies.
**Casos y errores:** ERR-001 cerrado, P-001 cerrado.
**Verificación:** prueba real en PC con `server/cookies.txt` activo (ignorado en `.gitignore`) sobre 3 canciones públicas: 3/3 resueltas al primer intento en OPUS (`131`, `133`, `129 kbps`), cero reintentos anti-bot (`retry=False`), tiempos `3,87 s`, `2,84 s` y `6,09 s` (mediana `3,87 s`), y `npm run docs:check` al cierre. *No verificado:* escucha en altavoces y reproducción en Android físico.

## 2026-12-22 — Activación del guardia automático `pre-commit` y cierre de P-003

**Contexto:** activar el revisor automático de documentación antes de cada commit según [P-003](PENDIENTES.md).
**Cambios:** configurado `git config core.hooksPath githooks` en el repositorio local y cerrado `P-003` en [PENDIENTES.md](PENDIENTES.md). Sin cambios de código ni datos del usuario.
**Casos y errores:** CASO-001, P-003 cerrado.
**Verificación:** `git config --get core.hooksPath` devolvió `githooks`, `githooks/pre-commit` presente y `npm run docs:check` ejecutado al cierre.

## 2026-12-22 — Auditoría en vivo `/auditar-sonora` y corrección de hallazgos

**Contexto:** probar en vivo todas las pestañas de Sonora en escritorio (`1366×768`) y móvil (`360×800`) con `/auditar-sonora` antes de empaquetar el `.exe`, y corregir los hallazgos detectados.
**Cambios:**
- [js/views.js](js/views.js) y [css/components.css](css/components.css): asegurado clic directo con ratón en `Siguiente / Anterior` de paginación (`preventDefault`/`stopPropagation`, `z-index`, `pointer-events: none` en íconos SVG), alternancia limpia de `Reproducir / Pausar` en Resultado principal y altura táctil de `44 px` en botones de Ajustes en móvil (`≤ 600 px`).
- [js/overlays.js](js/overlays.js): interceptado `Escape` / `cancel` cuando `#cookiesBrowserMenu` está abierto para cerrar solo el dropdown sin cerrar Ajustes.
- [js/ui.js](js/ui.js): omitido texto duplicado `YouTube` en `.row-genre` cuando coincide con la insignia de fuente.
- Copia web Android: sincronizados `js/views.js`, `js/overlays.js`, `js/ui.js` y `css/components.css` hacia `android/app/src/main/assets/www/`.
**Casos y errores:** ninguno nuevo.
**Verificación:** auditoría en vivo en navegador (`1366×768` y `360×800`, 0 errores en consola, audio real OPUS `125k–137k`, 0 desborde horizontal, 0 `<select>` nativos), re-verificación en vivo confirmando clic de ratón en `Siguiente`/`Anterior`, `Escape` en dos pasos y `#resetTasteBtn` a `44 px`, `node --check`, paridad de hash en Android y `npm run docs:check`. *No verificado:* re-captura visual tras el último ajuste CSS de `Reproducir / Pausar` y `.row-genre`, `.exe` de Windows y Android físico.

## 2026-12-22 — Mejoras de Android (botón Atrás inteligente, pausa por audífonos/AudioFocus y márgenes Android 15+)

**Contexto:** aplicar los hallazgos seguros (`03` y `04`) de la auditoría `/auditar-sonora` de Android y corregir el comportamiento del botón/gesto Atrás del teléfono para que nunca saque de la app cuando hay paneles o pantallas internas abiertas.
**Cambios:**
- Botón/gesto Atrás ([js/app.js](js/app.js) y [MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt)): añadido `window.__sonoraHandleBack()` que primero cierra el dropdown o el diálogo superior abierto (`REPRODUCIENDO AHORA`, Cola, Ajustes, menús), luego sale de una lista abierta, luego vuelve a Principal, y solo minimiza la app si ya estás en Principal sin paneles abiertos.
- AudioFocus y desconexión de audífonos ([SonoraService.kt](android/app/src/main/java/app/sonora/android/SonoraService.kt)): añadido `AudioFocusRequest` / `requestAudioFocus` y receptor `ACTION_AUDIO_BECOMING_NOISY` para pausar automáticamente al desconectar audífonos/Bluetooth o recibir llamadas/otros audios.
- Android 15+ y limpieza ([MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt) y [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt)): aplicados `WindowInsetsCompat.Type.systemBars()` al `WebView` para respetar barra superior y gestos, y retirado `"soundcloud"` de `/api/health`.
- Copia web Android: sincronizado `js/app.js` hacia `android/app/src/main/assets/www/js/app.js`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check js/app.js`, paridad de hash en `android/app/src/main/assets/www/js/app.js` y `npm run docs:check`. *No verificado:* compilación Gradle de Kotlin (no hay Gradle en este equipo) y pruebas físicas en teléfono Android.

## 2026-12-22 — Preparación de versión `v1.0.4` (commit integral + empaquetado `.exe` y `.apk`)

**Contexto:** consolidar todo el trabajo acumulado (documentación viva, `/auditar-sonora`, velocidad `P-005`, protección de datos `P-004`, cierre de `P-001`/`P-002`/`P-003`, paginación, dropdown redondeado y mejoras de Android) en la versión **`1.0.4`** (`versionCode=5`) y generar los instaladores locales de Windows y Android.
**Cambios:** subida de versión con `python tools/bump_version.py 1.0.4` (alineada en `package.json`, `js/config.js`, `android/app/src/main/assets/www/js/config.js`, `server/app.py` y `android/app/build.gradle.kts`), añadido `build/` a `.gitignore` y actualizados [AGENT.md](AGENT.md) y [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).
**Casos y errores:** CASO-001, CASO-002, CASO-003, ERR-001 a ERR-013 resueltos.
**Verificación:** `python tools/bump_version.py --check`, guardia `githooks/pre-commit` en commit y compilación de `.exe` y `.apk`.

## 2026-12-22 — Instalador de Windows (`Sonora-Setup-1.0.4.exe`) con Inno Setup 6

**Contexto:** crear un instalador oficial de un solo archivo en español para Windows (con asistente, accesos directos y desinstalador) y limpiar la carpeta temporal `build/`.
**Cambios:** creado [instalador-windows.iss](instalador-windows.iss), borrada la carpeta temporal `build/` y generado `dist/Sonora-Setup-1.0.4.exe` con Inno Setup 6.7.3.
**Casos y errores:** ninguno nuevo.
**Verificación:** compilación exitosa de Inno Setup (`dist/Sonora-Setup-1.0.4.exe`) y `npm run docs:check`. *No verificado:* ejecución directa del instalador en tu PC.

## 2026-12-22 — Publicación de Release `v1.0.4` (APK + instalador Windows) y corrección de `release.yml`

**Contexto:** el auto-actualizador de Android mostraba «Todavía no hay versiones publicadas en GitHub» porque `.github/workflows/release.yml` fallaba al validar `secrets` dentro de una condición `if:`.
**Cambios:**
- Publicado el Release oficial **`v1.0.4`** en GitHub (`https://github.com/luiggiberaldi/sonora/releases/tag/v1.0.4`) con `Sonora-v1.0.4.apk` (`5,02 MB`) y `Sonora-Setup-1.0.4.exe` (`38,95 MB`).
- Corregido [.github/workflows/release.yml](.github/workflows/release.yml) moviendo la comprobación de `ANDROID_KEYSTORE_BASE64` dentro del bloque `run:` para que los futuros releases automáticos no fallen.
**Casos y errores:** ninguno nuevo.
**Verificación:** consulta directa a `https://api.github.com/repos/luiggiberaldi/sonora/releases/latest` devolviendo `v1.0.4` con ambos archivos (`Sonora-v1.0.4.apk` y `Sonora-Setup-1.0.4.exe`) y `npm run docs:check` al cierre. *No verificado:* descarga de la actualización en tu teléfono físico.

## 2026-12-22 — Corrección de márgenes en Android 15+ y Release `v1.0.5`

**Contexto:** en el teléfono físico con `v1.0.4`, la barra de estado superior y los botones de navegación inferiores se montaban sobre el encabezado y la barra inferior de Sonora porque `WebView` ignora `setPadding()`.
**Cambios:**
- [MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt): envuelto `webView` en un `FrameLayout` (`#0A0B0E`) y aplicados los insets (`systemBars` + `displayCutout` + `ime`) sobre el contenedor raíz, con iconos claros de barra de sistema.
- Versión subida a **`1.0.5`** (`versionCode=6`) con `python tools/bump_version.py 1.0.5` y alineada en [instalador-windows.iss](instalador-windows.iss), [AGENT.md](AGENT.md) y [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).
**Casos y errores:** ninguno nuevo.
**Verificación:** `python tools/bump_version.py --check`, compilación local `:app:assembleRelease` (`Sonora-v1.0.5.apk`), publicación de Release `v1.0.5` y `npm run docs:check`. *No verificado:* prueba visual final en tu teléfono físico tras actualizar.

## 2026-12-22 — Corrección de pausa inmediata en Android (`ERR-014`) y Release `v1.0.6`

**Contexto:** en el APK (`v1.0.4`/`v1.0.5`), al darle Play a una canción se pausaba sola inmediatamente en bucle.
**Cambios:**
- [SonoraService.kt](android/app/src/main/java/app/sonora/android/SonoraService.kt): eliminado `requestAudioFocus()` / `audioFocusChangeListener` que competía con el foco de audio nativo de `WebView`, manteniendo `ACTION_AUDIO_BECOMING_NOISY` para pausar al desconectar audífonos.
- Registrado y cerrado `ERR-014` en [docs/ERRORES.md](docs/ERRORES.md), subida de versión a **`1.0.6`** (`versionCode=7`) y alineación documental.
**Casos y errores:** ERR-014 resuelto.
**Verificación:** `python tools/bump_version.py --check`, compilación local `:app:assembleRelease` (`Sonora-v1.0.6.apk`), publicación de Release `v1.0.6` y `npm run docs:check`. *No verificado:* reproducción física en tu teléfono tras instalar `v1.0.6`.

## 2026-12-22 — Velocidad de inicio y protección del sonido

**Contexto:** conservar las pruebas de reproducción y definir cómo evaluar mejoras sin degradar el audio ni la respuesta del sistema.
**Cambios:** [auditoría](docs/auditorias/AUDITORIA-VELOCIDAD-AUDIO-2026-12-22.md), [propuesta P-005](docs/propuestas/2026-12-22-velocidad-y-calidad-audio.md), índice y pendientes. Sin implementación.
**Casos y errores:** [CASO-003](docs/casos/CASO-003-velocidad-audio.md) y seguimiento de ERR-001.
**Verificación:** revisión de documentación, enlaces, cálculos y doce medidas. El efecto de la propuesta sigue sin verificar.


## 2026-12-22 — Sala Sonora (Escuchar juntos) y compilación `v1.0.7` (APK + instalador Windows)

**Contexto:** el dueño pidió conectar dos o más dispositivos (PC + móvil, 2 móviles o 2 PCs) para escuchar canciones en sincronización, con opción por internet (código + QR), hasta 4 equipos, interruptor Modo DJ, ajuste anti-eco y empaquetado de APK e instalador EXE con la versión real alineada.
**Cambios:**
- Creados [js/sync.js](js/sync.js) (motor P2P WebRTC con señalización directa, reloj NTP por mínimo RTT, arranque coordinado, corrección suave sin alterar el tono y ajuste anti-eco `-250 ms`..`+250 ms`) y [js/qr.js](js/qr.js) (generador QR SVG sin dependencias externas).
- Integrado en [js/audio.js](js/audio.js), [js/overlays.js](js/overlays.js), [js/app.js](js/app.js), [js/icons.js](js/icons.js), [index.html](index.html), [css/components.css](css/components.css), [css/player.css](css/player.css), [sw.js](sw.js) y copia web embebida `android/app/src/main/assets/www/`.
- Versión subida y alineada a **`1.0.7`** (`versionCode = 8`) en `package.json`, `js/config.js`, `server/app.py`, `android/app/build.gradle.kts`, [instalador-windows.iss](instalador-windows.iss), [AGENT.md](AGENT.md) y [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).
- Registrado [CASO-004](docs/casos/CASO-004-sala-sonora-sincronizada.md) y actualizados [docs/casos/INDICE.md](docs/casos/INDICE.md), [docs/sistema/modulos/REPRODUCTOR-Y-AUDIO.md](docs/sistema/modulos/REPRODUCTOR-Y-AUDIO.md) y [docs/sistema/MAPA-CODIGO-DOCS.json](docs/sistema/MAPA-CODIGO-DOCS.json).
- Mejorada la ventana **Actualizar Sonora** en [js/updater.js](js/updater.js) y [css/components.css](css/components.css): convierte las notas en viñetas claras en español sencillo, oculta URLs del repositorio, *Full Changelog* y códigos internos (`ERR-NNN`), añade el aviso de datos protegidos y descarga directamente el instalador en Windows/Android sin abrir el repositorio.
**Casos y errores:** [CASO-004](docs/casos/CASO-004-sala-sonora-sincronizada.md).
**Verificación:** `node --check` en todos los JS, `npm test` (13/13 en verde), `python tools/bump_version.py --check`, `npm run docs:check`, compilación de `dist/Sonora-v1.0.7.apk` y `dist/Sonora-Setup-1.0.7.exe`, y publicación del Release `v1.0.7`. *No verificado:* prueba física en vivo entre dos dispositivos reales.


## 2026-12-22 — Botón «Escuchar juntos» en barra lateral, limpieza automática de caché y Release `v1.0.8`

**Contexto:** al instalar `v1.0.7` encima de `v1.0.4` en Windows, WebView2 mantuvo en caché el archivo `js/icons.js` viejo dejando invisible el ícono de Sala Sonora hasta recargar manualmente, y el botón solo estaba como ícono pequeño en la barra inferior.
**Cambios:**
- Añadido botón visible **«Escuchar juntos»** con ícono, texto y contador en la barra lateral izquierda de escritorio ([index.html](index.html), [css/player.css](css/player.css)).
- Añadido middleware `Cache-Control: no-cache` para `/js/`, `/css/`, `/` y `/sw.js` en [server/app.py](server/app.py) y recarga automática al cambiar el Service Worker en [js/app.js](js/app.js) + [sw.js](sw.js) (`sonora-v1.0.8-r15`).
- Versión subida a **`1.0.8`** (`versionCode = 9`) y copia web Android sincronizada.
**Casos y errores:** relacionado con [CASO-004](docs/casos/CASO-004-sala-sonora-sincronizada.md).
**Verificación:** `node --check`, `py_compile`, `npm test` (13/13 en verde), `python tools/bump_version.py --check`, `npm run docs:check`, compilación de `dist/Sonora-v1.0.8.apk` y `dist/Sonora-Setup-1.0.8.exe`, y Release `v1.0.8`. *No verificado:* actualización física en PC y móvil.


## 2026-12-22 — Eliminación definitiva de caché de versiones viejas en PC y Android (`v1.0.9`)

**Contexto:** el dueño exigió que toda versión empaquetada e instalada muestre el 100 % de los archivos nuevos sin heredar nunca caché ni Service Worker de versiones anteriores.
**Cambios:**
- [desktop.py](desktop.py): al detectar un cambio de versión (`last_app_version.txt`), purga únicamente las carpetas de caché HTTP/bytecode (`Cache`, `Code Cache`, `GPUCache`) de WebView2 sin tocar `Local Storage`, `IndexedDB` ni `CacheStorage` (favoritos, listas, gustos y descargas offline intactos).
- [js/app.js](js/app.js): en ejecución local (`127.0.0.1` / `localhost`, tanto `.exe` como APK), desregistra cualquier Service Worker previo y borra cachés `sonora-v*` antiguos conservando intacto `sonora-offline-audio-v1`.
- [server/app.py](server/app.py): endurece la cabecera a `Cache-Control: no-store, no-cache, must-revalidate, max-age=0` y `Pragma: no-cache` para la interfaz.
- Versión subida a **`1.0.9`** (`versionCode = 10`) y copia web Android sincronizada.
**Casos y errores:** relacionado con [CASO-004](docs/casos/CASO-004-sala-sonora-sincronizada.md).
**Verificación:** `node --check`, `py_compile` (`desktop.py` y `server/app.py`), `npm test` (13/13 en verde), `npm run docs:check`, compilación de `dist/Sonora-v1.0.9.apk` y `dist/Sonora-Setup-1.0.9.exe`, y Release `v1.0.9`. *No verificado:* ejecución física del instalador en tu PC.


## 2026-12-22 — Auditoría y blindaje de Sala Sonora en segundo plano + fix recuadro gris táctil (`v1.0.10`)

**Contexto:** el dueño pidió auditar «Escuchar juntos» para corregir bugs ocultos, evitar desincronización en móvil al pasar la app a segundo plano y eliminar el recuadro gris al pulsar botones en móvil.
**Cambios:**
- [js/sync.js](js/sync.js) y [js/audio.js](js/audio.js): eliminado el desfase artificial de 750 ms al cambiar de pista; bloqueado el avance automático local al terminar canción y los clics en cola en modo invitado; separados los latidos (`heartbeat`) ligeros para no reconstruir la cola cada 3 s; añadida reconexión automática del enlace del anfitrión + cola de candidatos ICE tempranos; corregida la selección en listas de más de 25 canciones; y añadida sincronización guiada por el pulso del audio (`timeupdate`) + re-emparejamiento automático al volver de segundo plano (`visibilitychange`/`pageshow`/`focus`).
- [css/base.css](css/base.css): añadido `-webkit-tap-highlight-color: transparent` y `:focus:not(:focus-visible) { outline: none; }` para eliminar el recuadro gris táctil en Android/móvil manteniendo el foco de teclado en PC.
- Versión subida a **`1.0.10`** (`versionCode = 11`) y copia web Android sincronizada.
**Casos y errores:** relacionado con [CASO-004](docs/casos/CASO-004-sala-sonora-sincronizada.md).
**Verificación:** `node --check`, `npm test` (13/13 en verde), `npm run docs:check`, compilación de `dist/Sonora-v1.0.10.apk` y `dist/Sonora-Setup-1.0.10.exe`, y Release `v1.0.10`. *No verificado:* prueba física en segundo plano en teléfono real.


## 2026-12-22 — Funciones nativas de Android (Compartir, Haptics, Pantalla activa en Letras y App Shortcuts · `v1.0.11`)

**Contexto:** el dueño pidió añadir las mejoras nativas de Android recomendadas para elevar la UI/UX al nivel de apps referentes sin sumar peso ni consumo de batería.
**Cambios:**
- **Compartir hacia Sonora:** [AndroidManifest.xml](android/app/src/main/AndroidManifest.xml), [MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt) y [js/app.js](js/app.js) reciben enlaces de YouTube o texto desde el menú *Compartir* de Android para reproducir al instante sin anuncios o buscar directo.
- **Vibración táctil suave (*Haptic Feedback*):** puente `SonoraAndroid.haptic()` en [MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt) y `haptic()` en [js/ui.js](js/ui.js), aplicado a *Me gusta*, Play/Pausa, barra inferior, QR detectado, Modo DJ y ajuste anti-eco.
- **Pantalla despierta en Letras:** `SonoraAndroid.setKeepScreenOn()` en [MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt) conectado a la pestaña *Letra* de pantalla completa en [js/overlays.js](js/overlays.js).
- **Accesos rápidos en el ícono (*App Shortcuts*):** creados [shortcuts.xml](android/app/src/main/res/xml/shortcuts.xml) y [strings.xml](android/app/src/main/res/values/strings.xml) para saltar directo a *Buscar*, *Favoritos*, *Descargas* y *Escuchar juntos*.
- Versión alineada en **`1.0.11`** (`versionCode = 12`) y copia web Android sincronizada.
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check`, `npm test` (13/13 en verde), `npm run docs:check`, compilación de `dist/Sonora-v1.0.11.apk` y `dist/Sonora-Setup-1.0.11.exe`, y Release `v1.0.11`. *No verificado:* prueba física en teléfono Android real.


## 2026-12-22 — Sonora Chat P2P, tema y logo Coral predeterminados y fix del sidebar (`v1.0.12`)

**Contexto:** el dueño pidió añadir un intercomunicador P2P sin Supabase dentro de *Escuchar juntos* (**Sonora Chat**), cambiar el acento predeterminado y el logo oficial a **Coral (`#ff7a4d`)**, y corregir el recorte de la tarjeta *"Hecho para ti."* en el sidebar.
**Cambios:**
- **Sonora Chat y moderación P2P:** [js/sync.js](js/sync.js), [js/chat.js](js/chat.js), [js/overlays.js](js/overlays.js), [index.html](index.html), [css/components.css](css/components.css), [js/ui.js](js/ui.js), [js/icons.js](js/icons.js) y [sw.js](sw.js) incorporan nombre obligatorio antes de conectar, pestañas *Sala* y *Sonora Chat*, chat efímero (se borra al cerrar la sala), chips rápidos, selector de emojis, 8 stickers integrados, colección local *Mis stickers* (`IndexedDB`) con importación múltiple de `.webp` de WhatsApp y pegado `Ctrl+V`, alertas suaves (Web Audio API + vibración + toast clickeable + notificaciones del sistema vía Service Worker), **Expulsar** (solo anfitrión) y **Relevo de anfitrión** (en vivo o al salir).
- **Color Coral predeterminado y logo actualizado:** [css/base.css](css/base.css), [js/config.js](js/config.js), [js/store.js](js/store.js), [icons/icon.svg](icons/icon.svg) y [tools/make_icons.py](tools/make_icons.py) regeneraron los PNG PWA, `icons/sonora.ico` y `android/app/src/main/res/mipmap-xxxhdpi/ic_launcher.png` en Coral (`#ff7a4d`).
- **Sidebar sin recortes:** [css/layout.css](css/layout.css) añade `flex-shrink: 0` en `.sidebar-card` / `.sidebar-settings`, `overflow-y: auto` en `.sidebar` y reduce/reubica el ícono de ondas junto al título *"Hecho para ti."* para evitar solapamiento con el texto.
- Versión subida a **`1.0.12`** (`versionCode = 13`) en todos los módulos y [instalador-windows.iss](instalador-windows.iss).
**Casos y errores:** relacionado con [CASO-004](docs/casos/CASO-004-sala-sonora-sincronizada.md).
**Verificación:** `node --check`, `npm test` (15/15 en verde), `npm run docs:check`, compilación de `dist/Sonora/Sonora.exe`, `dist/Sonora-Setup-1.0.12.exe` y `dist/Sonora-v1.0.12.apk`. *No verificado:* prueba física multi-dispositivo en teléfono Android real.


## 2026-12-22 — Modo 100% offline, cola de descargas, portadas locales y fin del `0:00`

**Contexto:** auditoría `/auditar-sonora` del flujo sin conexión, del panel de Cola y del fallo de canciones mostrando `0:00`, seguida de la aprobación completa del plan en 3 bloques.  
**Cambios:**
- Detección real de red (`isAppOffline`, `setNetworkOnline`, oyentes `online`/`offline`) en [js/store.js](js/store.js) y [js/app.js](js/app.js) para Web/PWA, Windows `.exe` y Android `.apk`.
- Cola offline automática al abrir sin internet, Mix/Radio Infinita/Afinador 100% con descargas, salto inteligente de pistas no descargadas en [js/audio.js](js/audio.js), y respeto del orden elegido al reproducir Descargas en [js/views.js](js/views.js).
- Autocuración de duraciones `0:00` al reproducir, descargar y en escaneo local silencioso (`repairMissingOfflineDurations`), más caché de portadas `sonora-offline-art-v1` en [js/offline.js](js/offline.js) y [sw.js](sw.js).
- Interfaz offline y pulido de Cola (banner sin conexión, búsqueda local offline en *Buscar*, encabezado limpio de Cola, paginación cada 30 pistas, pastilla `LOCAL` y botón *Vaciar* separado) en [index.html](index.html), [js/ui.js](js/ui.js), [js/overlays.js](js/overlays.js) y [css/components.css](css/components.css).
- Copia web de Android (`android/app/src/main/assets/www/`) sincronizada `24/24`.
**Casos y errores:** [CASO-005](docs/casos/CASO-005-modo-offline-y-duraciones.md), `ERR-015`, `ERR-016`.  
**Verificación:** `node --check` en los 8 módulos JS + `sw.js` (0 errores), paridad `24/24` con Android, prueba unitaria aislada en Node (`ALL_ISOLATED_TESTS_PASSED`) y `npm run docs:check`. Prueba física en modo avión en `.exe`/`.apk` pendiente.


## 2026-12-22 — Plan pendiente P-006: Estación Sonora (control de acceso, presencia online y baneo)

**Contexto:** el dueño pidió registrar como pendiente el plan de una estación de control para ver quién usa Sonora en vivo y poder banear personas con control total, respetando calidad de audio, velocidad, responsividad y privacidad.
**Cambios:** creado el plan [docs/plans/2026-12-22-estacion-control-sonora.md](docs/plans/2026-12-22-estacion-control-sonora.md) y registrado como `P-006` en [PENDIENTES.md](PENDIENTES.md). Sin cambios de código ni datos del usuario.
**Casos y errores:** ninguno nuevo (solo planificación).
**Verificación:** `npm run docs:check` ejecutado al cierre.


## 2026-12-22 — Actualización de P-006: demo inteligente y seguro de 7 días

**Contexto:** el dueño pidió añadir al plan `P-006` un demo de 7 días diseñado de la forma más inteligente y segura, validado con los principios de `/auditar-sonora`.
**Cambios:** actualizado [docs/plans/2026-12-22-estacion-control-sonora.md](docs/plans/2026-12-22-estacion-control-sonora.md) con reloj en servidor (Supabase), huella cifrada de dispositivo para Android (`.apk`) y Windows (`.exe`) que resiste reinstalaciones, control antitrampa de modo avión, preservación intacta de la biblioteca al vencer el demo y botones rápidos en la Estación (`+7 días`, `Aprobar permanente`, interruptor Auto-Demo); actualizado `P-006` en [PENDIENTES.md](PENDIENTES.md). Sin cambios de código ni datos del usuario.
**Casos y errores:** ninguno nuevo (solo planificación).
**Verificación:** `npm run docs:check` ejecutado al cierre.


## 2026-12-22 — Ley de retención de releases (conservar solo actual + anterior)

**Contexto:** el dueño pidió establecer como ley que al crear un nuevo release se borren las versiones antiguas y solo se conserve la actual y la inmediatamente anterior (máximo 2).  
**Cambios:**
- Documentada la regla obligatoria en [AGENT.md](AGENT.md) y [docs/RELEASES-Y-ACTUALIZACIONES.md](docs/RELEASES-Y-ACTUALIZACIONES.md).
- Creado [tools/clean_old_releases.py](tools/clean_old_releases.py) para limpiar instaladores y APKs antiguos en `dist/` (y con `--github` en GitHub Releases) conservando siempre los 2 más recientes.
- Integrada la limpieza automática al cierre de [.github/workflows/release.yml](.github/workflows/release.yml).
- Aplicada la limpieza en `dist/` local (conservados `1.0.12` y `1.0.11`).
**Casos y errores:** ninguno nuevo.  
**Verificación:** `python tools/clean_old_releases.py` ejecutado sobre `dist/` y `npm run docs:check` ejecutado al cierre.


## 2026-12-22 — Firma fija de Android configurada en GitHub Secrets (`ERR-017`)

**Contexto:** al actualizar Android desde el auto-actualizador apareció *«conflicto con un paquete»* porque GitHub Actions sobrescribía el APK con firma temporal aleatoria al no tener los secretos configurados.  
**Cambios:** configurados los 4 secretos cifrados (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) en GitHub desde la llave local y restaurado `Sonora-v1.0.12.apk` correctamente firmado en el Release `v1.0.12`. Sin cambios de código ni exposición de claves.  
**Casos y errores:** `ERR-017`.  
**Verificación:** `gh secret list` (4/4 configurados), `gh release view v1.0.12` (APK actualizado) y `npm run docs:check`.


## 2026-12-22 — Resiliencia contra límites de GitHub, Letras y YouTube

**Contexto:** el dueño pidió solventar los 3 límites externos identificados al escalar Sonora: tope de 60 consultas/hora de la API de GitHub en el auto-actualizador, dependencia única de LRCLIB para letras y riesgos de bloqueo por misma IP o cambios internos en YouTube.  
**Cambios:**
- **Actualizaciones sin límite de API:** [js/config.js](js/config.js) y [js/updater.js](js/updater.js) consultan primero `latest.json` desde el CDN de GitHub Releases (sin tope de 60/h), con respaldo automático a la API de GitHub y cooldown automático elevado de `20 s` a `2 horas`. Creado [tools/generate_latest_manifest.py](tools/generate_latest_manifest.py) e integrado en [.github/workflows/release.yml](.github/workflows/release.yml).
- **Letras con caché persistente y respaldo:** [js/api.js](js/api.js) guarda las letras encontradas en caché local persistente (`sonora-lyrics-cache-v1`, 45 días, utilizable sin internet) y cae automáticamente a `lyrics.ovh` si LRCLIB falla o no responde; [js/offline.js](js/offline.js) precarga la letra en segundo plano al descargar pistas offline.
- **Resiliencia YouTube y vigilancia:** [server/app.py](server/app.py) añade backoff progresivo ante `429`/anti-bot que pausa `/api/prefetch`, caché ampliado (`discover` 4 h, `related` 3 h, `search` 15 min) con respaldo de lista previa si YouTube falla, más endpoints `/api/ytdlp/status` y `/api/ytdlp/update` para actualizar `yt-dlp` en modo Python. [js/api.js](js/api.js) añade caché cliente de `discover`/`related` y pausa de prefetch ante `429`. Creado [.github/workflows/youtube-health.yml](.github/workflows/youtube-health.yml) para vigilancia diaria de extracción.
- **Android y pruebas:** sincronizados `js/config.js`, `js/updater.js`, `js/api.js` y `js/offline.js` hacia `android/app/src/main/assets/www/js/` y añadidas pruebas `20–23` en [scripts/test-core.mjs](scripts/test-core.mjs).
**Casos y errores:** ninguno nuevo.  
**Verificación:** `npm test` (19/19 en verde), `node --check` en los 4 archivos JS, `python -m py_compile` en `server/app.py` y `tools/generate_latest_manifest.py`, prueba unitaria del backoff `429` en Python, paridad SHA-256 con `android/app/src/main/assets/www/js/` y `npm run docs:check`. *No verificado:* ejecución en GitHub Actions ni pruebas en dispositivo Android físico / `.exe` compilado.


## 2026-12-22 — Sonora Chat estilo WhatsApp/Telegram, burbuja flotante e importador nativo Android (`CASO-006`)

**Contexto:** auditoría de Sala Sonora en móvil y PC con capturas reales del usuario.  
**Cambios:**
- Android ([MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt)): implementado `onShowFileChooser` con selección múltiple y ruta inicial hacia `WhatsApp Stickers` (`DocumentsContract.EXTRA_INITIAL_URI`), habilitando *Importar stickers* y respaldos `.json` en Android.
- Protocolo P2P ([js/sync.js](js/sync.js), [js/chat.js](js/chat.js)): reacciones rápidas (`toggleChatReaction`) e indicador «escribiendo…» (`sendTypingIndicator`).
- Interfaz ([index.html](index.html), [js/overlays.js](js/overlays.js), [css/components.css](css/components.css)): chat a pantalla completa en móvil con bandeja deslizante desde abajo sin cortar la barra de escribir, popover flotante + mini-ventana Messenger en PC, burbujas agrupadas con hora integrada, chips en 1 fila, botón bajar con no leídos, texto adaptado sin `Ctrl+V` en móvil y burbuja flotante no invasiva (imantada arrastrable en móvil y con vista previa en PC).
- Copia web de Android sincronizada `24/24`.
**Casos y errores:** [CASO-006](docs/casos/CASO-006-sonora-chat-whatsapp-y-burbuja.md), `ERR-018`.  
**Verificación:** `node --check` en los 3 módulos JS (0 errores), paridad `24/24` con Android y `npm run docs:check`. Compilación de APK `v1.0.13` y prueba física pendientes.

## 2026-12-22 — Pulido móvil (botón Play + efecto vidrio), selector multi-WhatsApp y notificaciones nativas de Sonora Chat en Android

**Contexto:** el dueño pidió auditar y mejorar el botón de Play en las tarjetas de móvil, dar acabado traslúcido a las barras y burbuja flotante en móvil, soportar WhatsApp normal + Business al importar stickers en Android y hacer que los mensajes de Sonora Chat lleguen como notificación nativa en Android.
**Cambios:**
- UI móvil (`css/components.css`, `css/player.css`, `css/layout.css`): botón `.card-play` compactado a `34×34 px` con acabado vidrio oscuro traslúcido en reposo y naranja sólido solo en la canción sonando (`.is-current`), más efecto vidrio traslúcido en `.player-bar`, `.bottom-nav` y `.sc-fab` en móvil.
- Notificaciones nativas Android (`MainActivity.kt`, `js/chat.js`, `js/overlays.js`, `js/app.js`): canal propio `sonora_chat` (`IMPORTANCE_HIGH`) con agrupación `MessagingStyle` (hasta 6 mensajes recientes), toque directo a `sonora://shortcut/chat`, limpieza automática al leer el chat y puente `SonoraAndroid` para evitar el estado «Bloqueadas» en Android WebView.
- Selector de stickers multi-WhatsApp (`MainActivity.kt`, `AndroidManifest.xml`): `<queries>` para `com.whatsapp` y `com.whatsapp.w4b`, abriendo en `Android/media` si ambos están instalados o directo en la carpeta correspondiente si solo existe uno.
- Assets sincronizados en `android/app/src/main/assets/www/`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `npm test` (19/19 en verde), `:app:syncWebAssets` + `:app:compileDebugKotlin` (`BUILD SUCCESSFUL`) y `npm run docs:check`.


## 2026-12-22 — Estabilidad de Sala Sonora (reconexión automática) y pulido táctil de Sonora Chat

**Contexto:** se reportaron desconexiones frecuentes con el anfitrión, envío automático del chip «¿Me escuchas?» al tocar la burbuja flotante en móvil, aspecto apagado de la burbuja, barra de reacciones apareciendo al pasar el cursor y bandeja de emojis tapando el chat en PC.
**Cambios:**
- Conexión P2P (`js/sync.js`): periodo de gracia de 9 s en el anfitrión ante cortes breves (`disconnected`), reconexión automática del invitado (hasta 3 intentos conservando el chat y el código, también al volver de segundo plano), protección contra eventos tardíos de conexiones viejas y servidores STUN adicionales (Google + Cloudflare).
- Sonora Chat (`index.html`, `sw.js`, `js/overlays.js`, `js/chat.js`, `js/icons.js`, `css/components.css`): apertura del chat desde la burbuja movida a `click` (con escudo anti-toque fantasma de 320 ms en chips rápidos), reacciones activadas solo al dejar pulsado el mensaje (~420 ms o clic derecho en PC) con apertura inteligente hacia abajo, rediseño Opción A del botón flotante `.sc-fab` (píldora vidrio «Chat» con ícono relleno `chatFilled` en PC, *squircle* `48×48` en móvil y estado coral con no leídos), bandeja de emojis/stickers opaca en flujo, envío inmediato al pulsar un emoji con renderizado grande estilo WhatsApp y vectores HD Twemoji (con respaldo nativo offline), color distinto y consistente por participante en chat y lista de equipos (`getChatUserColor`), modo `.is-chat-view` sin scroll externo en PC/ventana flotante/móvil y actualización de caché `sw.js` (`sonora-v1.0.13-r5`).
- Assets web sincronizados en `android/app/src/main/assets/www/`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check` en los 4 módulos JS, `npm test` (19/19 en verde) y `npm run docs:check`. Prueba en Android físico y compilación de nuevo APK pendientes.


## 2026-12-22 — Hotfix v1.0.15: audio Android anti-403, descargas persistentes al actualizar e importación de stickers WhatsApp

**Contexto:** en Android `v1.0.14` se reportó bloqueo de reproducción (`No se pudo reproducir esta canción`), pérdida de descargas offline al actualizar el APK y fallo al importar stickers `.webp` desde la carpeta de WhatsApp.
**Cambios:**
- Audio Android ([LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt)): bajada la concurrencia de bloques de `4` a `2` (`768 KB`), añadido respaldo automático a `?range=start-end` y refresco de URL de stream si `googlevideo.com` responde `HTTP 403`. Verificado con `SpeedBenchTest` (`2959 KB` en `1.36 s` -> `2164 KB/s`, 0 errores).
- Descargas persistentes ([js/offline.js](js/offline.js)): respaldo automático en `IndexedDB` (`sonora-offline-db-v1`) + `navigator.storage.persist()` para que las canciones descargadas se recuperen automáticamente si Android limpia la Cache API al instalar una actualización del APK.
- Stickers WhatsApp ([js/chat.js](js/chat.js), [js/overlays.js](js/overlays.js)): aceptación por extensión (`.webp`, `.png`, `.jpg`, `.gif`) cuando Android entrega `file.type` vacío, aumento del límite de `48` a `200` stickers y avisos claros al importar lotes grandes.
- Versión alineada a `1.0.15` (`package.json`, `js/config.js`, `server/app.py`, `android/app/build.gradle.kts`, `instalador-windows.iss`, `sw.js`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `SpeedBenchTest` (`BUILD SUCCESSFUL`, `2164 KB/s`), `npm test` (19/19 en verde) y `npm run docs:check`.


## 2026-12-22 — Soporte de sesión YouTube (`cookies.txt`) en Android (`v1.0.16`)

**Contexto:** YouTube devolvió bloqueo anti-bot (`LOGIN_REQUIRED: "Sign in to confirm that you're not a bot"`) en la IP del teléfono móvil; en PC ya estaba resuelto con `cookies.txt`, pero el motor de Android solo operaba en modo anónimo.
**Cambios:**
- Motor Android ([NewPipeDownloader.kt](android/app/src/main/java/app/sonora/android/NewPipeDownloader.kt), [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt), [SonoraExtractor.kt](android/app/src/main/java/app/sonora/android/SonoraExtractor.kt), [SonoraService.kt](android/app/src/main/java/app/sonora/android/SonoraService.kt)): soporte completo de `cookies.txt` en formato Netscape guardado de forma persistente en `filesDir/cookies.txt`, inyección automática del encabezado `Cookie` en peticiones a YouTube/googlevideo y endpoints `/api/cookies/status`, `/api/cookies/upload` y `/api/cookies/clear`.
- Interfaz ([js/overlays.js](js/overlays.js)): habilitada la sección **Ajustes → Sesión de YouTube · Cookies** también en Android (mostrando *Subir cookies.txt* y *Desconectar*, ocultando solo el selector de navegador de escritorio).
- Versión alineada a `1.0.16`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `npm test` (19/19 en verde), `npm run docs:check` y compilación release del APK `v1.0.16`.


## 2026-12-22 — Inicio de sesión en YouTube en 1 toque en Android + aviso accionable ante bloqueo anti-bot (`v1.0.17`)

**Contexto:** para que ningún usuario en móvil tenga que exportar `cookies.txt` a mano cuando YouTube bloquea una IP con `LOGIN_REQUIRED`, se pidió un inicio de sesión directo dentro de Sonora Android y un aviso claro con botón **Iniciar sesión** en lugar del error genérico.
**Cambios:**
- Android ([MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt), [NewPipeDownloader.kt](android/app/src/main/java/app/sonora/android/NewPipeDownloader.kt), [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt)): pantalla nativa `openYouTubeLogin()` con WebView autenticado, captura automática de cookies desde `CookieManager` guardadas localmente en formato Netscape (`filesDir/cookies.txt`) y señal `botBlock: true` en `/api/audio-info` cuando YouTube solicita confirmar cuenta.
- Interfaz y Audio ([index.html](index.html), [js/overlays.js](js/overlays.js), [js/audio.js](js/audio.js), [js/ui.js](js/ui.js), [css/components.css](css/components.css)): botón **Iniciar sesión en YouTube** en Ajustes (Android) y aviso accionable con botón **Iniciar sesión** cuando falla una canción por bloqueo anti-bot.
- Versión alineada a `1.0.17`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check`, `npm test` (19/19 en verde), `npm run docs:check` y compilación release de APK + instalador Windows `.exe`.


## 2026-12-22 — Rediseño de Ajustes en 4 pestañas y tarjetas agrupadas

**Contexto:** tras la auditoría `/auditar-sonora` de la pantalla de Ajustes, el dueño aprobó reorganizar los 7 bloques largos en una estructura limpia, escaneable y sin ruido visual.
**Cambios:**
- Interfaz ([index.html](index.html), [js/overlays.js](js/overlays.js), [css/components.css](css/components.css)): creadas **4 pestañas fijas** (*General*, *Sonido*, *YouTube*, *Datos*), cada sección convertida en tarjeta oscura con bordes redondeados (`16 px`), separación clara de la **Zona de peligro**, tarjeta de **Sesión de YouTube** calmada cuando ya está conectada (botón principal solo cuando está desconectada), **Ecualizador de 10 bandas** replegado automáticamente mientras está apagado y apertura directa en la pestaña *YouTube* cuando salta el aviso anti-bot.
- Assets sincronizados en `android/app/src/main/assets/www/` y `sw.js` actualizado (`sonora-v1.0.17-r2`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check`, `npm test` (19/19 en verde) y `npm run docs:check`. Prueba visual en PC/móvil pendiente.


## 2026-12-22 — Inicio de sesión en YouTube en 1 clic también en Windows `.exe` (`v1.0.18`)

**Contexto:** en Windows los navegadores basados en Chrome cifran sus cookies impidiendo lectura automática; se agregó el mismo inicio de sesión directo de 1 clic dentro de `Sonora.exe` (WebView2) y se empaquetó junto con el nuevo diseño de Ajustes en 4 pestañas.
**Cambios:**
- App Windows ([desktop.py](desktop.py)): puente nativo `_DesktopBridge.open_youtube_login()` que abre una ventana WebView2 de YouTube, captura automáticamente las cookies autenticadas (`get_cookies()`), las guarda en formato Netscape en `%LOCALAPPDATA%/Sonora/cookies.txt` y notifica a la interfaz (`sonora:cookies-changed`).
- Interfaz y Audio ([js/overlays.js](js/overlays.js), [js/audio.js](js/audio.js)): botón **Iniciar sesión en YouTube** habilitado tanto en Android como en Windows `.exe`, y aviso anti-bot conectado directamente al inicio de sesión nativo en ambas plataformas.
- Versión alineada a `1.0.18`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `python -m py_compile desktop.py`, `node --check`, `npm test` (19/19 en verde), `npm run docs:check` y compilación release de APK + instalador Windows `.exe`.


## 2026-12-22 — Pulido de marca lateral y aviso automático de actualizaciones al abrir/volver a Sonora

**Contexto:** el subtítulo `MÚSICA LIBRE · V1.0.17` se partía en 2 líneas en PC y las actualizaciones nuevas no aparecían automáticamente al abrir o volver a la app por el enfriamiento de 2 horas.
**Cambios:**
- Marca ([index.html](index.html), [css/layout.css](css/layout.css)): versión movida a una pastilla discreta junto a **Sonora** (`.brand-version`) y subtítulo limpio en 1 sola línea (`AUDIO HI-FI`).
- Auto-actualizador ([js/updater.js](js/updater.js)): consulta automática siempre al abrir la app (`onStartup: true`, 2 s), al volver a primer plano (`visibilitychange`, mínimo 5 min entre chequeos) y cada 15 min mientras esté abierta contra `latest.json` (CDN sin límite), además de resolver automáticamente la URL de `Sonora-Setup-X.Y.Z.exe` para Windows desde el manifiesto.
- Assets sincronizados en `android/app/src/main/assets/www/` y `sw.js` (`sonora-v1.0.18-r2`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check`, `npm test` (19/19 en verde) y `npm run docs:check`.


## 2026-12-22 — Pulido del botón Play en tarjetas de PC (vidrio oscuro + coral en pista activa)

**Contexto:** tras la auditoría `/auditar-sonora`, el botón `.card-play` de PC (`44×44 px` sólido) resultaba grande y plano sobre portadas compactas en comparación con el acabado traslúcido de móvil.
**Cambios:**
- Estilos ([css/components.css](css/components.css)): compactado `.card-play` en PC a `38×38 px` (ícono `16 px`) con acabado vidrio oscuro traslúcido en `hover` de tarjeta, acento coral con escala suave al pasar el cursor sobre el botón y degradado coral con halo sutil únicamente en la canción sonando (`.is-current`).
- Sincronizado en `android/app/src/main/assets/www/` y `sw.js` (`sonora-v1.0.19-r2`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `npm test` (19/19 en verde) y `npm run docs:check`.


## 2026-12-22 — Firma criptográfica `SAPISIDHASH` en Android para autenticar sesiones de YouTube (`v1.0.20`)

**Contexto:** aunque el inicio de sesión en Android guardaba correctamente las cookies, YouTube seguía devolviendo `LOGIN_REQUIRED` en `/youtubei/v1/player` porque InnerTube ignora el encabezado `Cookie` sin el token `Authorization: SAPISIDHASH` + `Origin`/`X-Origin`.
**Cambios:**
- Motor Android ([NewPipeDownloader.kt](android/app/src/main/java/app/sonora/android/NewPipeDownloader.kt)): generación automática de `Authorization: SAPISIDHASH / SAPISID1PHASH / SAPISID3PHASH` (SHA-1 con timestamp y origen) + `Origin`, `X-Origin` y `X-Goog-AuthUser: 0` en todas las llamadas a `youtube.com/youtubei/`.
- Empaquetado junto con el rediseño vidrio del botón Play en PC (`v1.0.20`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `SpeedBenchTest` (`BUILD SUCCESSFUL`), `npm test` (19/19 en verde) y `npm run docs:check`.


## 2026-12-22 — Cookies + `SAPISIDHASH` enviados también a `youtubei.googleapis.com` en Android (`v1.0.21`)

**Contexto:** el filtro de dominios de `NewPipeDownloader.kt` enviaba cookies y `SAPISIDHASH` solo a `youtube.com`/`google.com`, omitiendo `youtubei.googleapis.com` (host real del reproductor InnerTube en Android).
**Cambios:**
- Motor Android ([NewPipeDownloader.kt](android/app/src/main/java/app/sonora/android/NewPipeDownloader.kt), [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt), [SonoraExtractor.kt](android/app/src/main/java/app/sonora/android/SonoraExtractor.kt)): incluido `googleapis.com` en `getCookieHeaderForUrl` y `/youtubei/` en la inyección de `Authorization: SAPISIDHASH` + `Origin`/`X-Origin`/`X-Goog-AuthUser`.
- Versión alineada a `1.0.21`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `SpeedBenchTest` (`2959 KB` en `1346 ms` -> `2198 KB/s`, `BUILD SUCCESSFUL`), `npm test` (19/19 en verde) y `npm run docs:check`.

## 2026-12-22 — Reproducción autenticada en Android (VISIONOS 1.02) y versión dinámica en título de ventana PC (v1.0.22)

**Contexto:** tras iniciar sesión de YouTube en Android, YouTube devolvía `VISIONOS player response is not valid` (porque `youtubei.googleapis.com` rechazaba `SAPISIDHASH` con HTTP 400) y en Windows el título de la ventana seguía mostrando `Sonora v1.0.19` por tener la versión congelada en el ejecutable.
**Cambios:**
- `android/app/src/main/java/app/sonora/android/NewPipeDownloader.kt`: restringido el envío de `Cookie` y `SAPISIDHASH` solo a `youtube.com` / `youtu.be` / `google.com` (nunca a `youtubei.googleapis.com` ni `googlevideo.com`, eliminando los HTTP 400 y HTTP 403 en bloques de audio).
- `android/app/src/main/java/app/sonora/android/SonoraExtractor.kt`: reemplazada la ruta iOS no usada por `extractYouTubeViaAuthenticatedVisionOs` (`VISIONOS 1.02` sobre `www.youtube.com/youtubei/v1/player` con `VISITOR_DATA` de la sesión iniciada, `Cookie` y `SAPISIDHASH`), usada primero cuando hay sesión iniciada y con respaldo automático a NewPipe anónimo.
- `android/app/src/test/java/app/sonora/android/SpeedBenchTest.kt`: añadida prueba de descarga completa autenticada (`benchmarkAuthenticatedVisionOsDownload`, opcional si existe `server/cookies.txt` local).
- `desktop.py`: lectura en tiempo de ejecución de `APP_VERSION` desde `js/config.js` (con respaldo a `server.app`) y recompilación completa de `Sonora.exe` para que el título de la ventana coincida siempre con la versión instalada.
- Versión actualizada a `v1.0.22` en todos los módulos (`package.json`, `js/config.js`, `server/app.py`, `android/app/build.gradle.kts`, `sw.js`, `instalador-windows.iss`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `SpeedBenchTest` en verde tanto en modo autenticado (`2659 KB` en `213 ms` -> `12486 KB/s`) como en modo anónimo (`2959 KB` en `412 ms` -> `7182 KB/s`); `npm test` (19/19) y `npm run docs:check` en verde.

## 2026-12-22 — Flujo secuencial de audio (8 MB), cookies limpias de YouTube y sw.js_data en Android (v1.0.23)

**Contexto:** en Android las canciones arrancaban unos segundos y luego fallaban porque (1) los bloques paralelos de 768 KB disparaban `HTTP 403` en YouTube a partir del 2º/3º bloque y (2) al guardar la sesión desde WebView se mezclaban cookies de `accounts.google.com` encima de `youtube.com`.
**Cambios:**
- `android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt`: reemplazado `ParallelRangeInputStream` (768 KB × 2 hilos) por `SequentialRangeInputStream` (bloques secuenciales de hasta 8 MB transmitidos directamente byte a byte sin esperar a llenar RAM, 1 sola conexión para el 99% de canciones), más diagnóstico `lastStreamError` y `visitorSource` en `/api/health`.
- `android/app/src/main/java/app/sonora/android/MainActivity.kt`: eliminada la mezcla de `accounts.google.com` al leer cookies de YouTube y añadida sincronización silenciosa en `onCreate` para reparar cookies previas sin pedir nuevo inicio de sesión.
- `android/app/src/main/java/app/sonora/android/SonoraExtractor.kt`: lectura prioritaria de `VISITOR_DATA` desde `https://www.youtube.com/sw.js_data` (~3 KB, <100 ms) antes del respaldo de portada HTML.
- Versión actualizada a `v1.0.23` en todos los módulos.
**Casos y errores:** ninguno nuevo.
**Verificación:** `SpeedBenchTest` en verde tanto autenticado (`2659 KB` en `291 ms` -> `9139 KB/s`, `sw.js_data`) como anónimo (`2959 KB` en `154 ms` -> `19216 KB/s`), `npm test` (19/19) y `npm run docs:check` en verde.

## 2026-12-22 — DNS IPv4-first en Android para eliminar `first 403` en redes dual-stack (v1.0.24)

**Contexto:** en redes móviles/dual-stack (IPv4 + IPv6), algunas canciones menos populares (alojadas en nodos regionales IPv4 de `googlevideo.com`) fallaban con `first 403` porque YouTube firmaba la URL con la IPv6 de `youtube.com` y la descarga entraba por IPv4.
**Cambios:**
- `android/app/src/main/java/app/sonora/android/NewPipeDownloader.kt`: configurado resolver DNS `ipv4FirstDns` en `client` y `streamClient` (prefiere IPv4 cuando existe y hace respaldo automático a IPv6 en redes solo-IPv6) para garantizar la misma IP entre `youtube.com` y `googlevideo.com`.
- Versión actualizada a `v1.0.24` en todos los módulos.
**Casos y errores:** ninguno nuevo.
**Verificación:** `SpeedBenchTest` en verde (autenticado `9960 KB/s`, anónimo `1776 KB/s`), `npm test` (19/19) y `npm run docs:check` en verde.

## 2026-12-22 — Respaldo automático HLS AAC inmune a 403 en Android y test de 15 canciones aleatorias (`v1.0.25`)

**Contexto:** en el teléfono con `v1.0.24`, ciertas canciones (como `je988Jri_pU` *Liquid Bop* y `gJtC-LlXaNE` *Eugene*) seguían devolviendo `first 403` en los streams progresivos (`adaptiveFormats`) de `VISIONOS` porque YouTube aplica bloqueo GVS PoToken selectivo por cuenta/dispositivo. Además, el dueño propuso añadir un test automatizado que reproduzca 15 canciones aleatorias durante al menos 5 segundos reales cada una.
**Cambios:**
- `android/app/src/main/java/app/sonora/android/SonoraExtractor.kt`: unificado `User-Agent` de `VISIONOS` en `/sw.js_data` y descargas directas, y agregado `hlsManifestUrl` como candidato de respaldo automático (`isHlsManifest = true`, `audio/aac` 128 kbps) al final de los streams de `VISIONOS`.
- `android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt`: implementado `proxyHlsAudioStream` y `HlsAdtsAudioInputStream`, que ante un `403` en los formatos directos cambia automáticamente a la pista de audio HLS (`itag/234`, 128 kbps AAC) de YouTube —inmune al bloqueo PoToken 403—, elimina el encabezado `ID3` de cada segmento para entregar frames ADTS AAC puros (`FF F1`) en streaming continuo y reporta `recovered-hls` en `/api/health`.
- `android/app/src/test/java/app/sonora/android/SpeedBenchTest.kt`: añadidos `testHlsFallbackProducesValidAdtsAac` (verifica `audio/aac` y firma ADTS `FF F1` en `je988Jri_pU` y `gJtC-LlXaNE`) y `stressTest15RandomTracksPlayback` (busca y reproduce 15 canciones reales variadas descargando >128 KB / ~8 segundos de audio cada una).
- Versión sincronizada a `1.0.25` en `package.json`, `js/config.js`, `server/app.py`, `android/app/build.gradle.kts`, `sw.js`, `instalador-windows.iss` y `docs/ESTADO-ACTUAL.md`.
**Verificación:** `SpeedBenchTest` 4/4 en verde (`15/15` canciones aleatorias OK sin fallos, respaldo HLS verificado en `je988Jri_pU` y `gJtC-LlXaNE` con `magic=fff1`), `npm test` 19/19 en verde y `npm run docs:check` sin errores.

## 2026-12-22 — Corrección visual, scroll fluido y reordenamiento táctil en «Reproduciendo ahora» (móvil)

**Contexto:** en móvil, la pantalla «Reproduciendo ahora» se recortaba por el borde izquierdo con títulos largos, costaba hacer scroll en «A continuación» por un doble scroll anidado y porque deslizar en la carátula cerraba el reproductor aunque estuviera desplazado, y faltaba una experiencia táctil fluida para cambiar el orden de canciones sin interferir con el scroll.
**Cambios:**
- `css/player.css`: blindado el ancho de `.now-playing`, `.np-shell`, `.np-body`, `.np-left`, `.np-right`, `.np-actions` y `.np-upnext-meta` (`width: 100%; max-width: 100%; min-width: 0; overflow-x: hidden; flex-wrap: wrap`) para cero recortes laterales; unificado el scroll en móvil a un único contenedor (`.np-body`) eliminando el doble scroll anidado de `.np-upnext-list` y ocultando la barra gris gruesa en móvil.
- `css/components.css` y `js/overlays.js`: ampliado el agarre táctil dedicado (`=`) a `34px × 40px` (`touch-action: none` solo en el agarre para dejar el scroll 100% libre en el resto de la fila), añadido arrastre flotante en tiempo real con vibración háptica, indicador coral brillante, auto-scroll inteligente al acercarse a los bordes, corrección de índices en colas paginadas y micro-animación al soltar; corregido el swipe hacia abajo en la carátula para que solo cierre cuando `.np-body.scrollTop <= 2`.
**Verificación:** `npm test` (19/19 en verde) y `npm run docs:check` (0 errores). Pendiente prueba visual y táctil directa en el teléfono al compilar el próximo APK.

## 2026-12-22 — Auditoría y reparación completa de transferencia de algoritmo por QR (PC + Android)

**Contexto:** la auditoría del flujo «Compartir por QR» detectó 4 fallos: el QR en PC salía recortado por falta de `viewBox` en `segno`, en Android el cuadro QR salía vacío, escanear con la cámara del móvil abría Chrome sin actualizar `Sonora.apk`, y no se podía elegir reemplazar el algoritmo.
**Cambios:**
- `js/overlays.js` y `server/app.py`: ahora el QR de respaldo se renderiza con `renderQrSvg(data.url)` (completo, nítido y escalable en PC, Web y Android) y `segno` emite `omitsize=True` con `viewBox`.
- `index.html`, `css/components.css`, `js/api.js` y `js/overlays.js`: añadido botón y panel **«Recibir por QR / enlace»** en **Ajustes → Datos** con lector de cámara integrado (`BarcodeDetector`), pegado de enlace LAN (`parseBackupImportInput`), soporte de descarga entre dispositivos en la misma Wi-Fi (`fetchBackupShare`), aviso claro sobre Firewall de Windows y selector de modo (**Combinar con mi algoritmo** / **Reemplazar mi algoritmo**).
- `js/store.js`: `importBackupPayload(raw, { replaceTaste })` soporta reemplazo limpio del algoritmo conservando favoritos, listas e historial con rollback atómico.
- `scripts/test-core.mjs`: agregada prueba `24` que valida el parseo multi-dispositivo y los modos combinar/reemplazar algoritmo.
**Verificación:** `npm test` (20/20 en verde) y `npm run docs:check` (0 errores).

## 2026-12-22 — Auditoría profunda de sonido y mejoras de fidelidad en PC, Web y Android

**Contexto:** el dueño pidió auditar a fondo el sonido de las canciones y aplicar los 5 hallazgos principales (puntos 01–05) para conservar la pegada original de la música, igualar la calidad de Android a PC y eliminar reconexiones del ecualizador en vivo.
**Cambios:**
- Motor DSP web (`js/audio.js` + copia sincronizada en `android/app/src/main/assets/www/js/audio.js` y `sw.js`): retirado el compresor dinámico `levelerNode` (`-18 dB`) de la normalización estándar para conservar toda la dinámica original de las canciones (manteniendo la nivelación limpia por `loudnessDb` + el limitador de picos); evitada la reconexión de nodos (`rebuildDspRouting`) al mover bandas del ecualizador para cero chasquidos; ajustado el *headroom* automático a `65 %` cuando el limitador está activo (`100 %` si está apagado) para no desplomar el volumen al activar perfiles como *Graves +*; inicializado el grafo DSP desde `playDeck()` para que la primera pista precargada en pausa (ej. modo sin conexión) ya use EQ y limitador; restablecido `playbackRate = 1` en `loadIndex()` y `clearDeck()`.
- Extractor y servidor Android (`android/app/src/main/java/app/sonora/android/SonoraExtractor.kt` y `LocalSonoraServer.kt`): respetado `prefer=opus` (priorizando **Opus 48 kHz** igual que en PC con respaldo inmediato a `M4A/AAC`), extraídos y expuestos `codec` real (`OPUS`/`AAC`), frecuencia (`asr`) y sonoridad (`loudnessDb`) en `/api/audio-info` y cabeceras `X-Sonora-*` (habilitando también normalización limpia por canción en Android).
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check js/audio.js`, paridad de hashes en `android/app/src/main/assets/www/` (`js/audio.js` y `sw.js`), `npm test` y `npm run docs:check`. *No verificado:* compilación Gradle de Android en este equipo ni escucha física en teléfono/`.exe`.


## 2026-12-23 — Algoritmo v2 (Fases 1 y 2) e importador completo de Google Takeout

**Contexto:** acercar el motor de recomendaciones de Sonora al comportamiento en tiempo real de TikTok, YouTube e Instagram, y construir un perfil musical completo a partir del Takeout de YouTube y YouTube Music del dueño.
**Cambios:**
- `js/store.js`: limpieza inteligente de sellos discográficos y colaboradores (`extractArtistsFromTrack`), retención continua (`completionAvg`, `replays`, `affinity`), memoria de sesión en vivo de 45 min (`state.session`), grafo de co-escucha (`coPlays`), fatiga de impresiones (`impressions`) e intenciones de búsqueda (`searchIntents`), 100% compatible con respaldos anteriores.
- `js/recommender.js`: decaimiento exponencial continuo, puntuación multifactor con sesión viva + `coPlays` + `searchIntents` + fatiga de impresiones, exploración adaptativa por rama, Radio multi-semilla y `rerankQueueTail()` para re-ordenar la cola en vivo.
- `js/audio.js`, `js/views.js`, `js/app.js`: captura de `fast_skip` (`<5 s`), `skip`, `complete`, `replays` (retrocesos ≥12 s), transiciones `coPlays`, impresiones en «Para ti», clics de búsqueda y descargas offline; sincronizados a `android/app/src/main/assets/www/js/`.
- `tools/import_takeout.py`: soporte para Takeout en inglés y español, filtro automático de podcasts, cálculo de `completionAvg`, `coPlays` y `searchIntents`. Generados `sonora-algoritmo-musica.json` y `sonora-algoritmo-videos.json` en `c:\Users\luigg\Desktop\Takeout\`.
**Casos y errores:** [CASO-007](docs/casos/CASO-007-algoritmo-v2-tiktok-youtube.md).
**Verificación:** `npm test` (21/21 en verde) y `npm run docs:check` ejecutados al cierre. `.exe` y `.apk` no reconstruidos todavía.

## 2026-12-23 — Diálogo «Unificar o sobrescribir algoritmo» al importar respaldo JSON

**Contexto:** al importar un archivo `.json` desde **Ajustes → Datos → Importar respaldo**, Sonora combinaba ambos algoritmos sin preguntar, haciendo que pistas recientes del perfil anterior siguieran apareciendo primero.
**Cambios:**
- `index.html` y `js/overlays.js`: agregado diálogo `importModeDialog` con dos botones claros (*Unificar algoritmos* y *Sobrescribir algoritmo*) que aparece automáticamente cuando ya existe un algoritmo guardado.
- `js/store.js`: al elegir *Sobrescribir*, también reinicia `state.session` y reemplaza `state.history` con el historial del respaldo para que no se filtren semillas viejas.
- Sincronizado a `android/app/src/main/assets/www/`.
**Casos y errores:** relacionado con [CASO-007](docs/casos/CASO-007-algoritmo-v2-tiktok-youtube.md).
**Verificación:** `npm test` (21/21 en verde). `.exe` y `.apk` pendientes de recompilar para llevar el cambio a las apps empaquetadas.


## 2026-12-23 — Zona Video estilo YouTube (sin cuenta, ventana flotante y Ver juntos)

**Contexto:** el dueño aprobó [P-007](PENDIENTES.md) y el plan [2026-12-23-zona-video-sonora.md](docs/plans/2026-12-23-zona-video-sonora.md) para incorporar una **Zona Video** separada de Música en Web/PWA, Windows `.exe` y Android `.apk`.
**Cambios:**
- Motores PC y Android (`server/app.py`, `SonoraExtractor.kt`, `LocalSonoraServer.kt`): agregadas rutas exclusivas `/api/video/discover`, `/api/video/search`, `/api/video/related`, `/api/video/info` y `/api/video/stream` (`360p/720p` progresivo con `Range`/`206`, sin tocar `/api/stream` de música ni guardar videos en caché de disco).
- Interfaz Zona Video (`index.html`, `css/video.css`, `js/video-store.js`, `js/video-player.js`, `js/video-views.js`, `js/api.js`, `js/app.js`, `js/icons.js`, `sw.js`): selector superior `Música | Video`, categorías, tarjetas `16:9` paginadas, buscador con filtros de duración, reproductor estilo YouTube con «A continuación», calidad/velocidad en menús redondeados, doble toque `±10 s`, botón *Solo audio*, mini-reproductor flotante y **Mi Video** 100% local en prefijo independiente (`sonora:video:v1:`).
- Ventana flotante y pantalla completa: *Picture-in-Picture* en Web/PWA, modo **Fijar encima (Mini-ventana)** en `desktop.py` (Windows `.exe`), y pantalla completa horizontal + *Picture-in-Picture* nativo en `AndroidManifest.xml` y `MainActivity.kt`.
- Ver juntos (`js/sync.js`): sincronización de video en Sala Sonora (hasta 4 dispositivos) con calidad independiente por invitado, botón *Resincronizar*, respeto a Modo DJ y acceso directo a Sonora Chat.
- Paridad Android: copia web sincronizada en `android/app/src/main/assets/www/`.
**Casos y errores:** P-007.
**Verificación:** `python -m py_compile server/app.py desktop.py` (`OK`), `npm test` (`21/21` pruebas en verde) y `npm run docs:check` (0 errores). Compilación final del `.exe`/`.apk` y prueba visual/física en Windows y Android pendientes (`no verificado`).

## 2026-12-23 — Principal 100% adaptado al Algoritmo v2 + descarga masiva/por selección en Favoritos

**Contexto:** tras auditar Principal (`/auditar-sonora`), se corrigieron los bloques que aún mostraban tendencias genéricas o portadas repetidas, y se añadió descarga masiva y por selección en Favoritos.
**Cambios:**
- `js/recommender.js`: añadidos `buildDiverseListenAgain()` (máx. 2 temas por artista), `buildPersonalizedClusters()` (tarjetas de Mixes con mosaico 2×2 desde `coPlays` y franja horaria), `buildSessionVibeShelf()` («Tu vibra de ahora / Porque escuchaste…») y `buildPersonalizedMixShelf()`.
- `index.html`, `js/views.js`, `js/ui.js`, `js/app.js`, `css/components.css`:
  - Principal: nombres de artistas limpios (sin `- Topic` / `VEVO` / sellos), botón **«Otra mezcla»**, botón rápido **«No me interesa»** al pasar el cursor, etiqueta **«Nuevo para ti»** en exploración, estantería viva «Tu vibra de ahora», tarjetas de Mixes personalizados reales y sección separada «Tendencias en tu región» con carga diferida (`1.2 s`) cuando ya existe perfil.
  - Favoritos: botones **«Descargar todos (N)»** y **«Seleccionar»** con barra de selección (Esta página / Pendientes / Limpiar / Descargar seleccionadas) y filas con casilla redondeada.
- Sincronizado a `android/app/src/main/assets/www/`.
**Casos y errores:** relacionado con [CASO-007](docs/casos/CASO-007-algoritmo-v2-tiktok-youtube.md).
**Verificación:** `npm test` (22/22 en verde) y `npm run docs:check`. Pendiente compilar release nuevo (`.exe` / `.apk`).


## 2026-12-23 — Pulido de sugerencias de búsqueda (arreglos rápidos 01–05)

**Contexto:** tras auditar el menú desplegable de sugerencias en **Buscar** (`/auditar-sonora`), se corrigió el bloqueo de 2 sugerencias tras fallos breves de red, la colisión visual con el *Resultado principal* detrás del menú, el recorte con scroll en PC/móvil, el tamaño táctil de los botones y el resaltado con tildes.
**Cambios:**
- Caché limpia de sugerencias (`01`): `js/api.js`, `server/app.py` y `android/app/src/main/java/app/sonora/android/YouTubeMusicSearch.kt` dejan de guardar listas vacías (`[]`) en caché; sin internet, `js/views.js` amplía las coincidencias de tu biblioteca de `2` a `6`.
- Sin choque visual ni búsquedas duplicadas (`02`): `js/views.js` evita lanzar la búsqueda automática de fondo mientras el menú de sugerencias está abierto o cargando, y `css/components.css` refuerza la opacidad y sombra del desplegable.
- Mejor proporción y teclado móvil (`03`): tope equilibrado de `6` sugerencias de texto + hasta `2` de tu biblioteca con separador **«En tu biblioteca»**, `max-height: min(460px, 60vh)` en PC y `min(380px, 48dvh)` en móvil.
- Ergonomía e iconos uniformes (`04`): añadido icono vectorial `arrowUpLeft` en `js/icons.js` (reemplazando `↖`), botón rápido `×` para quitar recientes desde el desplegable y área táctil `44×44 px` en móvil/táctil.
- Resaltado sin tildes y teclado (`05`): `highlightMatch` en `js/views.js` ignora tildes/diacríticos y la navegación con `↑`/`↓` mantiene siempre visible la fila activa (`scrollIntoView`).
- Paridad Android: sincronizados `js/api.js`, `js/icons.js`, `js/views.js` y `css/components.css` en `android/app/src/main/assets/www/`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check` en `js/api.js`, `js/icons.js` y `js/views.js`, `python -m py_compile server/app.py`, `npm test`, paridad de hash en `android/app/src/main/assets/www/` y `npm run docs:check`. *No verificado:* compilación Gradle de Kotlin, ejecutable `.exe` y prueba física en teléfono Android.


## 2026-12-23 — Mejoras estilo YouTube y descargas offline en Zona Video

**Contexto:** tras auditar la Zona Video contra YouTube (`/auditar-pestana`), el dueño aprobó los puntos 1–5 más una **Biblioteca de descargas offline de video**.
**Cambios:**
- Buscador inteligente fijo en la cabecera de la Zona Video (`index.html`, `css/video.css`, `js/video-views.js`) con autocompletado en vivo (`/api/suggest`) y búsquedas recientes en menú desplegable redondeado.
- Barra lateral estilo YouTube (`Inicio`, bloque `Tú` con *Historial*, *Ver más tarde*, *Descargas offline* y *Listas de video*, más lista viva de *Canales seguidos* locales).
- Tarjetas `16:9` más amplias en escritorio (3 columnas), fecha legible junto a vistas, menú contextual redondeado `⋮` y reproductor limpio (`controlsList="nodownload"` + botón de calidad flotante redondeado arriba a la derecha).
- Feed inteligente local en el Inicio (*Todo* mezcla canales seguidos e historial de video con tendencias, más chips dinámicos de tus canales) sin cuenta ni mezcla con tu música.
- Descargas offline de video (`js/video-offline.js`, `js/video-store.js`, `js/video-player.js`, `sw.js`): caché propia `sonora-offline-video-v1` protegida ante actualizaciones, botón **Descargar** con progreso en `%`, reproducción 100% sin internet y pestaña **Descargas offline** en **Biblioteca de Video** con tamaño total ocupado.
- Paridad Android: copia web sincronizada en `android/app/src/main/assets/www/`.
**Casos y errores:** P-007.
**Verificación:** `npm test` (`22/22` en verde) y `npm run docs:check`. Prueba en vivo en navegador, `.exe` y teléfono Android pendientes (`no verificado`).

## 2026-12-23 — Ocultar barra superior de Zona Video cuando estás en Música

**Contexto:** al navegar en **Música → Buscar** (y demás pestañas de Música) se colaba debajo la barra superior `Buscar videos, podcasts, canales…` de **Zona Video**, mostrando dos barras de búsqueda a la vez.
**Cambios:**
- `css/video.css`: agregado `#videoZoneRoot` y `.v-topbar` a la regla `body:not([data-zone="video"])` para que todo el contenedor de Zona Video permanezca oculto mientras estás en Música.
- Sincronizado `css/video.css` en `android/app/src/main/assets/www/css/video.css`.
**Casos y errores:** relacionado con P-007.
**Verificación:** paridad de hash en `android/app/src/main/assets/www/css/video.css` y `npm run docs:check`.


## 2026-12-23 — Reproductor Sonora Pro (1080p/2K/4K, controles YouTube, menús redondeados y fix doble ×)

**Contexto:** el dueño pidió subir la calidad máxima por encima de `720p`, usar un reproductor propio estilo YouTube, reemplazar los desplegables cuadrados por menús redondeados con opción **Recomendada**, y corregir la doble `×` en el buscador.
**Cambios:**
- Motores PC y Android (`server/app.py`, `SonoraExtractor.kt`, `LocalSonoraServer.kt`): `/api/video/info` y `/api/video/stream` ahora exponen flujos `2160p 4K`, `1440p 2K`, `1080p Full HD`, `720p HD`, `480p` y `360p` (con bandera `videoOnly`) y selección `recommended` (elige `1080p` por defecto si existe, sino `720p`). Descargas offline siguen usando flujo integrado (`muxed`) en 1 archivo.
- Motor dual HD/4K (`js/video-player.js`): reproduce imagen `1080p/2K/4K` sincronizada con el audio en máxima calidad (`<audio id="sonoraVideoAudioEl">`) con corrección automática de desfase (`<140 ms`), volumen/silencio unificados y soporte completo de `seek`, velocidad y `Ver juntos`.
- Controles propios estilo YouTube (`index.html`, `css/video.css`, `js/video-views.js`): barra inferior interactiva con auto-ocultado, `-10s/+10s`, volumen, **Modo teatro**, **Ventana flotante**, **Pantalla completa**, atajos (`Espacio/K`, `J/L`, `M`, `F`, `T`) y **engranaje `⚙️` 100% redondeado** con **Calidad (Recomendada + resoluciones reales)** y **Velocidad** (eliminados los `<select>` cuadrados).
- Fix buscador (`css/video.css`): ocultado `::-webkit-search-cancel-button` nativo para eliminar la doble `×`.
- Paridad Android: copia web sincronizada en `android/app/src/main/assets/www/` y `sw.js` actualizado a `r5`.
**Casos y errores:** P-007.
**Verificación:** `python -m py_compile server/app.py desktop.py`, `npm test` (`22/22` en verde) y `npm run docs:check`. Prueba visual/física en Windows `.exe` y Android `.apk` pendiente (`no verificado`).


## 2026-12-23 — Auditoría de audio, velocidad y transiciones en Zona Video

**Contexto:** el dueño reportó lentitud al cargar videos, audio lento/distorsionado y transición brusca entre videos (`/auditar-sonora`).
**Cambios:**
- Audio maestro limpio (`js/video-player.js`): `audioEl` pasa a ser el reloj maestro en modo `1080p/2K/4K/8K` (nunca se corta ni salta el audio; la imagen se ajusta suavemente por velocidad ±3% o alineación si el desfase supera `450 ms`), `preservesPitch = true`, arranque sincronizado al estar listas ambas pistas (`canplay`), y reinicio automático de velocidad a `1x Normal` al cambiar de video.
- Carga ~2× más rápida (`server/app.py`, `SonoraExtractor.kt`, `js/video-player.js`): al resolver un video se pre-puebla en el mismo viaje la caché de audio (`/api/stream`), eliminando la segunda extracción de 3–4 s en `1080p/4K/8K`, y se precarga en segundo plano el primer video de *A continuación*.
- Transición suave entre videos (`index.html`, `css/video.css`, `js/video-views.js`): miniatura de fondo mientras carga, fundido suave de `0.28 s` al aparecer el primer cuadro (`video:frameready`) y desplazamiento suave hacia arriba al elegir un relacionado.
- Paridad Android: copia web sincronizada en `android/app/src/main/assets/www/` y `sw.js` actualizado a `r10`.
**Casos y errores:** P-007.
**Verificación:** `python -m py_compile server/app.py desktop.py`, `npm test` (`22/22` en verde) y `npm run docs:check`. Prueba física en navegador, `.exe` y Android pendiente (`no verificado`).


## 2026-12-23 — Algoritmo Video v2, Suscripciones cronológicas y Campana 🔔 de notificaciones

**Contexto:** el dueño aprobó mejorar el algoritmo de Video, añadir feed real de videos nuevos de canales seguidos y notificaciones de estrenos sin cuenta de Google.
**Cambios:**
- Feed rápido de canales (`/api/video/channel-feed`) en PC (`server/app.py`) y Android (`SonoraExtractor.kt`, `LocalSonoraServer.kt`) usando el feed XML oficial de YouTube (`<0.5 s`, sin bloqueos anti-bot) con resolución automática de `channelId` (`UC...`).
- Algoritmo Video v2 (`js/video-store.js`, `js/video-player.js`, `js/video-views.js`): aprende de cuánto ves (>40% suma, <15s resta, *Seguir / Ver más tarde / Descargar* suman impulso fuerte), oculta videos terminados, limita a máx. 2 videos por canal en portada y equilibra `45%` Suscripciones + `35%` Gustos + `20%` Descubrimiento en `sonora:video:v1:taste`.
- Suscripciones y Campana `🔔` (`index.html`, `css/video.css`, `js/video-views.js`): nueva vista **Suscripciones** ordenada cronológicamente, puntito de video nuevo junto a cada canal seguido en la barra izquierda, clic en canal abre sus últimos videos reales, **Campana `🔔`** con menú desplegable redondeado, revisión silenciosa cada 30 min y avisos nativos en Windows/Android (con interruptor).
- Paridad Android: copia web sincronizada en `android/app/src/main/assets/www/` y `sw.js` actualizado a `r18`.
**Casos y errores:** P-007.
**Verificación:** `python -m py_compile server/app.py desktop.py`, `npm test` (`22/22` en verde) y `npm run docs:check`. Prueba en vivo tras reiniciar `iniciar-sonora.bat` y compilación `.exe`/`.apk` pendientes (`no verificado`).


## 2026-12-23 — Página de Canal estilo YouTube y arranque de video ultrarrápido

**Contexto:** el dueño pidió construir la **Página de Canal** (banner, foto real, suscriptores, campanita individual y pestañas) y corregir la demora al abrir videos.
**Cambios:**
- Arranque de video 2–3× más rápido (`server/app.py`, `js/video-player.js`, `js/video-views.js`): primer tramo Range reducido a `512 KB` (`VIDEO_FIRST_CHUNK`) para primer cuadro instantáneo (manteniendo `4 MB` con precarga paralela en el resto), comentarios aplazados hasta `video:frameready` (dejan de competir con el arranque del video), relacionados aplazados `900 ms` y *hover-prefetch* de `240 ms` en tarjetas de escritorio.
- Página de Canal (`/api/video/channel` en `server/app.py`, `SonoraExtractor.kt`, `LocalSonoraServer.kt` y vista `#view-video-channel` en `index.html`, `css/video.css`, `js/video-views.js`, `js/video-store.js`): cabecera con banner panorámico, avatar circular real (también mostrado en la barra lateral **Tus suscripciones**), suscriptores, botón **Suscribirse / Suscrito**, **campanita individual por canal (`🔔`)**, pestañas **Videos** (*Más recientes* / *Populares* con paginación) e **Información**.
- Paridad Android: copia web sincronizada en `android/app/src/main/assets/www/` y `sw.js` actualizado a `r19`.
**Casos y errores:** P-007.
**Verificación:** `python -m py_compile server/app.py desktop.py`, `npm test` (`22/22` en verde) y `npm run docs:check`. Prueba en vivo tras reiniciar `iniciar-sonora.bat` y compilación `.exe`/`.apk` pendientes (`no verificado`).


## 2026-12-23 — Suscripciones unificadas, arnés automático de video, Takeout Música+Video y versión `v1.0.33`

**Contexto:** el dueño pidió unificar Suscripciones, resolver el arranque del reproductor con guardarraíles automáticos, mostrar la fecha de publicación en todas las tarjetas de video, extraer su algoritmo completo (Música + Video) desde Google Takeout y compilar la nueva versión `v1.0.33` para Windows (`.exe`) y Android (`.apk`).
**Cambios:**
- Suscripciones unificadas (`index.html`, `css/video.css`, `js/video-views.js`, `js/video-store.js`): tira horizontal de canales con avatar real, buscador interno de canales seguidos, modo *Gestionar* con campanita individual y feed cronológico de videos nuevos.
- Arranque inmediato y arnés de guardarraíles (`js/video-player.js`, `scripts/test-video.mjs`, `package.json`): corregido el bloqueo `preload="metadata"` + `canplay` y referencias sueltas en `playActiveMedia()`, añadiendo suite automática de 6 pruebas de video (`V01–V06`) integrada en `npm test` (aislamiento Música/Video, algoritmo v2, campanitas, simulación real de reproducción/calidad, UI y paridad byte a byte con Android).
- Fechas de publicación en español (`server/app.py`, `js/video-views.js`, `SonoraExtractor.kt`): búsqueda directa `youtubei` en español (`~1,3 s`) con texto relativo real (`hace X horas/días`) y canal `UC...`, respaldada por el feed XML del canal.
- Respaldo y Google Takeout unificado Música + Video (`tools/import_takeout.py`, `js/video-store.js`, `js/overlays.js`): ahora exportar e importar respaldos incluye también la Zona Video (suscripciones, historial, gustos y listas de video). Generado el archivo personal del dueño fuera del repo (`sonora-algoritmo-completo.json` a partir de 71.820 entradas).
- Lanzamiento `v1.0.33`: versión alineada con `tools/bump_version.py 1.0.33` y `instalador-windows.iss`, compilados `dist/Sonora-Setup-1.0.33.exe` (Inno Setup + PyInstaller) y `dist/Sonora-v1.0.33.apk` (Gradle `assembleRelease`), y ejecutado `python tools/clean_old_releases.py` (conservando máximo 2 versiones en `dist/`).
**Casos y errores:** P-007 (cerrado).
**Verificación:** `python tools/bump_version.py --check`, `npm test` (`28/28`: 22 core + 6 arnés de video), compilación completa de `Sonora-Setup-1.0.33.exe` y `Sonora-v1.0.33.apk`, `python tools/clean_old_releases.py` y `npm run docs:check`. *No verificado:* instalación manual del `.exe` y prueba física del `.apk` en el teléfono del dueño.


## 2026-12-23 — Corrección de suscripciones Takeout + portada personalizada de Video y lanzamiento `v1.0.34`

**Contexto:** el dueño importó su algoritmo unificado y notó que no aparecían sus suscripciones ni su portada personalizada en Zona Video.
**Cambios:**
- Extractor Takeout (`tools/import_takeout.py`): corregida la lectura del nombre del canal (`name` en lugar de `title`), ordenamiento por afinidad real de visualización (los canales más vistos primero) y extracción de hasta 600 suscripciones + 80 temas reales desde el historial de videos y búsquedas de YouTube.
- Importación y portada de Video (`js/video-store.js`, `js/video-views.js`, `sw.js`): subido el tope de suscripciones de 100 a 600, recarga automática e inmediata de Inicio y Suscripciones al importar respaldo (`video:backupimported`) y refuerzo del algoritmo de portada (toma los 6 canales más vistos + 3 temas fuertes).
- Lanzamiento `v1.0.34`: versión alineada con `tools/bump_version.py 1.0.34`, compilados `dist/Sonora-Setup-1.0.34.exe` y `dist/Sonora-v1.0.34.apk`, publicado Release en GitHub con `latest.json` y ejecutada limpieza de releases antiguos (`clean_old_releases.py --github`, máx. 2 versiones).
**Casos y errores:** P-007.
**Verificación:** `python tools/bump_version.py --check`, `npm test` (`28/28`), compilación `.exe` y `.apk`, `npm run docs:check` y publicación verificada en GitHub Releases (`v1.0.34` Latest). *No verificado:* instalación física final en dispositivos del dueño.


## 2026-12-25 — Fixeo general de reproducción continua, anti-reposo y arreglo de instalación APK (`v1.1.0`)

**Contexto:** el dueño reportó que a veces al terminar una canción Sonora se quedaba cargando sin arrancar ninguna pista, que la música se pausaba sola con el tiempo como si entrara en reposo y mostró captura en Android del error *«No se instaló la app porque parece que el paquete no es válido»* al intentar actualizar desde Ajustes.
**Cambios:**
- Motor de audio ([js/audio.js](js/audio.js)): precarga diferida del deck `standby` solo en los últimos ~25 s con validación de frescura (`<= 2 min`) y recarga limpia si `play()` falla; vigilante anti-atasco de 12 s para `waiting`/`stalled` (reintenta en el mismo segundo y luego salta); recorte automático de cola al llegar a 200 pistas en Radio Infinita con extensión anticipada y límite de 8 s; auto-despertar de `AudioContext` en `statechange` y `visibilitychange`; y notificación de actividad al puente de escritorio.
- Servidor local PC ([server/app.py](server/app.py)): recuperación automática en bloques intermedios de `_proxy_direct_chunked` (renovación de URL ante `401/403/404/410` y reintento desde el byte exacto).
- Android anti-reposo e instalador ([SonoraService.kt](android/app/src/main/java/app/sonora/android/SonoraService.kt), [MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt), [AndroidManifest.xml](android/app/src/main/AndroidManifest.xml)): `PARTIAL_WAKE_LOCK` + `WifiLock` activos al reproducir con margen de gracia de 8 s en transiciones, permiso `ACCESS_WIFI_STATE`, acceso `openBatteryOptimizationSettings()` y validación previa del APK descargado (tamaño completo, cabecera ZIP, `packageName` y `versionCode >= instalado`).
- Windows anti-reposo ([desktop.py](desktop.py)): banderas anti-congelación de Edge WebView2 (`--disable-background-timer-throttling`, `--disable-renderer-backgrounding`, `--disable-backgrounding-occluded-windows`) y `SetThreadExecutionState` mientras suena música.
- Versionado y CI ([tools/bump_version.py](tools/bump_version.py), [.github/workflows/release.yml](.github/workflows/release.yml)): subida a `v1.1.0` con `versionCode = 10100` (fórmula creciente por semver) y validación en CI de que la etiqueta coincida con `package.json` antes de compilar el APK.
**Casos y errores:** [CASO-008](docs/casos/CASO-008-reproduccion-continua-anti-reposo-y-apk.md), `ERR-019`, `ERR-020`, `ERR-021`.
**Verificación:** `python3 tools/bump_version.py --check`, `python3 -m py_compile server/app.py desktop.py`, `npm test` y `npm run docs:check`. *No verificado:* prueba física en teléfono Android con pantalla apagada 20–30 min e instalación física de `v1.1.0` (pendiente compilar/publicar).

## 2026-12-25 — Caja Negra de reproducción, títulos legibles en móvil y lanzamiento `v1.1.1`

**Contexto:** el dueño pidió añadir una «Caja Negra» ligera en el dispositivo para auditar horas reales de reproducción en Android, Windows y Web, y corregir en móvil los títulos cortados a 1 línea y el asome de botones `♡ ⋮` a la izquierda en *Canciones del momento para ti*.
**Cambios:**
- Motor de audio ([js/audio.js](js/audio.js)): búfer circular local (`sonora:v1:playback_log`, máx. 200 eventos) que anota cargas, transiciones, pausas manuales vs inesperadas, esperas/cortes (`waiting`/`stalled`), rescates del vigilante de 12 s, suspensiones de `AudioContext` y cambios de visibilidad (`getPlaybackDiagnosticsReport`, `clearPlaybackDiagnostics`).
- Ajustes ([index.html](index.html), [js/overlays.js](js/overlays.js)): nueva tarjeta **Caja Negra de reproducción** en **Ajustes → Sonido** con contador de eventos/alertas y botones **Copiar reporte**, **Descargar .txt**, **Limpiar** y acceso rápido a **Batería sin restricciones** en Android.
- UI móvil ([css/components.css](css/components.css), [css/player.css](css/player.css)): títulos en **2 líneas completas** en `.ytm-pick-title` y mini-reproductor `.pb-title`, y columnas al `100%` con `scroll-snap-stop: always` en `.ytm-shelf` móvil para evitar el asome de botones vecinos a la izquierda.
- Versión `v1.1.1` (`versionCode = 10101`): alineada con `tools/bump_version.py 1.1.1` y publicada en GitHub Releases.
**Casos y errores:** [CASO-008](docs/casos/CASO-008-reproduccion-continua-anti-reposo-y-apk.md).
**Verificación:** `python3 tools/bump_version.py --check`, `node --check js/audio.js js/overlays.js`, `npm test` (`28/28`) y `npm run docs:check`.

## 2026-12-25 — Página de Artista en Música, cola de álbum completo, fin del destello verde, portadas y `v1.1.2`

**Contexto:** el dueño reportó el destello verde inicial y portadas en blanco, pidió actualizar el plan `P-006` (demo de 3 días, mensualidades `+30 días` y Video apagado de fábrica), y pidió crear la **Página de Artista en Música** con discografía (canciones populares, álbumes y sencillos) y que al reproducir un álbum toda la cola sea el álbum completo en orden.
**Cambios:**
- [index.html](index.html): cambiado el atributo inicial `data-accent="lime"` a `data-accent="coral"` y añadido un script mínimo síncrono en `<head>` antes de cargar los estilos para aplicar de inmediato el color guardado en `sonora:v1:settings` desde el primer fotograma.
- Portadas ([js/ui.js](js/ui.js), [js/api.js](js/api.js), [js/views.js](js/views.js), [js/overlays.js](js/overlays.js), [js/app.js](js/app.js)): añadido `resolveArtworkUrl()` para reconstruir automáticamente miniaturas `hqdefault.jpg` cuando una pista de YouTube viene sin `artwork`, agregado `data-offline-art-uid` en `ytmPickRow` y `setArtwork`, y añadido un oyente global de respaldo (`bindGlobalArtworkFallback`) que ante cualquier `<img>` fallida prueba en cadena `hqdefault.jpg → mqdefault.jpg → default.jpg`.
- Página de Artista y cola de álbum completo ([server/app.py](server/app.py), [YouTubeMusicSearch.kt](android/app/src/main/java/app/sonora/android/YouTubeMusicSearch.kt), [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt), [js/api.js](js/api.js), [js/views.js](js/views.js), [js/app.js](js/app.js), [js/overlays.js](js/overlays.js), [css/components.css](css/components.css)): nuevo endpoint `/api/artist` en PC y Android con caché de 30 min, vista completa de Artista (canciones populares, álbumes, sencillos/EP, Reproducir todo, Aleatorio, Radio y respaldo offline), botón **Ir al artista** en el menú `⋮` de cualquier canción y enlace clickable desde álbumes, y garantía de que tocar cualquier canción dentro de un álbum carga el **álbum completo en orden** como cola de reproducción.
- Plan [P-006](docs/plans/2026-12-22-estacion-control-sonora.md) y [PENDIENTES.md](PENDIENTES.md): actualizados con prueba gratis de 3 días, mensualidades (`+30 días`) y Zona Video desactivada de fábrica.
- Versión `v1.1.2` (`versionCode = 10102`): alineada con `tools/bump_version.py 1.1.2` y publicada en GitHub Releases.
**Casos y errores:** ninguno nuevo.
**Verificación:** `python3 tools/bump_version.py --check`, `python3 -m py_compile server/app.py`, `node --check`, `npm test` (`28/28`) y `npm run docs:check`.

## 2026-12-25 — Descubrir más adaptado al algoritmo, «Este artista» estricto, P-008 y P-009

**Contexto:** el dueño pidió que **Descubrir** se adapte mucho más al algoritmo personal, que **Este artista** muestre únicamente canciones reales de ese artista (sin covers, tutoriales ni terceros), y ejecutar de una vez `P-008` (descarga de álbum/lista completa + Descargas inteligentes en Wi-Fi) y `P-009` (archivos locales MP3/FLAC + compartir listas por código corto cifrado).
**Cambios:**
- Filtro estricto «Este artista» y anti-ruido ([js/store.js](js/store.js), [js/audio.js](js/audio.js), [server/app.py](server/app.py), [YouTubeMusicSearch.kt](android/app/src/main/java/app/sonora/android/YouTubeMusicSearch.kt)): añadidos `isNonMusicNoiseTitle` y `matchesArtistStrict` (sin acentos, ignora `- Topic`/`VEVO`, rechaza tutoriales `how to play`, covers amateur, reacciones, tributos y karaoke) aplicados en `tuneQueue("artist")`, `buildOfflineMix("artist")` y en `/api/artist` tanto en PC como en Android.
- «Descubrir» adaptado al algoritmo ([js/recommender.js](js/recommender.js), [js/audio.js](js/audio.js), [js/views.js](js/views.js)): penalización fuerte (`-28`) a ruido no musical en `scoreCandidate`, nuevo `getDiscoverRecommendations` para `tuneQueue("discover")` (usa co-escucha, búsquedas recientes y artistas afines en vez de tendencias genéricas) y `rankDiscoverShelf` para adaptar las estanterías de exploración en Principal.
- `P-008` ([js/views.js](js/views.js), [js/offline.js](js/offline.js), [index.html](index.html), [js/overlays.js](js/overlays.js), [js/app.js](js/app.js)): botón **Descargar álbum / Descargar lista** en 1 toque en álbumes y playlists personales, y tarjeta **Descargas inteligentes** en **Ajustes → Datos y privacidad** (solo Wi-Fi, límite configurable 10/20/35/50 con dropdown redondeado y ejecución diferida 18 s tras el arranque).
- `P-009` ([js/offline.js](js/offline.js), [js/audio.js](js/audio.js), [js/store.js](js/store.js), [js/ui.js](js/ui.js), [js/views.js](js/views.js), [js/overlays.js](js/overlays.js), [index.html](index.html)): importación de archivos locales **MP3, FLAC, M4A, OGG/OPUS, WAV y AAC** desde **Biblioteca → Descargas** (reproducibles con ecualizador de 10 bandas y añadibles a playlists), y botones **Compartir** / **Importar código** en Mis listas usando el cifrado E2E de `js/transfer.js`.
- [PENDIENTES.md](PENDIENTES.md): `P-008` y `P-009` marcados como `Hecho (2026-12-25)` y movidos a **Hechos**.
**Casos y errores:** ninguno nuevo.
**Verificación:** `python3 -m py_compile server/app.py`, `node --check`, `npm test` (`28/28`) y `npm run docs:check` con `android/app/src/main/assets/www/` sincronizado. *No verificado:* compilación de APK en GitHub Actions ni prueba física en Android/Windows todavía.

## 2026-12-25 — Mejora integral de UX en Modo Música (puntos 1 al 8 de `/auditar-sonora`)

**Contexto:** tras auditar el Modo Música con `/auditar-sonora`, el dueño aprobó implementar los 8 puntos propuestos para pulir la experiencia diaria de uso en Web, Windows y Android.
**Cambios:**
- Modales propios redondeados ([index.html](index.html), [js/ui.js](js/ui.js), [js/views.js](js/views.js), [js/overlays.js](js/overlays.js), [js/app.js](js/app.js), [js/video-views.js](js/video-views.js), [css/components.css](css/components.css)): nuevo `#sonoraPromptDialog` (`sonoraConfirm` / `sonoraPrompt`) reemplazando todos los `window.confirm` y `window.prompt` nativos.
- Pantalla Completa más limpia y rápida ([index.html](index.html), [js/overlays.js](js/overlays.js), [css/player.css](css/player.css)): `#npArtist` ahora es botón directo en 1 toque hacia la Página del Artista; fila `.np-actions` despejada con 4 esenciales + chip **EQ rápido** (10 presets en 1 toque sin salir de la canción) + menú redondeado `⋮ Más` (*Ir al artista, Radio, Temporizador, Escuchar juntos, Abrir en la fuente*).
- Cola mejorada ([index.html](index.html), [js/audio.js](js/audio.js), [js/overlays.js](js/overlays.js)): nuevo botón **Limpiar** (`clearUpcomingQueue`) para vaciar temas siguientes sin detener la canción actual y cálculo de duración restante en `#queueCount`.
- Edición real de playlists ([js/store.js](js/store.js), [js/ui.js](js/ui.js), [js/views.js](js/views.js), [css/components.css](css/components.css)): añadidos `renamePlaylist`, `movePlaylistTrack` (botones `↑/↓`), botón **Renombrar** y barra de búsqueda interna `#playlistFilterInput` en listas con más de 8 canciones.
- Accesos rápidos en Principal ([index.html](index.html), [js/views.js](js/views.js), [css/components.css](css/components.css)): cuadrícula superior compacta (2×2 en móvil, 3×2 en escritorio) con Play directo en 1 toque a *Tus favoritos*, *Descargas* y tus listas más usadas.
- Pulido ([index.html](index.html), [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md)): eliminado el texto viejo `v1.0.2` antes de hidratar JS y actualizada la Memoria Viva.
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check` en todos los módulos tocados, `npm test` (`28/28`) y `npm run docs:check` con `android/app/src/main/assets/www/` sincronizado. *No verificado:* prueba visual interactiva en los 4 tamaños y dispositivo físico Android/Windows.


## 2026-12-26 — Acceso a Descargas en menú contextual, fix del actualizador y release automático Windows + Android (`v1.1.5`)

**Contexto:** el dueño pidió quitar «Abrir en YouTube» del menú de canciones y añadir un acceso directo para ir a **Descargas** (`Biblioteca → Descargas`), además de evitar el aviso falso de actualizador sin instalador y automatizar el `.exe` en cada release.
**Cambios:**
- Menú de canción ([js/icons.js](js/icons.js), [js/overlays.js](js/overlays.js), [js/views.js](js/views.js), [sw.js](sw.js)): añadido icono `folder`, reemplazado «Abrir en YouTube» por **«Ir a Descargas»** (`data-action="quick-open-offline"`), cerrando `#nowPlaying` si estaba abierto.
- Actualizador y release unificado ([js/updater.js](js/updater.js), [.github/workflows/release.yml](.github/workflows/release.yml), [tools/bump_version.py](tools/bump_version.py), [scripts/test-core.mjs](scripts/test-core.mjs)): `pickManifestDownloadUrl` ya no inventa URLs `.exe`, no abre el botón «Actualizar» si falta el instalador para la plataforma, respeta cooldown de 2 h en respaldo GitHub API, `bump_version.py` sincroniza `instalador-windows.iss` y `release.yml` compila y publica APK + `Sonora-Setup-X.Y.Z.exe` + `latest.json` completo.
**Verificación:** `python tools/bump_version.py --check`, `node scripts/test-core.mjs` (`23/23`), `node scripts/test-video.mjs` (`V01–V05` en verde; `assets/www` se genera automáticamente con Gradle `syncWebAssets`).

## 2026-12-26 — Fix arranque del servidor local en Windows tras actualizar (`ERR_CONNECTION_REFUSED`, `v1.1.6`)

**Contexto:** al actualizar de `v1.0.39` a `v1.1.5` en Windows, `Sonora.exe` mostraba *«127.0.0.1 rechazó la conexión»*. En `%LOCALAPPDATA%\Sonora\logs\sonora.log` aparecía `ImportError: cannot import name '__version__' from 'websockets' (unknown location)` por dos motivos: Inno Setup no borraba `{app}\_internal` al actualizar encima (dejando un `websockets/` residual sin `__init__.py`) y `uvicorn` intentaba cargar `ws="auto"` aunque el backend no usa WebSockets.
**Cambios:**
- [desktop.py](desktop.py): `uvicorn.Config` ahora fija `loop="asyncio"`, `http="h11"` y `ws="none"` para no depender nunca de `websockets`/`httptools`/`uvloop`.
- [instalador-windows.iss](instalador-windows.iss): añadido `[InstallDelete]` para limpiar `{app}\_internal` en cada actualización (sin tocar los datos del usuario en `%LOCALAPPDATA%\Sonora`).
- [.github/workflows/release.yml](.github/workflows/release.yml): excluye `websockets`, incluye los hidden imports exactos (`uvicorn.loops.asyncio`, `uvicorn.protocols.http.h11_impl`) y añade **smoke test real** de `dist\Sonora\Sonora.exe` contra `http://127.0.0.1:8787/api/health` antes de publicar.
**Verificación:** `uvicorn.Config(..., loop="asyncio", http="h11", ws="none").load()` OK en Python local, `python tools/bump_version.py --check` (`1.1.6`) y smoke test + publicación en GitHub Actions `v1.1.6`.

## 2026-12-26 — Descargas permanentes en `Música/Sonora` (PC + Android) y «Ir a Descargas» solo en PC (`v1.1.7`)

**Contexto:** el dueño reportó que pulsar **Ir a Descargas** en el menú `⋮` de una canción no hacía nada, pidió que esa opción aparezca **solo en PC** abriendo la carpeta real de descargas, y decidió que las descargas se guarden permanentemente como archivos reales tanto en PC como en Android.
**Causa:** el botón en `#trackMenuDialog` usaba `data-action="quick-open-offline"`, que solo escuchaba `js/views.js` dentro de `<main>` (no dentro de `<dialog>`), y las descargas offline solo se guardaban en caché interna sin copia legible en `Música/Sonora`.
**Cambios:**
- [server/app.py](server/app.py): definida `DOWNLOADS_DIR` (`Música/Sonora`, configurable vía `SONORA_DOWNLOADS_DIR`) y añadidos `POST /api/offline/save-file` (guarda copias legibles `Artista - Título.ext`) y `POST /api/open-downloads` (abre la carpeta en el Explorador de Windows y resalta el archivo exacto con `explorer /select,<ruta>`).
- Android ([LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt), [SonoraService.kt](android/app/src/main/java/app/sonora/android/SonoraService.kt)): añadido `POST /api/offline/save-file` que guarda cada canción descargada en la carpeta pública **`Música/Sonora`** vía `MediaStore` en Android 10+ (sin permisos invasivos; respaldo a almacenamiento externo de la app en Android 7–9).
- [js/offline.js](js/offline.js): añadidos `getOfflineAudioBlob` y `mirrorOfflineTrackToPcFolder` para espejar automáticamente a `Música/Sonora` cada descarga hecha tanto en PC como en Android.
- [js/overlays.js](js/overlays.js): **Ir a Descargas** ahora solo se muestra en PC (`!isAndroidRuntime()`), usa `data-sheet-action="open-downloads-folder"`, espeja la canción si ya estaba descargada antes y abre el Explorador directo en `Música/Sonora`.
**Verificación:** `python3 tools/bump_version.py --check` (`1.1.7`), `python3 -m py_compile server/app.py`, `node --check js/offline.js js/overlays.js`, `npm test` (`29/29`) y `npm run docs:check` con `android/app/src/main/assets/www/` sincronizado. *No verificado:* prueba física en Windows y Android tras instalar `v1.1.7`.



## 2026-12-26 — Actualización de P-006: migración del plan Estación Sonora de Supabase a Cloudflare

**Contexto:** el dueño decidió cambiar la arquitectura planificada de `P-006` (Estación Sonora) a **Cloudflare** para evitar pausas por inactividad del plan gratuito, ganar velocidad mundial (*Edge*) y centralizar panel web, API y base de datos en un solo lugar.
**Cambios:** actualizados [docs/plans/2026-12-22-estacion-control-sonora.md](docs/plans/2026-12-22-estacion-control-sonora.md) y `P-006` en [PENDIENTES.md](PENDIENTES.md) pasando a **100% Cloudflare** (*Workers + D1 + Pages + Cloudflare Access*, \$0/mes) con tabla `station_config` para que **todo sea configurable en vivo desde la Estación** sin recompilar la app (Auto-Demo 7 días, tarifa \$2 a tasa BCV, día de corte 27, modo de Video *Invisible* vs *Candado*, tolerancias offline, WhatsApp/datos de pago, reporte de reproducción, mantenimiento y versión mínima). Estado cambiado a **Listo para implementar**. Sin cambios de código ni datos del usuario.
**Casos y errores:** ninguno nuevo (solo planificación).
**Verificación:** `npm run docs:check` ejecutado al cierre.


## 2026-12-26 — Implementación y despliegue de Estación Sonora en Cloudflare (`P-006` · `CASO-009`)

**Contexto:** el dueño dio luz verde para construir y desplegar **Estación Sonora** 100% en Cloudflare con Auto-Demo de 7 días, pago fijo los 27 de cada mes (\$2 a tasa BCV), licencias permanentes VIP, nombre de usuario obligatorio para identificar cada licencia, Zona Video apagada de fábrica y todo configurable en vivo desde la Estación.
**Cambios:**
- **Cloudflare D1 + Worker en vivo:** creados [cloudflare/station/schema.sql](cloudflare/station/schema.sql), [cloudflare/station/worker.js](cloudflare/station/worker.js) y [cloudflare/station/admin-ui.js](cloudflare/station/admin-ui.js), y desplegados en `https://sonora-station.luiggiberaldi94.workers.dev` con base D1 `sonora-station-db` (`observability` y trazas activos).
- **Conector y huella nativa en Sonora:** creados/editados [js/station.js](js/station.js), [js/config.js](js/config.js), [js/app.js](js/app.js), [js/video-views.js](js/video-views.js), [css/components.css](css/components.css), [sw.js](sw.js), [server/app.py](server/app.py) (`/api/device-id`) y [MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt) (`getDeviceId()`), con copia web Android sincronizada en `android/app/src/main/assets/www/`.
- **Documentación:** creado [CASO-009](docs/casos/CASO-009-estacion-sonora-cloudflare.md), actualizado [docs/casos/INDICE.md](docs/casos/INDICE.md), [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md) y [PENDIENTES.md](PENDIENTES.md) (`P-006`).
**Casos y errores:** [CASO-009](docs/casos/CASO-009-estacion-sonora-cloudflare.md), `P-006`.
**Verificación:** prueba E2E en vivo en Cloudflare (`health`, `heartbeat`, `start-demo` 7 días con Video OFF, bloqueo `403` de segundo demo y limpieza en D1), `node --check`, `py_compile`, `npm test` y `node scripts/docs-check.mjs --ci --strict`. *No verificado:* compilación de nueva versión `.apk`/`.exe` y prueba física en teléfono Android.


## 2026-12-26 — Correcciones de auditorías PC + Android S22 y preparación de `v1.1.9`

**Contexto:** el dueño aportó dos reportes de auditoría de `v1.1.8` (sesión PC/Web y prueba física en Samsung Galaxy S22) y autorizó aplicar los 9 arreglos y subir a **`v1.1.9`** junto con **Estación Sonora** (`CASO-009`).
**Cambios:**
- **Video en móvil ([css/video.css](css/video.css), [js/video-views.js](js/video-views.js)):** corregido el `padding-top` móvil de `.main` y el `top` sticky de `.v-topbar` / `.vw-stage` para que el buscador de Video sea siempre visible debajo de `.mobile-bar`; compactados controles del reproductor vertical (`≤ 600 px`) para evitar recortes de PiP y pantalla completa; formateo de fechas ISO con hora/zona en `formatUploadedLabel` (tanto en `uploaded` como en `publishedAt`).
- **Audio y Música ([js/audio.js](js/audio.js), [js/views.js](js/views.js), [index.html](index.html), [css/components.css](css/components.css)):** vigilante inicial de pista en `0:00` reducido de `12 s` a `7 s` (`STALL_INITIAL_WATCHDOG_MS`, máx. ~14 s en vez de ~27 s) con aviso *«Reintentando…»*; omitido `"· 0 s"` en listas sin metadatos de duración; subtítulo claro en Favoritos; **«Tus listas»** colocado primero arriba en Mis listas; unificado *"6 caracteres alfanuméricos"* (guion opcional) en Sala y QR; eliminado parpadeo de *"Escribe al menos 2 caracteres"* al teclear rápido (retardo `500 ms`); añadido desvanecido visual de scroll horizontal en pestañas/filtros móviles.
- **Versión `1.1.9` y paridad Android:** versión alineada en `package.json`, `js/config.js`, `server/app.py`, `android/app/build.gradle.kts` (`versionCode = 10109`), `instalador-windows.iss` y `sw.js` (`sonora-v1.1.9-r1`); copia web sincronizada en `android/app/src/main/assets/www/`.
**Casos y errores:** relacionado con [CASO-009](docs/casos/CASO-009-estacion-sonora-cloudflare.md).
**Verificación:** `node --check`, `py_compile`, `npm test`, `test-video.mjs`, `bump_version.py --check` y `docs:check --strict`.


## 2026-12-26 — Estación Sonora: 5 mejoras de auditoría y botón Instalar (PWA)

**Contexto:** tras la auditoría exploratoria en vivo de Estación Sonora junto a Sonora Windows `v1.1.9`, el dueño pidió aplicar los 5 hallazgos de seguridad/UX del panel y añadir un botón de instalación PWA en la Estación.
**Cambios:**
- Orden estable y estado de carga ([cloudflare/station/worker.js](cloudflare/station/worker.js), [cloudflare/station/admin-ui.js](cloudflare/station/admin-ui.js)): ordenamiento determinista (conectados primero, licencias antes que visitantes sin llave, orden alfabético por nombre + desempate por `id`), indicador de actualización con bloqueo temporal de acciones y descarte de respuestas obsoletas (`usersReqSeq`).
- Vencimiento claro y estado vacío: visitantes sin llave muestran `Vencimiento: No aplica (sin llave)` diferenciado de `Permanente (VIP)`; búsquedas filtradas sin resultados ofrecen primero «Limpiar filtros» y las tarjetas superiores aclaran que son totales globales.
- Guardado por sección con confirmación: cada bloque de configuración (Auto-Demo/Acceso, Mensualidad/Cobro, Video/Emergencia) guarda por separado y muestra antes un resumen de cambios resaltando cambios críticos.
- Protección de llaves: claves enmascaradas por defecto en filas y en el modal de creación, con botones explícitos de «Mostrar» y «Copiar» (sin copiado silencioso automático).
- Estación instalable (PWA): servidos `/manifest.webmanifest`, `/icon.svg` y `/sw.js` desde el Worker y añadido botón «Instalar» en la barra superior del panel con soporte nativo (`beforeinstallprompt`) y guía de respaldo.
**Casos y errores:** [CASO-009](docs/casos/CASO-009-estacion-sonora-cloudflare.md).
**Verificación:** `node --check` en `worker.js` y `admin-ui.js`, validación del `<script>` embebido, despliegue en vivo en `https://sonora-station.luiggiberaldi94.workers.dev` y verificación HTTP de `/api/station/health`, `/manifest.webmanifest`, `/icon.svg`, `/sw.js` y HTML del panel. No se modificó el cliente de Sonora ni se requirió nueva versión de app.


## 2026-12-26 — Ajustes post-reauditoría (Video sin pantalla gris, duraciones, LOCAL consistente y bloqueo real en Estación)

**Contexto:** el dueño pidió corregir los hallazgos abiertos de la auditoría y reauditoría sin desplegar ni modificar licencias o datos reales.
**Cambios:**
- Video ([index.html](index.html), [css/video.css](css/video.css), [js/video-player.js](js/video-player.js), [js/video-views.js](js/video-views.js)): añadido `poster` transparente al `<video>` (evita la pantalla gris con ícono de play nativo en Android/Chromium), capa integrada de carga sobre la miniatura o último fotograma (`#vwLoadingOverlay`), ocultamiento de la barra de controles durante la carga inicial y en error, aviso explícito `#vwResumeCta` solo si el navegador bloquea autoplay (`NotAllowedError`) y pantalla integrada de error con botón «Reintentar» (`#vwErrorRetryBtn`).
- Duraciones y consistencia de disponibilidad ([js/ui.js](js/ui.js), [css/components.css](css/components.css)): `resolveTrackDuration` completa duraciones faltantes desde `offline`/historial/favoritos cuando existan y muestra `No disp.` (con `title` y `aria-label` «Duración no disponible») cuando realmente falte, sin confundirla con `0 s`; las filas de pistas ya guardadas offline muestran de forma consistente `LOCAL · OPUS` (con origen en tooltip) tanto en Biblioteca como en Mis listas y Favoritos.
- Filtros horizontales móviles ([css/components.css](css/components.css)): ampliado el difuminado de desbordamiento y `scroll-padding-inline-end` a `.v-lib-tabs` y `.mood-bar`.
- Estación Sonora ([cloudflare/station/admin-ui.js](cloudflare/station/admin-ui.js)): añadido bloqueo real `setListBusy(true)` que deshabilita físicamente (`disabled = true` + `aria-busy="true"`) todos los botones de filas y paginación durante filtrado/refresco, valida `isListBusy || rowSeq !== usersReqSeq` dentro de `doAction`/`renameItem` y acota `state.page` dentro de `1..totalPages`. (Sin desplegar a Cloudflare todavía por instrucción explícita.)
- Copia web Android: sincronizados `index.html`, `css/video.css`, `css/components.css`, `js/video-player.js`, `js/video-views.js` y `js/ui.js` hacia `android/app/src/main/assets/www/`.
**Casos y errores:** [CASO-009](docs/casos/CASO-009-estacion-sonora-cloudflare.md).
**Verificación:** `node --check` en los 5 JS editados, validación del `<script>` embebido de Estación, `23/23` pruebas en `scripts/test-core.mjs`, `11/11` comprobaciones automáticas de Estación/Sonora y `node scripts/docs-check.mjs --ci --strict` (0 errores). *No desplegado* ni probado aún en dispositivo físico, red real para *Yellow* en streaming, audio audible ni modo offline sin red.


## 2026-12-27 — Corrección de pantalla de bloqueo móvil, letras precisas/sincronizadas y release `v1.1.10`

**Contexto:** el dueño reportó que en el menú de bloqueo del móvil a veces aparecía otra canción y que algunas letras salían incorrectas o desfasadas; pidió consolidar estos arreglos junto con todos los cambios pendientes de sesiones anteriores y publicar nuevo release.
**Cambios:**
- Pantalla de bloqueo móvil ([SonoraService.kt](android/app/src/main/java/app/sonora/android/SonoraService.kt), [js/audio.js](js/audio.js), [js/video-player.js](js/video-player.js)): serialización en hilo principal (`mainHandler.post`) con `artworkToken` y limpieza inmediata de portada anterior al cambiar de pista; refresco de `MediaSession` y handlers en `playing` y `loadedmetadata`, protección contra tiempos del deck saliente y sincronización de Zona Video con `SonoraAndroid`.
- Letras precisas y ajuste manual ([js/api.js](js/api.js), [js/overlays.js](js/overlays.js), [index.html](index.html), [css/player.css](css/player.css), [scripts/test-core.mjs](scripts/test-core.mjs)): consulta exacta `/get` en LRCLIB, puntuación por título/artista/variante/duración, degradación a letra plana si el desfase supera 18 s, caché renovado a `sonora-lyrics-cache-v2` (con purga de `v1`) y control compacto `−0.5s | 0.0s | +0.5s` guardado por canción.
- Versión `1.1.10` alineada en `package.json`, `js/config.js`, `server/app.py`, `android/app/build.gradle.kts` (`versionCode = 10110`), `instalador-windows.iss`, `sw.js` (`sonora-v1.1.10-r1`) y `android/app/src/main/assets/www/`.
**Casos y errores:** relacionado con [CASO-009](docs/casos/CASO-009-estacion-sonora-cloudflare.md).
**Verificación:** `npm test` (`24/24` core + `6/6` Video/Android en verde) y `npm run docs:check` (0 errores). Publicado tag `v1.1.10`.


## 2026-12-27 — Renovación inteligente tras `Upstream 403` y release `v1.1.11`

**Contexto:** en Windows algunas canciones (ej. *Stromae – Formidable*) recibían `Upstream 403` con `android_music` y al renovar repetían `android_music` o eran cortadas por el vigilante inicial de `7 s`.
**Cambios:**
- Backend PC ([server/app.py](server/app.py)): añadido `skip_fast_client=True` en las 3 rutas de renovación tras `Upstream 403` para saltar `android_music` e ir directo al extractor completo de `yt-dlp`.
- Reproductor ([js/audio.js](js/audio.js)): ajustado `STALL_INITIAL_WATCHDOG_MS` de `7 s` a `9 s` (con copia sincronizada en `android/app/src/main/assets/www/`).
- Versión `1.1.11` alineada en `package.json`, `js/config.js`, `server/app.py`, `android/app/build.gradle.kts` (`versionCode = 10111`), `instalador-windows.iss` y `sw.js` (`sonora-v1.1.11-r1`).
**Casos y errores:** mejora directa de resiliencia de reproducción en PC.
**Verificación:** `py_compile`, `node --check`, `npm test` (`24/24` core + `6/6` Video/Android en verde) y `npm run docs:check` (0 errores). Publicado tag `v1.1.11`.

## 2026-12-31 — Opción «Seguir sonando al grabar video» en Ajustes → Sonido (`v1.1.12`)

**Contexto:** el dueño pidió poder seguir escuchando música en el móvil al abrir la cámara para grabar video sin que Android pause la canción, y dejarlo publicado para auto-update.
**Cambios:**
- Android ([MainActivity.kt](android/app/src/main/java/app/sonora/android/MainActivity.kt)): añadido `@JavascriptInterface fun isInPhoneCall(): Boolean` usando `AudioManager.mode` para que las llamadas telefónicas siempre pausen la música aunque el modo esté activo.
- Estado y audio ([js/store.js](js/store.js), [js/audio.js](js/audio.js)): nuevo ajuste `keepPlayingOnCamera` (apagado por defecto) y auto-reanudado seguro (180 ms, máx. 3 intentos en 5 s, sin interferir con pausas manuales ni llamadas) registrado en la Caja Negra (`camera-keep-playing-resume`).
- Ajustes ([index.html](index.html), [js/overlays.js](js/overlays.js)): nuevo interruptor **Seguir sonando al grabar video** en **Ajustes → Sonido**.
- Versión `1.1.12` (`versionCode = 10112`): alineada con `tools/bump_version.py 1.1.12` y publicada en GitHub Releases (APK + Windows `.exe` + `latest.json`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `python3 tools/bump_version.py --check`, `node --check js/store.js js/audio.js js/overlays.js`, `npm test` (`30/30`) y `npm run docs:check` con `android/app/src/main/assets/www/` sincronizado. *No verificado:* prueba física en teléfono Android grabando video con la cámara.

## 2027-01-01 — Traducción bilingüe de letras en 1 toque (Web, PC y Android)

**Contexto:** el dueño pidió poder traducir las letras de cualquier canción a otros idiomas de forma fácil y precisa, viendo la letra original arriba y la traducción más suave debajo, gratis sin configurar cuentas ni claves, con botón directo en Letras y menú redondeado de idiomas.
**Cambios:**
- Backend PC y Android (`server/app.py` y `android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt`): agregado endpoint `POST /api/translate-lyrics` que traduce por bloques de estrofas para conservar el contexto natural, garantiza alineación 1:1 con los tiempos de cada línea (subdivisión automática si alguna línea se parte/une), detecta si la canción ya está en el idioma elegido y usa respaldo en cascada (Google Translate `dict-chrome-ex` → `gtx` → MyMemory).
- Interfaz y caché offline (`index.html`, `css/player.css`, `js/icons.js`, `js/api.js`, `js/overlays.js`, sincronizados en `android/app/src/main/assets/www/`): barra compacta en la pestaña **Letra** con botón **Traducir / Bilingüe** en 1 toque, menú desplegable redondeado con 10 idiomas (Español, Inglés, Portugués, Francés, Italiano, Alemán, Japonés, Coreano, Chino y Ruso) que recuerda tu idioma favorito (`sonora:v1:lyrics-translate-lang`), vista bilingüe sincronizada y de texto plano, y caché local persistente (`sonora-lyrics-translations-v1`, 45 días) para reabrir traducciones sin internet.
- Documentación: actualizada [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).
**Casos y errores:** ninguno nuevo.
**Verificación:** compilación Python (`py_compile`), validación de sintaxis JS (`node --check`), prueba real en vivo de traducción multipaso (`LEN_MATCH: True`, proveedor `google`, idioma detectado `en`), `node scripts/test-core.mjs` (24/24 en verde) y `npm run docs:check`. Compilación de APK Android y ejecutable `.exe` no verificadas en esta sesión.

## 2027-01-01 — Corrección del bucle de actualización y publicación `v1.1.13`

**Contexto:** el diálogo «Actualizar Sonora» volvía a aparecer en bucle al cerrarlo con `✕`, al actualizar o al recargar (porque cerrar con `✕` no silenciaba la versión y en local seguía corriendo `v1.1.11` frente a `v1.1.12` en GitHub).
**Cambios:**
- `js/updater.js` (y copia Android): cerrar el diálogo con `✕`, `Escape`, clic fuera o iniciar la actualización ahora silencia correctamente esa versión (`KEY_DISMISSED`), se evita reabrirlo varias veces en la misma sesión y se sincroniza `currentVersion` con la versión real reportada por `/api/updater/status` en `server/app.py`.
- `sw.js`: actualizada versión de caché a `sonora-v1.1.13-r1` para refrescar el shell sin restos viejos.
- Versión alineada a `1.1.13` con `python tools/bump_version.py 1.1.13` en `package.json`, `js/config.js`, `android/app/src/main/assets/www/js/config.js`, `server/app.py`, `android/app/build.gradle.kts` e `instalador-windows.iss`, y sincronizados todos los activos web de Android.
**Casos y errores:** ninguno nuevo.
**Verificación:** `python tools/bump_version.py --check`, `node --check js/updater.js`, `python -m py_compile server/app.py`, `npm test` (`30/30`) y `npm run docs:check`.

## 2027-01-01 — Traducción natural e idiomática de letras con IA (Cloudflare Workers AI)

**Contexto:** el dueño pidió traducciones más certeras y naturales (no literales, especialmente inglés → español) sin tener que configurar claves en cada dispositivo.
**Cambios:**
- Estación Sonora ([cloudflare/station/worker.js](cloudflare/station/worker.js), desplegado en vivo en `sonora-station` con binding `AI` y trazas activas): agregado endpoint `POST /api/station/translate-lyrics` usando `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (con respaldo `@cf/meta/llama-3.1-8b-instruct-fast`), prompt especializado en letras (modismos, jerga, phrasal verbs y oraciones partidas entre versos), verificación estricta de alineación 1:1 y caché global en Cloudflare Edge (30 días, 0 neuronas para canciones ya traducidas).
- Cliente Sonora ([js/api.js](js/api.js), [js/overlays.js](js/overlays.js) y copias sincronizadas en `android/app/src/main/assets/www/`): `translateLyrics` consulta primero Estación Sonora IA, guarda en caché offline `sonora-lyrics-translations-v2` (45 días), muestra etiqueta `IA · ES` y cae automáticamente al traductor local (Google → MyMemory) si el cupo o red fallan.
- Documentación: actualizada [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).
**Casos y errores:** ninguno nuevo.
**Verificación:** prueba real en vivo contra `https://sonora-station.luiggiberaldi94.workers.dev/api/station/translate-lyrics` con modismos y frases partidas (6/6 alineadas, traducción natural), `node --check`, `npm test` (30/30) y `npm run docs:check`.


## 2027-01-01 — Título tocable al álbum y artista tocable desde el reproductor y menú contextual

**Contexto:** el dueño pidió poder pulsar el nombre de la canción para ir a su álbum oficial y el nombre del artista para abrir su Página de Artista de Música desde la barra inferior en PC, desde Pantalla Completa (PC y móvil) y desde el menú de tres puntos (`⋮`), manteniendo la barra inferior de celular para abrir Pantalla Completa.
**Cambios:**
- Backend PC y API cliente (`server/app.py`, `js/api.js`): `_parse_ytm_list_item` y `_ytm_browse_collection` ahora conservan `albumId` (`MPREb_…`) en cada pista, y `normalizeLocal` preserva tanto `album` como `albumId`.
- Interfaz y estilos (`index.html`, `css/player.css`, `js/icons.js`): `#pbTitle`, `#pbArtist` y `#npTitle` convertidos en botones con subrayado suave al pasar el ratón en PC (sin alterar la tipografía ni el comportamiento táctil en pantallas pequeñas `<= 768px`), más nuevo ícono `disc` para el menú `⋮`.
- Navegación inteligente (`js/views.js`, `js/overlays.js`, `js/app.js`): agregada `openTrackAlbum(track)` que abre el álbum al instante si la pista ya trae `albumId`, o limpia el título (quitando etiquetas como `(Official Music Video)` o `[HD]`) para localizar el álbum oficial en YouTube Music con caché en memoria; si es un tema suelto/remix sin álbum, abre automáticamente la Página de Artista con un aviso breve. Añadida también la opción **Ir al álbum** en el menú `⋮` y regreso limpio (`← Volver`) a la vista anterior.
- Sincronización Android y documentación: copiados los archivos web actualizados a `android/app/src/main/assets/www/` y actualizada [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).
**Casos y errores:** ninguno nuevo.
**Verificación:** `python -m py_compile server/app.py`, `node --check` en los 5 módulos JS modificados, prueba real en vivo de resolución de álbum para *Red Hot Chili Peppers – Scar Tissue* (`Californication (Deluxe Version)`, 18 pistas, `albumId: MPREb_9zDg9WFf7KR`), `npm test` y `npm run docs:check`. Compilación de APK Android y ejecutable `.exe` no verificadas en esta sesión.


## 2027-01-01 — Corrección de perfil de artista + Estabilidad y UX móvil de Zona Video

**Contexto:** al probar en vivo la navegación al artista se detectó un error previo que congelaba la Página de Artista (`collectionsShelfHtml is not defined`) y recortaba títulos largos en la barra inferior; luego el dueño pidió revisar y corregir los problemas de reproducción de video en móvil junto con mejoras de UI/UX estilo YouTube móvil.
**Cambios:**
- Página de Artista y barra inferior (`js/views.js`, `js/api.js`, `server/app.py`, `index.html`, `css/player.css`): corregida la llamada `collectionsShelfHtml` → `collectionCardsHtml`, paralelizadas las búsquedas de canciones y álbumes en `_ytm_browse_artist`, añadido caché en memoria de cliente (15 min) para artistas y álbumes, y restaurados `#pbTitle` / `#pbArtist` a `<span>` para eliminar recortes en títulos largos.
- Reproducción móvil en Zona Video (`js/video-player.js`, `android/app/src/main/java/app/sonora/android/MainActivity.kt`): protección contra video mudo en modo dual si el navegador bloquea `<audio>`, sincronización bidireccional de buffering (`waiting`/`playing`/`error` en `audioEl`), vigilante anti-atasco de 12 s con bajada automática de calidad (`720p → 480p → 360p` combinada), pantalla completa web en iOS cuando hay modo dual, y modo inmersivo real en Android (`WindowInsetsControllerCompat`) preservando `FLAG_KEEP_SCREEN_ON` al volver a vertical.
- UI/UX móvil estilo YouTube (`index.html`, `css/video.css`, `js/video-views.js`, `js/icons.js`): 1 toque en móvil muestra/oculta controles sin pausar por accidente, controles centrales grandes (`-10s`, Play/Pausa, `+10s`), menú de Calidad y Velocidad en hoja inferior redondeada (`<= 760px`), botones táctiles de `40 px`, vista previa flotante del tiempo al arrastrar la barra, buscador oculto en `video-watch` móvil para liberar espacio y candado anti-toques (`#vwLockBtn` / `#vwUnlockBtn`).
- Sincronización Android y documentación: sincronizados todos los activos web en `android/app/src/main/assets/www/` y actualizada [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md).
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check`, `node scripts/test-core.mjs` (24/24 en verde), `node scripts/docs-check.mjs`, prueba en vivo del navegador para Álbum/Artista (5/5) y verificación en vivo de Zona Video móvil (`390×844`) y escritorio (`1280×800`). Compilación de APK Android nativa (`MainActivity.kt`) no verificada en esta sesión.


## 2027-01-01 — Corrección de Ecualizador rápido y mejora de traducción IA (Llama 3.3 70B)

**Contexto:** al verificar el Ecualizador rápido y la traducción de letras en vivo, se detectó que pulsar un perfil en el Ecualizador rápido fallaba (`preset.bands is not iterable`, ya que los perfiles usan `gains`) y que en canciones largas la traducción caía al modelo 8B pequeño produciendo frases literales o con signos mal cerrados.
**Cambios:**
- Ecualizador rápido (`js/overlays.js` y copia Android): corregida lectura `preset.gains` y desactivación automática de `pureMode` al elegir un perfil para que el cambio se escuche de inmediato.
- Traducción IA (`cloudflare/station/worker.js`, `js/api.js` y copia Android): bloques reducidos a 16 versos priorizando siempre `@cf/meta/llama-3.3-70b-instruct-fp8-fast` (dividiendo en 70B antes de recurrir a 8B), prompt reforzado contra traducciones literales y signos mal cerrados, caché edge actualizado a `v2` y caché local `sonora-lyrics-translations-v3` (con actualización automática de traducciones antiguas no-IA cuando hay conexión).
- Pulido visual Zona Video (`css/video.css` y copia Android): hoja inferior de calidades por encima de la barra móvil (`z-index: 950`) y botón de candado oculto en escritorio (`>= 761px`).
**Casos y errores:** ninguno nuevo.
**Verificación:** `node --check`, `npm run docs:check`, despliegue en Cloudflare Workers y re-verificación en vivo en el navegador (EQ rápido + 10 bandas + traducción bilingüe con *Otherside*).


## 2027-01-01 — Ajuste de encuadre del Ecualizador rápido en móvil (S22 / pantallas ≤ 640 px)

**Contexto:** en pantallas angostas como Galaxy S22 (360 px), el menú emergente de **Ecualizador rápido** (`#npEqMenu`) se abría pegado al borde derecho del botón `EQ` y se salía cortado por el lado izquierdo (`:cualizador rápido`).
**Cambios:**
- [css/player.css](css/player.css) (y copia sincronizada en `android/app/src/main/assets/www/css/player.css`): en `@media (max-width: 640px)`, `#npEqMenu` ahora se alinea de borde a borde con la fila de acciones (`.np-actions`, `left: 0; right: 0; width: auto`), quedando perfectamente centrado encima de los botones sin salirse por ningún lado.
**Casos y errores:** ninguno nuevo.
**Verificación:** sincronización Android aplicada; pendiente publicar versión o probar en S22 tras revisar si hay otro ajuste en móvil.


## 2027-01-01 — Corrección integral de la auditoría en Galaxy S22 (`v1.1.16`)

**Contexto:** auditoría profunda de solo lectura en un Galaxy S22 real (`SM_S901W`, `360×780`, `v1.1.15`) detectó 7 puntos concretos de reproducción en ventana pequeña (PiP), descripciones HTML crudas, cortes visuales en `360 px` y fluidez en 120 Hz.
**Cambios:**
- **PiP nativo limpio en Android** (`MainActivity.kt`, `css/video.css`): `enterPictureInPicture()` y `onPictureInPictureModeChanged()` activan `body.is-android-pip` para ocultar barras/navegación y mostrar **solo el video** a pantalla completa dentro de la ventana flotante.
- **Descripciones de video sin HTML crudo** (`js/video-views.js`): `sanitizeVideoDescriptionText()` decodifica entidades (`&apos;`, `&amp;`, etc.) y limpia etiquetas `<a href="...">`/`<br>` entregadas por NewPipe antes de formatear enlaces, capítulos y hashtags.
- **Accesos rápidos, vistas, Biblioteca y pulido `360×780`** (`css/components.css`, `js/utils.js`, `js/views.js`, `index.html`, `css/player.css`, `css/video.css`): tarjetas rápidas de Principal legibles sin `...` en `<= 520 px`, `fmtCount` formatea `>= 10^9` como `1,4 MM` (en vez de `1405,4 M`), pestañas de Biblioteca se auto-centran al tocarlas, botón `Vaciar` separado a la derecha en Descargas, menú `⋮` de Pantalla Completa ahora incluye **Ir al álbum**, placeholders acortados, cuadrícula 2×2 para colores de acento en móvil, barra de acciones de Video Watch deslizable en 1 fila, altura uniforme de `.vw-qmenu-btn`, degradado suave arriba/abajo en Letras, barras grises nativas ocultas y reducción de `backdrop-filter` en scroll móvil para mejorar fluidez en 120 Hz.
- **Versión `1.1.16` (`versionCode = 10116`) y sincronización Android:** activos web sincronizados en `android/app/src/main/assets/www/` y `sw.js` actualizado a `sonora-v1.1.16-r1`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `bump_version.py --check`, `node --check`, `npm test` (`24/24` core + `6/6` video), `npm run docs:check`, compilación e instalación/prueba en vivo en el Galaxy S22 (`SM_S901W`).


## 2027-01-01 — Arreglo de videos sin sonido, cruce Música↔Video y regresiones visuales S22 (`v1.1.17`)

**Contexto:** al re-auditar `v1.1.16` en el Galaxy S22 real (`SM_S901W`), el dueño reportó que los videos dejaban de sonar, pidió revisar qué pasa al activar un video con música sonando y señaló que `Tus favoritos` y `Descargas` seguían recortados. Además se detectaron la barra inferior transparente, el mini-reproductor de video encima de la navegación y las pestañas de Biblioteca de Video sin resalte activo.
**Cambios:**
- **Videos sin sonido / bloqueo mudo en modo dual** (`js/video-player.js`): eliminada la pausa mutua en bucle (`audioEl` `waiting` pausaba `videoEl` y `videoEl` `pause` pausaba `audioEl` dejando ambos detenidos en silencio). Ahora `videoEl` `pause` ignora la pausa temporal de espera del audio, `audioEl` reanuda `videoEl` tanto en `playing` como en `canplay` (`readyState >= 3`), los fallos transitorios de `audioEl.play()` (ej. `AbortError`) se reintentan en `canplay`, y `closeVideoPlayer()` libera también `currentOfflineAudioUrl` y el vigilante.
- **Relevo limpio Música ↔ Video con doble reproductor** (`js/audio.js`, `js/app.js`, `js/video-player.js`): exportado `pauseMusic()` que cancela cualquier fundido (crossfade), pausa **ambos** decks (`deckA` y `deckB`) y marca pausa manual para que *«Seguir sonando al grabar video»* no reanude la música encima del video. `js/audio.js` emite `audio:play` en el deck activo y `js/app.js` escucha ese evento en vez de solo `#audio` (`deckA`), garantizando que la música en `deckB` también pause el video.
- **Barras opacas y mini-reproductor en móvil** (`css/components.css`, `css/layout.css`, `css/player.css`, `css/video.css`): fondos opacos sólidos en `.mobile-topbar`, `.bottom-nav`, `.player-bar`, `.v-topbar` y `.v-mini-bar` (sin texto transparente detrás) y corrección de especificidad/área segura en `.v-mini-bar` para que quede siempre encima de `.bottom-nav` (y de `.player-bar` en Zona Música).
- **Tarjetas `Tus favoritos` y `Descargas` en 360 px** (`css/components.css`): movida la regla `@media (max-width: 520px)` después de los estilos base (antes quedaba anulada por orden de cascada), ocultando el botón circular de play redundante y extendiendo `.home-quick-art` al alto completo para que ambos títulos y subtítulos se lean completos en el S22.
- **Pulido de Biblioteca de Video y fechas** (`css/components.css`, `js/video-views.js`): resalte activo visible para `.mood-chip[aria-selected="true"]` y `.mood-chip.is-active`, placeholder acortado (`Nueva lista de video…`) y traducción de fechas relativas en inglés (`5 days ago` → `hace 5 días`).
- **Versión `1.1.17` (`versionCode = 10117`) y sincronización Android:** `sw.js` actualizado a `sonora-v1.1.17-r1` y activos sincronizados en `android/app/src/main/assets/www/`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `bump_version.py --check`, `node --check`, `test-core.mjs` (`24/24`), `test-video.mjs` (`6/6`) y `docs-check.mjs`. Pendiente verificar en vivo `v1.1.17` en el Galaxy S22 (actualmente con pantalla bloqueada).


## 2027-01-01 — Transmisión de video por bloques en Android anti-búfer (`v1.1.18`)

**Contexto:** el dueño reportó que en el S22 a veces el video se queda mucho tiempo en *almacenando búfer*. Al revisar `LocalSonoraServer.kt` se confirmó que, a diferencia de PC (`server/app.py`) y del audio Android (`/api/stream`), el endpoint `/api/video/stream` de Android enviaba un rango abierto (`Range: bytes=0-`) directo a `googlevideo.com`, activando el freno de velocidad de YouTube.
**Cambios:**
- [LocalSonoraServer.kt](android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt): `proxyVideoStream()` ahora transmite en bloques `Range` acotados (`VIDEO_FIRST_CHUNK = 512 KB` para primer cuadro rápido y `VIDEO_RANGE_CHUNK = 4 MB` en tramos secuenciales) usando `SequentialRangeInputStream` con `Connection: close`, manejo de rango fuera de límites (`416`) y renovación automática de URL de video en errores `401/403/410`.
- **Versión `1.1.18` (`versionCode = 10118`) y sincronización Android:** `sw.js` actualizado a `sonora-v1.1.18-r1` y sincronizado en `android/app/src/main/assets/www/`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `bump_version.py --check`, `docs-check.mjs` y compilación en GitHub Actions + prueba en vivo en Galaxy S22 (`SM_S901W`) desbloqueado.


## 2027-01-02 — Pulido fino de controles de video, barras 100% sólidas y teclado móvil (`v1.1.19`)

**Contexto:** tras confirmar en el Galaxy S22 real (`v1.1.18`) que el video suena en 48 kHz a `3.11 MB/s` y que los tirones bajaron de `10.95%` a `1.36%`, el dueño pidió corregir hasta el más mínimo detalle visual restante.
**Cambios:**
- **Controles de Video Watch en `360 px`** (`css/video.css`): `.vw-center-controls` subido (`bottom: 62px`) con botones compactos (`42 px` / `52 px`) para que `-10s / Pausa / +10s` nunca rocen la barra de progreso; `.vw-qmenu-wrap` en línea y `.vw-qmenu-btn` igualado a `.vw-ctrl-btn` (`34×34 px`, `padding: 0`) para alineación perfecta sin desbordar; cartel *«Almacenando en búfer…»* compacto y ligeramente elevado (`top: 44%`).
- **Barras 100% opacas sin texto fantasma** (`css/components.css`, `css/video.css`): `.mobile-topbar` y `.bottom-nav` con `#0b0d14 !important`, y `.v-mini-bar` con `#12141c` (eliminando el 3% residual de transparencia).
- **Ocultar barras fijas cuando se abre el teclado móvil** (`js/app.js`, `css/layout.css`): `focusin`/`focusout` en campos de texto activa `body.is-keyboard-open` en `<= 980 px` y oculta `.bottom-nav`, `.player-bar` y `.v-mini-bar` para que nunca tapen el campo donde escribes.
- **Biblioteca de Video sin degradado innecesario** (`css/components.css`): retirada `.v-lib-tabs` de la máscara horizontal porque sus 4 pestañas se muestran completas en 2 filas.
- **Versión `1.1.19` (`versionCode = 10119`) y sincronización Android:** `sw.js` actualizado a `sonora-v1.1.19-r1` y activos sincronizados en `android/app/src/main/assets/www/`.
**Casos y errores:** ninguno nuevo.
**Verificación:** `bump_version.py --check`, `node --check`, `test-core.mjs`, `test-video.mjs`, `docs-check.mjs` y verificación en vivo en el Galaxy S22 (`SM_S901W`) tras compilar `v1.1.19`.
