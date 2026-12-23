# CASO-007 — Algoritmo v2 (estilo TikTok / YouTube / Instagram) e importador Takeout completo

- **Fecha:** 2026-12-23
- **Estado:** Verificado
- **Módulos tocados:** `js/store.js`, `js/recommender.js`, `js/audio.js`, `js/views.js`, `js/app.js`, `tools/import_takeout.py`, `scripts/test-core.mjs`, `android/app/src/main/assets/www/js/`

## En resumen

Se actualizaron el motor de recomendaciones de Sonora (Fases 1 y 2 completas) para reaccionar en tiempo real como TikTok, YouTube e Instagram, y el importador de Google Takeout para soportar archivos en inglés/español, separar podcasts y generar un perfil musical completo de 11,644 escuchas.

## Qué cambia para el usuario

- **Aprende en tiempo real lo que quieres escuchar ahora:** si saltas 2 canciones de un artista o estilo (por ejemplo `live` o `remix`), Sonora lo enfría al instante durante esa sesión y re-ordena las siguientes canciones de tu Radio sin cortar la que suena.
- **Distingue entre oír de verdad y saltar rápido:** mide qué porcentaje real de cada canción escuchas, si retrocedes para repetir una parte (`replays`), si saltas en menos de 5 segundos (`fast_skip`), si la guardas en favoritos, listas, descargas o la buscas.
- **Transiciones coherentes (grafo de co-escucha):** recuerda qué artistas suelen sonar uno después del otro en tus sesiones y listas, igual que Spotify o YouTube Music.
- **Adiós a sugerencias repetitivas ignoradas:** si «Para ti» te muestra una canción 3 o más veces sin que la toques, la baja temporalmente para abrir espacio a música nueva.
- **Limpieza inteligente de artistas:** corrige canales de sellos discográficos (por ejemplo *Roadrunner Records* → *Nickelback*) y reconoce colaboraciones (`feat.` / `ft.`).
- **Importador de Google Takeout v2 (inglés y español):** extrae todo tu historial, búsquedas, suscripciones, biblioteca y playlists de YouTube/YouTube Music, separando automáticamente podcasts para que tu música no se mezcle con charlas.

## Verificación

- `npm test` (`scripts/test-core.mjs`): 21/21 pruebas en verde (incluida la nueva prueba `25` del Algoritmo v2).
- `tools/import_takeout.py` ejecutado sobre `c:\Users\luigg\Desktop\Takeout\YouTube and YouTube Music`: generó `sonora-algoritmo-musica.json` (844 KB, 500 canciones, 250 artistas, 120 nodos de co-escucha, 80 intenciones de búsqueda, 166 favoritos) y `sonora-algoritmo-videos.json`.
- Copia web de Android (`android/app/src/main/assets/www/js/`) sincronizada.
- App compilada `.exe` y `.apk` no reconstruidas en este cambio (solo código web/Android assets y pruebas automatizadas).
