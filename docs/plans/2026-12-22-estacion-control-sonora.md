# Plan · Estación Sonora (Cloudflare · Mensualidades, Video activable, Auto-Demo 7 días y baneo)

**Fecha:** 2026-12-22 (actualizado 2026-12-26) · **Pendiente asociado:** [P-006](../../PENDIENTES.md) · **Estado:** Listo para implementar (esperando luz verde del dueño)

## En resumen

- **Qué resuelve:** Hoy Sonora funciona 100% dentro del equipo de cada persona (como un reproductor portátil sin conexión a una central), por lo que no puedes controlar quién usa la app, cobrar mensualidades, decidir quién tiene **Zona Video** ni banear a alguien.
- **Qué proponemos:** Crear **Estación Sonora**, un panel privado de dueño alojado y gestionado 100% en **Cloudflare** (*Workers + base de datos D1 + Pages*, una caseta central en internet que **nunca se duerme ni se pausa** en el plan gratis y responde en milisegundos desde cualquier país) con **Auto-Demo gratis de 7 días** anti-trampas (con interruptor para encender/apagar cuando quieras), **mensualidad de \$2 a tasa BCV con fecha fija de pago los 27 de cada mes** (renovación en 1 toque sin cambiar de llave), **Zona Video desactivada de fábrica** (activable por usuario o globalmente) y baneo en vivo en segundos.
- **Regla de oro:** **Todo configurable en vivo desde la Estación** (sin recompilar `.apk` ni `.exe` para cambiar días de demo, precio, día de corte, modo de Video o avisos), cero impacto en la calidad de audio, cero demoras al pulsar Play, interfaz 100% responsiva (con paginación y menús desplegables redondeados) y sin borrar la biblioteca local de nadie.

---

## 1. Todo configurable en vivo desde Estación Sonora (sin recompilar la app)

En lugar de dejar reglas fijas dentro del `.apk` o `.exe`, **Estación Sonora** tendrá una pestaña **Configuración** guardada en Cloudflare D1 que controla el comportamiento de todas las apps al instante (en el siguiente latido):

| Ajuste configurable en vivo | Valor inicial por defecto | Qué puedes cambiar con 1 clic |
|---|---|---|
| **Auto-Demo (interruptor + días)** | **ON · 7 días** | Encender/apagar Auto-Demo y cambiar la duración (`3`, `7`, `15` días, etc.). |
| **Tarifa y tasa** | **\$2 · tasa BCV** | Cambiar monto, texto de tasa, WhatsApp y datos de pago visibles al cobrar. |
| **Día de corte mensual** | **Día 27** | Cambiar el día fijo de pago (`1` al `28`) y cuántos días antes avisar (por defecto `3`, desde el día `24`). |
| **Modo de Video sin permiso** | **Invisible** *(alternable a `Video 🔒`)* | Elegir en vivo si quienes no tienen Video ven la app solo de Música o ven la pestaña con candado + mensaje editable. |
| **Video global (emergencia)** | **ON** *(respeta el `ON/OFF` de cada usuario)* | Apagar Zona Video en todas las apps de golpe para mantenimiento. |
| **Nivel de acceso y modo offline** | **Llave + tolerancia offline** | Alternar entre acceso abierto/llave y ajustar horas sin internet (`24 h` demo / `72 h` mensual). |
| **Detalle en vivo en la Estación** | **Estado + reproduciendo** | Activar o desactivar si las apps reportan si están reproduciendo música en ese momento. |
| **Mantenimiento y versión mínima** | **Apagado** | Pausar acceso global con aviso personalizado o pedir actualización a versiones viejas. |

---

## 2. Lógica de mensualidades (\$2 a tasa BCV · corte fijo: todos los 27 de cada mes)

Cada llave/usuario guarda en **Cloudflare D1** su **plan**, su **fecha de vencimiento (`expires_at`)** y su permiso de **Video (`video_enabled`)**, siempre validados con la hora real del servidor. **Todas las mensualidades cuestan \$2 a tasa BCV y tienen fecha fija de pago y corte el día 27 de cada mes (23:59).**

