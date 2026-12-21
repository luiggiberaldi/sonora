// Sonora — sistema de actualizaciones multiplataforma (Android APK, Electron y Web).
// - En Electron con electron-updater: usa el puente window.sonoraElectron.updater.
// - En Android APK: consulta GitHub Releases y descarga/instala el .apk mediante window.SonoraAndroid.
// - En Web / navegador: consulta GitHub Releases y ofrece abrir la página de descarga.

import { APP_VERSION, RELEASES_API_URL, RELEASES_PAGE_URL, STORAGE_PREFIX } from "./config.js";
import { toast } from "./ui.js";

const CHECK_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 horas entre comprobaciones automáticas
const KEY_LAST_CHECK = `${STORAGE_PREFIX}updater:lastCheck`;
const KEY_DISMISSED = `${STORAGE_PREFIX}updater:dismissedVersion`;

const updaterState = {
  platform: detectPlatform(),
  currentVersion: getCurrentVersion(),
  latestVersion: null,
  releaseUrl: RELEASES_PAGE_URL,
  downloadUrl: null,
  releaseNotes: "",
  status: "idle", // idle | checking | up-to-date | available | downloading | downloaded | installing | permission-required | error
  percent: 0,
  message: "",
};

function detectPlatform() {
  if (typeof window !== "undefined") {
    if (window.sonoraElectron?.updater || /Electron/i.test(navigator.userAgent || "")) {
      return "electron";
    }
    if (window.SonoraAndroid) {
      return "android";
    }
  }
  return "web";
}

function getCurrentVersion() {
  try {
    if (window.SonoraAndroid?.getVersionName) {
      const v = String(window.SonoraAndroid.getVersionName() || "").trim();
      if (v) return cleanVersion(v);
    }
    if (window.sonoraElectron?.version) {
      const v = String(window.sonoraElectron.version || "").trim();
      if (v) return cleanVersion(v);
    }
  } catch {
    // Fallback to APP_VERSION
  }
  return cleanVersion(APP_VERSION);
}

export function cleanVersion(raw) {
  return String(raw || "")
    .trim()
    .replace(/^v/i, "")
    .split(/[-+]/)[0];
}

