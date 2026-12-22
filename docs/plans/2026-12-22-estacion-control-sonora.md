# Plan · Estación Sonora (Control de acceso, presencia en vivo y baneo)

**Fecha:** 2026-12-22 · **Pendiente asociado:** [P-006](../../PENDIENTES.md) · **Estado:** Pendiente de decisión del dueño

## En resumen

- **Qué resuelve:** Hoy Sonora funciona 100% dentro del equipo de cada persona (como un reproductor portátil sin conexión a una central), por lo que no puedes saber quién usa la app, quién está en línea ni banear a alguien.
- **Qué proponemos:** Crear **Estación Sonora**, un panel privado de dueño conectado a una caseta central gratuita en la nube (*Supabase*, una libreta de recepción en internet que actualiza al segundo) para ver en vivo quién usa Sonora, ofrecer una **prueba (demo) inteligente de 7 días** resistente a trampas y bloquear o revocar accesos en menos de 1 segundo.
- **Regla de oro:** Cero impacto en la calidad de audio, cero demoras al pulsar Play, interfaz 100% responsiva (con paginación y menús desplegables redondeados) y sin borrar la biblioteca local de nadie.

---

## 1. Decisiones pendientes antes de construir

Antes de escribir código, el dueño elige dos puntos:

### A) Nivel de control
| Opción | Cómo funciona | Ventaja principal | Límite real |
|---|---|---|---|
| **A · Abierta + Baneo** | Quien tenga la app entra directo; ves quién está online y lo baneas en vivo. | Cero fricción al entrar. | Si un baneado reinstala la app desde cero, aparece como dispositivo nuevo. |
| **B · Llave de Acceso *(Recomendada)*** | Creas llaves personales desde la Estación (ej. `SONORA-ANA-4821`). Sin llave válida nadie entra; si la apagas o baneas, queda fuera al instante incluso si reinstala. | **Control total real** sin pedir correos ni contraseñas. | Cada usuario escribe su llave una sola vez al abrir la app por primera vez. |
| **C · Llave + Control Offline** | Igual que la Opción B, más un reloj de cortesía sin internet (ej. 48–72 h) antes de pedir validar conexión de nuevo. | Impide evadir un baneo poniendo modo avión indefinidamente. | Quien pase muchos días sin internet deberá reconectar una vez para revalidar su llave. |

### B) Nivel de información en la Estación
- **Mínimo (privado):** estado en vivo (*En línea / Desconectado / Baneado*), nombre/etiqueta, plataforma (`Android APK`, `Windows .exe`, `Web/PWA`), versión instalada y última conexión.
- **Extendido (opcional):** lo anterior + indicador de si está reproduciendo música en ese momento.

### C) Modo de entrada del Demo de 7 días
- **Auto-Demo inteligente (con interruptor en tu Estación):** quien instala Sonora puede probarla 7 días completos sin esperar tu aprobación manual, y luego necesita una llave tuya. Puedes encender o apagar este interruptor cuando quieras.
- **Solo Llave Demo de 7 días:** nadie entra sin código; tú generas llaves temporales (`DEMO-7D-XXXX`) en 1 toque cuyo reloj de 7 días arranca la primera vez que la persona la usa.

---

## 2. Demo inteligente y seguro de 7 días (auditado con `/auditar-sonora`)

Para que nadie haga trampa cambiando la hora del celular ni reinstalando la app, el demo funciona con **4 candados invisibles** y **cero molestias para el oyente bueno**:

1. **Reloj en la nube, nunca en el teléfono:** Los 7 días se calculan únicamente con la hora real de Supabase (`demo_started_at` y `demo_expires_at`). Si alguien atrasa la fecha de su celular o PC, el truco no funciona.
2. **Huella cifrada del dispositivo (*hash*, como una huella dactilar irreversible que no guarda datos personales):**
   - **En Android (`.apk`):** se usa el identificador propio del sistema (`ANDROID_ID`) cifrado. **Sobrevive a borrar datos y a desinstalar/reinstalar el APK**, por lo que reinstalar no regala otros 7 días.
   - **En Windows (`.exe`):** se usa el identificador interno de la PC cifrado. Reinstalar el `.exe` en el mismo equipo tampoco reinicia el contador.
   - **En Web/PWA (navegador):** se combina almacenamiento persistente del navegador con límite suave por red/IP en Supabase (permitiendo margen para familias en el mismo Wi-Fi). *Límite honesto:* en navegador puro el modo incógnito siempre es más difícil de atar al equipo, por eso el candado más fuerte vive en Android, Windows y el paso final a Llave de Acceso.
3. **Antitrampa en modo avión (sin romper el modo offline):** Al activar el demo, la app guarda un sello con la fecha de vencimiento del servidor y detecta si el reloj del equipo retrocede. Si alguien pasa más de `24 h` sin internet en modo demo o vence su plazo, la app pide reconectar brevemente para validar.
4. **Experiencia limpia y biblioteca intacta (4 pilares de Sonora):**
   - **Misma calidad de audio y velocidad:** durante los 7 días Sonora suena en máxima fidelidad y abre igual de rápido, sin anuncios ni pantallas molestas.
   - **Aviso discreto:** los primeros 5 días no estorba; en los últimos 2 días aparece una pastilla pequeña (*«Prueba: te quedan 2 días»*) que nunca tapa el reproductor ni rompe el diseño en móvil (`360×800`).
   - **Cierre amable sin borrar nada:** al terminar los 7 días, pausa la reproducción y muestra una pantalla clara (*«Tu prueba de 7 días terminó»*) lista para pegar la **Llave de Acceso**. Favoritos, listas y descargas locales **quedan intactos** para cuando le actives acceso permanente.
