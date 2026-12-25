# Plan · Estación Sonora (Mensualidades, Video activable, demo 3 días y baneo)

**Fecha:** 2026-12-22 (actualizado 2026-12-25) · **Pendiente asociado:** [P-006](../../PENDIENTES.md) · **Estado:** Pendiente de decisión del dueño

## En resumen

- **Qué resuelve:** Hoy Sonora funciona 100% dentro del equipo de cada persona (como un reproductor portátil sin conexión a una central), por lo que no puedes controlar quién usa la app, cobrar mensualidades, decidir quién tiene **Zona Video** ni banear a alguien.
- **Qué proponemos:** Crear **Estación Sonora**, un panel privado de dueño conectado a una caseta central gratuita en la nube (*Supabase*, una libreta de recepción en internet que actualiza al segundo) con **prueba gratis de 3 días** anti-trampas, **lógica de mensualidad** (`+30 días` en 1 toque sin cambiar de llave), **Zona Video desactivada de fábrica** (activable por usuario o globalmente) y bloqueo en menos de 1 segundo.
- **Regla de oro:** Cero impacto en la calidad de audio, cero demoras al pulsar Play, interfaz 100% responsiva (con paginación y menús desplegables redondeados) y sin borrar la biblioteca local de nadie.

---

## 1. Decisiones pendientes antes de construir

Antes de escribir código, el dueño elige cuatro puntos:

### A) Nivel de control
| Opción | Cómo funciona | Ventaja principal | Límite real |
|---|---|---|---|
| **A · Abierta + Baneo** | Quien tenga la app entra directo; ves quién está online y lo baneas en vivo. | Cero fricción al entrar. | Si un baneado reinstala la app desde cero, aparece como dispositivo nuevo. |
| **B · Llave de Acceso *(Recomendada)*** | Creas llaves personales desde la Estación (ej. `SONORA-ANA-4821`). Sin llave válida nadie entra; si la apagas o baneas, queda fuera al instante incluso si reinstala. | **Control total real** sin pedir correos ni contraseñas. | Cada usuario escribe su llave una sola vez al abrir la app por primera vez. |
| **C · Llave + Control Offline** | Igual que la Opción B, más un reloj de cortesía sin internet (ej. 48–72 h) antes de pedir validar conexión de nuevo. | Impide evadir un baneo o vencimiento poniendo modo avión indefinidamente. | Quien pase muchos días sin internet deberá reconectar una vez para revalidar su llave. |

### B) Nivel de información en la Estación
- **Mínimo (privado):** estado en vivo (*En línea / Desconectado / Baneado*), nombre/etiqueta, plataforma (`Android APK`, `Windows .exe`, `Web/PWA`), versión instalada, plan/días restantes, estado de Video y última conexión.
- **Extendido (opcional):** lo anterior + indicador de si está reproduciendo música en ese momento.

### C) Modo de entrada de la Prueba Gratis de 3 días
- **Auto-Demo inteligente (con interruptor en tu Estación):** quien instala Sonora puede probar Música gratis durante **3 días completos** sin esperar tu aprobación manual, y luego necesita activar una mensualidad contigo. Puedes encender o apagar este interruptor cuando quieras.
- **Solo Llave Demo de 3 días:** nadie entra sin código; tú generas llaves temporales (`DEMO-3D-XXXX`) en 1 toque cuyo reloj de 3 días arranca la primera vez que la persona la usa.

### D) Cómo se muestra Video a quienes NO lo tienen activado
- **Modo invisible *(Recomendado)*:** el selector `Música | Video` y toda la Zona Video no aparecen en absoluto; interfaz 100% limpia de música.
- **Modo candado (`Video 🔒`):** aparece la pestaña con candado y, al tocarla, muestra un aviso amable (*«Disponible en Plan Full · Pídelo al administrador»*).

---

## 2. Lógica de mensualidades y planes (reloj en la nube)

Cada llave/usuario guarda en Supabase su **plan**, su **fecha de vencimiento (`expires_at`)** y su permiso de **Video (`video_enabled`)**, siempre validados con la hora real del servidor:

| Plan / Estado | Vigencia | Qué incluye | Cómo lo gestionas tú |
|---|---|---|---|
| **Prueba gratis (Demo)** | **3 días** | Solo Música (Video apagado de fábrica) | Automático o por llave `DEMO-3D-XXXX` |
| **Mensual Música** | **30 días** | Música completa sin anuncios (Video apagado) | Botón **`+30 días`** en tu Estación |
| **Mensual Full** | **30 días** | Música + **Zona Video** habilitada | Botón **`+30 días`** + interruptor **Video ON** |
| **Permanente (VIP / Dueño)** | Sin vencimiento | Música (+ Video opcional) | Botón **Permanente** |

