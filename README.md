# Sonora

Reproductor de música personal, sin anuncios y sin cuentas, con interfaz en español. Funciona en **navegador (PWA)**, como **app portable de escritorio en Windows (`.exe`)** y como **app autónoma en Android (`.apk`)**.

Reproduce música desde **YouTube** sin anuncios, con letras sincronizadas ([LRCLIB](https://lrclib.net)), ecualizador de **10 bandas** con 10 perfiles, modo puro, normalización de volumen, cola de reproducción, radio infinita, descargas para escuchar **sin internet**, motor de recomendaciones 100 % local, respaldos JSON y transferencia entre equipos por **código QR**.

> **Documentación viva del proyecto:** [docs/ESTADO-ACTUAL.md](docs/ESTADO-ACTUAL.md) · [docs/sistema/INICIO.md](docs/sistema/INICIO.md) · [docs/RELEASES-Y-ACTUALIZACIONES.md](docs/RELEASES-Y-ACTUALIZACIONES.md)

---

## Plataformas y motores

| Plataforma | Cómo funciona | Motor de audio |
| --- | --- | --- |
| **Web / PWA** | Archivos estáticos (`index.html`, `css/`, `js/`, `sw.js`) sin paso de compilación | Backend local Python (`server/app.py` con FastAPI + `yt-dlp`) |
| **Windows (`.exe`)** | App portable (`desktop.py` + `construir-exe.bat`, Edge WebView2) | Mismo backend local embebido (`%LOCALAPPDATA%/Sonora/`) |
| **Android (`.apk`)** | App autónoma (`android/`), no depende de la PC para sonar | Servidor local Kotlin (`LocalSonoraServer.kt` + `NewPipe`) |

---

## Requisitos (modo PC / desarrollo)

- **Python 3.10 o superior** (probado con 3.12) en el `PATH`.
- **ffmpeg** opcional en el `PATH` (el backend lo detecta e informa en Ajustes).
- Conexión a Internet para buscar y reproducir pistas no descargadas.

---

## Arrancar en PC

### Forma fácil (Windows)

Haz doble clic en **`iniciar-sonora.bat`**. El script:

1. Comprueba que `python` esté disponible.
2. Instala las dependencias de `server/requirements.txt` si faltan.
3. Arranca el servidor local en `http://127.0.0.1:8787` y abre Sonora en el navegador.

Para detenerlo, cierra la ventana de la consola o pulsa `Ctrl+C`.

### A mano (Windows, macOS o Linux)

```bash
cd sonora
python -m pip install -r server/requirements.txt
python server/app.py
```

Después abre <http://127.0.0.1:8787>. El servidor sirve la interfaz y la API en el mismo origen.

### Desde el móvil en la misma Wi-Fi (sin instalar el APK)

El servidor escucha en `0.0.0.0`, así que al arrancar verás en la consola una dirección tipo `http://192.168.1.50:8787/`. Puedes abrirla desde el navegador del teléfono o transferir tu biblioteca mediante el **código QR** desde Ajustes.

### App portable de Windows (`.exe`)

Ejecuta `construir-exe.bat` (usa PyInstaller + Edge WebView2) para generar `dist/Sonora/Sonora.exe`.

---

## Pantallas y funciones principales

- **5 pantallas principales:** **Principal** (8 ambientes: *Relajación, Actívate, Concentración, Entrenamiento, Fiesta, Romance, Triste, Sueño* + mixes locales), **Buscar**, **Biblioteca**, **Favoritos** y **Mis listas** (con paginación en listas largas).
- **Audio de alta fidelidad:** ecualizador de **10 bandas** (`32 Hz` a `16 kHz`) con 10 perfiles (*Plano, Estudio, Rock, Pop, Electrónica, Hip-Hop, Jazz, Voz, Graves +, Nocturno*), modo puro, normalización, limitador anti-saturación y transiciones suaves.
- **Modo sin conexión:** guarda canciones en el dispositivo (`js/offline.js`) con validación real de formato e integridad para escuchar sin red.
- **Respaldos e importación:** exportación/importación JSON, transferencia temporal por código QR (10 min, hasta 2 MB) e importador de Google Takeout (`tools/import_takeout.py`).
- **Apariencia:** 4 colores de acento (*Lima, Coral, Cian, Orquídea*).

---

## Caché y cookies de YouTube (PC)

- **Audio y caché:** YouTube se proxea directamente en bloques `Range`/`206` para adelantar/retroceder sin bloqueos de velocidad, con caché opcional en disco (`server/cache/audio/`, límite por defecto `1500 MB`).
- **Cookies opcionales:** si YouTube pide verificación (*«confirm you're not a bot»*), puedes subir un archivo `cookies.txt` desde **Ajustes → Sesión de YouTube** (o guardarlo en `%LOCALAPPDATA%/Sonora/cookies.txt`, `server/cookies.txt` o `SONORA_COOKIES_FILE`), o seleccionar lectura directa desde Firefox.
- **Actualizar `yt-dlp`:** si YouTube cambia algo, actualiza con `python -m pip install -U yt-dlp` y reinicia el servidor.

---

## Variables de entorno

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `SONORA_HOST` | `0.0.0.0` | Interfaz de red donde escucha el backend |
| `SONORA_PORT` | `8787` | Puerto local del servidor |
| `SONORA_NO_BROWSER` | *(vacío)* | `1` evita abrir el navegador al arrancar |
| `SONORA_CACHE_MAX_MB` | `1500` | Límite máximo de caché de audio en disco |
| `SONORA_COOKIES_FILE` | *(auto)* | Ruta manual a un archivo `cookies.txt` |
| `SONORA_COOKIES_BROWSER` | *(vacío)* | Navegador para leer cookies (`firefox`, etc.) |

---

## API del backend local

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/health` | Estado del servidor, versión, `yt-dlp`, `ffmpeg`, cookies y caché |
| `GET` | `/api/discover` | Tendencias y ambientes por región/género |
| `GET` | `/api/search` | Búsqueda en YouTube (1–30 resultados, caché en memoria y deduplicación en vuelo) |
| `GET` | `/api/related` | Canciones relacionadas para mixes y radio infinita |
| `GET` | `/api/prefetch` / `/api/audio-info` | Preparación compartida y metadatos reales de calidad de audio |
| `GET`/`HEAD` | `/api/stream` | Streaming de audio con soporte `Range`/`206` |
| `POST`/`GET` | `/api/backup` | Transferencia temporal de respaldo por código QR |
| `GET`/`POST` | `/api/cookies/*` y `/api/taste` | Gestión de cookies y respaldo local del perfil de gustos (PC) |

---

## Atajos de teclado

| Tecla | Acción |
| --- | --- |
| `Espacio` | Reproducir / pausar |
| `/` | Ir a Buscar y enfocar el campo |
| `←` / `→` | Retroceder / avanzar 5 s |
| `↑` / `↓` | Subir / bajar volumen |
| `M` | Silenciar |
| `S` | Aleatorio |
| `R` | Cambiar repetición |
| `L` | Me gusta / quitar de favoritos |
| `Q` | Abrir / cerrar la cola |
| `Esc` | Cerrar diálogos |

---

## Privacidad

- Sonora no usa cuentas ni servidores externos propios. Tus favoritos, listas, historial, gustos y ajustes viven en tu dispositivo (`localStorage` con prefijo `sonora:v1:` y caché offline).
- `sw.js` solo guarda la carcasa de la app para abrir sin internet; nunca cachea llamadas a `/api/` ni streams de audio.
- Nunca subas `cookies.txt`, archivos personales de Takeout ni llaves de firma Android (`keystore.properties`, `*.keystore`, `*.jks`).

---

## Comandos útiles de mantenimiento

```bash
python server/app.py                  # Arranca Sonora local (http://127.0.0.1:8787)
npm run docs:check                    # Valida enlaces, casos, errores y mapa documental
python tools/bump_version.py --check  # Comprueba que las versiones estén alineadas
python tools/bump_version.py X.Y.Z    # Sube la versión en todos los componentes
```

## Licencia y uso

Proyecto personal y no comercial. El código es tuyo; la música y las carátulas pertenecen a sus autores y plataformas.
