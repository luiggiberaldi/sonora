# Sonora · Velocidad de inicio y calidad de audio

**22 de diciembre de 2026 · Sonora 1.0.3** · [Propuesta P-005](../propuestas/2026-12-22-velocidad-y-calidad-audio.md) · [CASO-003](../casos/CASO-003-velocidad-audio.md)

La primera reproducción en PC tuvo una mediana de **7,805 segundos**. Al repetir las mismas pistas bajó a **90 milisegundos**.
Conviene conservar la reutilización de direcciones musicales y el procesamiento actual del sonido.
La prioridad es reducir el tiempo de obtención de esas direcciones antes de cambiar cómo se entregan los primeros datos.

## Prueba real del reproductor en PC

Se utilizó una copia aislada del servidor Python de Sonora y Chromium 145 a 1366 × 768, sin sesión personal. El navegador estaba silenciado. Las solicitudes de información de audio y reproducción fueron reales. Se aislaron las demás consultas, incluidas las recomendaciones. Se documentan las mediciones de la sesión anterior.

Para cada pista se inició una lista de una canción desde el reproductor, se esperó al aviso del navegador de que comenzó la reproducción y se comprobó que el contador avanzara unos 0,8 segundos. Se pausó y se repitió sin cerrar el servidor. El reloj comenzó al dar la orden interna de reproducción. Quedaron fuera la búsqueda, el toque físico y la salida de los altavoces. Las tres pistas compartieron el mismo proceso.

| Canción pública | Primer intento de obtener dirección | Segundo intento | Primer inicio | Repetición |
|---|---:|---:|---:|---:|
| Despacito | 2.356 ms · verificación | 3.032 ms · éxito | 6.473 ms | 90 ms |
| Bohemian Rhapsody | 1.983 ms · verificación | 8.378 ms · éxito | 10.703 ms | 234 ms |
| Never Gonna Give You Up | 7.451 ms · éxito | No hizo falta | 7.805 ms | 71 ms |
| **Mediana** | | | **7.805 ms** | **90 ms** |

Los intentos de obtener direcciones sumaron **23.200 ms sobre 24.981 ms** de inicio acumulado, aproximadamente el **92,9 %**. Los tiempos del servidor y del navegador proceden de relojes distintos. Los dos intentos rechazados sumaron 4.339 ms. Incluso el intento exitoso sin reintento tardó 7.451 ms.

La diferencia del 98,8 % entre medianas corresponde a repetir pistas inmediatamente. En las repeticiones hubo transferencia de audio y pudieron influir las conexiones abiertas. Esta diferencia no estima la mejora de una futura versión. Tres pistas tampoco representan todo el catálogo.

El [servidor de PC](../../server/app.py#L840) intenta un método y, si falla, puede iniciar otro. Los rechazos observados amplían [ERR-001](../ERRORES.md). Se desconoce el comportamiento con la sesión habitual del usuario.

### Sondeo real independiente, excluido de las medianas

| Pista | Dirección disponible | Primeros datos desde el inicio | Formato observado |
|---|---:|---:|---|
| Despacito | 8,473 s | 9,228 s | Opus a 131 kbps |
| Bohemian Rhapsody | 7,804 s | 8,001 s | Opus a 133 kbps |
| Otra pista del sondeo | Verificación a los 4,156 s | Sin datos | Sin determinar |

Tras obtener la dirección se esperaron 755 y 197 ms hasta los primeros datos. Los kbps indican la cantidad de información por segundo declarada por la fuente. Esa cifra por sí sola no acredita fidelidad sonora.

## Motor Android ejecutado en Windows

Se ejecutó el [extractor compilado de Android](../../android/app/src/main/java/app/sonora/android/SonoraExtractor.kt#L273) con conexión real. Despacito y Bohemian Rhapsody recibieron solicitudes de verificación. Para Never Gonna Give You Up se obtuvo la dirección en **2.391 ms** y se seleccionó M4A a 128 kbps.

| Punto de una misma lectura | Tiempo desde que se pidió el audio, después de obtener la dirección |
|---|---:|
| Primer byte | 168 ms |
| 16 KiB | 181 ms |
| 64 KiB | 229 ms |
| 512 KiB | 325 ms |

Cada KiB equivale a 1.024 bytes. La diferencia de **96 ms** entre 64 y 512 KiB muestra cuánto antes estaban disponibles los primeros datos en esa lectura. Falta comparar el inicio real en un teléfono. El [servidor Android](../../android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt#L354) espera el bloque inicial completo. El [servidor de PC](../../server/app.py#L1205) ya entrega datos a medida que llegan.

## Simulaciones y controles anteriores

Se utilizó el mismo archivo ficticio de 40 segundos, estéreo, Opus a 48 kHz y tasa configurada de 160 kbps. En Chromium se simuló una conexión de 4 Mbps con 60 ms de espera inicial. Se descartó un calentamiento y se alternaron seis repeticiones por tamaño hasta el inicio declarado por el navegador.

| Entrega inicial simulada | Mediana | Mínimo–máximo |
|---|---:|---:|
| 512 KiB | 1.438 ms | 1.202–2.411 ms |
| 64 KiB | 473,5 ms | 365–734 ms |
| 16 KiB | 365 ms | 170–420 ms |

La simulación excluyó la búsqueda de la dirección en YouTube. La reducción simulada del 67 % con 64 KiB no se puede trasladar a Android. La prueba real sitúa la gestión de direcciones por delante del tamaño inicial.

| Pantalla en navegador, 1366 × 768 y 360 × 800 | Observación con datos ficticios | Límite |
|---|---|---|
| Buscar | 3 preparaciones iniciales y 9 más al provocar tres actualizaciones de los mismos 12 resultados | Eran consultas de preparación, no descargas completas |
| Buscar con Enter | Dos peticiones iguales por tamaño en el ensayo | Falta aislar el evento y comprobar el trabajo real en servidor |
| Reproductor | Una solicitud de preparación, otra de información y otra de audio para la misma pista | PC ya coordina parte del trabajo. Tres peticiones no demuestran tres extracciones |
| Descargas | Se abrió la copia local y se consultó la información de audio | No se comprobó que esa consulta retrasara el inicio |
| Favoritos | Seis actualizaciones por combinación. Medianas con 20 canciones de 0,3 ms en ambas ventanas y con 1.000 de 14,2 ms en escritorio y 15,2 ms en ventana móvil | Solo se midió la actualización inmediata de controles, sin dibujo completo |

## Alcance pendiente

Sin verificar en aplicación web instalada, ejecutable de Windows, teléfono físico, tableta de 768 × 1024 y monitor de 1920 × 1080. Faltan sesiones largas, consumo de procesador, memoria, batería, escucha, cortes, adelantos, Bluetooth y pantalla bloqueada. No procede emitir una nota global. La [propuesta](../propuestas/2026-12-22-velocidad-y-calidad-audio.md) indica cómo decidir si una mejora conserva calidad y fluidez.
