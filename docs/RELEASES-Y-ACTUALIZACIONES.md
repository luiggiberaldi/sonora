# Publicar nuevas versiones y actualizaciones automáticas (APK + Electron)

Sonora está preparado para que al publicar una nueva versión en GitHub Releases (`luiggiberaldi/sonora`), tanto la **app Android (APK)** como la **app de escritorio (Electron)** detecten la actualización y permitan instalarla desde la propia aplicación.

---

## 1. Cómo publicar una nueva versión

1. Sube la versión en todos los archivos con un solo comando:

```bash
python tools/bump_version.py 1.4.2
```

Esto actualiza automáticamente:
- `package.json` (`version`)
- `js/config.js` (`APP_VERSION`)
- `android/app/build.gradle.kts` (`versionName` y aumenta `versionCode`)

2. Haz commit, crea el tag `vX.Y.Z` y súbelo a GitHub:

```bash
git add package.json js/config.js android/app/build.gradle.kts
git commit -m "chore(release): v1.4.2"
git tag v1.4.2
git push origin main --tags
```

3. **GitHub Actions** (`.github/workflows/release.yml`) se ejecutará automáticamente:
   - Compila el APK de Android y lo publica como `Sonora-v1.4.2.apk` en el Release.
   - Si ya existe la carpeta `electron/` con `electron/main.js`, también compila el instalador de Windows (`.exe`) y `latest.yml` y los adjunta al mismo Release.
   - Limpia automáticamente los releases antiguos de GitHub dejando solo **la versión actual y la anterior (máx. 2)**.

4. **Ley de retención de releases (obligatoria):** al publicar una versión nueva, borrar los instaladores/APKs antiguos para **conservar únicamente la versión actual y la inmediatamente anterior** (2 en total):

```bash
python tools/clean_old_releases.py           # Limpia dist/ local (conserva actual + anterior)
python tools/clean_old_releases.py --github  # Limpia también releases antiguos en GitHub
```

---

## 2. Cómo funciona la actualización en Android (APK)

- Al abrir Sonora (o en **Ajustes → Actualizaciones → Buscar actualizaciones**), la app consulta `https://api.github.com/repos/luiggiberaldi/sonora/releases/latest`.
- Si hay una versión mayor, aparece el diálogo **"Actualizar Sonora"** con las notas de la versión.
- Al pulsar **Actualizar ahora**, `AppUpdater.kt` descarga el `.apk` directamente con barra de progreso y abre el instalador nativo de Android.

### Firma constante para actualizar encima sin desinstalar (recomendado)

Para que Android permita instalar una versión nueva **encima** de la anterior sin desinstalarla, todos los APKs deben firmarse con la misma clave. Si aún no tienes keystore:

```bash
keytool -genkey -v -keystore sonora-release.keystore -alias sonora -keyalg RSA -keysize 2048 -validity 10000
```

Luego agrega estos 4 *Secrets* en GitHub (**Settings → Secrets and variables → Actions**):
- `ANDROID_KEYSTORE_BASE64` (el archivo `.keystore` codificado en Base64)
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS` (`sonora`)
- `ANDROID_KEY_PASSWORD`

Mientras no los configures, el workflow firma con clave de debug para que el APK sea instalable de inmediato.

---

## 3. Cómo conectar Electron cuando lo crees

El frontend (`js/updater.js`) y `package.json` (`build.publish`) ya están listos para `electron-updater`. Cuando crees la carpeta `electron/`:

1. Instala las dependencias de Electron:
   ```bash
   npm install -D electron electron-builder
   npm install electron-updater
   ```

2. En `electron/preload.js`, expón el puente que `js/updater.js` detecta automáticamente:
   ```js
   const { contextBridge, ipcRenderer } = require("electron");

   contextBridge.exposeInMainWorld("sonoraElectron", {
     version: process.env.npm_package_version,
     updater: {
       checkForUpdates: () => ipcRenderer.invoke("updater:check"),
       downloadUpdate: () => ipcRenderer.invoke("updater:download"),
       quitAndInstall: () => ipcRenderer.invoke("updater:install"),
       onStatus: (cb) => ipcRenderer.on("updater:status", (_e, data) => cb(data)),
     },
   });
   ```

3. En `electron/main.js`, conecta `autoUpdater` de `electron-updater`:
   ```js
   const { app, ipcMain } = require("electron");
   const { autoUpdater } = require("electron-updater");

   autoUpdater.autoDownload = false;

   function sendUpdateStatus(win, payload) {
     win?.webContents.send("updater:status", payload);
   }

   function setupAutoUpdater(win) {
     autoUpdater.on("checking-for-update", () => sendUpdateStatus(win, { status: "checking" }));
     autoUpdater.on("update-available", (info) =>
       sendUpdateStatus(win, { status: "available", version: info.version, notes: String(info.releaseNotes || "") })
     );
     autoUpdater.on("update-not-available", () => sendUpdateStatus(win, { status: "up-to-date" }));
     autoUpdater.on("download-progress", (p) =>
       sendUpdateStatus(win, { status: "downloading", percent: p.percent })
     );
     autoUpdater.on("update-downloaded", (info) =>
       sendUpdateStatus(win, { status: "downloaded", version: info.version, percent: 100 })
     );
     autoUpdater.on("error", (err) =>
       sendUpdateStatus(win, { status: "error", message: err?.message || "Error al actualizar" })
     );

     ipcMain.handle("updater:check", () => autoUpdater.checkForUpdates());
     ipcMain.handle("updater:download", () => autoUpdater.downloadUpdate());
     ipcMain.handle("updater:install", () => autoUpdater.quitAndInstall());
   }
   ```

En cuanto exista `electron/main.js`, el workflow `.github/workflows/release.yml` compilará y publicará el instalador de Electron automáticamente en cada tag `v*`.