5. **Control en 1 toque desde tu Estación:**
   - Ver qué usuarios están en demo y cuánto tiempo real les queda (`6d 14h`).
   - Botones directos: **«+7 días»** (extender), **«Aprobar permanente»** (convertir a acceso completo sin que pierda nada) o **«Banear»** (con confirmación).

---

## 3. Arquitectura propuesta (sin tocar la música ni la velocidad)

1. **Caseta central en la nube (Supabase — plan gratuito):**
   - **Tabla de accesos/dispositivos:** guarda llaves, estado (`activo`, `baneado`, `revocado`), plataforma, versión, última conexión y nota del dueño.
   - **Presencia en vivo (*Realtime Presence*):** muestra un punto verde instantáneo de quién tiene Sonora abierta en este segundo.
   - **Canal de órdenes en vivo (*Realtime*):** al pulsar **Banear**, la app de esa persona recibe el aviso en menos de 1 segundo, detiene el audio y muestra una pantalla limpia de *«Acceso suspendido»*.
   - **Seguridad real en la puerta (*RLS*):** las reglas de permiso viven en Supabase, no en la app. Ningún usuario puede ver la lista ni desbanearse aunque inspeccione el archivo de la app; solo tu cuenta de administrador tiene permiso.
2. **Conector ligero dentro de Sonora (Web/PWA, Windows `.exe` y Android `.apk`):**
   - Módulo nuevo (`js/station.js`) que corre en segundo plano al abrir la app sin frenar el arranque ni competir con el audio.
   - La música sigue saliendo directo de cada dispositivo (`yt-dlp` en PC / `NewPipe` en Android) en máxima calidad.
   - Si una persona es baneada, sus listas y favoritos locales **se conservan intactos** por si decides reactivarla después.
3. **Panel privado del dueño (`Estación Sonora`):**
   - Página web independiente protegida con tu inicio de sesión de administrador (accesible desde tu celular o PC, nunca incluida en el menú de los oyentes).
   - Diseñada bajo las reglas de `/auditar-sonora`:
     - **100% responsiva** en celular (`360×800`), tablet (`768×1024`), laptop (`1366×768`) y monitor grande (`1920×1080`).
     - **Paginación obligatoria** en la lista de usuarios y llaves.
     - **Menús desplegables (*dropdowns*) con bordes redondeados** para filtrar por estado (*En línea / En Demo / Demo vencido / Activos / Baneados*) y plataforma.
     - **Interruptor de Auto-Demo** (encender/apagar pruebas abiertas en 1 toque) y generador de **llaves permanentes o llaves demo de 7 días**.
     - **Acciones destructivas protegidas:** confirmar antes de banear o revocar, con motivo opcional.
     - **Copiado en 1 toque** de llaves nuevas para enviarlas por WhatsApp.

---

## 4. Fases de implementación (cuando se apruebe)

1. **Fase 1 · Base en la nube:** crear tablas (llaves, dispositivos con huella cifrada, fechas de demo calculadas en servidor), reglas de seguridad (*RLS*) y canal de presencia en Supabase.
2. **Fase 2 · Huella nativa y conector en Sonora:** exponer la huella cifrada en Android (`MainActivity.kt`) y Windows (`desktop.py`), agregar el módulo de acceso/demo/pulso en vivo (`js/station.js`), la pantalla de fin de demo o *«Acceso suspendido»* y sincronizar la copia embebida de Android (`android/app/src/main/assets/www/`).
3. **Fase 3 · Estación de Control:** construir el panel privado de dueño con métricas en vivo, filtros con desplegables redondeados, paginación, interruptor de Auto-Demo, creación de llaves (permanentes y demo 7 días), extensión de días y baneo instantáneo.
4. **Fase 4 · Pruebas y nueva versión:** verificar en los 4 tamaños de pantalla (`360×800` a `1920×1080`), probar trampas (cambio de reloj, reinstalación de APK/`.exe`, modo avión), comprobar que el audio y la velocidad siguen intactos, subir versión (`bump_version.py`), generar `.apk` y `.exe`, y documentar en `CASO-NNN`, `bitacora.md`, `docs/ESTADO-ACTUAL.md` y `PENDIENTES.md`.

---

## 5. Riesgos conocidos y límites honestos

- **Versiones viejas ya instaladas (`v1.0.12` o anteriores):** no conocen la Estación ni el demo, por lo que el control total aplica a partir de la versión nueva en adelante.
- **Límite natural de Web/PWA:** en navegador web (a diferencia de Android `.apk` y Windows `.exe`), un usuario avanzado en modo incógnito podría intentar abrir otra prueba; si quieres cero brechas en web, basta dejar el **Auto-Demo apagado** y entregar solo **Llaves Demo de 7 días**.
- **Sin internet:** un usuario con llave permanente activa no queda bloqueado por un corte temporal de red; en modo demo, se aplica una tolerancia controlada (ej. 24 h) para evitar el truco de modo avión infinito.
- **Reversión sencilla:** si en algún momento decides apagar la Estación o el demo, basta desactivar el módulo desde la configuración sin afectar la biblioteca local ni las descargas de ningún usuario.