| Plan / Estado | Precio / Vigencia | Qué incluye | Cómo lo gestionas tú |
|---|---|---|---|
| **Prueba gratis (Auto-Demo)** | Gratis · **7 días** desde instalación | Solo Música (Video apagado de fábrica) | Automático al instalar (con interruptor ON/OFF en tu Estación) |
| **Mensual Música** | **\$2 a tasa BCV** · Hasta el **27 de cada mes** | Música completa sin anuncios (Video apagado) | Botón **`Pagar mes (→ 27)`** en tu Estación |
| **Mensual Full** | **\$2 a tasa BCV** *(o monto configurable)* · Hasta el **27 de cada mes** | Música + **Zona Video** habilitada | Botón **`Pagar mes (→ 27)`** + interruptor **Video ON** |
| **Permanente (VIP / Dueño)** | Sin costo · Sin vencimiento | Música (+ Video opcional) | Botón **Permanente** |

**Cómo funciona el día a día del corte los 27:**
1. **Renovación en 1 toque sin cambiar de llave:** cuando un usuario te paga los **\$2 a tasa BCV** el día **27** (o unos días antes), entras a tu Estación, buscas su nombre y pulsas **`Pagar mes (→ próximo 27)`** (también tendrás **`+3 meses`** y **`+1 año`** alineados al día 27).
   - Si paga **antes del 27** o el mismo **27**, su vencimiento salta automáticamente al **27 del mes siguiente** (nunca pierde días pagados).
   - Si ya estaba vencido después del 27, queda cubierto hasta el **próximo 27** (y si se suma pocos días antes del 27, puedes extenderle al 27 del mes siguiente en 1 clic).
   - Su Sonora se reactiva sola en el siguiente latido (máximo 15–30 segundos, o al instante al tocar *Reintentar* / abrir la app) sin tener que pegar ninguna clave nueva.
2. **Aviso amable antes del corte:** desde el **día 24** (3 días antes del 27) —o los últimos **2 días** del Auto-Demo de 7 días— aparece una pastilla discreta (*«Tu mensualidad (\$2 a tasa BCV) vence el 27»* / *«Prueba: te quedan 2 días»*). Nunca tapa el reproductor ni corta canciones a medias.
3. **Vencimiento sin pérdida de datos:** al pasar el **27** sin pago (o al terminar los 7 días de prueba), pausa la reproducción y muestra una pantalla clara (*«Tu mensualidad venció el 27 · \$2 a tasa BCV»* o *«Tu prueba de 7 días terminó»*, con botón directo a tu WhatsApp para reportar el pago y renovar). Favoritos, listas, historial, gustos y descargas offline **quedan 100% intactos** esperando el pago.
4. **Sin internet durante el mes:** si la persona tiene su mensualidad vigente y sale sin internet, sigue escuchando sus descargas offline normalmente; solo pide reconectar brevemente si pasa el día 27 o supera la tolerancia offline configurada (ej. 72 h).

---

## 3. Zona Video apagada de fábrica y activable

- **Desactivada de fábrica (`video_enabled = false`):** toda instalación nueva arranca solo con **Música** (sin el selector `Música | Video` ni vistas de Video activas).
- **Interruptor individual por usuario:** en cada ficha de tu Estación Sonora hay un interruptor **«Habilitar Video»**. Al encenderlo, el botón `Video` aparece en la app de esa persona en el siguiente latido (máx. 15–30 s o al instante al reabrir); al apagarlo (por ejemplo si el mes siguiente paga solo Música), desaparece automáticamente **sin borrar** sus canales ni listas de video locales por si vuelve a activarlo después.
- **Interruptor global de emergencia (`global_video_enabled`):** permite apagar Video en todas las apps a la vez en 1 clic si algún día necesitas mantenimiento.
- **Validación en servidor:** el permiso real de Video viene de **Cloudflare Workers + D1**, por lo que modificar el almacenamiento local del dispositivo no desbloquea Video si la llave no tiene permiso.

---

## 4. Auto-Demo gratis de 7 días anti-trampas (auditado con `/auditar-sonora`)

Para que nadie haga trampa cambiando la hora del celular ni reinstalando la app, el Auto-Demo de **7 días** funciona con **4 candados invisibles** y **cero molestias para el oyente bueno**:

