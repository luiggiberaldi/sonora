# Auditoría completa de Sonora · 2026-12-22

Los fallos más importantes afectan a la conservación de favoritos, listas y música descargada. Conviene mantener la biblioteca local, la navegación compartida y la reproducción desde archivos guardados. La primera decisión recomendada es proteger los datos antes de ampliar funciones.

**Estado** · Diagnóstico archivado. Correcciones pendientes. [Propuesta general](../../docs/propuestas/2026-12-22-correccion-general-sonora.md) · [CASO-002](../../docs/casos/CASO-002-auditoria-sonora.md) · [Registro de errores](../ERRORES.md).

## Alcance y evidencia

Se revisó la copia de trabajo, incluidos cambios locales posteriores a 7917140. La interfaz indicaba 1.0.3. Se usó Chromium 145 con perfiles desechables, audio ficticio y respuestas simuladas, sin utilizar la biblioteca personal. Se desactivó en la prueba el componente que permite abrir la web instalada sin internet. Los ensayos de almacenamiento y audio usaron también funciones internas. No todos los recorridos se realizaron pulsando botones.

| Recorrido del oyente | Escritorio 1366 × 768 | Ventana móvil 360 × 800 |
|---|---|---|
| Principal, Buscar, Biblioteca y Ajustes | Navegación y estados vacíos | Navegación y estados vacíos |
| Búsqueda con resultado | Un resultado ficticio y acciones visibles | Resultado completo pendiente |
| Favoritos y Mis listas | Acceso directo y pruebas de datos | Acceso por Biblioteca y pruebas de datos |
| Descarga y reproducción | Audio de prueba guardado y avance desde copia local | Audio de prueba guardado y avance desde copia local |
| Restauración, borrado y enlace QR | Fallos simulados y recarga | Fallos simulados y recarga |
| Ecualizador, letras, recomendaciones y actualizaciones | Revisión parcial de controles o código | Sin prueba física |

En las vistas comprobadas de Buscar y Biblioteca, el ancho del documento coincidió con el de la ventana. Se observó avance del reproductor con audio sintético. No se midió calidad sonora ni reproducción real prolongada. La primera repetición del enlace de prueba agotó la espera. Al repetir con más margen se comprobó la importación en ambos tamaños.

**Comparación.** La web y Windows comparten interfaz. El ejecutable de Windows y Android disponen de servicios musicales propios, con diferencias en ajustes y respaldos. Conservar la navegación común, adaptar las opciones a cada dispositivo y evitar instrucciones de PC en el teléfono. No hubo comparación comercial externa.

**Cobertura ponderada del 75 %.** La rúbrica exige 80 % para publicar nota. Integridad y recuperación presentan fallos. La navegación básica es directa, pero algunos mensajes y confirmaciones son ambiguos. Hay estilos de foco y reducción de movimiento. Faltan contraste, lector de pantalla, fluidez con bibliotecas grandes y pruebas instaladas. No aplican ventas ni roles de caja. En permisos se valoró la prevención de acciones accidentales. No se certifica seguridad.

## Lectura de los resultados

7 de prioridad alta, 8 media y 5 mejoras. Prueba significa reproducción en entorno aislado. Código identifica una diferencia visible en el programa sin asegurar su efecto físico. Antecedente corresponde al problema ya registrado. Riesgo exige comprobar el escenario antes de cambiar el producto. Los costes se estiman como esfuerzo y riesgo del cambio, en ese orden, con B bajo, M medio y A alto. Las líneas corresponden a la copia revisada.

## Prioridad alta

### 01 · Guardado sin espacio

