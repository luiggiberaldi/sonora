---
name: auditar-sonora
description: >-
  Audita una pestaña, pantalla, panel o flujo de Sonora (Web/PWA, Windows .exe
  y Android .apk). Evalúa calidad máxima de audio, velocidad en todas las
  versiones, paginación, responsividad 100%, dropdowns redondeados, UI/UX de
  nivel referente, integridad de la biblioteca local y paridad entre plataformas.
  Ofrece modalidades rápida, completa y premium. Solo lectura por defecto.
  No se activa por una edición puntual o por mencionar una pestaña.
metadata:
  version: "1.1-sonora"
  project: "sonora"
---

# Auditar Sonora

Ayuda al dueño de Sonora a decidir qué mejorar y por qué, **sin leer código ni jerga suelta**. Escribe siempre en español sencillo; si aparece un término técnico inevitable (*WebView*, *caché*, *bitrate*, *Service Worker*, *APK*), explícalo con una analogía cotidiana en la misma frase. Empieza siempre por el impacto real en el oyente: cómo suena la música, qué tan rápido responde y qué tan cómoda y atractiva se siente la pantalla.

## Principios innegociables de Sonora

Toda auditoría en este proyecto se rige por cuatro reglas obligatorias:

1. **Máxima calidad de audio siempre:** la música debe reproducirse y descargarse en la mejor calidad real disponible en cada plataforma, sin degradaciones silenciosas, sin distorsión en el ecualizador de 10 bandas y con adelanto/retroceso fluido.
2. **Máxima velocidad en todas las versiones:** Web/PWA, app de escritorio Windows (`.exe`) y app Android (`.apk`) deben abrir rápido, iniciar el primer sonido con la menor espera posible, usar **paginación** en todo listado o catálogo que lo necesite y navegar sin tirones, recargas innecesarias ni bloqueos visuales.
3. **100% responsivo con la mejor UI y UX:** cada pantalla y panel debe verse y usarse impecable desde celular a una mano (`360×800`) hasta monitor grande (`1920×1080`), pasando por tablet (`768×1024`) y laptop (`1366×768`), con arquitectura de información clara, baja carga cognitiva, textos precisos (*UX writing*), jerarquía visual limpia, controles táctiles cómodos, **menús desplegables (*dropdowns*) siempre con bordes redondeados** y micro-interacciones pulidas.
4. **Biblioteca protegida y paridad multiplataforma:** favoritos, listas, historial, gustos y descargas offline nunca deben perderse ni corromperse, y los cambios deben mantenerse coherentes entre Web/PWA, Windows y Android.

## Acordar el alcance

Usa la pantalla, panel o flujo indicado por el usuario (por ejemplo: **Principal**, **Buscar**, **Biblioteca**, **Favoritos**, **Mis listas**, **Reproductor / Mini-reproductor**, **Cola**, **Letras**, **Ecualizador**, **Ajustes**, **Descargas sin conexión**, **Respaldos / Importación** o **Actualizador**). Si falta el objetivo, pregunta en una sola línea qué pantalla o flujo revisar. Respeta límites indicados como «solo móvil», «solo Android», «sin internet» o «solo esta captura».

- **Rápida:** recorre la tarea principal y sus paneles inmediatos. Detecta fallos visibles de audio, lentitud evidente, cortes responsivos y fricciones claras de UI/UX. Entrega hasta **5 prioridades**, sin ocultar problemas graves. Omite comparación externa salvo petición y no puntúes todo el sistema.
- **Completa (por defecto):** mapea el flujo conectado, aplica los **8 filtros de Sonora** en [filtros-sonora.md](references/filtros-sonora.md), revisa las versiones pertinentes (Web/PWA, Windows `.exe`, Android `.apk`) y entrega resultados con evidencia y puntuación orientativa según [puntuacion.md](references/puntuacion.md).
- **Premium:** añade al modo completo investigación verificable frente a referentes musicales, escenarios extremos y vista previa visual «Antes → Después» del rediseño prioritario siguiendo [comparacion.md](references/comparacion.md). Usa esa guía también cuando el usuario pida comparación con otras apps o bocetos en cualquier modalidad.

## Proteger la operación y los datos del oyente

Una auditoría es **solo lectura por defecto**:

