# Registro de errores y soluciones

Cada error encontrado va aquí, con su solución. Reglas en [LEY-DOCUMENTACION.md](LEY-DOCUMENTACION.md).

## Resumen

| ID | Título | Fecha | Estado | Caso |
|---|---|---|---|---|
| ERR-001 | YouTube bloquea la reproducción en PC pidiendo verificar que no eres un bot (`cookies.txt`) | 2026-12-22 | Resuelto | — |
| ERR-002 | Guardado sin espacio | 2026-12-22 | Resuelto | CASO-002 |
| ERR-003 | Listas distintas se fusionan | 2026-12-22 | Resuelto | CASO-002 |
| ERR-004 | Descargas sin audio | 2026-12-22 | Resuelto | CASO-002 |
| ERR-005 | Borrado de descargas sin aviso explícito | 2026-12-22 | Resuelto | CASO-002 |
| ERR-006 | Descarga posterior al borrado | 2026-12-22 | Resuelto | CASO-002 |
| ERR-007 | Eliminación del perfil anunciada sin confirmar | 2026-12-22 | Resuelto | CASO-002 |
| ERR-008 | Búsquedas borradas que vuelven | 2026-12-22 | Resuelto | CASO-002 |
| ERR-009 | Importación automática por QR | 2026-12-22 | Resuelto | CASO-002 |
| ERR-010 | Ajustes de PC en Android | 2026-12-22 | Resuelto | CASO-002 |
| ERR-011 | Cancelación contada como fallo | 2026-12-22 | Resuelto | CASO-002 |
| ERR-012 | Canciones repetidas al importar | 2026-12-22 | Resuelto | CASO-002 |
| ERR-013 | Versiones desalineadas | 2026-12-22 | Resuelto | CASO-002 |
| ERR-014 | En Android APK la canción se pausa sola al pulsar Play | 2026-12-22 | Resuelto | — |
| ERR-015 | Canciones importadas o descargadas muestran `0:00` de duración | 2026-12-22 | Resuelto | CASO-005 |
| ERR-016 | Modo offline no se detecta en `.exe`/`.apk` y la cola falla al quedarse sin red | 2026-12-22 | Resuelto | CASO-005 |
| ERR-017 | «Conflicto con un paquete» al actualizar APK desde GitHub Releases (firma distinta) | 2026-12-22 | Resuelto | — |
| ERR-018 | Importar stickers/archivos no hace nada en Android y bandeja de emojis corta la barra de escribir | 2026-12-22 | Resuelto | CASO-006 |
| ERR-019 | Al terminar una canción se queda cargando/esperando sin arrancar la siguiente | 2026-12-25 | Resuelto | CASO-008 |
| ERR-020 | La música se pausa sola con el tiempo como si entrara en reposo (Android/PC/Web) | 2026-12-25 | Resuelto | CASO-008 |
| ERR-021 | Android rechaza actualización APK con «el paquete no es válido» (`versionCode` menor o paquete incompleto) | 2026-12-25 | Resuelto | CASO-008 |

---

## ERR-001 — YouTube bloquea la reproducción en PC pidiendo verificar que no eres un bot (`cookies.txt`)

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `server/app.py` (`_ydl_opts`, `/api/stream`) y reproducción en navegador (`http://127.0.0.1:8787/`)
- **Síntoma:** al intentar reproducir canciones en PC sin cookies, `yt-dlp` devolvía `Sign in to confirm you're not a bot` y Sonora fallaba o tardaba más por reintentos.
- **Causa:** YouTube exigía sesión autenticada para esa IP/equipo y el servidor corría sin archivo `cookies.txt` (`cookies: false`).
- **Solución:** se verificó `server/cookies.txt` activo en local (ignorado por `.gitignore`) y carga automática en `_cookies_status()` (`active: true`, modo `file`). En prueba real con 3 canciones públicas (`Despacito`, `Bohemian Rhapsody`, `Never Gonna Give You Up`) las 3 resolvieron al primer intento en **OPUS** (`131/133/129 kbps`), sin reintentos anti-bot (`retry=False`) y bajando la mediana de resolución a **3,87 s** (desde 7,81 s sin cookies). Si las cookies caducan en el futuro, se renuevan desde **Ajustes → Sesión de YouTube**.
- **Cómo comprobarlo:** abrir `http://127.0.0.1:8787/api/health` (debe indicar `"cookies": true`) y reproducir 3 canciones distintas sin bloqueos ni saltos.
- **Relacionados:** `P-001`.

