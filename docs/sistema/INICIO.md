# Empieza aquí: cómo funciona Sonora

> Revisado 2026-12-22 (`v1.0.3`). Para la **foto ejecutiva de cómo funciona hoy** en 2 páginas, ver [ESTADO-ACTUAL.md](../ESTADO-ACTUAL.md). Si algo no coincide con el código, regístralo en [ERRORES.md](../ERRORES.md) y corrígelo.

## En una frase

**Sonora** es tu **reproductor de música personal sin anuncios y sin cuentas**, con interfaz en español, ecualizador de 10 bandas, letras, recomendaciones locales y modo sin conexión, disponible en navegador (PWA), app portable de Windows (`.exe`) y app Android (`.apk`).

## Las pantallas

| Pantalla (id interno) | Para qué sirve | Documento |
|---|---|---|
| **Principal** (`discover`) | Inicio con ambientes (*Relajación, Actívate, Concentración…*), mixes y recomendaciones según tus gustos | [Interfaz y Recomendador](modulos/INTERFAZ-Y-RECOMENDADOR.md) |
| **Buscar** (`search`) | Buscador de canciones y artistas en YouTube con sugerencias rápidas | [Interfaz y Recomendador](modulos/INTERFAZ-Y-RECOMENDADOR.md) |
| **Biblioteca** (`library`) | Historial reciente, artistas y descargas sin conexión | [Reproductor y Audio](modulos/REPRODUCTOR-Y-AUDIO.md) |
| **Favoritos** (`favorites`) | Tus canciones marcadas con "Me gusta" | [Interfaz y Recomendador](modulos/INTERFAZ-Y-RECOMENDADOR.md) |
| **Mis listas** (`playlists`) | Listas personalizadas creadas por ti o importadas desde YouTube Music | [Interfaz y Recomendador](modulos/INTERFAZ-Y-RECOMENDADOR.md) |

Además existen los paneles flotantes: **Reproductor / Cola**, **Letras (LRCLIB)**, **Ecualizador (10 bandas)** y **Ajustes** (apariencia, backend local, respaldos, importación y actualizaciones).

## Los principios que explican casi todo

1. **Sin cuentas ni servidores ajenos.** Tus favoritos, historial, playlists y perfil de gustos se guardan en tu propio dispositivo.
2. **Sin anuncios.** El audio se obtiene directamente desde tu equipo (Python + `yt-dlp` en PC) o desde tu teléfono (Kotlin + NewPipe en Android).
3. **Interfaz liviana sin compilación.** Los archivos web (`index.html`, `css/`, `js/`) se cargan directo en el navegador, en la ventana de Windows (`desktop.py`) y dentro del APK (`android/app/src/main/assets/www/`).
4. **Respaldo bajo tu control.** Puedes exportar o importar tu biblioteca en JSON, transferirla por código temporal (`/api/backup`) o traer tus gustos desde Google Takeout (`tools/import_takeout.py`).

## Dónde se guardan las cosas

| Qué | Dónde |
|---|---|
| Favoritos, listas, historial, gustos y ajustes | Almacén local del navegador (`localStorage`, claves `sonora:v1:*` vía `js/store.js`) |
| Pistas guardadas sin conexión | Caché local del navegador (`js/offline.js`) |
| Caché temporal de audio del servidor PC | `server/cache/audio/` (o `%LOCALAPPDATA%/Sonora/cache/audio/` en el `.exe`) |
| Cookies opcionales de YouTube (PC) | `server/cookies.txt` (o `%LOCALAPPDATA%/Sonora/cookies.txt` / variable `SONORA_COOKIES_FILE`) |

## Mapa de carpetas

| Carpeta | Qué hay |
|---|---|
| `js/` | Toda la lógica de la interfaz, reproductor, recomendador, almacenamiento y actualizaciones |
| `css/` | Estilos visuales (`base.css`, `layout.css`, `components.css`, `player.css`) |
| `server/` | Backend local en Python (`app.py`, FastAPI + `yt-dlp`) |
| `android/` | App Android nativa en Kotlin (`LocalSonoraServer.kt`, `SonoraExtractor.kt`, `AppUpdater.kt`) + copia web en `assets/www/` |
| `tools/` | Utilidades en Python: subir versión (`bump_version.py`), importar Google Takeout (`import_takeout.py`) e íconos (`make_icons.py`) |
| `scripts/` y `githooks/` | Verificador automático de documentación (`docs-check.mjs`) y hook `pre-commit` |
| `docs/` | Esta documentación: Memoria Viva, ley, casos, errores, manuales y guías de publicación |

Para el detalle rápido de reglas para la IA, ver [AGENT.md](../../AGENT.md). Palabras difíciles: [Glosario](GLOSARIO.md).
