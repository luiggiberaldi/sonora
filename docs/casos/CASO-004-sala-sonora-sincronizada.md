# CASO-004 — Sala Sonora (Escuchar juntos) y Release `v1.0.7`

**Fecha:** 2026-12-22
**Estado:** Verificado

## En resumen

- **Qué se hizo:** se creó la función **Sala Sonora (Escuchar juntos)** para conectar hasta 4 dispositivos al mismo tiempo (PC + móvil, 2 móviles o 2 PCs) mediante código de 6 letras y código QR, con **Modo DJ** opcional y ajuste fino **anti-eco**.
- **Qué significa para el usuario:** puedes escuchar la misma canción sincronizada con otra persona o usar dos equipos a la vez sin cuentas ni anuncios, controlando todos o solo el anfitrión, y se generaron tanto el APK (`Sonora-v1.0.7.apk`) como el instalador de Windows (`Sonora-Setup-1.0.7.exe`).
- **Estado y siguiente paso:** compilado y verificado localmente en pruebas automáticas y empaquetadores; falta probar una sala real entre tus dos dispositivos físicos.

---

## 1. Qué pidió el dueño y qué cambió para el usuario

- Nuevo botón **«Escuchar juntos»** en la barra del reproductor (escritorio), en la cabecera superior (móvil) y en la pantalla completa (*Now Playing*).
- Ventana **Sala Sonora** con dos caminos claros: **Crear sala** (muestra código de 6 letras tipo `K7M-4P9` y código QR) o **Unirse con código**.
- Soporta hasta **4 dispositivos conectados** a la vez y muestra la lista en vivo con su latencia.
- Interruptor **«Modo DJ (solo yo controlo)»** exclusivo para quien crea la sala (por defecto todos controlan).
- Sincronización con arranque coordinado, corrección suave sin saltos bruscos, botón **«Emparejar ahora»**, aviso de un toque si el navegador bloquea el sonido automático y barrita **anti-eco (`-250 ms` a `+250 ms`)** para dos altavoces en la misma habitación.

## 2. Qué NO cambió

- Tus favoritos, listas, historial, descargas sin conexión, algoritmo de gustos y cookies de YouTube quedaron intactos.
- Si no abres una sala, Sonora funciona exactamente igual que antes.

## 3. Verificación y respaldo

- **Pruebas:** `node --check` en todos los archivos JS, `npm test` (12/12 en verde incluyendo generador QR y alineación de versiones `1.0.7`), `python tools/bump_version.py --check`, `npm run docs:check`, compilación real de `dist/Sonora-v1.0.7.apk` y `dist/Sonora-Setup-1.0.7.exe`. *No verificado:* prueba física de sala en vivo entre dos dispositivos reales.
- **Respaldo previo:** No aplica (no se modificaron datos locales del usuario).
- **Errores relacionados:** Ninguno.

---

## 4. Detalle técnico (referencia para la IA)

- Nuevos módulos sin dependencias externas: `js/sync.js` (señalización WebSocket PeerJS + `RTCPeerConnection`/`RTCDataChannel`, reloj NTP por mínimo RTT, corrección de deriva con `playbackRate` preservando tono y control de permisos) y `js/qr.js` (generador QR SVG Versiones 1–4 ECC-L).
- Integración en `js/audio.js` (`setSyncController`, `applySyncPlayback`), `js/overlays.js`, `js/app.js`, `js/icons.js`, `index.html`, `css/components.css`, `css/player.css`, `sw.js`, y copia sincronizada en `android/app/src/main/assets/www/`.
- Versión alineada en `1.0.7` (`versionCode = 8`) y `instalador-windows.iss`.
