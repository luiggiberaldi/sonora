# Módulo: Reproductor, Audio y Modo Sin Conexión

> Revisado 2026-12-22. Archivos principales: `js/audio.js`, `js/offline.js`, `js/sync.js`, `js/qr.js`, `css/player.css`.

## Qué hace para el usuario

- Reproduce audio de YouTube sin anuncios con barra de progreso, adelanto/retroceso (`Range`/`206`), volumen, silencio, aleatorio y repetición.
- Aplica el **ecualizador de 10 bandas** (`32 Hz` a `16 kHz`) con 10 perfiles listos para usar (Plano, Estudio, Rock, Pop, Electrónica, Hip-Hop, Jazz, Voz, Graves +, Nocturno), nivelación limpia por canción (`loudnessDb`) sin aplastar la dinámica y limitador de picos anti-distorsión.
- Prioriza **Opus 48 kHz** tanto en PC/Web como en Android (con respaldo automático `M4A/AAC`) y activa el motor de sonido desde la primera canción incluso al arrancar sin internet.
- Muestra letras sincronizadas o de texto buscando en LRCLIB.
- Permite guardar canciones para escuchar **sin internet** (`js/offline.js`) y salta automáticamente a la siguiente canción si una pista falla al cargar.
- Incluye **Sala Sonora (Escuchar juntos)** (`js/sync.js` + `js/qr.js`) para sincronizar hasta 4 dispositivos con código de 6 letras + QR, interruptor **Modo DJ** y barrita manual **anti-eco**.

## Puntos sensibles

- Si el backend en PC no tiene cookies válidas y YouTube responde con bloqueo anti-bot, las pistas fallan en cadena y el reproductor salta una tras otra (ver `ERR-001` en [ERRORES.md](../../ERRORES.md)).
- En dispositivos móviles y navegadores modernos, el primer sonido siempre requiere un toque del usuario (política de Autoplay del navegador).
