# Filtros de auditoría de Sonora — Los 8 pilares

Aplica estos 8 filtros en modalidad **Completa** y **Premium** (y en **Rápida** solo los fallos evidentes de los filtros 1 al 7 que afecten directamente la tarea revisada).

---

## 1. Máxima calidad de audio (sin concesiones)

El sonido es la razón de ser de Sonora. Verifica siempre:

- **Selección de la mejor pista de audio disponible:**
  - En PC/Web (`server/app.py` con `yt-dlp`) y en Android (`SonoraExtractor.kt` con NewPipe): confirmar que se priorice el flujo de audio de mayor fidelidad real (ej. Opus/AAC/M4A de mayor bitrate disponible) y nunca se degrade silenciosamente a un formato inferior salvo necesidad real de compatibilidad explicada.
  - Sin transcodificación innecesaria que empeore el audio ni añada latencia.
- **Cadena de reproducción limpia (`js/audio.js`):**
  - El ecualizador de 10 bandas (`32 Hz` a `16 kHz`) y sus 10 perfiles no deben generar saturación (*clipping*), chasquidos al cambiar de perfil ni caída brusca de volumen.
  - El adelanto/retroceso (`Range`/`206`) debe responder sin reinicios ni cortes de sonido.
  - Al terminar una pista o pasar a la siguiente (cola, aleatorio, repetición, radio infinita), la transición debe ser limpia y sin saltos en cadena no controlados.
- **Descargas offline reales (`js/offline.js`):**
  - Toda pista guardada para escuchar sin internet debe validarse como audio real (no páginas de error ni archivos incompletos) y conservar la mejor calidad descargable.
- **Transparencia honesta:** si la interfaz muestra calidad de audio (`/api/audio-info`), debe reflejar el formato/bitrate real que está sonando, nunca un dato inventado o desfasado.

---

## 2. Máxima velocidad y fluidez en todas las versiones

Sonora debe sentirse instantánea en **Web/PWA**, **Windows `.exe` (WebView2)** y **Android `.apk` (WebView + servidor local Kotlin)**:

- **Tiempo hasta el primer sonido (TTFA):** al pulsar Play en una canción, reducir al mínimo la espera entre el toque y el audio (resolución eficiente de stream, uso inteligente de caché, precarga o preparación de la siguiente pista sin saturar la red ni la memoria).
- **Cambio de pantallas y paneles sin tirones:** alternar entre Principal, Buscar, Biblioteca, Favoritos, Mis listas, Cola, Letras, Ecualizador y Ajustes debe sentirse inmediato, sin reconstruir innecesariamente toda la interfaz ni disparar llamadas repetidas a `/api/*`.
- **Paginación obligatoria y búsquedas ágiles:** todo listado que pueda crecer (resultados de búsqueda, favoritos, historial, playlists, descargas o cola extensa) **debe llevar paginación** o carga por lotes claros para no renderizar cientos de filas de golpe ni congelar el scroll o el teclado; combinar con *debounce* al escribir, cancelación de búsquedas viejas y carga diferida de portadas.
- **Service Worker limpio (`sw.js`):** debe acelerar la apertura de la carcasa de la app sin internet, pero **nunca** cachear llamadas `/api/` ni streams de audio, y su versión de caché debe actualizarse para no servir archivos viejos.
- **Cuidar recursos en móvil y PC modesta:** vigilar fugas de memoria (URLs de blobs sin liberar, listeners duplicados, cachés sin tope) y verificar que las animaciones usen propiedades ligeras (`transform`, `opacity`) en lugar de provocar repintados costosos.

---

## 3. Responsividad 100% real (4 tamaños + áreas seguras)

Nada puede verse cortado, apretado, desalineado ni con desplazamiento lateral indeseado:

