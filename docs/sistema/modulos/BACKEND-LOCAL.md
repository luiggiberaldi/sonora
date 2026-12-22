# Módulo: Backend Local (Python) y App de Escritorio Windows

> Revisado 2026-12-22. Archivos principales: `server/app.py`, `desktop.py`, `iniciar-sonora.bat`, `construir-exe.bat`, `tools/import_takeout.py`.

## Qué hace para el usuario

- `server/app.py` (FastAPI + `yt-dlp` + `httpx`) sirve tanto la web de Sonora como la API local en `http://127.0.0.1:8787` (búsqueda, descubrimiento por ambiente, pistas relacionadas, precarga en memoria, calidad de audio, proxy de audio con `Range` y respaldo temporal `/api/backup`).
- `iniciar-sonora.bat` enciende Sonora en 1 clic en Windows y abre el navegador.
- `desktop.py` y `construir-exe.bat` empaquetan Sonora como app portable de escritorio (`dist/Sonora/Sonora.exe`) usando PyInstaller y ventana nativa Edge WebView2 (guardando datos en `%LOCALAPPDATA%/Sonora/`).
- `tools/import_takeout.py` procesa una exportación de Google Takeout (YouTube + YouTube Music) y genera `sonora-algoritmo-musica.json` listo para importar en Sonora.

## Puntos sensibles

- **Cookies de YouTube (`ERR-001`):** si YouTube bloquea la IP pidiendo confirmar que no eres un bot, `_cookies_file()` busca `SONORA_COOKIES_FILE`, `%LOCALAPPDATA%/Sonora/cookies.txt` o `server/cookies.txt`. Nunca subir `cookies.txt` a Git.
- **Caché de audio:** limitada por defecto a `1500 MB` (`SONORA_CACHE_MAX_MB`), se poda sola cuando supera el tope.
