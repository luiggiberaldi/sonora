# P-005 · Reducir la espera sin perder sonido ni fluidez

**22 de diciembre de 2026 · En curso — Aplicados `12`, `03`, `10`, `04`, `08`, `06`, `05` y `02` (+ dropdown redondeado); pendientes pruebas en dispositivo (`01`, `07`, `11`, `09`)** · [Pruebas reales](../auditorias/AUDITORIA-VELOCIDAD-AUDIO-2026-12-22.md) · [Revisión `/auditar-sonora`](../auditorias/AUDITORIA-P005-SONORA-2026-12-22.md) · [CASO-003](../casos/CASO-003-velocidad-audio.md)

En las tres pistas medidas, obtener la dirección de audio ocupó aproximadamente el 93 % de la espera acumulada. La primera intervención propuesta es compartir esa preparación y dar prioridad a la canción elegida. Mantener el formato y los ajustes de sonido permite comprobar si la mejora viene de gestionar mejor la espera.

Complementa la fase 2 de [P-004](2026-12-22-correccion-general-sonora.md). El manejo de verificaciones continúa en P-001 y ERR-001. Ningún cambio ha sido aplicado.

## Orden de trabajo

Se conservan los números de la auditoría inicial de velocidad, independientes de la auditoría general. La tabla está ordenada por ejecución recomendada tras las pruebas reales. B, M y A significan bajo, medio y alto.

| Nº | Evidencia y prioridad | Cambio propuesto y beneficio | Cómo comprobarlo | Esfuerzo / riesgo |
|---|---|---|---|---|
| 12 | Mejora · alta | Medir localmente orden, dirección lista, primeros datos, inicio, cortes, arranque en frío del `.exe` y comportamiento de `sw.js`. Separar intentos con y sin verificación (`P-001`) sin registrar cuentas ni direcciones privadas | Comparar con diagnóstico apagado, descartar sobrecarga y confirmar que `sw.js` nunca interfiera con `/api/` ni entregue archivos viejos | M/B |
| 03 | Riesgo · alta | Compartir una preparación por servicio, pista y formato. Conservar la coordinación de PC y comprobar Android | Contar extracciones reales al preparar, consultar calidad y reproducir a la vez. Cancelar una consulta sin cortar la música | A/M |
| 10 | Mejora · alta | Reutilizar direcciones vigentes con límite de memoria y retirar las vencidas | Volver a pistas recientes, forzar caducidad y medir tras 100 pistas | M/M |
| 02 | Confirmado · alta | Limitar anticipación a la selección probable y la siguiente pista. Cancelar trabajo obsoleto para liberar red | Actualizar 20 veces los mismos resultados sin preparar todo el catálogo | M/M |
| 04 | Riesgo · alta | Aplazar recomendaciones hasta que la reproducción esté estable para evitar competencia | Comparar inicio y tiempo hasta disponer de la mezcla con la misma red | B/B |
| 08 | Confirmado · media | Compartir búsquedas idénticas en curso para evitar consultas repetidas | Probar escritura rápida, Enter y cambios de consulta sin mostrar resultados antiguos | B/B |
| 06 | Confirmado · media | Conservar información real del archivo local y evitar consultas opcionales si ya existe | Reproducir descargas nuevas y antiguas sin red, sin inventar calidad ni perder normalización | M/B |
| 05 | Confirmado · media | Actualizar solo filas afectadas, agrupar cambios visuales y aplicar **paginación obligatoria** (o carga clara por páginas/lotes) en Favoritos, Mis listas, Historial, Descargas y Buscar | Comparar 20, 500 y 1.000 canciones en `1366×768` y `360×800`, comprobando avance limpio entre páginas, desplazamiento fluido y sincronía de indicadores | M/M |
| 01 | Mejora · media | En Android comparar entrega progresiva y primer bloque de 64 KiB con los 512 KiB actuales | Medir en teléfono inicio, adelantos y cortes con red rápida, lenta e irregular | M/M |
| 07 | Riesgo · media | Reducir transferencias simultáneas si falta audio para la pista actual | Descargar una lista durante la reproducción y medir datos, memoria, batería y cortes | A/A |
| 11 | Mejora · media | Reutilizar la siguiente pista ya preparada y cancelar solo lo descartado | Probar 20 saltos, aleatorio, repetición y transiciones suaves | A/A |
| 09 | Mejora · control permanente | Comprobar la mejor fuente compatible en cada plataforma, incluyendo prueba concreta en Android físico (Opus vs M4A real, tasa de bits y estabilidad). Mantener fija la selección en ensayos de velocidad | Comparar formato real y archivo entregado en PC y teléfono físico. Evaluar aparte cualquier cambio de formato sin sacrificar compatibilidad | M/A |