export function compareVersions(a, b) {
  const pa = cleanVersion(a).split(".").map((n) => parseInt(n, 10) || 0);
  const pb = cleanVersion(b).split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

function platformLabel(platform) {
  if (platform === "android") return "Android APK";
  if (platform === "electron") return "Escritorio";
  return "Web / PWA";
}

function pickReleaseAsset(assets = [], platform = updaterState.platform) {
  if (!Array.isArray(assets) || !assets.length) return null;
  if (platform === "android") {
    return (
      assets.find((a) => /\.apk$/i.test(a.name || "")) ||
      assets.find((a) => /android/i.test(a.name || "")) ||
      null
    );
  }
  if (platform === "electron") {
    const ua = navigator.userAgent || "";
    if (/Windows/i.test(ua)) {
      return assets.find((a) => /\.exe$/i.test(a.name || "")) || null;
    }
    if (/Mac/i.test(ua)) {
      return assets.find((a) => /\.(dmg|pkg)$/i.test(a.name || "")) || null;
    }
    return assets.find((a) => /\.(AppImage|deb|rpm)$/i.test(a.name || "")) || null;
  }
  return null;
}

function openExternal(url) {
  const target = url || RELEASES_PAGE_URL;
  if (window.SonoraAndroid?.openExternalUrl) {
    window.SonoraAndroid.openExternalUrl(target);
    return;
  }
  window.open(target, "_blank", "noopener,noreferrer");
}

/* ---------------------------------- UI Sync ---------------------------------- */

function el(id) {
  return document.getElementById(id);
}

function openUpdateDialog() {
  const dialog = el("updateDialog");
  if (!dialog || dialog.open) return;
  try {
    dialog.showModal();
  } catch {
    dialog.setAttribute("open", "");
  }
}

function closeUpdateDialog() {
  const dialog = el("updateDialog");
  if (!dialog) return;
  if (dialog.open) dialog.close();
  else dialog.removeAttribute("open");
}

function renderUpdaterUI() {
  const versionBadge = el("settingUpdateVersion");
  const statusEl = el("settingUpdateStatus");
  const checkBtn = el("checkUpdateBtn");
  const installBtn = el("installUpdateBtn");
  const progressWrap = el("settingUpdateProgress");
  const progressBar = el("settingUpdateProgressBar");

  const dialogVersion = el("updateDialogVersion");
  const dialogNotes = el("updateDialogNotes");
  const dialogProgress = el("updateDialogProgress");
  const dialogProgressBar = el("updateDialogProgressBar");
  const dialogStatus = el("updateDialogStatus");
  const dialogAction = el("updateDialogAction");

  if (versionBadge) {
    versionBadge.textContent = `v${updaterState.currentVersion} · ${platformLabel(updaterState.platform)}`;
  }

  const busy = updaterState.status === "checking" || updaterState.status === "downloading" || updaterState.status === "installing";
  if (checkBtn) {
    checkBtn.disabled = busy;
    checkBtn.textContent = updaterState.status === "checking" ? "Comprobando…" : "Buscar actualizaciones";
  }

  let statusText = "Pulsa para comprobar si hay una nueva versión disponible.";
  let showInstall = false;
  let installLabel = "Actualizar ahora";

  switch (updaterState.status) {
    case "checking":
      statusText = "Buscando actualizaciones en GitHub…";
      break;
    case "up-to-date":
      statusText = `Tienes la última versión instalada (v${updaterState.currentVersion}).`;
      break;
    case "available":
      statusText = `Nueva versión disponible: v${updaterState.latestVersion}.`;
      showInstall = true;
      installLabel = updaterState.platform === "web" ? "Ver nueva versión" : `Actualizar a v${updaterState.latestVersion}`;
      break;
    case "downloading":
      statusText = `Descargando actualización… ${Math.round(updaterState.percent)}%`;
      showInstall = true;
      installLabel = `Descargando (${Math.round(updaterState.percent)}%)`;
      break;
    case "downloaded":
      statusText = `Actualización v${updaterState.latestVersion || ""} lista para instalar.`;
      showInstall = true;
      installLabel = "Reiniciar e instalar";
      break;
    case "installing":
      statusText = "Abriendo el instalador del sistema…";
      showInstall = true;
      installLabel = "Abriendo instalador…";
      break;
    case "permission-required":
      statusText =
        updaterState.message ||
        "Activa «Permitir desde esta fuente» en los ajustes de Android y vuelve a pulsar Actualizar.";
      showInstall = true;
      installLabel = "Reintentar instalación";
      break;
    case "error":
      statusText = updaterState.message || "No se pudo comprobar actualizaciones ahora mismo.";
      showInstall = Boolean(updaterState.latestVersion);
      installLabel = "Abrir descarga manual";
      break;
    default:
      break;
  }

  if (statusEl) statusEl.textContent = statusText;

  if (installBtn) {
    installBtn.hidden = !showInstall;
    installBtn.disabled = updaterState.status === "downloading" || updaterState.status === "installing";
    installBtn.textContent = installLabel;
  }

  const showProgress = updaterState.status === "downloading" || updaterState.status === "downloaded";
  const pct = Math.max(0, Math.min(100, Math.round(updaterState.percent || 0)));
  if (progressWrap && progressBar) {
    progressWrap.hidden = !showProgress;
    progressBar.style.width = `${pct}%`;
  }

  if (dialogVersion && updaterState.latestVersion) {
    dialogVersion.textContent = `v${updaterState.currentVersion} → v${updaterState.latestVersion}`;
  }
  if (dialogNotes) {
    const notes = (updaterState.releaseNotes || "").trim();
    dialogNotes.textContent = notes || "Mejoras de rendimiento, estabilidad y nuevas funciones.";
  }
  if (dialogProgress && dialogProgressBar) {
    dialogProgress.hidden = !showProgress;
    dialogProgressBar.style.width = `${pct}%`;
  }
  if (dialogStatus) {
    dialogStatus.textContent = statusText;
    dialogStatus.hidden = updaterState.status === "available";
  }
  if (dialogAction) {
    dialogAction.disabled = updaterState.status === "downloading" || updaterState.status === "installing";
    dialogAction.textContent = installLabel;
  }
}

/* ------------------------------- Core Logic ---------------------------------- */

export async function checkForUpdates({ manual = false } = {}) {
  // 1. Si estamos en Electron con puente nativo de electron-updater:
  if (window.sonoraElectron?.updater?.checkForUpdates) {
    updaterState.status = "checking";
    updaterState.message = "";
    renderUpdaterUI();
    try {
      await window.sonoraElectron.updater.checkForUpdates();
    } catch (error) {
      updaterState.status = "error";
      updaterState.message = error?.message || "No se pudo comprobar actualizaciones.";
      renderUpdaterUI();
      if (manual) toast(updaterState.message, "error", 3200);
    }
    return;
  }

  // 2. Comprobación estándar contra GitHub Releases (Android APK, Electron sin puente, Web):
  if (!manual) {
    const last = Number(localStorage.getItem(KEY_LAST_CHECK) || "0");
    if (last && Date.now() - last < CHECK_COOLDOWN_MS) return;
  }

  updaterState.status = "checking";
  updaterState.message = "";
  renderUpdaterUI();

  try {
    const res = await fetch(RELEASES_API_URL, {
      headers: { Accept: "application/vnd.github+json" },
      cache: "no-store",
    });

    if (res.status === 404) {
      localStorage.setItem(KEY_LAST_CHECK, String(Date.now()));
      updaterState.status = "up-to-date";
      renderUpdaterUI();
      if (manual) toast("Todavía no hay versiones publicadas en GitHub.", "info", 2800);
      return;
    }

    if (!res.ok) {
      throw new Error(`GitHub respondió ${res.status}`);
    }

    const release = await res.json();
    localStorage.setItem(KEY_LAST_CHECK, String(Date.now()));

    const latest = cleanVersion(release.tag_name || release.name || "");
    if (!latest) {
      updaterState.status = "up-to-date";
      renderUpdaterUI();
      return;
    }

    const asset = pickReleaseAsset(release.assets, updaterState.platform);
    updaterState.latestVersion = latest;
    updaterState.releaseUrl = release.html_url || RELEASES_PAGE_URL;
    updaterState.downloadUrl = asset?.browser_download_url || null;
    updaterState.releaseNotes = release.body || "";

    if (compareVersions(latest, updaterState.currentVersion) > 0) {
      updaterState.status = "available";
      renderUpdaterUI();

      const dismissed = localStorage.getItem(KEY_DISMISSED) || "";
      if (manual || dismissed !== latest) {
        openUpdateDialog();
      }
    } else {
      updaterState.status = "up-to-date";
      renderUpdaterUI();
      if (manual) {
        toast(`Sonora está actualizado (v${updaterState.currentVersion})`, "success", 2400);
      }
    }
  } catch (error) {
    updaterState.status = "error";
    updaterState.message = "No se pudo conectar con GitHub para buscar actualizaciones.";
    renderUpdaterUI();
    if (manual) {
      toast(updaterState.message, "error", 3200);
    }
  }
}

export function triggerUpdateAction() {
  // Electron nativo (electron-updater)
  if (window.sonoraElectron?.updater) {
    if (updaterState.status === "downloaded") {
      window.sonoraElectron.updater.quitAndInstall();
      return;
    }
    if (window.sonoraElectron.updater.downloadUpdate) {
      updaterState.status = "downloading";
      updaterState.percent = 0;
      renderUpdaterUI();
      window.sonoraElectron.updater.downloadUpdate();
      return;
    }
  }

  // Android nativo: descarga directa del APK y lanzamiento del instalador del sistema
  if (updaterState.platform === "android" && window.SonoraAndroid?.downloadAndInstallApk) {
    if (updaterState.downloadUrl && updaterState.status !== "error") {
      updaterState.status = "downloading";
      updaterState.percent = 0;
      updaterState.message = "";
      renderUpdaterUI();
      window.SonoraAndroid.downloadAndInstallApk(
        updaterState.downloadUrl,
        updaterState.latestVersion || ""
      );
      return;
    }
  }

  // Fallback: abrir descarga directa o página de GitHub Releases
  openExternal(updaterState.downloadUrl || updaterState.releaseUrl || RELEASES_PAGE_URL);
}

/* ----------------------------- Event Listeners ------------------------------- */

function bindElectronBridge() {
  const bridge = window.sonoraElectron?.updater;
  if (!bridge?.onStatus) return;

  bridge.onStatus((payload = {}) => {
    const { status, version, percent, notes, message } = payload;
    if (version) updaterState.latestVersion = cleanVersion(version);
    if (typeof notes === "string") updaterState.releaseNotes = notes;
    if (typeof percent === "number") updaterState.percent = percent;
    if (typeof message === "string") updaterState.message = message;

    if (status) updaterState.status = status;
    renderUpdaterUI();

    if (status === "available") {
      const dismissed = localStorage.getItem(KEY_DISMISSED) || "";
      if (dismissed !== updaterState.latestVersion) {
        openUpdateDialog();
      }
    } else if (status === "downloaded") {
      toast("Actualización lista. Pulsa «Reiniciar e instalar».", "success", 4200);
      openUpdateDialog();
    }
  });
}

function bindAndroidEvents() {
  window.addEventListener("sonora:update-progress", (event) => {
    const detail = event?.detail || {};
    if (typeof detail.percent === "number") {
      updaterState.percent = detail.percent;
    }
    if (detail.status) {
      updaterState.status = detail.status;
    }
    if (detail.message) {
      updaterState.message = detail.message;
    }
    renderUpdaterUI();

    if (detail.status === "permission-required") {
      toast("Permite instalar apps de esta fuente y vuelve a pulsar Actualizar.", "info", 5000);
    } else if (detail.status === "error") {
      toast(detail.message || "Error al descargar la actualización.", "error", 4200);
    }
  });
}

export function initUpdater() {
  bindElectronBridge();
  bindAndroidEvents();

  el("checkUpdateBtn")?.addEventListener("click", () => {
    checkForUpdates({ manual: true });
  });

  el("installUpdateBtn")?.addEventListener("click", () => {
    triggerUpdateAction();
  });

  el("updateDialogAction")?.addEventListener("click", () => {
    triggerUpdateAction();
  });

  el("updateDialogLater")?.addEventListener("click", () => {
    if (updaterState.latestVersion) {
      localStorage.setItem(KEY_DISMISSED, updaterState.latestVersion);
    }
    closeUpdateDialog();
  });

  renderUpdaterUI();

  // Comprobación silenciosa al arrancar (espera 4 s para no competir con el arranque inicial)
  window.setTimeout(() => {
    checkForUpdates({ manual: false });
  }, 4000);
}
