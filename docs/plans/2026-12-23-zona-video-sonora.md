# Plan · Zona Video en Sonora (Estilo YouTube sin anuncios, sin cuenta, flotante y Ver juntos)

**Fecha:** 2026-12-23 · **Pendiente asociado:** [P-007](../../PENDIENTES.md) · **Estado:** Fase 1 implementada (pendiente prueba en vivo y build `.exe`/`.apk`)

## En resumen

- **Qué construimos:** Una **Zona Video** completa dentro de Sonora (tipo YouTube limpio, sin anuncios y 100% sin cuenta), separada de la **Zona Música** mediante un interruptor superior `Música | Video`.
- **Qué incluye desde Fase 1:** Inicio por categorías con tarjetas panorámicas `16:9`, buscador propio, reproductor estilo YouTube con «A continuación», biblioteca de video 100% local (historial con progreso, *Ver más tarde*, *Canales seguidos* y *Listas*), **ventana flotante siempre encima** mientras trabajas en la PC (y en Android), y **Ver juntos** dentro de **Sala Sonora** con **Sonora Chat** integrado.
- **Regla de oro:** Cero impacto en la calidad máxima de audio, cero cambios en el algoritmo ni en las listas de música (`sonora:v1:`), paginación obligatoria, menús desplegables (*dropdowns*) redondeados y 100% responsivo en Web/PWA, Windows `.exe` y Android `.apk`.

---

## 1. Principios de convivencia entre Música y Video

1. **Dos mundos separados, un solo toque:** un selector tipo píldora `Música | Video` arriba (en la barra lateral de PC y en la cabecera de móvil). No agregamos una sexta pestaña en la barra inferior del celular para mantenerla cómoda a una mano (`360×800`).
2. **Datos 100% separados (biblioteca blindada):**
   - Toda tu música sigue intacta en su cajón actual (`sonora:v1:` en *localStorage*, el cuaderno privado dentro de tu dispositivo).
   - Todo lo de video vive en un cajón nuevo e independiente (`sonora:video:v1:`): historial con segundo exacto, *Ver más tarde*, *Canales seguidos*, *Listas de video* y búsquedas recientes de video. Ver tutoriales o podcasts jamás contaminará tus mixes musicales.
3. **Convivencia limpia del reproductor:**
   - Si das *Play* a un video, la música se pausa automáticamente (y viceversa).
   - Si minimizas un video para explorar otros, queda un mini-reproductor flotante dentro de la app sin cortarse.
   - El botón **«Solo audio»** permite apagar la pantalla o trabajar en otra cosa escuchando el video en segundo plano (ideal para podcasts y charlas).
4. **Cero saturación de disco:** los videos se reproducen en directo por tramos (sin guardarse automáticamente en la caché de disco), para no llenar el almacenamiento de tu PC ni de tu celular.

---

## 2. Qué incluye la Zona Video (Fase 1)

### A) Inicio de Video (estilo YouTube, 100% sin cuenta)
- **Chips de categorías arriba:** *Todo, Podcasts, Tecnología, Gaming, Deportes, Ciencia, Documentales, Comedia, Educación*.
- **Recomendador local solo de video:** aprende localmente de los canales y temas que ves en Video para armar tu portada, sin cuenta de Google ni rastreo.
- **Cuadrícula panorámica `16:9` responsiva:** 3–4 columnas en monitor grande (`1920×1080`), 2–3 en laptop/tablet (`1366×768` / `768×1024`) y 1 video grande de borde a borde en celular (`360×800`).
- **Tarjetas estilo YouTube:** miniatura panorámica con esquinas redondeadas, duración abajo a la derecha, avatar/inicial del canal, título en máximo 2 líneas, canal, vistas y menú rápido `⋮` (*Ver más tarde*, *Guardar en lista*, *Seguir canal*, *Solo audio*).
- **Paginación obligatoria:** carga por lotes rápidos (*«Cargar más»*) para mantener la app ligera.

### B) Buscador de Video y «Mi Video»
- **Buscador independiente:** permite encontrar videos largos, podcasts, charlas y tutoriales (sin el filtro musical que descarta videos largos), con filtros de duración (*Todos, Cortos, Medianos, Largos*) y paginación.
- **Mi Video (100% local):**
  - **Historial con barra de progreso:** guarda dónde quedaste en cada video para retomarlo en 1 toque.
  - **Ver más tarde:** cola rápida para guardar videos en 1 clic.
  - **Canales seguidos:** tus creadores favoritos guardados localmente para entrar rápido a sus videos.
  - **Listas de video:** listas personalizadas independientes de tus playlists de música.
  - **Respaldo opcional:** opción en Ajustes para incluir tus datos de Video al exportar o transferir por código temporal entre tus equipos.