**Prueba** · Esfuerzo/riesgo M/M · ERR-002  
[js/utils.js:59](../../js/utils.js#L59) · [js/store.js:689](../../js/store.js#L689)

Al simular falta de espacio, importar un favorito dio éxito y mostró uno. Tras recargar quedaron cero en ambos tamaños. La importación ignora el fallo de escritura. El usuario puede perder cambios sin aviso.

**Cambio propuesto.** Comprobar cada escritura, conservar la biblioteca anterior y ofrecer exportar lo que quede en memoria.

**Comprobación.** Forzar falta de espacio al inicio y a mitad de una importación. Verificar tras reiniciar que se conserva lo anterior y que nunca se anuncia éxito parcial como total.

### 02 · Listas distintas se fusionan

**Prueba** · Esfuerzo/riesgo M/M · ERR-003  
[js/store.js:375](../../js/store.js#L375) · [js/store.js:725](../../js/store.js#L725)

Crear dos listas X, exportar y restaurar en vacío. Dos listas se convierten en una. Se compara también el nombre aunque los identificadores difieran. Se pierde la separación original.

**Cambio propuesto.** Respetar cada identificador y consultar antes de unir listas antiguas sin identificador.

**Comprobación.** Restaurar dos listas homónimas con canciones distintas dos veces. Deben quedar dos listas con su contenido original.

### 03 · Descargas sin audio

**Prueba** · Esfuerzo/riesgo M/M · ERR-004  
[js/offline.js:59](../../js/offline.js#L59)

Entregar una página de texto de 2.048 bytes con respuesta satisfactoria. Sonora la aceptó como música en ambos tamaños. Superar el mínimo de tamaño basta para aceptar contenido ilegible. La canción puede fallar durante un viaje.

**Cambio propuesto.** Validar formato e integridad y comprobar que se pueda abrir el audio antes de marcarlo disponible.

**Comprobación.** Rechazar texto, archivos vacíos y truncados. Reproducir archivos válidos sin acceso al proveedor, incluido el formato usado en Android.

### 04 · Borrado de descargas sin aviso explícito

**Prueba** · Esfuerzo/riesgo B/B · ERR-005  
[js/overlays.js:1495](../../js/overlays.js#L1495) · [js/store.js:901](../../js/store.js#L901)

Con una pista guardada, aceptar el restablecimiento. El contador bajó a cero aunque el aviso omitía las descargas. Una misma acción limpia ajustes y música. Recuperarla puede requerir otra descarga.

**Cambio propuesto.** Separar categorías, indicar canciones y espacio afectados y conservar la música salvo elección expresa.

**Comprobación.** Cancelar y restablecer solo ajustes. En ambos casos la pista debe seguir sonando sin conexión.

### 05 · Descarga posterior al borrado

**Prueba** · Esfuerzo/riesgo M/M · ERR-006  
[js/store.js:901](../../js/store.js#L901) · [js/offline.js:210](../../js/offline.js#L210)

Retrasar una respuesta, iniciar la descarga y restablecer antes de que llegue. Reapareció una entrada incluso tras recargar. El borrado general deja tareas pendientes capaces de volver a escribir en la biblioteca.

**Cambio propuesto.** Cancelar tareas activas y pendientes, ignorar resultados anteriores y esperar a que termine la limpieza.

**Comprobación.** Borrar durante una descarga individual y otra por lotes. Esperar, reiniciar y comprobar que no queden entradas ni archivos.

### 06 · Eliminación del perfil anunciada sin confirmar

**Prueba** · Esfuerzo/riesgo M/M · ERR-007  
[js/overlays.js:1505](../../js/overlays.js#L1505) · [js/app.js:438](../../js/app.js#L438)

Simular error 500 del servidor al eliminar los gustos. Apareció «Algoritmo eliminado». Se comunica éxito sin comprobar la respuesta. La copia en PC podría restaurar un perfil borrado. Ese regreso queda por verificar.

**Cambio propuesto.** Distinguir borrado local y completo, registrar la eliminación pendiente y evitar restaurar la copia mientras se resuelve.

**Comprobación.** Simular error y desconexión, reiniciar y reconectar. Comprobar ambas copias antes de anunciar eliminación completa.

### 07 · Saltos consecutivos en PC

**Antecedente** · Esfuerzo/riesgo M/A · ERR-001  
[js/audio.js:1282](../../js/audio.js#L1282) · [server/app.py](../../server/app.py)

ERR-001 documenta rechazos de YouTube. El reproductor programa otro intento a los 650 ms. No se reprodujo el rechazo en vivo en esta revisión. Una causa común puede afectar a toda la cola y hacer perder la posición.

**Cambio propuesto.** Separar un fallo aislado de uno general, conservar posición y ofrecer reintento o descargas. Revisar P-001.

**Comprobación.** Simular una pista dañada y luego una caída general. Recuperar la posición y probar 30 pistas con servicio real disponible.

## Prioridad media

### 08 · Búsquedas borradas que vuelven

**Prueba** · Esfuerzo/riesgo B/B · ERR-008  
[js/store.js:582](../../js/store.js#L582) · [js/store.js:901](../../js/store.js#L901)

Buscar Demo, restablecer, buscar Otro y recargar. Persistieron Otro y Demo. La colección de búsquedas sigue en memoria y se vuelve a guardar. Reaparecen términos privados.

**Cambio propuesto.** Vaciar también la memoria, resultados y búsquedas pendientes al restablecer esa categoría.

**Comprobación.** Repetir la secuencia y comprobar que solo quede Otro después de reiniciar.

### 09 · Importación automática por QR

**Prueba** · Esfuerzo/riesgo M/B · ERR-009  
[js/app.js:586](../../js/app.js#L586) · [js/overlays.js:1427](../../js/overlays.js#L1427)

Abrir un enlace de prueba con un favorito. La biblioteca pasó de cero a uno sin pedir confirmación. La apertura del enlace aplica el respaldo directamente. Puede mezclar bibliotecas por accidente.

**Cambio propuesto.** Mostrar cantidades, categorías y conflictos antes de importar. Permitir cancelar.

**Comprobación.** Cancelar y comparar toda la biblioteca. Confirmar después solo favoritos y verificar que las demás categorías siguen intactas.

### 10 · Ajustes de PC en Android

**Código** · Esfuerzo/riesgo M/B · ERR-010  
[index.html:365](../../index.html#L365) · [android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt:35](../../android/app/src/main/java/app/sonora/android/LocalSonoraServer.kt#L35)

Comparar los ajustes compartidos con las operaciones disponibles en el teléfono. Faltan las de sesión de PC y copia adicional de gustos. Se presentan instrucciones de PC sin comprobar capacidades. El efecto en teléfono físico queda pendiente.

**Cambio propuesto.** Adaptar controles y textos al servicio disponible y explicar dónde se guardan los gustos.

**Comprobación.** Abrir Ajustes en Android sin PC y verificar cada opción visible y la conservación del perfil tras reiniciar.

### 11 · Archivos de respaldo en Android

**Riesgo** · Esfuerzo/riesgo A/M  
[js/overlays.js:1365](../../js/overlays.js#L1365) · [android/app/src/main/java/app/sonora/android/MainActivity.kt:220](../../android/app/src/main/java/app/sonora/android/MainActivity.kt#L220)

La exportación anuncia éxito al solicitar la descarga. No se encontró integración específica para elegir y guardar estos archivos en la ventana Android. Podría faltar el archivo que el usuario cree tener. Falta probar el teléfono.

**Cambio propuesto.** Probar primero. Si falla, integrar el selector del teléfono y confirmar el guardado antes del aviso.

**Comprobación.** Guardar, localizar, abrir e importar en un perfil limpio de Android. Cancelar el selector sin recibir aviso de éxito.

### 12 · Biblioteca aparentemente vacía en Windows

**Riesgo** · Esfuerzo/riesgo M/A  
[desktop.py:26](../../desktop.py#L26) · [desktop.py:76](../../desktop.py#L76)

El lanzador puede elegir otro puerto si el habitual está ocupado. Falta comprobarlo con el ejecutable. Cambiar la dirección local puede separar los datos como si fueran dos bibliotecas. No se demostró pérdida física.

**Cambio propuesto.** Comprobar una segunda apertura y mantener una dirección estable sin sobrescribir bibliotecas existentes.

**Comprobación.** Abrir dos instancias en un perfil desechable y reiniciar con la dirección habitual. Comparar listas y descargas.

### 13 · Cancelación contada como fallo

**Código** · Esfuerzo/riesgo B/B · ERR-011  
[js/offline.js:180](../../js/offline.js#L180) · [js/offline.js:233](../../js/offline.js#L233)

La descarga devuelve cancelled y el resumen excluye aborted. La diferencia de nombres puede sumar una cancelación voluntaria a los errores.

**Cambio propuesto.** Unificar el estado y separar completadas, canceladas y fallidas.

**Comprobación.** Cancelar una de tres descargas válidas. Esperar dos completadas, una cancelada y cero fallidas.

### 14 · Canciones repetidas al importar

**Prueba** · Esfuerzo/riesgo B/M · ERR-012  
[js/store.js:725](../../js/store.js#L725)

Importar una lista nueva que incluye dos veces la misma pista. Se conservaron ambas entradas. Solo la rama que combina listas existentes filtra repeticiones. La cola puede repetir canciones sin intención.

**Cambio propuesto.** Aplicar el mismo criterio por canción al crear y combinar listas, preservando el orden.

**Comprobación.** Importar dos veces el mismo respaldo con repeticiones y verificar una entrada por canción en cada lista.

### 15 · Versiones desalineadas

**Código** · Esfuerzo/riesgo B/M · ERR-013  
[package.json](../../package.json) · [js/config.js](../../js/config.js) · [server/app.py](../../server/app.py) · [android/app/build.gradle.kts](../../android/app/build.gradle.kts) · [tools/bump_version.py](../../tools/bump_version.py)

El paquete indica 1.4.1 y la interfaz, PC y Android indican 1.0.3. P-002 ya recoge la diferencia y referencias antiguas. La herramienta de versiones no cubre todos los componentes. Puede confundirse qué entrega se está probando.

**Cambio propuesto.** Acordar la versión de referencia, actualizar manual y comprobar las versiones juntas. Mantener separada la revisión de recursos web.

**Comprobación.** Detectar una discrepancia intencionada en copia aislada y comprobar después una entrega de prueba sin publicarla.

## Mejoras recomendadas

### 16 · Controles táctiles pequeños

**Mejora** · Esfuerzo/riesgo B/B  
[index.html](../../index.html) · [css/components.css](../../css/components.css)

En Ajustes se midieron 28 botones visibles por debajo de 44 píxeles de alto en cada tamaño. Los perfiles medían 30 y las acciones de respaldo y borrado 36. El espacio reducido puede inducir pulsaciones accidentales. Los 44 píxeles son una referencia práctica, sin dictamen normativo.

**Cambio propuesto.** Ampliar áreas táctiles y separar acciones destructivas.

**Comprobación.** Comprobar alcance a una mano, texto ampliado y desplazamiento en 360 × 800.

### 17 · Gestión de descargas

**Mejora** · Esfuerzo/riesgo A/M  
[js/offline.js](../../js/offline.js) · [js/views.js](../../js/views.js)

Ya se conocen tamaño, velocidad, progreso y cancelación. Falta una comprobación conjunta de qué canciones están listas para viajar.

**Cambio propuesto.** Mostrar espacio y pistas verificadas, pausar lotes y permitir reparar o reintentar solo las fallidas.

**Comprobación.** Interrumpir un lote de 30 pistas y recuperar las pendientes sin repetir las completas.

### 18 · Mensajes de recuperación

**Mejora** · Esfuerzo/riesgo B/B  
[js/api.js:34](../../js/api.js#L34) · [js/audio.js](../../js/audio.js)

Algunos avisos remiten a herramientas internas o a un archivo de inicio de Windows. El oyente puede no saber cómo volver a escuchar música.

**Cambio propuesto.** Ofrecer acciones según la causa, como Reintentar, Abrir descargas o Revisar ajustes.

**Comprobación.** Simular falta de internet, servicio detenido, pista ausente y falta de espacio. Probar cada acción sugerida.

### 19 · Control de recomendaciones

**Mejora** · Esfuerzo/riesgo A/M  
[js/recommender.js](../../js/recommender.js) · [js/store.js:435](../../js/store.js#L435)

Los gustos tienen en cuenta reproducciones, omisiones, géneros y horarios. Una escucha ocasional puede influir en recomendaciones futuras.

**Cambio propuesto.** Permitir excluir una sesión, ajustar el descubrimiento y explicar por qué se sugiere una canción.

**Comprobación.** Comparar dos perfiles ficticios y verificar que una escucha privada no altere sus gustos.

### 20 · Pruebas antes de cada entrega

**Mejora** · Esfuerzo/riesgo M/B  
[scripts/docs-check.mjs](../../scripts/docs-check.mjs) · [android/app/src/test/java/app/sonora/android](../../android/app/src/test/java/app/sonora/android)

Hay comprobaciones documentales y pruebas Android. No se identificó una serie unificada que cubra los recorridos web descritos. Un error corregido puede volver sin detectarse.

**Cambio propuesto.** Automatizar persistencia, restauración, audio, fallos, limpieza, tamaños de pantalla y versiones con datos ficticios.

**Comprobación.** Introducir un fallo conocido en una copia desechable, comprobar que la prueba lo detecte y repetir tras corregirlo.

## Límites y decisión

Quedan sin verificar Android físico, pantalla bloqueada, Bluetooth, batería, memoria, instalación y actualización, ejecutable de Windows, apertura web instalada sin red, letras sincronizadas, ecualización real y bibliotecas de 1.000 pistas o más. El criterio de éxito para cada hallazgo está descrito arriba como prueba futura.

Empezar por 01, 02, 04, 05, 06, 08 y 14. La [propuesta de corrección general](../../docs/propuestas/2026-12-22-correccion-general-sonora.md) separa las reparaciones de las ampliaciones opcionales.
