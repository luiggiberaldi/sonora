# CASO-008 — Reproducción continua anti-atasco, anti-reposo y arreglo de instalación APK (`v1.1.0`)

**Fecha:** 2026-12-25
**Estado:** Aplicado

## En resumen

- **Qué se hizo:** se corrigieron las 7 causas que dejaban canciones colgadas en «cargando» o pausaban la música por reposo en Web, Windows (`.exe`) y Android (`.apk`), además de blindar el instalador de actualizaciones APK y alinear el proyecto en `v1.1.0` (`versionCode = 10100`).
- **Qué significa para el usuario:** al terminar una canción, la siguiente arranca con conexión fresca y si ocurre un micro-corte Sonora se recupera sola en máximo 12 s o pasa a la siguiente; en Android y Windows la música ya no se pausa por ahorro de energía; y al actualizar a `v1.1.0` en Android desaparece el error «el paquete no es válido».
- **Estado y siguiente paso:** aplicado y validado con pruebas automáticas locales y `npm run docs:check`; pendiente compilar y probar físicamente `v1.1.0` en teléfono Android (20–30 min con pantalla apagada) y Windows minimizado.

---

## 1. Qué pidió el dueño y qué cambió para el usuario

- **Fin de los atascos al cambiar de canción:** el tocadiscos de reserva (*standby*) ahora solo carga el audio real en los últimos ~25 segundos de la pista actual y se descarta si caducó (> 2 min). Además, un vigilante automático de 12 s detecta esperas infinitas (`waiting` / `stalled`), reintenta en el mismo segundo y si vuelve a atascarse salta a la siguiente canción.
- **Radio Infinita sin tope oculto:** al acercarse a 200 canciones recorta las ya escuchadas más antiguas, pide nuevas recomendaciones 2 canciones antes del final con límite de 8 s y recurre a tu historial/descargas si internet falla.
- **Recuperación a mitad de canción en PC:** si YouTube corta o caduca un bloque intermedio de audio, el servidor local renueva la dirección automáticamente y sigue desde el byte exacto.
- **Anti-reposo en Android, Windows y Web:**
  - Android activa `PARTIAL_WAKE_LOCK` y `WifiLock` mientras suena música (con margen de gracia de 8 s en cambios de pista para no perder prioridad) y expone acceso a ajustes de batería.
  - Web/PC/Android despiertan automáticamente el motor de ecualizador (`AudioContext`) ante `statechange` y `visibilitychange`.
  - Windows (`.exe`) desactiva la congelación de pestañas ocultas en Edge WebView2 y evita la suspensión del PC durante reproducción (permitiendo apagar pantalla).
- **Instalador APK blindado (`ERR-021`):** se comprobó que los releases `v1.0.35`–`v1.0.39` en GitHub apuntaban al código `v1.0.34` (`versionCode = 35`), provocando rechazo por degradación en Android («el paquete no es válido»). Ahora `bump_version.py` calcula `versionCode` creciente por semver (`10100` para `1.1.0`), `release.yml` exige coincidencia exacta entre etiqueta y versión antes de compilar, y `MainActivity.kt` valida tamaño completo, cabecera ZIP y `versionCode` antes de abrir el instalador.

## 2. Qué NO cambió

- No se modificaron tus favoritos, listas, historial, algoritmo de gustos, descargas offline ni `cookies.txt`.
- Se mantienen intactos el ecualizador de 10 bandas, prioridad Opus 48 kHz, Zona Video, Sala Sonora y Sonora Chat.

## 3. Verificación y respaldo

- **Pruebas:** `python3 tools/bump_version.py --check`, `python3 -m py_compile server/app.py desktop.py`, `npm test` (`test-core.mjs` y `test-video.mjs`) y `npm run docs:check`. Prueba física en Android con pantalla apagada y Windows minimizado: **no verificado** en este entorno (pendiente tras compilar `v1.1.0`).
- **Respaldo previo:** No aplica (no se tocaron datos locales del usuario).
- **Errores relacionados:** `ERR-019`, `ERR-020`, `ERR-021`.

---

## 4. Detalle técnico (referencia para la IA)

- `js/audio.js`: `STANDBY_LEAD_SEC`, `STANDBY_MAX_AGE_MS`, `STALL_WATCHDOG_MS`, `armStallWatchdog`, `isStandbyReadyFor`, `resumeAudioContextIfNeeded`, `stalled` listener, `visibilitychange` recovery, `syncDesktopPlaybackState`, recorte de cola en `extendQueue` y extensión anticipada.
- `server/app.py`: reintento y renovación de URL en bloques intermedios de `_proxy_direct_chunked`.
- `android/app/src/main/java/app/sonora/android/SonoraService.kt` y `AndroidManifest.xml`: `PARTIAL_WAKE_LOCK`, `WifiLock`, `ACCESS_WIFI_STATE` y margen de gracia `LOCK_RELEASE_GRACE_MS = 8000L`.
- `android/app/src/main/java/app/sonora/android/MainActivity.kt`: `openBatteryOptimizationSettings()` y validación previa de APK (`expectedTotal`, firma `PK\x03\x04`, `getPackageArchiveInfo`, `archiveCode >= installedCode`).
- `desktop.py`: `_configure_webview2_anti_throttle()`, `_set_windows_system_awake()` y `_DesktopBridge.set_playback_active()`.
- `tools/bump_version.py` y `.github/workflows/release.yml`: `versionCode = max(old_code + 1, major*10000 + minor*100 + patch)` y verificación de tag vs `package.json`.
