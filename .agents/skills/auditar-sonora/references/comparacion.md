# Comparación con referentes musicales y prototipos — Sonora (Premium o bajo petición)

Usa esta guía en modalidad **Premium** o siempre que el usuario pida comparación con otras apps de música, estudios UX o bocetos visuales en cualquier modalidad.

---

## 1. Investigación web verificable (cero enlaces inventados)

- Realiza entre **2 y 4 búsquedas actuales** (`search_web`) enfocadas en la pantalla o flujo auditado:
  1. **Referentes musicales reales:** cómo resuelven hoy esa experiencia apps líderes relevantes al objetivo:
     - *Streaming y descubrimiento:* Spotify, Apple Music, YouTube Music.
     - *Calidad de audio y biblioteca personal:* Tidal, Qobuz, Plexamp, Poweramp, Musicolet.
  2. **Guías UX y rendimiento:** evidencia verificable de Apple HIG, Material Design 3, Nielsen Norman Group (NN/g) o Web.dev (Core Web Vitals, latencia percibida, ergonomía móvil a una mano, accesibilidad de contraste).
- **Regla anti-alucinación:** nunca cites un enlace, estudio ni cifra de memoria que no haya aparecido en los resultados de `search_web` de esa misma sesión.
- Si una recomendación parte de criterio práctico sin estudio citado, dilo con honestidad: *«criterio práctico de experiencia musical, sin estudio formal citado»*.
- Nunca incluyas datos personales ni archivos privados en las consultas de búsqueda.

---

## 2. Filtro de identidad de Sonora (Qué conservar · Qué adoptar · Qué NO copiar)

Toda comparación debe entregar siempre estos 3 bloques:

- **Qué conservar:** fortalezas únicas de Sonora que no deben perderse (sin anuncios, sin cuentas, biblioteca 100% local, ecualizador de 10 bandas integrado, funcionamiento autónomo en Android y PC).
- **Qué adoptar:** patrones probados que elevan la calidad percibida de audio, reducen la espera al reproducir o hacen la interfaz más limpia y cómoda en cualquier pantalla.
- **Qué NO copiar del mercado (1–3 puntos):** vicios de grandes plataformas que empeorarían a Sonora (por ejemplo: sobrecargar Inicio con podcasts/redes sociales, esconder controles de calidad o ecualizador tras menús profundos, exigir conexión permanente a la nube o añadir animaciones pesadas que frenen celulares modestos).

---

## 3. Escenarios extremos de Sonora (Premium)

Además del camino feliz, evalúa qué ocurre en:

- **Toque rápido repetido:** pulsar Play, Siguiente o Favorito varias veces seguidas mientras carga una pista lenta.
- **Red inestable o corte a mitad de canción:** pasar de Wi-Fi a sin internet con canciones descargadas y sin descargar en la misma cola.
- **Biblioteca grande:** 300+ favoritos, varias listas con nombres parecidos e historial lleno, buscando con errores de tipeo.
- **Cambio de tamaño en vivo:** redimensionar la ventana de PC/laptop de `1920×1080` a `768×1024` y `360×800`, o girar el celular entre vertical y horizontal con un panel abierto (Cola, Letras o Ecualizador).
- **Falta de espacio local:** intentar guardar favoritos, importar un respaldo o descargar audio offline cuando el almacenamiento está lleno.

---

## 4. Vista previa visual «Antes → Después»

Cuando propongas un cambio importante de diseño o distribución:

- Acompaña la recomendación prioritaria con una vista previa **Antes → Después** para que el dueño vea el resultado sin leer código:
  - Si `generative_ui` está disponible en la sesión, crea un prototipo interactivo ligero (`<agent-embed>`) donde se pueda alternar entre escritorio y móvil (`360×800`) con canciones y listas **100% ficticias**.
  - Si no está disponible, presenta un esquema visual limpio de cajas en Markdown.
- Usa siempre artistas, canciones y listas ficticias (nunca datos reales de la biblioteca del dueño).
