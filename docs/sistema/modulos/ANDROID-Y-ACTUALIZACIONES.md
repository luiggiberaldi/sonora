# Módulo: App Android (APK) y Auto-Actualizaciones

> Revisado 2026-12-22. Archivos principales: `android/app/src/main/java/app/sonora/android/`, `android/app/build.gradle.kts`, `js/updater.js`, `tools/bump_version.py`, `.github/workflows/release.yml`.

## Qué hace para el usuario

- Permite usar Sonora de forma **100% autónoma en el teléfono** sin depender de la PC: `LocalSonoraServer.kt` levanta un servidor local dentro del celular, `SonoraExtractor.kt` + `NewPipeDownloader.kt` resuelven el audio de YouTube con NewPipe, y `SonoraService.kt` mantiene la reproducción en segundo plano.
- `js/updater.js` y `AppUpdater.kt` revisan GitHub Releases (`luiggiberaldi/sonora`), descargan el APK nuevo con barra de progreso y abren el instalador nativo de Android.
- `tools/bump_version.py` sube la versión en `package.json`, `js/config.js` y `android/app/build.gradle.kts`, y `.github/workflows/release.yml` compila y publica el APK al subir un tag `v*`.

## Puntos sensibles

- **Copia web embebida:** el APK sirve la interfaz desde `android/app/src/main/assets/www/`; si cambias `index.html`, `css/` o `js/`, hay que reflejar esos cambios en `assets/www/` antes de compilar.
- **Firma del APK:** para actualizar encima sin desinstalar, los releases deben firmarse con la misma clave (`keystore.properties` en local o los 4 secretos `ANDROID_KEYSTORE_*` en GitHub Actions). Ver [RELEASES-Y-ACTUALIZACIONES.md](../../RELEASES-Y-ACTUALIZACIONES.md).
