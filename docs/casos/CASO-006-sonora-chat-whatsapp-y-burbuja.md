# CASO-006 — Sonora Chat estilo WhatsApp/Telegram, burbuja flotante e importador nativo en Android

**Fecha:** 2026-12-22  
**Estado:** Aplicado  
**Relacionados:** `ERR-018`

---

## En resumen
Sonora Chat se rediseñó al estilo WhatsApp/Telegram (bandeja de emojis/stickers desde abajo en móvil sin cortar la barra de escribir, popover flotante en PC, burbujas agrupadas con hora integrada, reacciones rápidas, indicador «escribiendo…», botón bajar y burbuja flotante no invasiva) y se conectó el selector nativo de archivos en Android (`onShowFileChooser`) para que **Importar stickers** y respaldos funcionen en el teléfono.

## 1. Qué pidió el dueño
Auditar Sala Sonora en móvil y PC, arreglar el botón *Importar* que no abría nada en Android (apuntando a la carpeta de stickers de WhatsApp cuando el sistema lo permita), hacer que la bandeja de emojis salga de abajo hacia arriba como en WhatsApp sin cortar el campo de texto, adoptar mejoras clave de WhatsApp/Telegram y añadir una burbuja flotante no invasiva en PC y móvil.

## 2. Qué se cambió
- **Android nativo** ([MainActivity.kt](../../android/app/src/main/java/app/sonora/android/MainActivity.kt)): implementado `onShowFileChooser` con `ACTION_OPEN_DOCUMENT`, selección múltiple (`EXTRA_ALLOW_MULTIPLE`) y ruta inicial hacia `WhatsApp Stickers` (`DocumentsContract.EXTRA_INITIAL_URI`) con caída limpia a Imágenes/Descargas en Android 11+.
- **Protocolo P2P** ([js/sync.js](../../js/sync.js), [js/chat.js](../../js/chat.js)): añadidas reacciones rápidas por mensaje (`toggleChatReaction`, `chat-react`) e indicador efímero «escribiendo…» (`sendTypingIndicator`, `chat-typing`).
- **Interfaz WhatsApp/Telegram + Burbuja flotante** ([index.html](../../index.html), [js/overlays.js](../../js/overlays.js), [css/components.css](../../css/components.css)):
  - Móvil: modal de Sala a pantalla completa, barra de escribir siempre fija arriba, bandeja Emojis/Stickers saliendo de abajo hacia arriba, cierre automático al tocar para escribir, sin mención a `Ctrl+V` en Android.
  - PC: bandeja en popover flotante redondeado + mini-ventana flotante estilo Messenger al abrir desde la burbuja sin tapar la app.
  - Burbujas agrupadas con hora interna, reacciones rápidas (`🔥 ❤️ 😂 👏 🤯`), chips en 1 fila deslizable horizontal, botón flotante «↓» con no leídos, y burbuja flotante no invasiva (con vista previa en PC e imán arrastrable en móvil).
- **Paridad Android:** los 5 archivos web modificados se sincronizaron (`24/24` idénticos).

## 3. Riesgo y reversión
- **Riesgo de datos:** nulo; el chat es efímero y los stickers locales en IndexedDB se conservan intactos.
- **Reversión:** `git revert` del commit restaura el diseño anterior sin afectar bibliotecas ni descargas.

## 4. Verificación
- **Verificado:** sintaxis JS (`node --check`, 0 errores), paridad `24/24` con `android/app/src/main/assets/www/` y `npm run docs:check`.
- **No verificado todavía:** compilación del nuevo APK (`v1.0.13`) y prueba física del selector de stickers y burbuja en Android/PC.
