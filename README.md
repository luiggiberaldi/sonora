# Sonora

Reproductor de música personal, sin anuncios y sin cuentas, con interfaz en español e instalable como PWA. Reúne en un solo sitio **Audius**, **YouTube** y **SoundCloud**, con letras (LRCLIB), ecualizador, cola, radio infinita, favoritos, listas e historial.

No tiene paso de compilación: son archivos estáticos (`index.html`, `css/`, `js/`, `icons/`, `manifest.webmanifest`, `sw.js`) más un pequeño **backend local** opcional en Python que aporta YouTube y SoundCloud mediante `yt-dlp`.

## Fuentes

| Fuente | Cómo suena | Necesita |
| --- | --- | --- |
| **Audius** | Directo desde la API pública de Audius | Nada |
| **YouTube** | A través de tu backend local (`yt-dlp`) | Backend encendido |
| **SoundCloud** | A través de tu backend local (`yt-dlp` + `ffmpeg`) | Backend encendido |

Las letras se buscan en [LRCLIB](https://lrclib.net). Si el backend está apagado, Sonora sigue funcionando con Audius; YouTube y SoundCloud avisarán de que el backend local no está disponible.

## Requisitos

- **Python 3.10 o superior** (probado con 3.12) en el `PATH`.
- **ffmpeg** en el `PATH` (necesario para el audio de SoundCloud; el backend lo detecta y lo indica en Ajustes).
- Conexión a Internet.

## Arrancar

### Forma fácil (Windows)

Haz doble clic en **`iniciar-sonora.bat`**. El script:

1. Comprueba que `python` existe.
2. Instala las dependencias de `server/requirements.txt` la primera vez si faltan.
3. Arranca el backend en `http://127.0.0.1:8787` y abre Sonora en el navegador.

Para detenerlo, cierra la ventana de la consola o pulsa `Ctrl+C`.

### A mano (Windows, macOS o Linux)

```bash
cd sonora
python -m pip install -r server/requirements.txt
python server/app.py
```

Después abre <http://127.0.0.1:8787>. El backend sirve la PWA y la API en el mismo origen, así que no hay líos de CORS ni de puertos.

### Solo frontend (sin backend)

Puedes servir la carpeta con cualquier servidor estático (por ejemplo `python -m http.server 4173`) y abrirla en el navegador. Audius funciona; YouTube y SoundCloud mostrarán un aviso indicando que el backend local no está disponible. El backend local escucha por defecto en el puerto `8787` de tu equipo, así que si sirves la PWA en otro puerto, el frontend lo buscará ahí automáticamente (o puedes escribir su URL en **Ajustes → Backend local**).

### Desde el móvil (misma Wi-Fi)

El backend escucha en `0.0.0.0`, así que al arrancar verás en la consola una dirección tipo `http://192.168.1.50:8787/`. Ábrela en el móvil (acepta el aviso del firewall de Windows en redes privadas la primera vez) e instálala como app desde el navegador. En ese caso el backend se detecta solo, porque la página y la API comparten origen.

## Ajustes de Sonora

- **Backend local · YouTube y SoundCloud**: muestra el estado (`Conectado`, `Sin conexión`, `Comprobando…`) y la versión de `yt-dlp`/`ffmpeg`. El campo de URL es opcional: vacío usa la dirección automática; si lo rellenas, pulsa **Probar y guardar** para comprobar la conexión antes de usarla.
- **Apariencia**: color de acento.
- **Reproducción**: radio infinita.
- **Ecualizador**: 5 bandas, presets y ajuste manual.
- **Datos y privacidad**: borrar todos tus datos locales.

## Caché y cookies del backend

- **Caché de audio**: SoundCloud (y los casos HLS) se descargan una vez a `server/cache/audio/` y luego se sirven desde disco con soporte de `Range` (puedes pausar, buscar y reanudar). YouTube se proxea directamente sin ocupar disco. La caché se poda automáticamente al superar **1500 MB** (configurable). Puedes borrar `server/cache/audio/` en cualquier momento con el servidor parado.
- **Cookies de YouTube (opcional)**: si YouTube pide verificación ("confirma que no eres un robot"), exporta las cookies de tu navegador en formato Netscape a `server/cookies.txt` o indica otra ruta con `SONORA_COOKIES_FILE`. El estado se ve en `GET /api/health` (`cookies: true/false`).
- **Actualizar yt-dlp**: si YouTube o SoundCloud dejan de funcionar tras un cambio de sus plataformas, actualiza con `python -m pip install -U yt-dlp` y reinicia el backend.

## Variables de entorno

| Variable | Por defecto | Uso |
| --- | --- | --- |
| `SONORA_HOST` | `0.0.0.0` | Interfaz en la que escucha el backend (`127.0.0.1` para limitarlo a tu PC) |
| `SONORA_PORT` | `8787` | Puerto del backend |
| `SONORA_NO_BROWSER` | (vacío) | `1` evita abrir el navegador automáticamente al arrancar |
| `SONORA_CACHE_MAX_MB` | `1500` | Tamaño máximo de la caché de audio en disco |
| `SONORA_COOKIES_FILE` | `server/cookies.txt` | Ruta a un `cookies.txt` para `yt-dlp` |

Con `SONORA_PORT` distinto de `8787`, si sirves la PWA desde otro origen recuerda ajustar la URL del backend en Ajustes.

## API del backend

| Método | Ruta | Descripción |
| --- | --- | --- |
| `GET` | `/api/health` | Estado, versión de `yt-dlp`, `ffmpeg`, cookies y estadísticas de caché |
| `GET` | `/api/search?source=youtube\|soundcloud&q=...&limit=...` | Búsqueda normalizada (`source`, `id`, `title`, `artist`, `duration`, `artwork`, `pageUrl`) |
| `GET`/`HEAD` | `/api/stream?source=youtube\|soundcloud&id=...` | Audio con `Range`/`206`. YouTube: proxy directo con reintento si la URL caduca. SoundCloud: descarga a caché y servicio desde disco |

Detalles de comportamiento:

- Límite de `limit` en búsqueda: 1–30 (por defecto 15); la respuesta se cachea en memoria 5 minutos.
- Los **directos** de YouTube (radios 24 h) se excluyen de los resultados y, si se piden por id, devuelven `502` con un mensaje claro.
- Validación estricta de `source`, `q` e `id` (`400` si no son válidos).
- CORS abierto (`*`) para poder usar la PWA servida desde otro origen.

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

## Privacidad

- Sonora no tiene cuentas ni servidores propios. Tus ajustes, favoritos, listas, historial y cola viven en `localStorage` de tu navegador (claves `sonora:v1:*`).
- Las búsquedas de Audius van directamente desde tu navegador a su API; las letras van a LRCLIB; las carátulas se cargan desde sus CDN.
- YouTube y SoundCloud se piden a tu backend local, que usa `yt-dlp` desde tu propio equipo.
- El service worker solo cachea el shell de la app para abrirla sin conexión. Las llamadas a `/api/`, el audio y las APIs externas nunca se cachean.

## Estructura

```text
sonora/
├─ index.html                 Interfaz (PWA)
├─ manifest.webmanifest
├─ sw.js                      Service worker (shell offline; ignora /api/)
├─ iniciar-sonora.bat         Lanzador para Windows
├─ css/                       base, layout, components, player
├─ js/                        config, bus, utils, icons, store, api, ui, audio, views, overlays, app
├─ icons/
├─ tools/make_icons.py        Genera los iconos PNG a partir del SVG
└─ server/
   ├─ app.py                  Backend FastAPI (yt-dlp + httpx)
   ├─ requirements.txt
   ├─ cache/audio/            Caché de audio (se crea sola)
   └─ cookies.txt             Opcional
```

## Limitaciones y notas honestas

- **YouTube y SoundCloud no usan API oficial**: `yt-dlp` extrae el audio de la web. Puede fallar temporalmente si las plataformas cambian algo o limitan tu IP; actualizar `yt-dlp` suele resolverlo. Úsalo para escucha personal y respeta las condiciones de cada servicio.
- **SoundCloud descarga la pista entera la primera vez** (incluidos mixes largos), así que la primera reproducción puede tardar; después queda en caché local. La precarga automática está desactivada para fuentes locales precisamente por eso.
- **YouTube en directo no se reproduce** (se filtra en búsqueda). Los vídeos `was_live` (directos ya terminados) sí funcionan.
- La **radio infinita** con una semilla de YouTube o SoundCloud añade más resultados del mismo artista desde esa fuente; si no encuentra novedades o el backend no responde, recurre a las tendencias de Audius.
- **Sin sincronización entre dispositivos**: cada navegador guarda sus propios datos. En el móvil, los datos son los del navegador del móvil.
- **Docker / despliegue**: no se incluye configuración; el backend es un único proceso Python con `ffmpeg`, fácil de contenedorizar más adelante si hiciera falta.

## Licencia y uso

Proyecto personal y no comercial. El código es tuyo; la música y las carátulas pertenecen a sus autores y plataformas.
