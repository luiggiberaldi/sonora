# Registro de casos de cambio

Un caso es un trabajo grande (varios archivos, visible para el usuario, o que toca audio, backend, Android o datos del usuario). Reglas: [LEY-DOCUMENTACION.md](../LEY-DOCUMENTACION.md). Errores: [ERRORES.md](../ERRORES.md). Historia: [bitácora](../../bitacora.md).

## Convención

- **ID:** `CASO-NNN` correlativo de 3 dígitos. Nunca se reutiliza.
- **Archivo:** `CASO-NNN-slug-corto.md`.
- **Estados:** `Propuesto` · `En curso` · `Aplicado` · `Verificado` · `Revertido` · `Descartado`.
- **Fecha:** de registro (`AAAA-MM-DD`). Si es anterior, `"(reconstruido)"`.
- Un caso = un objetivo. Si un cambio posterior modifica uno anterior, se crea un caso nuevo y se enlaza.
- La fila nueva va al final de la tabla.

## Casos

| ID | Título | Fecha | Estado | Resumen |
|---|---|---|---|---|
| [CASO-001](CASO-001-sistema-documentacion.md) | Adopción del sistema de documentación de Precios al Día LAN | 2026-12-22 | Verificado | `AGENT.md`, Memoria Viva, ley, bitácora, errores, casos, pendientes, manual de módulos y guardia `docs:check`. |
| [CASO-002](CASO-002-auditoria-sonora.md) | Auditoría de Sonora | 2026-12-22 | Verificado | Informe archivado y propuesta pendiente de decisión en P-004. |
| [CASO-003](CASO-003-velocidad-audio.md) | Velocidad y calidad de audio | 2026-12-22 | Verificado | Mediciones archivadas y propuesta P-005 por decidir. |
| [CASO-004](CASO-004-sala-sonora-sincronizada.md) | Sala Sonora (Escuchar juntos) y Release `v1.0.7` | 2026-12-22 | Verificado | Sincronización de hasta 4 dispositivos (PC/móvil) con código + QR, Modo DJ, anti-eco, APK e instalador EXE `v1.0.7`. |
| [CASO-005](CASO-005-modo-offline-y-duraciones.md) | Modo 100% offline, cola de descargas y fin de duraciones `0:00` | 2026-12-22 | Aplicado | Detección real sin red, cola/mix/búsqueda 100% offline, autocuración de duraciones `0:00`, portadas locales y pulido de Cola. |
| [CASO-006](CASO-006-sonora-chat-whatsapp-y-burbuja.md) | Sonora Chat estilo WhatsApp/Telegram, burbuja flotante e importador Android | 2026-12-22 | Aplicado | `onShowFileChooser` en Android, bandeja desde abajo en móvil, popover/mini-ventana en PC, reacciones, «escribiendo…» y burbuja flotante. |
| [CASO-007](CASO-007-algoritmo-v2-tiktok-youtube.md) | Algoritmo v2 (estilo TikTok/YouTube/Instagram) e importador Takeout completo | 2026-12-23 | Verificado | Retención continua, memoria de sesión viva, re-ranking de Radio, grafo `coPlays`, fatiga de impresiones, `searchIntents`, limpieza de sellos/`feat.` e importador Takeout EN/ES con filtro de podcasts. |
| [CASO-008](CASO-008-reproduccion-continua-anti-reposo-y-apk.md) | Reproducción continua anti-atasco, anti-reposo y arreglo de instalación APK (`v1.1.0`) | 2026-12-25 | Aplicado | Vigilante anti-atasco de 12 s, precarga fresca, recuperación de bloques en PC, `WakeLock`/`WifiLock` en Android, anti-reposo en Windows y validación de APK/`versionCode` en `v1.1.0`. |
| [CASO-009](CASO-009-estacion-sonora-cloudflare.md) | Estación Sonora en Cloudflare (control de acceso, Auto-Demo 7d, corte día 27 y licencias permanentes) | 2026-12-26 | Aplicado | Worker + D1 en Cloudflare (`$0/mes`), panel privado 100% configurable en vivo, conector `js/station.js`, huella nativa PC/Android y Zona Video apagada de fábrica. |
