# CASO-009 — Estación Sonora en Cloudflare (control de acceso, Auto-Demo 7 días, corte día 27 y licencias permanentes)

**Fecha:** 2026-12-26 · **Estado:** Aplicado · **Pendiente asociado:** [P-006](../../PENDIENTES.md)

## En resumen

- **Qué se hizo:** Se desplegó en vivo **Estación Sonora** en **Cloudflare** (`https://sonora-station.luiggiberaldi94.workers.dev`, \$0/mes y sin pausas por inactividad) junto con su base de datos D1 (`sonora-station-db`) y se conectó a Sonora (Web/PWA, Windows `.exe` y Android `.apk`).
- **Cómo beneficia al dueño:** Puedes ver quién está en línea, identificar de quién es cada licencia pidiendo su nombre al entrar, ofrecer **Auto-Demo de 7 días** anti-trampas (reloj en servidor + huella cifrada del dispositivo), cobrar mensualidades de **\$2 a tasa BCV todos los 27 de cada mes**, otorgar **licencias permanentes (VIP)**, encender/apagar **Zona Video** por usuario o globalmente y ajustar **todas las reglas en vivo** sin recompilar la app.
- **Impacto en el oyente:** Cero pérdida de calidad de audio ni velocidad (la música sigue directa desde cada dispositivo); si vence un mes o se suspende un acceso, favoritos, listas y descargas locales permanecen intactos.

---

## Cambios aplicados

1. **Cloudflare Worker + Base D1 (`cloudflare/station/`):**
   - [schema.sql](../../cloudflare/station/schema.sql): tablas `station_config` (100% configurable en vivo), `licenses` (`demo`, `monthly`, `permanent`), `devices` (huella cifrada y sello permanente `demo_used_at`) y `admin_auth` (clave maestra PBKDF2-SHA256 + cookies `HttpOnly`).
   - [worker.js](../../cloudflare/station/worker.js) y [admin-ui.js](../../cloudflare/station/admin-ui.js): API pública (`/api/station/health`, `/heartbeat`, `/start-demo`, `/activate`), API de dueño (`/api/admin/*`) y panel web privado 100% responsivo con paginación y menús desplegables redondeados desplegados en `https://sonora-station.luiggiberaldi94.workers.dev`.
2. **Conector y protección en Sonora (Web/PWA, PC y Android):**
   - [js/config.js](../../js/config.js): añadida `STATION_API_URL`.
   - [js/station.js](../../js/station.js): latido cada 30 s + chequeo al cambiar pista, pantalla de bienvenida/nombre/Auto-Demo/llave (`#stationGate`), pastilla discreta de aviso (`#stationWarnPill`), caché offline con antitrampa de retroceso de reloj y bloqueo de Zona Video de fábrica (`hidden` o `locked` según configuración en vivo).
   - [js/app.js](../../js/app.js), [js/video-views.js](../../js/video-views.js), [css/components.css](../../css/components.css) y [sw.js](../../sw.js): integración en arranque sin frenar reproducción, bloqueo real del selector de Video y shell offline actualizado.
   - [server/app.py](../../server/app.py) (`GET /api/device-id`) y [MainActivity.kt](../../android/app/src/main/java/app/sonora/android/MainActivity.kt) (`SonoraAndroid.getDeviceId()`): huella SHA-256 irreversible del equipo Windows/Android que sobrevive a reinstalaciones.
   - Copia web Android (`android/app/src/main/assets/www/`) sincronizada.

## Verificación

- Despliegue real en Cloudflare Worker `sonora-station` + D1 `2f7ae6fc-6238-4763-9f3b-16da6de319c0` verificado con `GET /api/station/health` (`ok: true`) y `GET /api/admin/auth/status` (`initialized: false`).
- Prueba E2E en vivo contra Cloudflare: `heartbeat` → `onboarding` (`can_auto_demo: true`), `start-demo` → `allowed: true`, `days_left: 7`, `video_allowed: false`, segundo intento de demo → bloqueado `HTTP 403`; registro de prueba limpiado en D1.
- Sintaxis JS (`node --check`), Python (`py_compile`) y `docs:check --strict` verificados.
- **No verificado:** compilación final de `.apk` y `.exe` nuevos ni prueba física en teléfono Android real (pendiente de empaquetado de la próxima versión).
