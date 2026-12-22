# Módulo: Interfaz, Recomendador y Biblioteca

> Revisado 2026-12-22. Archivos principales: `index.html`, `sw.js`, `js/app.js`, `js/views.js`, `js/overlays.js`, `js/ui.js`, `js/store.js`, `js/recommender.js`, `js/api.js`, `js/config.js`, `css/base.css`, `css/layout.css`, `css/components.css`.

## Qué hace para el usuario

- Organiza la app en 5 pantallas (**Principal**, **Buscar**, **Biblioteca**, **Favoritos**, **Mis listas**) más paneles flotantes (Cola, Letras, Ecualizador, Ajustes).
- En **Principal** muestra 8 ambientes (*Relajación, Actívate, Concentración, Entrenamiento, Fiesta, Romance, Triste, Sueño*) y mixes armados localmente según tu historial.
- Guarda favoritos, historial (hasta 60 temas), listas, ajustes y perfil de gustos en `localStorage` (`sonora:v1:*` vía `js/store.js`) y permite exportar/importar respaldos JSON (incluidos los generados desde Google Takeout).

## Puntos sensibles

- `sw.js` cachea solo la carcasa de la app: si cambias archivos en `js/` o `css/`, conviene revisar la versión de caché para evitar que el navegador muestre archivos viejos.
- Al modificar la interfaz web, recordar sincronizar la copia embebida de Android en `android/app/src/main/assets/www/` antes de compilar un APK nuevo.