- **Escritorio panorámico (`1920×1080`) y laptop estándar (`1366×768`):**
  - Aprovechar el espacio con proporciones equilibradas (sin tarjetas gigantes vacías ni líneas de texto interminables).
  - Modales y paneles altos (Ecualizador, Ajustes, Letras, Cola) nunca deben cortar botones abajo: usar cuerpo con desplazamiento interno y cabecera/pie fijos.
- **Tablet (`768×1024` vertical y horizontal):**
  - Transición limpia entre navegación lateral y barra inferior, grillas adaptables sin huecos raros.
- **Celular a una mano (`360×800`) y pantallas con notch/gestos:**
  - **Cero scroll horizontal** en ninguna vista ni panel.
  - Respeto a `safe-area-inset-*` (muesca superior y barra de gestos inferior).
  - Convivencia exacta entre **mini-reproductor**, **barra de navegación inferior** y el contenido desplazable (la última canción de cualquier lista debe poder verse y tocarse entera sin quedar tapada).
  - Botones y controles táctiles de al menos `44×44 px` con separación suficiente para no pulsar «Siguiente» o «Borrar» por error.
  - Títulos de canciones y artistas legibles sin cortarse de forma confusa ni aplastar los iconos de acción.

---

## 4. Mejor UI y UX de nivel referente musical

Sonora debe sentirse como un reproductor moderno, deseable y sin fricción:

- **Regla de 1–2 toques:** reproducir, pausar, dar favorito, encolar o guardar sin internet debe tomar el mínimo esfuerzo y estar siempre donde el dedo o el cursor esperan encontrarlo.
- **Arquitectura de información:** pestañas, secciones, ajustes y menús contextuales deben agruparse de forma lógica donde el oyente espera encontrarlos, sin duplicar rutas confusas ni esconder funciones cotidianas.
- **Divulgación progresiva:** mostrar primero lo esencial para escuchar y descubrir música; relegar opciones avanzadas (ajustes finos del EQ, cookies, respaldos, diagnósticos o detalles técnicos del stream) a desplegables, subpaneles o un segundo nivel para no abrumar de entrada.
- **Reducción de carga cognitiva:** evitar saturar una vista con demasiados botones, chips, insignias o decisiones compitiendo a la vez (especialmente en celular `360×800`); cada pantalla debe tener un foco principal claro y aire visual.
- **Jerarquía visual y coherencia estética:**
  - Uso armónico de los 4 colores de acento (*Lima, Coral, Cian, Orquídea*) sin perder legibilidad.
  - Contraste de texto e iconos legible (`≥ 4.5:1` en texto normal, `≥ 3:1` en controles grandes), incluso sobre portadas o fondos translúcidos.
  - Íconos vectoriales uniformes (`js/icons.js`), cero emojis improvisados haciendo de iconos de interfaz.
  - **Dropdowns y selectores con bordes redondeados (obligatorio):** ningún menú desplegable, lista de opciones ni `<select>` puede verse cuadrado ni con el estilo crudo nativo de Windows/navegador; todos los *dropdowns* deben tener bordes redondeados armónicos, buen relleno, apertura limpia sin cortarse y coherencia con el resto de Sonora. Lo mismo aplica a chips de ambiente, menús contextuales y deslizadores (barra de progreso, volumen, bandas del EQ).
- **Feedback inmediato y micro-interacciones:**
  - Estados claros de carga (*skeletons* o indicadores suaves, nunca pantalla muerta), pista sonando ahora (animación/resalte visible), éxito al guardar/añadir y aviso entendible al fallar.
  - Respetar navegación por teclado, foco visible y preferencia del usuario `prefers-reduced-motion`.
- **UX writing (*microcopy*) y español sencillo en pantalla:** botones, títulos, *placeholders*, confirmaciones, estados vacíos y avisos deben ser breves, humanos y orientados a la acción (que el oyente sepa qué pasará antes de tocar). Cero mensajes técnicos crudos (`500 Internal Server Error`, `CORS`, `IndexedDB`, `null`, `JSON inválido` sin explicación); todo aviso debe explicar en lenguaje cotidiano qué pasó y qué puede hacer el oyente.

