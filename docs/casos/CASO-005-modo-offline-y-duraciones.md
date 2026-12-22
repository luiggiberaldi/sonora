# CASO-005 — Modo 100% offline, cola de descargas y fin de duraciones 0:00

**Fecha:** 2026-12-22  
**Estado:** Aplicado  
**Relacionados:** `ERR-015`, `ERR-016`

---

## En resumen
Sonora ahora funciona **100% sin internet** con la música descargada: detecta el modo avión real en Web/PWA, Windows `.exe` y Android `.apk`, precarga tu biblioteca de descargas en la cola, busca y arma mixes locales sin errores, repara automáticamente las duraciones `0:00` desde la caché local y guarda portadas offline.

## 1. Qué pidió el dueño
Garantizar que Sonora funcione **100% sin internet** usando la música descargada, cargar automáticamente una cola de reproducción de la biblioteca de descargados al entrar offline, auditar y reparar por qué casi todas las canciones aparecían con duración `0:00`, y pulir el panel de Cola y la interfaz sin conexión.

## 2. Qué se cambió
- **Detección real de red y motor 100% offline** ([js/store.js](../../js/store.js), [js/audio.js](../../js/audio.js), [js/app.js](../../js/app.js)):
  - Nuevo estado central `isAppOffline()` + oyentes `online`/`offline` del sistema para que Web/PWA, Windows `.exe` y Android `.apk` detecten el modo avión aunque el servidor local `127.0.0.1` siga vivo.
  - Precarga automática de la biblioteca de **Descargas** en la cola (en pausa) si se entra sin conexión con la cola vacía.
  - `playTrackAsMix()`, `tuneQueue()` y `extendQueue()` (Radio infinita) arman y afinan la cola 100% con descargas locales cuando no hay internet.
  - Salto inteligente en `next()` y `loadIndex()`: omite pistas solo-online dentro de colas mixtas en vez de fallar en cadena.
  - Botones **Reproducir** y **Aleatorio** en **Biblioteca → Descargas** ahora respetan el orden elegido en pantalla (`Más reproducidas`, etc.).
- **Autocuración de duraciones `0:00` y portadas offline** ([js/offline.js](../../js/offline.js), [js/store.js](../../js/store.js), [js/audio.js](../../js/audio.js), [js/ui.js](../../js/ui.js), [sw.js](../../sw.js)):
  - Al reproducir o descargar una canción, la duración real se guarda y propaga automáticamente a Descargas, Favoritos, Listas, Historial y Cola (`updateTrackDuration`).
  - Nuevo escaneo local silencioso al arrancar (`repairMissingOfflineDurations()` + `verifyOfflineCacheIntegrity()`) que repara las descargas existentes sin tocar internet.
  - `0:00` desaparece: si una duración aún se desconoce, se oculta en la Cola y muestra `—` en listas.
  - Portadas cacheadas en `sonora-offline-art-v1` (protegida en `sw.js` y `js/app.js`) con respaldo automático sin imágenes rotas.
- **Interfaz offline y panel de Cola** ([index.html](../../index.html), [js/overlays.js](../../js/overlays.js), [js/views.js](../../js/views.js), [css/components.css](../../css/components.css)):
  - Franja discreta de *Modo sin conexión* con acceso en 1 toque a **Reproducir** y **Descargas**.
  - **Buscar** busca automáticamente en las descargas locales cuando no hay internet.
  - Encabezado de Cola sin partir `45 canciones`, paginación cada 30 pistas, chips locales funcionales offline, filas con más espacio para el título, atenuado visual de pistas no descargadas, pastilla `LOCAL` en Descargas y botón **Vaciar** separado con estilo de peligro suave.
- **Paridad Android:** los 10 archivos web modificados se sincronizaron con `android/app/src/main/assets/www/` (`24/24` archivos idénticos).

## 3. Riesgo y reversión
- **Riesgo de datos:** nulo; no borra ni reemplaza favoritos, listas ni descargas.
- **Reversión:** `git revert` del commit del caso restaura el comportamiento anterior sin afectar la biblioteca guardada en el dispositivo.

## 4. Verificación
- **Verificado:** sintaxis de los 8 módulos JS + `sw.js` (`node --check`, 0 errores), paridad exacta `24/24` con `android/app/src/main/assets/www/`, prueba aislada en Node de `isAppOffline()` y `updateTrackDuration()`, y `npm run docs:check`.
- **No verificado todavía:** prueba física en modo avión en Windows `.exe` y teléfono Android `.apk` (pendiente de confirmar por el usuario).