**Primera etapa propuesta:** 12, 03 y 10 (coordinada con `P-001` para separar bloqueos anti-bot de la velocidad real). Ante una solicitud de verificación, informar al oyente, conservar la posición y evitar reintentos automáticos repetidos. Medir rechazos por separado. No abrir varias conexiones alternativas en paralelo para ocultar la demora.

**Ajustes acotados:** 04, 08 y 06, uno por vez. Las tareas de fondo 02 y 05 deben comprobar que no retrasan búsquedas ni navegación. Reservar 01, 07 y 11 para pruebas de dispositivo con la protección de calidad del punto 09 activa desde el comienzo.

## Objetivos de prueba

| Recorrido | Referencia disponible | Meta orientativa de mediana |
|---|---|---|
| Pista nueva con proveedor disponible | 7.805 ms en tres pistas | Menos de 3.000 ms |
| Pista ya preparada | 90 ms solo en repetición inmediata | Menos de 250 ms y conservar la rapidez de repetición |
| Siguiente con audio listo | Pendiente | Menos de 150 ms |
| Descarga local | Pendiente | Menos de 300 ms |
| Actualizar controles con 1.000 favoritos | 14,2–15,2 ms según ventana | Menos de 3 ms en el mismo ensayo |

Cumplir una meta no justifica empeorar un resultado que ya era mejor. La disponibilidad del proveedor se registra en todos los intentos, incluidos errores y tiempos agotados.

## Cómo decidir si se conserva un cambio

1. **Comparar en igualdad de condiciones.** Alternar versión actual y candidata en el mismo equipo, con las mismas pistas, red, volumen y ajustes. Separar web, web instalada, ejecutable de Windows y Android físico. Usar perfiles desechables. Probar por versión y plataforma 30 inicios nuevos, 30 preparados y 30 locales. Separar la primera apertura de las repeticiones.
2. **Medir la espera completa.** Registrar desde el toque hasta el inicio y verificar el avance. Anotar mediana, el tiempo por debajo del cual termina el 95 % de los casos, éxitos, rechazos y cortes por hora. Repetir con redes distintas. Una mejora debe repetirse sin empeorar los casos lentos ni la proporción de éxitos.
3. **Proteger la música.** Con una fuente fija, comparar los datos del audio recibido y descargado, formato, tasa, frecuencia y canales. Evitar recompresión, reducción de calidad y cambios automáticos de fuente por velocidad. Si la fuente cambia, repetir en igualdad de condiciones. Verificar escucha a igual volumen, modo puro, normalización, ecualizador de diez bandas, protección de picos, cambios suaves, adelanto y retroceso. Rechazar distorsión, nuevos cortes o archivos incompletos.
4. **Proteger el sistema, la responsividad 100% y la paridad.** Durante una hora, alternar búsqueda, navegación, descarga y reproducción. Comparar uso medio y máximo del procesador, memoria máxima y al final, datos transferidos, batería, tiempo de apertura (incluyendo el `.exe` de Windows) y respuesta al desplazarse. Probar Bluetooth y pantalla bloqueada en Android. Al cerrar cada etapa que toque archivos web (`index.html`, `css/`, `js/`), **sincronizar obligatoriamente `android/app/src/main/assets/www/`**. Revisar `360 × 800`, `768 × 1024`, `1366 × 768` y `1920 × 1080` comprobando cero desplazamiento horizontal, áreas seguras del celular (*notch*/gestos), botones táctiles `≥ 44 px`, convivencia limpia con el mini-reproductor y **desplegables (*dropdowns*) siempre con bordes redondeados** (reemplazar cualquier `<select>` nativo crudo como `#cookiesBrowserSelect`, coordinado con la fase 4 de `P-004`).
5. **Decidir y poder volver atrás.** Medir primero la variación normal repitiendo la versión actual. Si se confirma un deterioro en cualquier indicador protegido, retirar el cambio aislado y repetir con la versión anterior. Si la diferencia queda dentro del ruido o falta una plataforma, marcarla como pendiente. Conservar listas, favoritos, historial, gustos y descargas. Solo se descarta la preparación temporal de prueba.

Registrar por ensayo la versión, equipo, red, escenario, cantidad de intentos, mediciones antes y después, fallos y decisión. El siguiente paso recomendado es evaluar la primera etapa sin cambiar todavía el sonido ni publicar versiones.