1. **Reloj en la nube, nunca en el teléfono:** Los 7 días se calculan únicamente con la hora real de Cloudflare (`demo_started_at` y `demo_expires_at`). Atrasar la fecha del celular o PC no sirve.
2. **Huella cifrada del dispositivo (*hash*, como una huella dactilar irreversible que no guarda datos personales):**
   - **En Android (`.apk`):** identificador propio del sistema (`ANDROID_ID`) cifrado. **Sobrevive a borrar datos y a desinstalar/reinstalar el APK**, por lo que reinstalar no regala otros 7 días.
   - **En Windows (`.exe`):** identificador interno de la PC cifrado. Reinstalar el `.exe` en el mismo equipo tampoco reinicia el contador.
   - **En Web/PWA (navegador):** almacenamiento persistente combinado con límite suave por red/IP nativa de Cloudflare (con margen para familias en el mismo Wi-Fi). *Límite honesto:* en navegador puro el modo incógnito es más difícil de atar al equipo, por eso el candado más fuerte vive en Android, Windows y el paso a Llave de Acceso.
3. **Antitrampa en modo avión (sin romper el modo offline):** al activar el demo, la app guarda un sello con la fecha de vencimiento del servidor y detecta si el reloj del equipo retrocede. Si alguien pasa más de `24 h` sin internet en modo demo o vence su plazo de 7 días, pide reconectar brevemente para validar.
4. **Control en 1 toque desde tu Estación:**
   - Ver qué usuarios están en prueba de 7 días y cuánto tiempo real les queda (`6d 14h`).
   - Botones directos: **«+7 días»** (extender prueba), **«Pagar mes (→ 27)»** (pasar a mensualidad), **«Video ON/OFF»**, **«Permanente»** o **«Banear»** (con confirmación).

---

## 5. Arquitectura propuesta — 100% Cloudflare (\$0/mes, sin tocar música ni velocidad)

1. **Caseta central en la nube (Cloudflare Workers + D1 — plan gratuito, nunca se pausa):**
   - **API cerrada en Cloudflare Workers (*Edge*, ventanilla mundial en milisegundos):** la app nunca habla directo con la base de datos; solo consulta rutas controladas (`/api/station/heartbeat`, `/api/station/activate`, `/api/admin/*`), lo que blinda la base de datos frente a intentos de manipulación y aprovecha la IP/país real y el filtro anti-abuso de Cloudflare.
   - **Base de datos Cloudflare D1 (SQLite en la nube, gratis hasta 5 millones de lecturas/día):**
     - **Tabla de accesos/dispositivos:** guarda llaves, plan (`demo`, `monthly`, `permanent`), estado (`activo`, `vencido`, `baneado`, `revocado`), `expires_at`, `video_enabled`, huella cifrada, plataforma, versión, última conexión (`last_seen_at`) y nota del dueño.
     - **Tabla de configuración global (`station_config`):** guarda **todas** las reglas editables desde la Estación sin tocar código (`auto_demo_enabled`, `demo_days = 7`, `demo_warn_days = 2`, `demo_offline_hours = 24`, `monthly_price_usd = 2`, `monthly_rate_label = 'tasa BCV'`, `billing_day = 27`, `billing_warn_days = 3`, `paid_offline_hours = 72`, `global_video_enabled`, `video_locked_mode = 'hidden' | 'locked'`, `video_locked_message`, `access_mode`, `report_now_playing`, `whatsapp_number`, `payment_instructions`, `maintenance_mode`, `min_version`).
   - **Presencia online y órdenes en vivo (\$0/mes):**
     - Con un **latido ligero cada 30 segundos** (más validación inmediata al abrir la app o cambiar de pista), tu Estación muestra punto verde de quién está en línea y aplica **Renovar +30 días**, **Video ON/OFF** o **Banear** en máximo 15–30 segundos (o al instante al cambiar de pista).
     - *Mejora opcional futura:* si más adelante quisieras corte en **menos de 1 segundo exacto** vía WebSocket en Cloudflare, se puede activar *Durable Objects* (\$5/mes) sin rehacer el resto del sistema.
   - **Seguridad real en la puerta del dueño:** la entrada al panel y a las rutas `/api/admin/*` se protege con **Cloudflare Access** (código de un solo uso a tu correo antes siquiera de cargar la página, gratis hasta 50 usuarios) o token maestro guardado como *Secret* en Cloudflare Workers.
