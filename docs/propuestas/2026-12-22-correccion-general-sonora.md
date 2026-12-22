# Propuesta de corrección general de Sonora

**2026-12-22 · P-004 · Pendiente de decisión.** [Auditoría y pruebas por número](../../docs/auditorias/AUDITORIA-SONORA-2026-12-22.md) · [Caso documental](../../docs/casos/CASO-002-auditoria-sonora.md) · [Pendientes](../../PENDIENTES.md).

Primero conviene conseguir que lo guardado siga disponible al volver a abrir Sonora y que lo eliminado no reaparezca. La siguiente prioridad es poder confiar en la música descargada. El diseño actual se conserva durante estas reparaciones.

## Orden propuesto

| Fase | Puntos de la auditoría | Resultado para el oyente | Jornadas estimadas |
|---|---|---|---|
| 1. Proteger la biblioteca | 01, 02, 04, 05, 06, 08, 14 | Recuperar listas completas y borrar solo lo elegido | 2–4 |
| 2. Reproducción y descargas | 03, 07, 13, 17, 18 | Escuchar archivos válidos y recuperar la cola ante un fallo | 3–5 |
| 3. PC, Android y transferencia | 09, 10, 11, 12, 15 | Confirmar importaciones y encontrar la misma biblioteca al volver | 3–5 |
| 4. Comodidad y mantenimiento | 16, 19, 20 | Mejorar el manejo táctil y detectar errores antes de cada entrega | 3–6 |

**Estimación total de 11 a 20 jornadas** para el alcance completo, con una persona, pruebas básicas y disponibilidad de equipos. Incluye mejoras opcionales. No es una fecha comprometida. Revisar el cálculo tras probar Android, Windows y el servicio musical real.

## Ejecución y condiciones para avanzar

### Fase 1 · Datos

- Empezar por exponer los fallos de escritura y aclarar el aviso de borrado. Preparar los cambios de una importación antes de sustituir datos. Si falla una parte, conservar la biblioteca previa y explicar cómo recuperar lo pendiente.
- Mantener separadas las listas con igual nombre y distinto identificador. Probar respaldos anteriores y repetir la restauración sin multiplicar canciones.
- Frenar descargas y búsquedas pendientes al borrar esas categorías. Distinguir el borrado local del confirmado en PC. Mantener visible cualquier eliminación pendiente.
- **Para avanzar**, reiniciar después de cada prueba con almacenamiento lleno, interrupción y servidor ausente. Comparar nombres, canciones, orden y contenido, además de los totales. Ningún éxito falso ni reaparición de datos.

### Fase 2 · Música

- Corregir primero el recuento de cancelaciones y los avisos. Comprobar que cada pista se puede abrir antes de anunciar que está disponible sin conexión.
- Retomar P-001 y ERR-001 con la gestión de sesión ya presente. Distinguir el fallo de una pista de una interrupción general. Conservar la cola y ofrecer reintento o música descargada.
- **Para avanzar**, rechazar texto y audio incompleto, reproducir la copia válida sin proveedor y recuperar la cola tras reconectar. Registrar por separado el ensayo real de 30 canciones y las simulaciones.
- **Opcional**, ampliar el centro de descargas del punto 17 una vez validada la conservación de archivos.

### Fase 3 · Dispositivos

- Mostrar una vista previa del QR con opción de cancelar. Adaptar ajustes al dispositivo. Retomar P-002 para alinear las versiones sin elegir todavía una nueva entrega.
- Probar 11 y 12 antes de modificar Android o Windows. Si se reproducen, abrir fichas específicas y conservar los archivos anteriores durante cualquier migración.
- **Para avanzar**, cancelar una importación sin cambios, restaurar un archivo real en un perfil Android limpio y repetir la apertura en Windows con la dirección habitual ocupada. Si falta un equipo, mantener ese resultado como no verificado.

### Fase 4 · Uso diario

- Incorporar las pruebas de cada fallo junto con su arreglo desde la primera fase. En esta fase reunirlas en una comprobación repetible antes de cada entrega.
- Probar los botones con texto ampliado, teclado y uso a una mano. Tratar los controles adicionales de recomendaciones del punto 19 como decisión de producto independiente.
- **Para cerrar**, repetir los recorridos en 1366 × 768 y 360 × 800, documentar los resultados físicos por separado y verificar que una regresión conocida se detecte en una copia de prueba.

## Protección y vuelta atrás

Usar perfiles desechables y conservar una copia intacta de cada conjunto de prueba. El respaldo de Sonora incluye la lista de descargas, no los archivos musicales. Comprobar la recuperación de ambos por separado antes de considerar una migración. No intervenir sobre una biblioteca real sin autorización específica.

Separar los cambios por fase. Si una prueba pierde datos, detener esa fase, recuperar el programa anterior y la copia compatible del perfil de prueba y repetir el caso. Registrar evidencia en cada ficha antes de cambiar su estado. Las funciones opcionales pueden aplazarse sin bloquear la reparación de datos.

**Decisión propuesta:** aprobar primero la fase 1. P-004 registra la decisión pendiente. No se han aplicado correcciones ni preparado publicaciones.
