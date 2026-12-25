# PENDIENTES — cambios por hacer en Sonora

> **Para el agente:** si te piden "busca los cambios pendientes", empieza aquí. Cada entrada tiene un ID `P-NNN`, un estado y los pasos. Al terminar una: estado `Hecho (fecha)`, enlaza la bitácora y el caso, y muévela a **Hechos**. Nunca borres una entrada.
>
> Existe por la regla 7 de [docs/LEY-DOCUMENTACION.md](docs/LEY-DOCUMENTACION.md): lo que no se decide en el momento se anota aquí con fecha.

## Resumen

| ID | Qué | Origen | Estado |
|---|---|---|---|
| P-001 | Resolver el bloqueo anti-bot de YouTube en PC (`cookies.txt` o cookies del navegador en `server/app.py`) | ERR-001, 2026-12-22 | Hecho (2026-12-22) |
| P-002 | Actualizar `README.md` y alinear versiones del proyecto | Revisión inicial, 2026-12-22 | Hecho (2026-12-22) |
| P-003 | Decidir si se activa el hook `githooks/pre-commit` (`git config core.hooksPath githooks`) para validar la documentación en cada commit | CASO-001, 2026-12-22 | Hecho (2026-12-22) |
| P-004 | Decidir el alcance de la [corrección general](docs/propuestas/2026-12-22-correccion-general-sonora.md) | CASO-002, 2026-12-22 | En curso (Fases 1, 2 y 3 aplicadas) |
| P-005 | Evaluar [velocidad sin pérdida de calidad ni fluidez](docs/propuestas/2026-12-22-velocidad-y-calidad-audio.md) | CASO-003, 2026-12-22 | En curso (PC/Web completo; falta probar en dispositivos) |
| P-006 | Definir y construir la [Estación Sonora](docs/plans/2026-12-22-estacion-control-sonora.md) (mensualidades `+30 días`, Video apagado de fábrica activable, demo 3 días, presencia y baneo) | Auditoría `/auditar-sonora`, 2026-12-22 | Pendiente de decisión |
| P-007 | Construir la [Zona Video en Sonora](docs/plans/2026-12-23-zona-video-sonora.md) (estilo YouTube sin anuncios ni cuenta, ventana flotante en PC/Android y Ver juntos en Sala Sonora) | Auditoría `/auditar-sonora`, 2026-12-23 | Hecho (2026-12-23 · `v1.0.33` compilada en `.exe` y `.apk`) |
| P-008 | Descarga de álbum/playlist completa en 1 toque y «Descargas inteligentes» automáticas en Wi-Fi | Propuesta de mejoras Spotify/YTM, 2026-12-25 | Pendiente |
| P-009 | Reproducción de archivos locales (MP3/FLAC) y compartir playlists por enlace/código corto | Propuesta de mejoras Spotify/YTM, 2026-12-25 | Pendiente |

---

## P-004 · Propuesta de corrección general

Revisar la [auditoría de 20 puntos](docs/auditorias/AUDITORIA-SONORA-2026-12-22.md) y la [propuesta en cuatro fases](docs/propuestas/2026-12-22-correccion-general-sonora.md). **Fases 1, 2 y 3 aplicadas:** resueltos y verificados en pruebas aisladas `ERR-002` a `ERR-013` (todos los errores de `CASO-002`, con copia web Android sincronizada y `bump_version.py --check` limpio; pendiente validación final en navegador, `.exe` y teléfono Android físico). Queda pendiente la fase 4 (pruebas repetibles y revisión visual en los 4 tamaños). P-001 y P-002 (`README.md`) mantienen su seguimiento.

---

## P-005 · Velocidad de inicio y calidad de audio

Las [pruebas reales](docs/auditorias/AUDITORIA-VELOCIDAD-AUDIO-2026-12-22.md) sitúan la mayor espera en obtener la dirección musical. **Aplicados (`12`, `03`, `10`, `04`, `08`, `06`, `05` y `02`):** preparación compartida, caché acotado con purga de vencidas, diagnóstico local ligero, recomendaciones aplazadas al arrancar, búsquedas idénticas compartidas, información real en descargas offline, paginación obligatoria en listas/Buscar, dropdown redondeado en Ajustes y anticipación acotada (copia web Android sincronizada; compilación APK y prueba física pendientes). Quedan pendientes solo las medidas de prueba física en dispositivo (`01`, `07`, `11`, `09`). Coordinar con P-001 y la fase 1/2 de P-004. Descartar cambios que deterioren calidad, estabilidad o rendimiento general.

