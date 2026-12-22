# Glosario de Sonora (en español sencillo)

> Palabras técnicas que aparecen en la documentación explicadas con comparaciones cotidianas.

| Palabra | Qué significa en Sonora |
|---|---|
| **APK** | El archivo instalador de la app en teléfonos Android (como el `.exe` en Windows). |
| **Backend local** | El motor silencioso que corre en tu propia PC (`server/app.py`) o dentro de tu teléfono (`LocalSonoraServer.kt`) para buscar y traer el audio de YouTube sin anuncios. |
| **Caché** | Una memoria temporal (como tener los discos que más escuchas a mano en la mesa en vez de ir al estante cada vez) para que las canciones o búsquedas carguen más rápido. |
| **Commit** | Una foto guardada de los cambios del proyecto en Git, con fecha y explicación, para poder volver atrás si algo sale mal. |
| **Cookies (`cookies.txt`)** | El "pase de visitante" de tu navegador que le demuestra a YouTube que eres una persona real con sesión abierta y no un robot automático. |
| **Endpoint (`/api/...`)** | Cada "ventanilla" del backend local a la que la pantalla le pide algo (por ejemplo `/api/search` para buscar o `/api/stream` para reproducir audio). |
| **ffmpeg** | Herramienta gratuita que convierte y acomoda archivos de audio cuando hace falta. |
| **Google Takeout** | El paquete descargable que Google te entrega con tu historial y listas de YouTube / YouTube Music para importarlos a Sonora. |
| **Hook (`pre-commit`)** | Un vigilante automático que revisa tu documentación justo antes de guardar un commit. |
| **NewPipe** | Biblioteca de código abierto que usa la app Android de Sonora para extraer audio de YouTube directamente desde el teléfono sin depender de Python. |
| **PWA** | Una página web que se puede instalar como si fuera una app normal en el escritorio o el celular, con ícono propio y pantalla limpia. |
| **Range / 206** | Forma de pedir una canción por pedazos (en vez de bajarla entera de golpe), lo que te deja adelantar o retroceder al instante. |
| **Service Worker (`sw.js`)** | Un ayudante en segundo plano del navegador que guarda la carcasa visual de Sonora para que abra rápido incluso sin internet. |
| **WebView / WebView2** | Una ventana de navegador disfrazada de programa de escritorio (`.exe`) o app Android (`.apk`) que muestra la misma interfaz de Sonora. |
| **yt-dlp** | Programa en Python que usa el backend local de PC para encontrar y obtener el enlace de audio de YouTube. |
