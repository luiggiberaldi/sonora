# Revisión de P-005 con `/auditar-sonora` · 2026-12-22

**22 de diciembre de 2026 · Sonora 1.0.3** · [Propuesta P-005](../propuestas/2026-12-22-velocidad-y-calidad-audio.md) · [Pruebas de velocidad](AUDITORIA-VELOCIDAD-AUDIO-2026-12-22.md) · [CASO-003](../casos/CASO-003-velocidad-audio.md)

La propuesta **P-005** ataca el cuello de botella correcto (`92,9 %` de espera al obtener la dirección musical en PC) y protege muy bien la calidad de sonido, pero requería seis ajustes para cumplir por completo las reglas de `/auditar-sonora`: sincronizar la copia web de Android, hacer obligatoria la paginación, separar el efecto de `P-001` en las mediciones, fijar prueba de formato real en Android, cubrir dropdowns redondeados/responsividad y medir el arranque del `.exe` junto a `sw.js`.  
Conviene conservar su orden por impacto (etapa 1: puntos `12`, `03` y `10`) y su regla estricta de revertir cualquier cambio que empeore sonido o fluidez.  
**Decisión ejecutada:** se incorporaron los seis ajustes directamente en [P-005](../propuestas/2026-12-22-velocidad-y-calidad-audio.md) sin modificar código de la app ni datos personales.

## Cobertura y puntuación orientativa

- **Método:** revisión documental de `P-005`, `AUDITORIA-VELOCIDAD-AUDIO-2026-12-22.md`, `CASO-003`, `P-004`, `PENDIENTES.md` y `ERRORES.md`, más inspección directa de código (`server/app.py`, `SonoraExtractor.kt`, `index.html`, `js/views.js`) y comparación de archivos entre la raíz web y `android/app/src/main/assets/www/`.
- **Límites (no verificado en esta revisión):** ejecución física en teléfono Android, ejecutable `.exe` de Windows y renderizado visual interactivo en los 4 tamaños.
- **Nota orientativa previa al ajuste:** `7.2 / 10` *(provisional sobre documentos y código)* — Audio `9.0`, Velocidad `7.8`, Responsividad + UI/UX `5.5`, Integridad y paridad `6.0`.

## Hallazgos incorporados a `P-005`

1. **`[Confirmado · Alta · Esfuerzo B · Riesgo B]` Sincronía con Android:** `index.html`, `js/audio.js` y `js/app.js` ya diferían frente a `android/app/src/main/assets/www/`. Se añadió como paso obligatorio al cerrar cada etapa web.
2. **`[Confirmado · Alta · Esfuerzo B · Riesgo B]` Paginación obligatoria:** el punto `05` dejaba la paginación como opcional (*«si persisten tirones»*). Pasó a requisito fijo para Favoritos, Mis listas, Historial, Descargas y Buscar.
3. **`[Confirmado · Media · Esfuerzo B · Riesgo B]` Separar bloqueos `P-001` en mediciones:** 2 de 3 pistas de las pruebas reales sumaron `4,34 s` por reintentos anti-bot. Se exige medir por separado intentos con y sin verificación y coordinar `P-001`.
4. **`[Riesgo · Media · Esfuerzo M · Riesgo M]` Máxima calidad real en Android (Opus vs M4A):** PC obtuvo Opus `131–133 kbps` y Android M4A `128 kbps`. Se añadió al punto `09` una prueba concreta en teléfono físico.
5. **`[Confirmado · Media · Esfuerzo B · Riesgo B]` Dropdowns redondeados y responsividad 100%:** detectado `<select id="cookiesBrowserSelect">` nativo en [index.html](../../index.html#L377). Se añadieron criterios explícitos de bordes redondeados, cero scroll horizontal, áreas seguras del celular y controles táctiles `≥ 44 px` en los 4 tamaños (`360×800`, `768×1024`, `1366×768`, `1920×1080`).
6. **`[Riesgo · Baja · Esfuerzo B · Riesgo B]` Arranque del `.exe` y caché `sw.js`:** incorporados al punto `12` de medición local para verificar rapidez de apertura y limpieza de caché tras actualizar.