## ERR-002 — Guardado sin espacio

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/utils.js`, `js/store.js` (`importBackupPayload`)
- **Síntoma:** Al simular falta de espacio, importar un favorito dio éxito y mostró uno. Tras recargar quedaron cero en ambos tamaños.
- **Causa:** La importación ignoraba el fallo de escritura.
- **Solución:** `writeJSON` devuelve `boolean` y `importBackupPayload` guarda un snapshot previo y ejecuta rollback atómico si cualquier escritura falla, devolviendo error claro y conservando la biblioteca anterior. Verificado en prueba automática aislada (pendiente navegador/dispositivo).
- **Cómo comprobarlo:** Forzar falta de espacio al inicio y a mitad de una importación. Verificar tras reiniciar que se conserva lo anterior y que nunca se anuncia éxito parcial como total.
- **Relacionados:** CASO-002 · [Auditoría, punto 01](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-003 — Listas distintas se fusionan

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/store.js` (`importBackupPayload`)
- **Síntoma:** Crear dos listas X, exportar y restaurar en vacío. Dos listas se convertían en una.
- **Causa:** Se comparaba también el nombre aunque los identificadores difirieran.
- **Solución:** Se empareja estrictamente por `id` cuando existe y solo por nombre si la lista importada no trae `id`. Verificado en prueba automática aislada con dos listas homónimas restauradas dos veces.
- **Cómo comprobarlo:** Restaurar dos listas homónimas con canciones distintas dos veces. Deben quedar dos listas con su contenido original.
- **Relacionados:** CASO-002 · [Auditoría, punto 02](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-004 — Descargas sin audio

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/offline.js` (`downloadTrackOffline`, `hasValidAudioSignature`, `isRejectedNonAudioMime`)
- **Síntoma:** Entregar una página de texto de 2.048 bytes con respuesta satisfactoria hacía que Sonora la aceptara como música.
- **Causa:** Superar el mínimo de tamaño bastaba para aceptar contenido ilegible o truncado.
- **Solución:** Se rechazan MIME no sonoros (`text/*`, `html`, `json`, `xml`, `image/*`), se valida la firma binaria real del audio (WebM/Opus, Ogg, MP4/M4A, MP3, FLAC, WAV) y se rechazan descargas truncadas (`blob.size < totalBytes`). Verificado en prueba automática aislada (texto, MIME falso, truncado, WebM y M4A válidos; pendiente reproducción física en navegador/Android).
- **Cómo comprobarlo:** Rechazar texto, archivos vacíos y truncados. Reproducir archivos válidos sin acceso al proveedor, incluido el formato usado en Android.
- **Relacionados:** CASO-002 · [Auditoría, punto 03](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-005 — Borrado de descargas sin aviso explícito

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/overlays.js` (`handleResetAll`), `js/store.js` (`resetAllData`)
- **Síntoma:** Con una pista guardada, aceptar el restablecimiento bajaba el contador a cero aunque el aviso omitía las descargas.
- **Causa:** Una misma acción limpiaba ajustes y música sin elección expresa.
- **Solución:** `handleResetAll` informa cantidad y tamaño de descargas y pide confirmación separada para borrarlas; si el usuario cancela ese segundo paso, `resetAllData({ keepTaste: true, keepOffline: true })` conserva la música descargada. Verificado en prueba automática aislada.
- **Cómo comprobarlo:** Cancelar y restablecer solo ajustes. En ambos casos la pista debe seguir sonando sin conexión.
- **Relacionados:** CASO-002 · [Auditoría, punto 04](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-006 — Descarga posterior al borrado

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/offline.js` (`offlineResetEpoch`, `clearAllOffline`), `js/overlays.js`
- **Síntoma:** Retrasar una respuesta, iniciar la descarga y restablecer antes de que llegue hacía reaparecer una entrada tras recargar.
- **Causa:** El borrado general dejaba tareas pendientes capaces de volver a escribir en la biblioteca.
- **Solución:** `clearAllOffline` incrementa `offlineResetEpoch`, aborta todos los `AbortController` activos y `downloadTrackOffline` / `downloadTracksBatch` descartan cualquier resultado con época distinta. Verificado por inspección y sintaxis (pendiente prueba de red retrasada en navegador).
- **Cómo comprobarlo:** Borrar durante una descarga individual y otra por lotes. Esperar, reiniciar y comprobar que no queden entradas ni archivos.
- **Relacionados:** CASO-002 · [Auditoría, punto 05](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-007 — Eliminación del perfil anunciada sin confirmar

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/overlays.js` (`handleResetTaste`), `js/store.js` (`tasteResetPending`), `js/app.js` (`syncTastePersistence`, `scheduleTasteDiskBackup`)
- **Síntoma:** Simular error 500 del servidor al eliminar los gustos mostraba «Algoritmo eliminado».
- **Causa:** Se comunicaba éxito sin comprobar la respuesta y un temporizador o arranque posterior podía re-subir o restaurar el perfil.
- **Solución:** `resetTasteOnly` marca `tasteResetPending`, cancela el temporizador de respaldo a disco en `js/app.js`, distingue el aviso local del borrado confirmado en PC y `syncTastePersistence` reintenta el borrado sin restaurar mientras siga pendiente. Verificado en prueba automática aislada.
- **Cómo comprobarlo:** Simular error y desconexión, reiniciar y reconectar. Comprobar ambas copias antes de anunciar eliminación completa.
- **Relacionados:** CASO-002 · [Auditoría, punto 06](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-008 — Búsquedas borradas que vuelven

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/store.js` (`resetAllData`)
- **Síntoma:** Buscar Demo, restablecer, buscar Otro y recargar dejaba persistiendo Otro y Demo.
- **Causa:** La colección de búsquedas y el estado en memoria seguían vivos y se volvían a guardar.
- **Solución:** `resetAllData` vacía tanto `state.recentSearches` como `state.search` (consulta, resultados y estado en memoria). Verificado en prueba automática aislada.
- **Cómo comprobarlo:** Repetir la secuencia y comprobar que solo quede Otro después de reiniciar.
- **Relacionados:** CASO-002 · [Auditoría, punto 08](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-009 — Importación automática por QR

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/app.js` (`checkIncomingBackupToken`)
- **Síntoma:** Abrir un enlace de prueba con un favorito pasaba la biblioteca de cero a uno sin pedir confirmación.
- **Causa:** La apertura del enlace aplicaba el respaldo directamente.
- **Solución:** `checkIncomingBackupToken` muestra ahora un resumen con cantidades (favoritos, listas, historial, artistas del algoritmo y lista de descargas) y exige confirmación explícita antes de llamar a `applyImportedBackup`, permitiendo cancelar sin cambios. Sincronizado a Android (pendiente prueba física de enlace QR).
- **Cómo comprobarlo:** Cancelar y comparar toda la biblioteca. Confirmar después solo favoritos y verificar que las demás categorías siguen intactas.
- **Relacionados:** CASO-002 · [Auditoría, punto 09](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-010 — Ajustes de PC en Android

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/overlays.js` (`refreshCookiesUI`, `handleResetTaste`)
- **Síntoma:** En Android se mostraban opciones o textos de PC (cookies de escritorio y copia de gustos en PC).
- **Causa:** Faltaba adaptar los avisos y acciones según el entorno real del dispositivo.
- **Solución:** `refreshCookiesUI` oculta la sección de cookies de PC y explica el guardado local en Android, y `handleResetTaste` adapta los avisos a «este dispositivo» sin llamar a `/api/taste/reset` cuando corre en Android. Sincronizado a Android (pendiente validación en teléfono físico).
- **Cómo comprobarlo:** Abrir Ajustes en Android sin PC y verificar cada opción visible y la conservación del perfil tras reiniciar.
- **Relacionados:** CASO-002 · [Auditoría, punto 10](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-011 — Cancelación contada como fallo

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/offline.js` (`downloadTracksBatch`), `js/overlays.js`
- **Síntoma:** La descarga devolvía `cancelled` y el resumen excluía `aborted`, pudiendo sumar una cancelación voluntaria a los fallos.
- **Causa:** Diferencia de nombres entre estados de cancelación.
- **Solución:** `downloadTracksBatch` unifica `cancelled`/`aborted` y separa el resumen en `downloaded`, `cancelled` y `failed` (reflejado en los avisos de `js/overlays.js`). Verificado en prueba automática aislada (1 cancelada de 3 = `2 completadas, 1 cancelada, 0 fallidas`).
- **Cómo comprobarlo:** Cancelar una de tres descargas válidas. Esperar dos completadas, una cancelada y cero fallidas.
- **Relacionados:** CASO-002 · [Auditoría, punto 13](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-012 — Canciones repetidas al importar

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/store.js` (`importBackupPayload`)
- **Síntoma:** Importar una lista nueva que incluía dos veces la misma pista conservaba ambas entradas.
- **Causa:** Solo la rama que combinaba listas existentes filtraba repeticiones.
- **Solución:** Al crear listas nuevas durante la importación también se deduplican pistas por `uid` preservando el orden. Verificado en prueba automática aislada.
- **Cómo comprobarlo:** Importar dos veces el mismo respaldo con repeticiones y verificar una entrada por canción en cada lista.
- **Relacionados:** CASO-002 · [Auditoría, punto 14](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-013 — Versiones desalineadas

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `package.json`, `js/config.js`, `android/app/src/main/assets/www/js/config.js`, `server/app.py`, `android/app/build.gradle.kts`, `tools/bump_version.py`
- **Síntoma:** `package.json` indicaba `1.4.1` mientras interfaz, PC y Android indicaban `1.0.3`.
- **Causa:** La herramienta de versiones no comprobaba ni actualizaba la copia embebida de Android.
- **Solución:** Todas las versiones quedaron alineadas en `1.0.3` y `tools/bump_version.py` ahora incluye `android/app/src/main/assets/www/js/config.js` y el modo `--check` para detectar cualquier desajuste automáticamente. Verificado con `python tools/bump_version.py --check`.
- **Cómo comprobarlo:** Detectar una discrepancia intencionada en copia aislada y comprobar después una entrega de prueba sin publicarla.
- **Relacionados:** CASO-002 · [Auditoría, punto 15](auditorias/AUDITORIA-SONORA-2026-12-22.md).

## ERR-014 — En Android APK la canción se pausa sola al pulsar Play

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `android/app/src/main/java/app/sonora/android/SonoraService.kt` (`requestAudioFocus`)
- **Síntoma:** Al reproducir una canción en el APK (`v1.0.4`/`v1.0.5`), la pista se ponía en pausa sola al instante; volver a pulsar Play repetía el mismo bucle de pausa.
- **Causa:** `WebView` ya solicita foco de audio nativamente al reproducir `<audio>`. Al pedir también `requestAudioFocus()` desde `SonoraService.updateMediaState()`, el servicio le robaba el foco al `WebView` y provocaba la pausa inmediata.
- **Solución:** Se retiró `requestAudioFocus()` / `audioFocusChangeListener` de `SonoraService.kt`, dejando que `WebView` gestione el foco de audio de forma nativa y conservando `ACTION_AUDIO_BECOMING_NOISY` (pausa automática al desconectar audífonos/Bluetooth sin competir con `WebView`).
- **Cómo comprobarlo:** Instalar `v1.0.6` en Android, reproducir una canción y verificar que continúa sonando sin pausarse sola.


## ERR-015 — Canciones importadas o descargadas muestran `0:00` de duración

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `tools/import_takeout.py`, `js/audio.js` (`updateDuration`), `js/offline.js` (`downloadTrackOffline`, `repairMissingOfflineDurations`), `js/store.js` (`updateTrackDuration`), `js/ui.js` (`fmtTrackDuration`)
- **Síntoma:** casi todas las canciones importadas de Google Takeout aparecían con `0:00` incluso mientras sonaban o tras descargarlas, reduciendo el total de 38 descargas a `10 min`.
- **Causa:** Takeout no incluye duración (`duration: 0`), ni el reproductor ni la descarga guardaban la duración real detectada en el archivo, y `fmtTime(0)` imprimía `"0:00"`.
- **Solución:** se agregó `updateTrackDuration()` para propagar la duración real al reproducir y al descargar, `repairMissingOfflineDurations()` para reparar localmente las descargas ya guardadas sin internet, y `fmtTrackDuration()` para omitir/mostrar `—` en lugar de `0:00`.
- **Cómo comprobarlo:** recargar Sonora con descargas que tenían `0:00`; tras unos segundos en local, las duraciones reales y el total en Biblioteca → Descargas se actualizan solos.
- **Relacionados:** [CASO-005](casos/CASO-005-modo-offline-y-duraciones.md).

## ERR-016 — Modo offline no se detecta en `.exe`/`.apk` y la cola falla al quedarse sin red

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `js/store.js` (`isAppOffline`, `setNetworkOnline`), `js/app.js` (`bindNetworkListeners`, `ensureOfflineQueueIfEmpty`), `js/audio.js` (`playTrackAsMix`, `tuneQueue`, `extendQueue`, `next`, `loadIndex`), `js/views.js` (`runSearch`), `js/overlays.js` (`renderQueue`)
- **Síntoma:** sin internet, el servidor local `127.0.0.1` seguía respondiendo «en línea», la cola intentaba cargar canciones online hasta detenerse tras 3 errores, y el mix/búsqueda fallaban en lugar de usar las descargas locales.
- **Causa:** faltaban oyentes `online`/`offline` del sistema y lógica offline en el motor de cola, mix, afinador de radio y buscador.
- **Solución:** se centralizó `isAppOffline()`, se precarga la cola de descargas al entrar sin conexión, `playTrackAsMix`/`tuneQueue`/`extendQueue`/`next` operan 100% con descargas locales sin internet, y Buscar filtra descargas locales automáticamente.
- **Cómo comprobarlo:** activar modo avión o desconectar Wi-Fi; debe aparecer la franja «Sin conexión», la cola con las descargas listas, búsqueda local funcionando y reproducción fluida sin errores.
- **Relacionados:** [CASO-005](casos/CASO-005-modo-offline-y-duraciones.md).


## ERR-017 — «Conflicto con un paquete» al actualizar APK desde GitHub Releases (firma distinta)

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** GitHub Secrets (`ANDROID_KEYSTORE_*`) y `.github/workflows/release.yml`
- **Síntoma:** al actualizar desde Sonora `v1.0.8` a `v1.0.12`, Android mostraba *«No se instaló la app debido a un conflicto con un paquete»*.
- **Causa:** GitHub Actions no tenía configurados los 4 secretos de la llave fija (`sonora-release.jks`), por lo que compilaba con una firma de debug aleatoria y sobrescribía el `Sonora-v1.0.12.apk` firmado en local.
- **Solución:** se configuraron los 4 secretos cifrados en GitHub (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`) con la misma llave local y se restauró el `Sonora-v1.0.12.apk` firmado en el Release `v1.0.12`.
- **Cómo comprobarlo:** descargar `Sonora-v1.0.12.apk` desde el auto-actualizador o Releases; todos los futuros releases firmados por PC o GitHub Actions compartirán la misma firma.
- **Relacionados:** [RELEASES-Y-ACTUALIZACIONES.md](RELEASES-Y-ACTUALIZACIONES.md).


## ERR-018 — Importar stickers/archivos no hace nada en Android y bandeja de emojis corta la barra de escribir

- **Fecha:** 2026-12-22
- **Estado:** Resuelto
- **Dónde:** `android/app/src/main/java/app/sonora/android/MainActivity.kt` (`onShowFileChooser`), `index.html`, `js/overlays.js`, `css/components.css`
- **Síntoma:** en Android, tocar *Importar* en *Mis stickers* (o cualquier `<input type="file">`) no abría ningún selector; además, abrir Emojis en móvil cortaba por la mitad la barra de escribir y el botón Enviar, y mostraba `Ctrl+V` en Android.
- **Causa:** `WebChromeClient` en `MainActivity.kt` no implementaba `onShowFileChooser`, y `#syncChatTray` estaba colocado arriba de `#syncChatForm` dentro de un modal sin altura completa en móvil.
- **Solución:** se implementó `onShowFileChooser` con selección múltiple y ruta inicial a `WhatsApp Stickers` (con caída limpia en Android 11+), se movió la bandeja debajo de la barra de escribir (saliendo desde abajo en móvil y popover flotante en PC), y se adaptó el texto para ocultar `Ctrl+V` en móvil.
- **Cómo comprobarlo:** compilar APK, abrir Sonora Chat en Android, tocar *Importar* (debe abrir el selector nativo con selección múltiple) y abrir *Emojis* (la barra de escribir debe permanecer entera y visible).
- **Relacionados:** [CASO-006](casos/CASO-006-sonora-chat-whatsapp-y-burbuja.md).


## ERR-019 — Al terminar una canción se queda cargando/esperando sin arrancar la siguiente

- **Fecha:** 2026-12-25
- **Estado:** Resuelto
- **Dónde:** `js/audio.js` (`prepareStandbyDeck`, `performDeckSwapTransition`, `playDeck`, `loadIndex`, `extendQueue`, `bindDeckEvents`), `server/app.py` (`_proxy_direct_chunked`)
- **Síntoma:** al finalizar una canción, el reproductor se quedaba en espera (`is-buffering`) o en silencio sin iniciar la siguiente pista.
- **Causa:** el deck de reserva (`standbyDeck`) abría el stream desde el inicio de la canción actual y quedaba caducado/cortado al llegar el cambio; `playDeck` silenciaba errores de `play()`; no había vigilante de atasco (`waiting`/`stalled`); `_proxy_direct_chunked` en PC cortaba bloques intermedios sin renovar la URL; y Radio Infinita se detenía al alcanzar 200 elementos en la cola.
- **Solución:** precarga diferida del stream en `standbyDeck` solo en los últimos ~25 s con control de frescura (`<= 2 min`) y recarga limpia si falla `play()`; vigilante anti-atasco de 12 s (`waiting`/`stalled`) con reintento en el mismo punto y salto automático; renovación automática de URL en bloques intermedios en PC; y recorte de cola + extensión anticipada con límite de 8 s en Radio Infinita.
- **Cómo comprobarlo:** reproducir una canción larga, pausarla 3 min, reanudar hasta el final y comprobar que la siguiente pista arranca sola sin quedar cargando.
- **Relacionados:** [CASO-008](casos/CASO-008-reproduccion-continua-anti-reposo-y-apk.md).


## ERR-020 — La música se pausa sola con el tiempo como si entrara en reposo (Android/PC/Web)

- **Fecha:** 2026-12-25
- **Estado:** Resuelto
- **Dónde:** `android/app/src/main/java/app/sonora/android/SonoraService.kt`, `android/app/src/main/AndroidManifest.xml`, `js/audio.js` (`ensureAudioGraph`, `initAudio`), `desktop.py`
- **Síntoma:** tras varios minutos con la pantalla apagada en Android o con la ventana minimizada en PC/Web, la música se pausaba sola como si la app hubiera entrado en reposo.
- **Causa:** Android declaraba `WAKE_LOCK` pero nunca lo adquiría ni usaba `WifiLock`; `AudioContext` no se despertaba automáticamente al suspenderse (`statechange`/`visibilitychange`); y Windows WebView2 aplicaba ahorro agresivo a ventanas minimizadas sin evitar suspensión del sistema durante la escucha.
- **Solución:** `SonoraService` adquiere `PARTIAL_WAKE_LOCK` y `WifiLock` durante la reproducción con margen de gracia de 8 s en cambios de pista; `js/audio.js` reanuda `AudioContext` automáticamente ante `statechange` y `visibilitychange`; y `desktop.py` desactiva la congelación de WebView2 en segundo plano y mantiene el equipo despierto (`SetThreadExecutionState`) solo mientras suena música.
- **Cómo comprobarlo:** reproducir una cola de 10 pistas con pantalla apagada 20–30 min en Android y con ventana minimizada en Windows; la música debe continuar sin pausas.
- **Relacionados:** [CASO-008](casos/CASO-008-reproduccion-continua-anti-reposo-y-apk.md).


## ERR-021 — Android rechaza actualización APK con «el paquete no es válido»

- **Fecha:** 2026-12-25
- **Estado:** Resuelto
- **Dónde:** `android/app/src/main/java/app/sonora/android/MainActivity.kt` (`downloadAndInstallApk`), `tools/bump_version.py`, `.github/workflows/release.yml`, `android/app/build.gradle.kts`
- **Síntoma:** al pulsar Actualizar desde Sonora `v1.0.35` en Android, el instalador del sistema mostraba *«No se instaló la app porque parece que el paquete no es válido»*.
- **Causa:** las etiquetas `v1.0.35`–`v1.0.39` en GitHub apuntaban al código de `v1.0.34` (`versionCode = 35`), por lo que el APK publicado tenía un `versionCode` menor al instalado (`36`) y Android rechazaba la degradación. Además, `downloadAndInstallApk` no validaba integridad ZIP ni `versionCode` antes de abrir el instalador.
- **Solución:** `bump_version.py` ahora calcula `versionCode` estrictamente creciente basado en semver (`10100` para `v1.1.0`), `.github/workflows/release.yml` bloquea compilaciones si la etiqueta no coincide con `package.json`, y `MainActivity.kt` verifica descarga completa, cabecera ZIP, nombre de paquete y `versionCode >= instalado` antes de lanzar el instalador.
- **Cómo comprobarlo:** compilar y publicar `v1.1.0` (`versionCode = 10100`) e instalar sobre `v1.0.35` en Android; debe actualizar limpiamente sin error de paquete inválido.
- **Relacionados:** [CASO-008](casos/CASO-008-reproduccion-continua-anti-reposo-y-apk.md).

