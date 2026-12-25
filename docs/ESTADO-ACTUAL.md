# Memoria Viva — Cómo funciona Sonora hoy

**Última actualización:** 2026-12-25 · **Versión actual:** `v1.1.0` · **Manual por pantallas:** [INICIO.md](sistema/INICIO.md) · **Publicaciones:** [RELEASES-Y-ACTUALIZACIONES.md](RELEASES-Y-ACTUALIZACIONES.md)

## En resumen

- **Sonora** es un reproductor de música personal, sin anuncios y sin cuentas, que funciona en navegador (PWA), como app portable de escritorio en Windows (`.exe`) y como app Android (`.apk`).
- Este documento es la **foto real del sistema hoy** en 2 páginas, en español sencillo. Sirve para que tú y cualquier IA sepan cómo funciona Sonora sin leer código ni historiales viejos.
- **Regla de oro:** cada vez que un cambio modifique una función importante, se actualizan 2–3 líneas aquí en el mismo cambio.

---

## 1. Reproducción, Audio y Letras ([REPRODUCTOR-Y-AUDIO.md](sistema/modulos/REPRODUCTOR-Y-AUDIO.md))

- **Fuente principal:** YouTube, reproducido sin anuncios a través del backend local en PC (`yt-dlp`) o del extractor integrado en Android (`NewPipe`).
- **Controles, calidad y continuidad:** cola de reproducción con precarga fresca (~25 s antes del final), vigilante anti-atasco de 12 s (`stalled`/`waiting`), radio infinita sin tope oculto, recuperación automática de bloques en PC, auto-despertar del motor de audio (`AudioContext`), anti-reposo en Android (`WakeLock` + `WifiLock`) y Windows (WebView2 + `SetThreadExecutionState`), ecualizador de **10 bandas** con 10 perfiles, normalización limpia (`loudnessDb`), limitador de picos, prioridad **Opus 48 kHz** y lectura real de calidad (`/api/audio-info`).
- **Letras y sin conexión:** busca letras en [LRCLIB](https://lrclib.net) con respaldo automático en `lyrics.ovh` y caché local persistente (`sonora-lyrics-cache-v1`, 45 días, usable sin internet); permite guardar pistas para escuchar **100% sin internet** (`js/offline.js`) con portadas y letras locales, detección real de desconexión (incluyendo `.exe` y `.apk`), precarga automática de cola de descargas, búsqueda/mix offline y autocuración de duraciones `0:00`.
- **Sala Sonora (Escuchar juntos) y Sonora Chat:** conecta hasta **4 dispositivos** a la vez por WebRTC P2P (sin Supabase) con código corto de 6 letras + QR (`js/sync.js`, `js/qr.js`, `js/chat.js`), nombre obligatorio la primera vez, **Modo DJ**, ajuste **anti-eco**, **expulsión** y **relevo de anfitrión**, más **Sonora Chat** estilo WhatsApp/Telegram (burbujas agrupadas, reacciones rápidas, indicador «escribiendo…», bandeja deslizante en móvil / popover y mini-ventana flotante con burbuja traslúcida en PC/móvil, stickers `.webp` con importador nativo multi-WhatsApp en Android, alertas suaves y notificaciones nativas `MessagingStyle` en Android).
- **Sesión de YouTube en PC (`ERR-001` resuelto):** con `server/cookies.txt` activo en local (ignorado por git y renovable desde **Ajustes → Sesión de YouTube**), las pistas resuelven al primer intento en OPUS sin bloqueos anti-bot. Si las cookies caducan, basta subir un `cookies.txt` nuevo desde Ajustes.

## 2. Inicio, Ambientes y Recomendador ([INTERFAZ-Y-RECOMENDADOR.md](sistema/modulos/INTERFAZ-Y-RECOMENDADOR.md))

- **5 pantallas principales:** **Principal** (`discover`), **Buscar** (`search`), **Biblioteca** (`library`), **Favoritos** (`favorites`) y **Mis listas** (`playlists`).
- **Zona Video (estilo YouTube sin anuncios ni cuenta):** selector superior `Música | Video` (se recuerda al recargar), buscador inteligente fijo arriba en español con autocompletado y fechas de publicación (`hace X horas/días`), **Campana `🔔`** de estrenos, barra lateral estilo YouTube (*Inicio*, *Suscripciones* unificadas con buscador/gestión de canales y campanita individual por canal, *Tú*: Historial, Ver más tarde, Descargas offline, Listas de video, y *Tus suscripciones* con avatares reales), **Página de Canal** (banner, avatar, suscriptores, Videos *Más recientes/Populares* e Información), **Reproductor Sonora Pro** hasta **8K / 4K / 2K / 1080p** con audio maestro sincronizado, controles propios estilo YouTube, engranaje `⚙️` redondeado, **Ventana flotante (Document PiP / mini-ventana `on_top` / Android PiP)** con volumen y calidad integrados, **Dock-on-Scroll** automático, **Ver juntos** en Sala Sonora, **Comentarios** paginados, **Descargas offline** (`sonora-offline-video-v1`) y **Algoritmo Video v2** 100% separado de la música (`sonora:video:v1:`).
- **Buscador nivel YouTube Music:** autocompletado instantáneo en vivo (`/api/suggest` + recientes + biblioteca local), motor directo YouTube Music InnerTube con filtros (*Todo, Canciones, Videos, Álbumes, Playlists*), corrección ortográfica (*"¿Quizás quisiste decir…?"*), vista de álbumes/playlists completos (`/api/collection`), carga progresiva (`continuation`), re-ranking local con `recommender.js` y respaldo automático a `yt-dlp` (PC) / `NewPipe` (Android).
- **Ambientes en Principal:** 8 chips de estado de ánimo (*Relajación, Actívate, Concentración, Entrenamiento, Fiesta, Romance, Triste, Sueño*) más mixes y canciones recomendadas según tu historial.
- **Motor de recomendaciones local v2:** `js/recommender.js` aprende en tiempo real con retención continua (% escuchado, repeticiones y saltos rápidos `<5 s`), memoria de sesión de 45 min con re-ranking instantáneo de Radio, grafo de co-escucha (`coPlays`), fatiga por impresiones ignoradas, intención de búsqueda (`searchIntents`) y limpieza automática de sellos discográficos y colaboraciones (`feat.`), todo 100% en tu dispositivo.
- **Apariencia:** 4 colores de acento (*Coral* predeterminado con logo a juego, *Lima*, *Cian* y *Orquídea*).

## 3. Biblioteca, Respaldos e Importación desde YouTube Music

- **Todo en tu dispositivo:** favoritos, playlists, historial (hasta 60 pistas recientes), perfil de gustos y ajustes viven localmente (`localStorage` con prefijo `sonora:v1:`).
- **Transferencia cifrada E2E sin Firewall ni misma Wi-Fi (`js/transfer.js`):** en **Ajustes → Datos**, compartir por QR genera un código corto de 6 letras + QR que envía tu biblioteca y algoritmo cifrados con AES-GCM-256 mediante el proxy local `/api/transfer/relay/{topic}` hacia `ntfy.sh` (evitando el bloqueo `Origin` de navegador, con respaldo automático a red local `/api/backup` o archivo `.json`).
- **Importador de Google Takeout v2 (Música + Video):** `tools/import_takeout.py` soporta exportaciones en inglés y español de YouTube y YouTube Music, separa música y videos automáticamente y genera un respaldo unificado (`sonora-algoritmo-completo.json`) que importa favoritos, historial, playlists, retención estimada, grafo `coPlays`, intenciones de búsqueda y, en **Zona Video**, tus canales suscritos, historial de videos, gustos (`sonora:video:v1:taste`) y listas de video.

## 4. Backend local y App de escritorio Windows ([BACKEND-LOCAL.md](sistema/modulos/BACKEND-LOCAL.md))

- **Servidor local Python:** `server/app.py` (FastAPI + `yt-dlp` + `httpx`) sirve tanto la interfaz web como la API en el puerto `8787` (`iniciar-sonora.bat` para arrancar en 1 clic).
- **App portable `.exe`:** `desktop.py` + `construir-exe.bat` (PyInstaller + Edge WebView2) empaquetan Sonora en `dist/Sonora/Sonora.exe`, guardando datos en `%LOCALAPPDATA%/Sonora/`.
- **Caché, resiliencia y cookies:** el audio se proxea con soporte de adelanto/retroceso (`Range`/`206`), con caché opcional en `server/cache/audio/` (límite 1500 MB), caché ampliado de tendencias/relacionadas con respaldo ante fallos, pausa automática de prefetch ante `429` de YouTube, endpoints `/api/ytdlp/status` y `/api/ytdlp/update`, y soporte opcional de `cookies.txt` (`SONORA_COOKIES_FILE`, `%LOCALAPPDATA%/Sonora/cookies.txt` o `server/cookies.txt`).

## 5. App Android (APK) y Actualizaciones ([ANDROID-Y-ACTUALIZACIONES.md](sistema/modulos/ANDROID-Y-ACTUALIZACIONES.md))

- **Autónoma en el teléfono:** el APK (`app.sonora.android`) trae un servidor local propio en Kotlin (`LocalSonoraServer.kt` + `SonoraExtractor.kt` con NewPipe) y servicio en segundo plano (`SonoraService.kt`), además de **Compartir desde YouTube/WhatsApp → Sonora**, **vibración táctil suave**, **pantalla despierta en Letras**, **lector QR con cámara** y **accesos rápidos en el ícono**.
- **Auto-actualizador:** `js/updater.js` y `AppUpdater.kt` consultan primero `latest.json` desde el CDN de GitHub Releases (sin límite de 60 req/h de la API, con cooldown automático de 2 h y respaldo a la API de GitHub), descargan el APK con barra de progreso y abren el instalador de Android.
- **Publicación y vigilancia automática:** al subir una etiqueta `vX.Y.Z`, `.github/workflows/release.yml` compila y publica el APK + `latest.json` en GitHub Releases (y el instalador Electron si existiera `electron/main.js`), mientras `.github/workflows/youtube-health.yml` vigila a diario la extracción de YouTube con `yt-dlp`.