**Cómo funciona el día a día de la mensualidad:**
1. **Renovación en 1 toque sin cambiar de llave:** cuando un usuario te paga el mes, entras a tu Estación, buscas su nombre y pulsas **`+30 días`** (o **`+3 meses`** / **`+1 año`**).
   - Si renueva antes de vencer, los 30 días se **suman a su fecha actual** (nunca pierde días pagados).
   - Si ya estaba vencido, los 30 días corren desde el instante en que pulsas renovar.
   - Su Sonora se reactiva sola en menos de 1 segundo sin tener que pegar ninguna clave nueva.
2. **Aviso amable antes de vencer:** durante los últimos **3 días** de una mensualidad (o las últimas **24 horas** de la prueba gratis de 3 días) aparece una pastilla discreta (*«Tu mes vence en 2 días»*). Nunca tapa el reproductor ni corta canciones a medias.
3. **Vencimiento sin pérdida de datos:** al llegar a la fecha límite, pausa la reproducción y muestra una pantalla clara (*«Tu mensualidad venció»* o *«Tu prueba de 3 días terminó»*, con botón opcional directo a tu WhatsApp para renovar). Favoritos, listas, historial, gustos y descargas offline **quedan 100% intactos** esperando la renovación.
4. **Sin internet durante el mes:** si la persona tiene su mensualidad vigente y sale sin internet, sigue escuchando sus descargas offline normalmente; solo pide reconectar brevemente si vence su fecha o supera la tolerancia offline configurada (ej. 72 h).

---

## 3. Zona Video apagada de fábrica y activable

- **Desactivada de fábrica (`video_enabled = false`):** toda instalación nueva arranca solo con **Música** (sin el selector `Música | Video` ni vistas de Video activas).
- **Interruptor individual por usuario:** en cada ficha de tu Estación Sonora hay un interruptor **«Habilitar Video»**. Al encenderlo, el botón `Video` aparece en la app de esa persona en menos de 1 segundo; al apagarlo (por ejemplo si el mes siguiente paga solo Música), desaparece al instante **sin borrar** sus canales ni listas de video locales por si vuelve a activarlo después.
- **Interruptor global de emergencia (`global_video_enabled`):** permite apagar Video en todas las apps a la vez en 1 clic si algún día necesitas mantenimiento.
- **Validación en servidor:** el permiso real de Video viene de Supabase, por lo que modificar el almacenamiento local del dispositivo no desbloquea Video si la llave no tiene permiso.

---

## 4. Prueba gratis de 3 días anti-trampas (auditado con `/auditar-sonora`)

Para que nadie haga trampa cambiando la hora del celular ni reinstalando la app, el demo de **3 días** funciona con **4 candados invisibles** y **cero molestias para el oyente bueno**:

1. **Reloj en la nube, nunca en el teléfono:** Los 3 días se calculan únicamente con la hora real de Supabase (`demo_started_at` y `demo_expires_at`). Atrasar la fecha del celular o PC no sirve.
2. **Huella cifrada del dispositivo (*hash*, como una huella dactilar irreversible que no guarda datos personales):**
   - **En Android (`.apk`):** identificador propio del sistema (`ANDROID_ID`) cifrado. **Sobrevive a borrar datos y a desinstalar/reinstalar el APK**, por lo que reinstalar no regala otros 3 días.
   - **En Windows (`.exe`):** identificador interno de la PC cifrado. Reinstalar el `.exe` en el mismo equipo tampoco reinicia el contador.
   - **En Web/PWA (navegador):** almacenamiento persistente combinado con límite suave por red/IP en Supabase (con margen para familias en el mismo Wi-Fi). *Límite honesto:* en navegador puro el modo incógnito es más difícil de atar al equipo, por eso el candado más fuerte vive en Android, Windows y el paso a Llave de Acceso.
3. **Antitrampa en modo avión (sin romper el modo offline):** al activar el demo, la app guarda un sello con la fecha de vencimiento del servidor y detecta si el reloj del equipo retrocede. Si alguien pasa más de `24 h` sin internet en modo demo o vence su plazo de 3 días, pide reconectar brevemente para validar.
4. **Control en 1 toque desde tu Estación:**
   - Ver qué usuarios están en prueba de 3 días y cuánto tiempo real les queda (`2d 14h`).
   - Botones directos: **«+3 días»** (extender prueba), **«+30 días»** (pasar a mensualidad), **«Video ON/OFF»**, **«Permanente»** o **«Banear»** (con confirmación).

---

## 5. Arquitectura propuesta (sin tocar la música ni la velocidad)