---

## 5. Los 4 estados olvidados del oyente

Comprueba qué ocurre realmente en:

1. **Primer día / vista vacía:** Favoritos, Mis listas, Cola o Descargas vacías deben orientar con un mensaje útil y un botón directo para empezar, nunca dejar un espacio muerto.
2. **Sin internet / red inestable:** al caerse la red, la interfaz debe seguir fluida, indicar con claridad qué música descargada sí puede sonar y nunca congelarse ni perder acciones pendientes.
3. **Pista bloqueada o fallida:** si una canción falla (por ejemplo bloqueo anti-bot de YouTube `ERR-001` en PC o enlace caído), el reproductor debe avisar con claridad sin entrar en un bucle infinito de saltos silenciosos.
4. **Acciones destructivas cerca:** borrar historial, vaciar biblioteca, eliminar una lista o limpiar caché deben estar visualmente separadas de acciones frecuentes y pedir confirmación clara.

---

## 6. Integridad de biblioteca local, privacidad y respaldos

- **Cero pérdida de datos (`js/store.js`, `js/offline.js`):** validar escritura ante falta de espacio en el dispositivo; nunca anunciar éxito si no se guardó realmente.
- **Respaldos e importación seguros:** respetar identificadores únicos de listas para no fusionar listas distintas con el mismo nombre; evitar sobrescribir la biblioteca sin aviso; validar archivos importados antes de reemplazar lo existente.
- **Privacidad estricta:** todo permanece local salvo las peticiones mínimas para reproducir, buscar letras o respaldos temporales solicitados por el usuario; nunca exponer cookies ni datos personales.

---

## 7. Paridad entre versiones (Web/PWA · Windows `.exe` · Android `.apk`)

- **Copia web sincronizada:** verificar que los cambios en `index.html`, `css/`, `js/` y `sw.js` estén alineados con `android/app/src/main/assets/www/` (o señalar el desfase si existe).
- **Contratos `/api/*` consistentes:** que la interfaz funcione igual hablando con Python (`server/app.py`) en PC y con Kotlin (`LocalSonoraServer.kt`) en Android.
- **Contexto correcto en cada dispositivo:** no mostrar instrucciones de PC (como rutas de Windows o `cookies.txt` de escritorio) dentro de Android, ni controles exclusivos de Android en la web/Windows.
- **Actualizaciones y versiones claras:** `package.json`, `js/config.js`, `server/app.py` y `android/app/build.gradle.kts` alineados, y auto-actualizador (`js/updater.js` / `AppUpdater.kt`) con estados claros de descarga y error.

---

## 8. Salud interna y mantenibilidad (pragmático — solo Completa y Premium)

> **Regla de oro:** no auditar por estética académica ni proponer reescrituras sin retorno. Reportar hallazgos en este filtro **solo** cuando ya provoquen o amenacen un impacto real en audio, velocidad, estabilidad o paridad multiplataforma, explicando siempre el efecto práctico en español sencillo.

- **Encapsulamiento:** verificar que cada módulo (`js/audio.js`, `js/store.js`, `js/offline.js`, vistas/UI) proteja su propio estado interno sin pisar datos ni elementos ajenos a escondidas, evitando fallos en cascada y corrupción de la biblioteca local.
- **Abstracción:** detectar lógica crítica duplicada en varios archivos o entre Web/Windows y Android (peticiones `/api/*`, normalización de pistas, controles repetidos) que convenga centralizar para reducir errores y proteger la paridad.
- **Refactorización pragmática:** proponer simplificar o dividir piezas sobredimensionadas o demasiado acopladas **únicamente** cuando estén frenando la fluidez, causando regresiones repetidas (`ERR-NNN`) o bloqueando mejoras prioritarias; nunca recomendar refactorizar por gusto si el módulo responde rápido y estable.