### C) Reproductor estilo YouTube
- **En PC / Laptop (2 columnas):** video grande `16:9` a la izquierda (con título, botón *Seguir canal*, *Me gusta*, *Ver más tarde*, *Guardar*, *Solo audio* y descripción desplegable) y columna **«A continuación»** a la derecha con interruptor de *Reproducción automática*.
- **En Celular (`360×800`):** video fijo en la parte superior de ancho completo mientras desplazas el título, acciones y relacionados debajo.
- **Controles rápidos:**
  - Doble toque izquierda/derecha para retroceder o adelantar `10 s`.
  - Engranaje con **menú desplegable redondeado** para **Calidad** (`Auto / 360p / 720p`) y **Velocidad** (`0.75x, 1x, 1.25x, 1.5x, 1.75x, 2x`).
  - Pantalla completa con giro horizontal automático en Android.

### D) Ventana flotante siempre encima (tipo YouTube Premium)
- **Web/PWA y Windows `.exe`:** botón **«Ventana flotante»** (*Picture-in-Picture*, que saca solo el video a una ventanita libre encima de cualquier programa donde estés trabajando: Word, Excel, navegador, etc.).
- **Respaldo nativo en Windows `.exe`:** botón **«Fijar encima (Mini-ventana)»** en el puente nativo de Windows (`desktop.py`) que encoge Sonora a tamaño compacto y la fija siempre encima (`on_top`), garantizando que funcione incluso en equipos donde el visor bloquea el flotante del navegador.
- **Android `.apk`:** soporte de **ventana flotante del sistema** (*Picture-in-Picture* en `AndroidManifest.xml` y `MainActivity.kt`) para que al salir de Sonora el video siga flotando sobre otras apps, además de mantener la pantalla despierta mientras ves video.

### E) Ver juntos en Sala Sonora (Video + Sonora Chat)
- **Misma Sala Sonora:** hasta **4 dispositivos**, mismo código de 6 letras y QR. Si el anfitrión pone música, todos escuchan; si pone un video, la sala cambia automáticamente a **Ver juntos**.
- **Sonora Chat integrado estilo *Watch Party*:**
  - En PC: video grande a la izquierda y **Sonora Chat** a la derecha (mensajes, reacciones y stickers sin tapar el video).
  - En celular: video fijo arriba (`16:9`) y el chat cómodo debajo.
- **Sincronización pensada para video:**
  - **Calidad independiente por persona:** cada quien elige `360p` o `720p` según su internet sin romper la sincronización.
  - **Espera breve de arranque (hasta `4 s`):** al cargar un video nuevo, la sala espera un instante a que todos tengan el primer tramo listo antes de dar *Play* juntos.
  - **Corrección suave + botón «Resincronizar»:** reutiliza la corrección de velocidad suave de `js/sync.js` y salta directo al segundo exacto si alguien sufre un corte temporal.
  - **Modo DJ, pausa, adelanto y relevo de anfitrión:** funcionan igual que en Música.

---

## 3. Mapa de archivos (qué se crea y qué se toca)

Todos los cambios de Video se diseñan en módulos separados para no tocar ni desestabilizar el reproductor de audio actual:

| Capa | Archivos nuevos | Archivos modificados (cambios acotados) | Qué hace y cómo se revierte |
|---|---|---|---|
| **Motor PC (Python)** | — | `server/app.py` | Añade rutas exclusivas `/api/video/*` (`discover`, `search`, `related`, `info`, `stream`) con flujos directos `360p/720p` y soporte de adelanto/retroceso (`Range`/`206`), sin tocar `/api/stream` de música ni cachear video en disco. Reversión: quitar bloque `/api/video/*`. |
| **Motor Android (Kotlin)** | — | `SonoraExtractor.kt`, `LocalSonoraServer.kt` | Replica exactamente los mismos contratos `/api/video/*` usando `NewPipe` (flujos progresivos con audio integrado). Reversión: quitar bloque de video. |
| **Interfaz Web/PWA** | `js/video-store.js`, `js/video-player.js`, `js/video-views.js`, `css/video.css` | `index.html`, `js/app.js`, `js/api.js`, `sw.js` | Crea la Zona Video (selector `Música \| Video`, feed, buscador, reproductor, mini-reproductor y `Mi Video`) y la conecta al arranque sin frenar la carga inicial. `sw.js` nunca cachea `/api/video/*`. Reversión: ocultar selector y quitar los 4 archivos nuevos. |
| **Sala Sonora (Ver juntos)** | — | `js/sync.js`, `js/chat.js`, `js/overlays.js` | Extiende el estado de la sala con `mediaType: "audio" \| "video"`, calidad independiente por invitado y vista *Watch Party* con el chat al lado/debajo. Reversión: dejar `mediaType` fijo en `"audio"`. |
| **Ventana flotante PC** | — | `desktop.py` | Añade al puente nativo (`_DesktopBridge`) los métodos para fijar/soltar ventana encima (`on_top`) y modo mini-ventana compacta. Reversión: quitar esos métodos del puente. |
| **Pantalla completa y PiP Android** | — | `AndroidManifest.xml`, `MainActivity.kt` | Activa `supportsPictureInPicture`, pantalla completa nativa del `WebView` (`onShowCustomView`/`onHideCustomView`), giro horizontal automático en video y mantener pantalla despierta. Reversión: revertir esas 2 clases. |
| **Copia Android** | — | `android/app/src/main/assets/www/` | Copia exacta de los archivos web actualizados antes de compilar el `.apk`. |