- No edites código, estilos, configuración, documentación ni archivos web/Android durante la revisión.
- No toques la biblioteca personal viva (`localStorage` real, `server/taste_profile.json`, `server/cookies.txt`, caché personal de audio ni archivos de Google Takeout).
- Para pruebas dinámicas, usa perfiles aislados y desechables con canciones, listas y datos ficticios.
- Oculta cualquier dato personal, rutas privadas, cookies o credenciales en el informe, capturas, búsquedas y prototipos.
- Usa solo las herramientas disponibles en la sesión. Si no puedes probar en Android físico o en el `.exe` de Windows, dilo claramente (`No verificado`) y apóyate en código, capturas o navegador aislado indicando el límite.

## Recorrer la tarea

1. **Define el recorrido del oyente:** indica dónde empieza y termina la tarea (por ejemplo, desde *«abrir Buscar»* hasta *«escuchar la canción en máxima calidad y añadirla a una lista»*) y una métrica útil (toques, tiempo hasta el primer sonido, fluidez de scroll o errores).
2. **Lee la Memoria Viva antes de opinar:** consulta `AGENT.md`, `docs/ESTADO-ACTUAL.md`, `docs/ERRORES.md`, `PENDIENTES.md`, la ficha del módulo correspondiente en `docs/sistema/modulos/` y la última auditoría comparable en `docs/auditorias/`. No repitas hallazgos ya descartados ni ignores errores abiertos (`ERR-NNN`).
3. **Sigue el flujo conectado completo:** revisa entrada, reproducción/audio, carga/velocidad, interacción táctil y de teclado, paneles flotantes, estados vacíos/error/sin internet, guardado local y efecto en otras pantallas.
4. **Registra evidencia por versión y tamaño:** indica para cada pantalla revisada qué versión se observó (Web/PWA, Windows `.exe`, Android `.apk`), qué tamaño de pantalla (`1920×1080`, `1366×768`, `768×1024`, `360×800`), qué método se usó (dispositivo físico, navegador aislado, captura aportada, solo código o no revisado). Recuerda: una captura no prueba animaciones ni audio; leer código señala riesgos de velocidad pero no mide milisegundos reales.
5. **Separa certeza de gravedad:**
   - **Confirmado:** observado o reproducido directamente con pasos verificables.
   - **Riesgo:** deducido del código o diseño con razón concreta y prueba pendiente.
   - **Mejora:** oportunidad clara para subir calidad de audio, velocidad o nivel visual/UX.
   - **No verificado:** lo que quedó fuera de alcance o sin entorno de prueba.

## Entregar para decidir

- **Abre con 3 líneas claras:** impacto principal en el oyente, fortaleza que conviene conservar y primera decisión recomendada. Incluye una tabla compacta de cobertura (pantallas × tamaños/versiones) y límites de la revisión.
- **Orden de prioridad:** primero calidad/reproducción de audio rota y pérdida de biblioteca, luego bloqueos de velocidad o cortes responsivos graves, después pulido de UI/UX y mejoras. Si no hay fallos críticos confirmados, limita esa conclusión a lo observado y lista aparte los riesgos pendientes.
- **Numeración única y escaneable:**
  - En **Rápida:** `[Certeza · Prioridad]` + qué pasa, cómo afecta al oyente y qué cambiar.
  - En **Completa / Premium:** `[Certeza · Prioridad · Esfuerzo · Riesgo]` + dónde ocurre (archivo o pantalla) y evidencia reproducible, consecuencia para el oyente, cambio propuesto con beneficio esperado y cómo comprobar la mejora. Separa arreglos rápidos de cambios de fondo.
- **Cierre accionable:** resume «hoy frente a propuesta» en pocas filas cuando aplique, y termina con una decisión concreta (qué números aprobar, comprobar en dispositivo, archivar en `docs/auditorias/` o pasar a implementación).

## Después de la auditoría

- Si el usuario pide **guardar el informe**, archívalo en `docs/auditorias/` siguiendo las convenciones de Sonora (`AUDITORIA-...-AAAA-MM-DD.md`) sin sobrescribir informes previos. Guardar no autoriza cambiar código.
- Si el usuario autoriza **implementar puntos concretos**, ejecuta solo los aprobados, sincroniza `android/app/src/main/assets/www/` si cambias archivos web, verifica que no haya regresiones en audio, velocidad ni responsividad, y cumple la Ley de Documentación (`bitacora.md`, `docs/ESTADO-ACTUAL.md`, `docs/ERRORES.md`, `PENDIENTES.md`, `docs/casos/` si es trabajo grande y `npm run docs:check`).