2. **Conector ligero dentro de Sonora (Web/PWA, Windows `.exe` y Android `.apk`):**
   - Módulo nuevo (`js/station.js`) que corre en segundo plano al abrir la app sin frenar el arranque ni competir con el audio.
   - Controla visibilidad y acceso de **Zona Video** según `video_enabled && global_video_enabled` (apagado de fábrica).
   - La música sigue saliendo directo de cada dispositivo (`yt-dlp` en PC / `NewPipe` en Android) en máxima calidad.
3. **Panel privado del dueño (`Estación Sonora` en Cloudflare Pages — \$0/mes):**
   - Página web independiente alojada en el mismo Cloudflare Pages (URL propia con HTTPS automático, protegida con Cloudflare Access y nunca incluida en el menú de los oyentes).
   - Diseñada bajo las reglas de `/auditar-sonora`:
     - **100% responsiva** en celular (`360×800`), tablet (`768×1024`), laptop (`1366×768`) y monitor grande (`1920×1080`).
     - **Paginación obligatoria** en la lista de usuarios y llaves.
     - **Menús desplegables (*dropdowns*) con bordes redondeados** para filtrar por estado (*En línea / Demo 7d / Mensual activo / Por vencer / Vencido / Baneado*), permiso de Video y plataforma.
     - **Pestaña Configuración total:** permite cambiar en vivo monto/tasa, día de corte, días de Auto-Demo, modo de Video sin permiso (*Invisible / Candado*), tolerancias offline, WhatsApp/datos de pago, reporte de reproducción, mantenimiento y versión mínima sin recompilar la app.
     - **Acciones rápidas por usuario:** **`Pagar mes (→ 27)`**, **`+7 días`**, **`Video ON/OFF`**, **`Permanente`**, **`Banear`** (con confirmación) y **copiado en 1 toque** de llaves nuevas para enviarlas por WhatsApp.

---

## 6. Fases de implementación (cuando se apruebe)

1. **Fase 1 · Base y API en Cloudflare:** crear la base **D1** (llaves, planes/mensualidades `expires_at`, `video_enabled`, configuración global, dispositivos con huella cifrada), desplegar el **Cloudflare Worker** con las rutas públicas y de administrador protegidas (Cloudflare Access / Secret).
2. **Fase 2 · Huella nativa, bloqueo de Video de fábrica y conector en Sonora:** exponer la huella cifrada en Android (`MainActivity.kt`) y Windows (`desktop.py`), agregar `js/station.js` con latido cada 30 s, ocultar/bloquear Zona Video por defecto hasta recibir permiso del servidor, añadir las pantallas de fin de demo (7 días) / mensualidad vencida / acceso suspendido y sincronizar Android (`android/app/src/main/assets/www/`).
3. **Fase 3 · Estación de Control en Cloudflare Pages:** construir y publicar el panel privado de dueño con métricas en vivo, filtros con desplegables redondeados, paginación, interruptores globales, creación de llaves, renovación al **27 de cada mes** y control `Video ON/OFF`.
4. **Fase 4 · Pruebas y nueva versión:** verificar en los 4 tamaños de pantalla (`360×800` a `1920×1080`), probar trampas (cambio de reloj, reinstalación de APK/`.exe`, modo avión, intento de activar Video sin permiso), comprobar que el audio y la velocidad siguen intactos, subir versión (`bump_version.py`), generar `.apk` y `.exe`, y documentar en `CASO-NNN`, `bitacora.md`, `docs/ESTADO-ACTUAL.md` y `PENDIENTES.md`.

---

## 7. Riesgos conocidos y límites honestos

- **Versiones viejas ya instaladas (`v1.1.1` o anteriores):** no conocen la Estación ni el bloqueo de Video de fábrica, por lo que el control total aplica a partir de la versión nueva en adelante.
- **Límite natural de Web/PWA:** en navegador web (a diferencia de Android `.apk` y Windows `.exe`), un usuario avanzado en modo incógnito podría intentar abrir otra prueba de 7 días; si quieres cero brechas en web, basta apagar el interruptor **Auto-Demo** cuando lo necesites y entregar solo llaves manuales.
- **Sin internet:** un usuario con mensualidad vigente no queda bloqueado por un corte temporal de red; en modo demo (7 días) se aplica tolerancia de `24 h` y en mensualidad hasta `72 h` para evitar el truco de modo avión infinito.
- **Reversión sencilla:** si en algún momento decides apagar la Estación, el demo o las restricciones, basta desactivar el módulo desde la configuración sin afectar la biblioteca local ni las descargas de ningún usuario.