---

## 4. Fases de implementación (orden seguro y verificable)

1. **Fase 1A · Motores de Video (PC + Android):** implementar `/api/video/discover`, `/api/video/search`, `/api/video/related`, `/api/video/info` y `/api/video/stream` en `server/app.py`, `SonoraExtractor.kt` y `LocalSonoraServer.kt`. Verificar que el audio musical (`/api/stream`) no cambia ni pierde velocidad.
2. **Fase 1B · Zona Video e Interfaz estilo YouTube:** crear `js/video-store.js`, `js/video-player.js`, `js/video-views.js` y `css/video.css`; añadir el selector `Música | Video`, categorías, tarjetas `16:9` con paginación, buscador con filtros de duración, reproductor con «A continuación», menús redondeados de calidad/velocidad, botón *Solo audio* y *Mi Video* (historial con progreso, *Ver más tarde*, *Canales seguidos*, *Listas*).
3. **Fase 1C · Ventana flotante (tipo Premium) y pantalla completa:** conectar *Picture-in-Picture* en Web/PWA, añadir modo *Fijar encima / Mini-ventana* en `desktop.py` (Windows `.exe`), y habilitar pantalla completa horizontal + *Picture-in-Picture* nativo en `AndroidManifest.xml` y `MainActivity.kt`.
4. **Fase 1D · Ver juntos en Sala Sonora:** extender `js/sync.js` y `js/chat.js` para sincronizar video entre hasta 4 dispositivos con calidad independiente, espera breve de arranque, botón *Resincronizar* y diseño *Watch Party* con Sonora Chat integrado.
5. **Fase 1E · Paridad, pruebas y cierre documental:** sincronizar `android/app/src/main/assets/www/`, verificar en los 4 tamaños (`360×800`, `768×1024`, `1366×768`, `1920×1080`), comprobar que la música, el ecualizador, las descargas offline y la biblioteca local siguen intactos, correr `npm test` y `npm run docs:check`, documentar en `CASO-NNN`, `bitacora.md`, `docs/ESTADO-ACTUAL.md` y `PENDIENTES.md`, y preparar versión nueva (`.exe` y `.apk`) cumpliendo la retención de máximo 2 releases.

---

## 5. Riesgos conocidos, límites honestos y Fase 2

- **Calidad máxima en Fase 1 (`720p` directo):** YouTube entrega imagen + sonido juntos de forma directa y rápida hasta `360p / 720p`. Para `1080p` o `4K`, YouTube separa imagen y sonido en dos archivos distintos; agregar eso exige combinarlos en tiempo real (más complejo y pesado). Por eso **Fase 1 estrena con `360p / 720p` rápido y estable**, y **Fase 2** suma `1080p Full HD`, subtítulos (`CC`), botón *«Ver video»* dentro del reproductor de música y feed completo de suscripciones.
- **Límite de YouTube en PC sin cookies:** igual que en Música (`ERR-001`), si YouTube pide verificación anti-bot en tu IP de PC, funciona el mismo respaldo opcional de *Sesión de YouTube* en Ajustes. Nunca se requiere cuenta para usar Sonora ni para guardar tu biblioteca de Video.
- **Sincronización en redes muy lentas:** en *Ver juntos*, si un invitado tiene conexión muy inestable, bajar su calidad individual a `360p` resuelve la mayoría de los cortes sin afectar al resto de la sala.
- **Reversión limpia:** al vivir toda la Zona Video en módulos nuevos (`js/video-*.js`, `css/video.css`, `sonora:video:v1:` y `/api/video/*`), se puede desactivar o revertir por completo sin riesgo alguno para tus canciones, favoritos, listas ni descargas offline.