1. **Caseta central en la nube (Supabase — plan gratuito):**
   - **Tabla de accesos/dispositivos:** guarda llaves, plan (`demo`, `monthly`, `permanent`), estado (`activo`, `vencido`, `baneado`, `revocado`), `expires_at`, `video_enabled`, plataforma, versión, última conexión y nota del dueño.
   - **Tabla de configuración global:** interruptor `auto_demo_enabled` (3 días), `global_video_enabled` y número de WhatsApp opcional para renovaciones.
   - **Presencia en vivo (*Realtime Presence*):** muestra un punto verde instantáneo de quién tiene Sonora abierta en este segundo.
   - **Canal de órdenes en vivo (*Realtime*):** al pulsar **Renovar +30 días**, **Video ON/OFF** o **Banear**, la app de esa persona recibe el cambio en menos de 1 segundo.
   - **Seguridad real en la puerta (*RLS*):** las reglas de permiso viven en Supabase, no en la app. Ningún usuario puede ver la lista, extender su mes, habilitar Video ni desbanearse aunque inspeccione la app; solo tu cuenta de administrador tiene permiso.
2. **Conector ligero dentro de Sonora (Web/PWA, Windows `.exe` y Android `.apk`):**
   - Módulo nuevo (`js/station.js`) que corre en segundo plano al abrir la app sin frenar el arranque ni competir con el audio.
   - Controla visibilidad y acceso de **Zona Video** según `video_enabled && global_video_enabled` (apagado de fábrica).
   - La música sigue saliendo directo de cada dispositivo (`yt-dlp` en PC / `NewPipe` en Android) en máxima calidad.
3. **Panel privado del dueño (`Estación Sonora`):**
   - Página web independiente protegida con tu inicio de sesión de administrador (accesible desde tu celular o PC, nunca incluida en el menú de los oyentes).
   - Diseñada bajo las reglas de `/auditar-sonora`:
     - **100% responsiva** en celular (`360×800`), tablet (`768×1024`), laptop (`1366×768`) y monitor grande (`1920×1080`).
     - **Paginación obligatoria** en la lista de usuarios y llaves.
     - **Menús desplegables (*dropdowns*) con bordes redondeados** para filtrar por estado (*En línea / Demo 3d / Mensual activo / Por vencer / Vencido / Baneado*), permiso de Video y plataforma.
     - **Interruptores globales** (*Auto-Demo 3 días* y *Video global*) y acciones rápidas por usuario (**`+30 días`**, **`+3 días`**, **`Video ON/OFF`**, **`Permanente`**, **`Banear`** con confirmación).
     - **Copiado en 1 toque** de llaves nuevas para enviarlas por WhatsApp.

---

## 6. Fases de implementación (cuando se apruebe)

1. **Fase 1 · Base en la nube:** crear tablas en Supabase (llaves, planes/mensualidades `expires_at`, `video_enabled`, configuración global, dispositivos con huella cifrada), reglas de seguridad (*RLS*) y canal en vivo.
2. **Fase 2 · Huella nativa, bloqueo de Video de fábrica y conector en Sonora:** exponer la huella cifrada en Android (`MainActivity.kt`) y Windows (`desktop.py`), agregar `js/station.js`, ocultar/bloquear Zona Video por defecto hasta recibir permiso del servidor, añadir las pantallas de fin de demo (3 días) / mensualidad vencida / acceso suspendido y sincronizar Android (`android/app/src/main/assets/www/`).
3. **Fase 3 · Estación de Control:** construir el panel privado de dueño con métricas en vivo, filtros con desplegables redondeados, paginación, interruptores globales, creación de llaves, renovación `+30 días` y control `Video ON/OFF` al instante.
4. **Fase 4 · Pruebas y nueva versión:** verificar en los 4 tamaños de pantalla (`360×800` a `1920×1080`), probar trampas (cambio de reloj, reinstalación de APK/`.exe`, modo avión, intento de activar Video sin permiso), comprobar que el audio y la velocidad siguen intactos, subir versión (`bump_version.py`), generar `.apk` y `.exe`, y documentar en `CASO-NNN`, `bitacora.md`, `docs/ESTADO-ACTUAL.md` y `PENDIENTES.md`.

---

## 7. Riesgos conocidos y límites honestos

- **Versiones viejas ya instaladas (`v1.1.1` o anteriores):** no conocen la Estación ni el bloqueo de Video de fábrica, por lo que el control total aplica a partir de la versión nueva en adelante.
- **Límite natural de Web/PWA:** en navegador web (a diferencia de Android `.apk` y Windows `.exe`), un usuario avanzado en modo incógnito podría intentar abrir otra prueba de 3 días; si quieres cero brechas en web, basta dejar el **Auto-Demo apagado** y entregar solo **Llaves Demo de 3 días**.
- **Sin internet:** un usuario con mensualidad vigente no queda bloqueado por un corte temporal de red; en modo demo (3 días) se aplica tolerancia de `24 h` y en mensualidad hasta `72 h` para evitar el truco de modo avión infinito.
- **Reversión sencilla:** si en algún momento decides apagar la Estación, el demo o las restricciones, basta desactivar el módulo desde la configuración sin afectar la biblioteca local ni las descargas de ningún usuario.