---

## P-006 · Estación Sonora (mensualidades, Video activable, demo 3 días y baneo)

Plan actualizado el 2026-12-25 en [docs/plans/2026-12-22-estacion-control-sonora.md](docs/plans/2026-12-22-estacion-control-sonora.md). Incluye **prueba gratis inteligente de 3 días** con reloj en servidor (Supabase), **lógica de mensualidad** (`+30 días` / `+3 meses` / `+1 año` / `Permanente` sin cambiar de llave ni borrar biblioteca), **Zona Video desactivada de fábrica** con interruptor individual por usuario (`Video ON/OFF`) e interruptor global de emergencia, huella cifrada del dispositivo en Android/Windows (resiste reinstalación y cambio de hora) y antitrampa en modo avión. Falta decidir: (1) nivel de control (**Opción A/B/C**), (2) si la prueba de 3 días entra por Auto-Demo o solo llave demo, (3) si sin Video queda invisible o con candado `Video 🔒`, y (4) si la Estación muestra información mínima o extendida. Sin impacto en calidad de audio, velocidad ni biblioteca local.

---

## P-008 · Descarga de álbum/playlist completa y «Descargas inteligentes»

Añadir botón directo **«Descargar álbum completo»** dentro de la vista de álbumes/colecciones (reutilizando `downloadTracksBatch` con barra de progreso y cancelación limpia) y una opción opcional en Ajustes de **Descargas inteligentes** (descarga automática en Wi-Fi de tus últimas 20 canciones más repetidas con límite configurable de espacio).

---

## P-009 · Archivos de música locales (MP3/FLAC) y compartir playlists

Permitir importar y reproducir archivos de audio locales guardados en el dispositivo (MP3, FLAC, M4A, OGG/OPUS) integrándolos con el ecualizador de 10 bandas y playlists, y añadir un botón **«Compartir lista»** que genere un código/enlace corto cifrado (vía el relay E2E existente en `js/transfer.js`) para enviar una playlist por WhatsApp.

---

## Hechos

- **P-007 — Hecho (2026-12-23):** **Zona Video completa en `v1.0.33`** (PC/Web, Windows `.exe` y Android `.apk`): buscador en español con fechas de publicación (`youtubei`), Página de Canal, Suscripciones unificadas con campanita por canal, Reproductor Pro hasta 8K con audio maestro y Document PiP, Dock-on-Scroll, Comentarios, Descargas offline, Algoritmo Video v2, respaldo/Takeout unificado Música + Video y arnés automático de video (`scripts/test-video.mjs`, `28/28` pruebas en verde). Compilados `dist/Sonora-Setup-1.0.33.exe` y `dist/Sonora-v1.0.33.apk`. Registrado en [bitacora.md](bitacora.md).
- **P-003 — Hecho (2026-12-22):** activado el guardia automático `githooks/pre-commit` (`git config core.hooksPath githooks`) para validar enlaces y documentación antes de cada commit. Registrado en [bitacora.md](bitacora.md).
- **P-001 — Hecho (2026-12-22):** `ERR-001` verificado y cerrado con `server/cookies.txt` local activo (ignorado en `.gitignore`): 3 de 3 canciones públicas resueltas al primer intento en OPUS (`131–133 kbps`), cero reintentos anti-bot y mediana de resolución en `3,87 s`. Registrado en [docs/ERRORES.md](docs/ERRORES.md) y [bitacora.md](bitacora.md).
- **P-002 — Hecho (2026-12-22):** `README.md` actualizado al funcionamiento real de Sonora (YouTube, Web/PWA, Windows `.exe`, Android `.apk`, EQ 10 bandas, offline y QR; sin menciones viejas a Audius/SoundCloud) y versiones alineadas en `1.0.3` verificadas con `python tools/bump_version.py --check`. Registrado en [bitacora.md](bitacora.md).
