// Sonora — sistema de actualizaciones multiplataforma (Android APK, Electron y Web).
// - En Electron con electron-updater: usa el puente window.sonoraElectron.updater.
// - En Android APK: consulta GitHub Releases y descarga/instala el .apk mediante window.SonoraAndroid.
// - En Web / navegador: consulta GitHub Releases y ofrece abrir la página de descarga.

import {
  APP_VERSION,
  RELEASES_API_URL,
  RELEASES_MANIFEST_URL,
  RELEASES_PAGE_URL,
  STORAGE_PREFIX,
} from "./config.js";
import { getBackendBase } from "./api.js";
import { escapeHtml } from "./utils.js";
import { toast } from "./ui.js";

// Cooldown para respaldo GitHub API (2 h) y chequeo rápido contra latest.json CDN sin límite (5 min).
export const CHECK_COOLDOWN_MS = 2 * 60 * 60 * 1000;
const AUTO_MANIFEST_COOLDOWN_MS = 5 * 60 * 1000;
const AUTO_POLL_INTERVAL_MS = 15 * 60 * 1000;
const KEY_LAST_CHECK = `${STORAGE_PREFIX}updater:lastCheck`;
const KEY_LAST_SOURCE = `${STORAGE_PREFIX}updater:lastSource`;
const KEY_DISMISSED = `${STORAGE_PREFIX}updater:dismissedVersion`;

const updaterState = {
  platform: detectPlatform(),
  canWinSelfUpdate: false,
  currentVersion: getCurrentVersion(),
  latestVersion: null,
  releaseUrl: RELEASES_PAGE_URL,
  downloadUrl: null,
  releaseNotes: "",
  status: "idle", // idle | checking | up-to-date | available | pending-platform | downloading | downloaded | installing | permission-required | error
  percent: 0,
  message: "",
};

let winPollTimer = null;
let autoShownVersion = "";

function dismissLatestUpdate() {
  if (updaterState.latestVersion) {
    try {
      localStorage.setItem(KEY_DISMISSED, updaterState.latestVersion);
    } catch {
      /* noop */
    }
  }
}

function shouldAutoOpenDialog(version) {
  if (!version) return false;
  if (autoShownVersion === version) return false;
  try {
    if ((localStorage.getItem(KEY_DISMISSED) || "") === version) return false;
  } catch {
    /* noop */
  }
  return true;
}

function detectPlatform() {
  if (typeof window !== "undefined") {
    if (window.sonoraElectron?.updater || /Electron/i.test(navigator.userAgent || "")) {
      return "electron";
    }
    if (window.SonoraAndroid) {
      return "android";
    }
    if (window.pywebview) {
      return "windows";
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
  if (platform === "android") return "Android";
  if (platform === "windows" || platform === "electron") return "Escritorio Windows";
  return "Web / PWA";
}

function pickReleaseAsset(assets = [], platform = updaterState.platform) {
  if (!Array.isArray(assets) || !assets.length) return null;
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  if (platform === "android" || /Android/i.test(ua)) {
    return (
      assets.find((a) => /\.apk$/i.test(a.name || "")) ||
      assets.find((a) => /android/i.test(a.name || "")) ||
      null
    );
  }
  if (/Windows/i.test(ua)) {
    return (
      assets.find((a) => /setup.*\.exe$/i.test(a.name || "")) ||
      assets.find((a) => /\.exe$/i.test(a.name || "")) ||
      null
    );
  }
  if (/Mac/i.test(ua)) {
    return assets.find((a) => /\.(dmg|pkg)$/i.test(a.name || "")) || null;
  }
  return (
    assets.find((a) => /\.(AppImage|deb|rpm)$/i.test(a.name || "")) ||
    assets.find((a) => /\.exe$/i.test(a.name || "")) ||
    assets.find((a) => /\.apk$/i.test(a.name || "")) ||
    null
  );
}

/**
 * Convierte las notas de publicación en viñetas limpias en español sencillo:
 * elimina URLs de repositorio, "Full Changelog", sintaxis Markdown cruda y códigos internos.
 */
export function formatReleaseNotes(raw) {
  const text = String(raw || "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  const items = [];

  for (const rawLine of lines) {
    let line = rawLine.trim();
    if (!line) continue;
    // Ignora enlaces de changelog, comparaciones o URLs del repositorio
    if (/full\s+changelog/i.test(line)) continue;
    if (/^https?:\/\/\S+$/i.test(line)) continue;
    if (/github\.com\//i.test(line) && !/[a-záéíóúñ]{4,}\s+[a-záéíóúñ]{4,}/i.test(line.replace(/https?:\/\/\S+/gi, ""))) {
      continue;
    }
    // Quita encabezados Markdown y viñetas
    line = line.replace(/^#{1,6}\s+/, "").replace(/^[-*•]\s+/, "");
    // Convierte enlaces Markdown [texto](url) -> texto
    line = line.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, "$1");
    // Elimina URLs sueltas y paréntesis vacíos
    line = line.replace(/https?:\/\/\S+/gi, "");
    // Quita formato Markdown (**negrita**, `código`, _cursiva_)
    line = line.replace(/\*\*([^*]+)\*\*/g, "$1").replace(/`([^`]+)`/g, "$1").replace(/__([^_]+)__/g, "$1");
    // Oculta códigos técnicos internos como (ERR-014), CASO-004, P-005
    line = line.replace(/\s*\((?:ERR|CASO|P)-\d{3}\)/gi, "").replace(/\b(?:ERR|CASO)-\d{3}\b/gi, "");
    // Limpia espacios y signos sobrantes
    line = line.replace(/\(\s*\)/g, "").replace(/\s{2,}/g, " ").replace(/:\s*$/, "").trim();

    if (!line || line.length < 4) continue;
    if (/^(what'?s changed|new contributors|novedades|cambios)$/i.test(line)) continue;
    items.push(line);
  }

  if (!items.length) {
    return ["Mejoras de velocidad, estabilidad y experiencia de escucha."];
  }
  return items.slice(0, 6);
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
      statusText = "Buscando actualizaciones…";
      break;
    case "up-to-date":
      statusText = `Tienes la última versión instalada (v${updaterState.currentVersion}).`;
      break;
    case "available":
      if (updaterState.downloadUrl || window.sonoraElectron?.updater) {
        statusText = `Hay una nueva versión disponible: v${updaterState.latestVersion}.`;
        showInstall = true;
        installLabel =
          updaterState.platform === "android" ||
          updaterState.platform === "electron" ||
          updaterState.platform === "windows" ||
          updaterState.canWinSelfUpdate
            ? `Actualizar a v${updaterState.latestVersion}`
            : `Descargar v${updaterState.latestVersion}`;
      } else {
        statusText = `La versión v${updaterState.latestVersion} ya salió, pero el instalador para ${platformLabel(updaterState.platform)} aún no está disponible.`;
        showInstall = false;
      }
      break;
    case "pending-platform":
      statusText =
        updaterState.message ||
        `La versión v${updaterState.latestVersion} ya salió, pero el instalador para ${platformLabel(updaterState.platform)} aún no está disponible.`;
      showInstall = false;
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
      showInstall = Boolean(updaterState.downloadUrl);
      installLabel = "Descargar instalador";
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
    dialogVersion.textContent = `Versión actual v${updaterState.currentVersion} → Nueva v${updaterState.latestVersion}`;
  }
  if (dialogNotes) {
    const items = formatReleaseNotes(updaterState.releaseNotes);
    dialogNotes.innerHTML = `<p class="update-notes-title">¿Qué hay de nuevo?</p><ul class="update-notes-list">${items
      .map((item) => `<li>${escapeHtml(item)}</li>`)
      .join("")}</ul><p class="update-notes-safe">Tus favoritos, listas y descargas se conservan intactos.</p>`;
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
    const canAct = Boolean(updaterState.downloadUrl || window.sonoraElectron?.updater);
    dialogAction.hidden = !canAct && updaterState.status !== "downloading" && updaterState.status !== "installing";
    dialogAction.disabled = !canAct || updaterState.status === "downloading" || updaterState.status === "installing";
    dialogAction.textContent = installLabel;
  }
}

/* ------------------------------- Core Logic ---------------------------------- */

export function pickManifestDownloadUrl(manifest, platform = updaterState.platform) {
  if (!manifest || typeof manifest !== "object") return null;
  const assets = manifest.assets;
  if (Array.isArray(assets)) {
    const picked = pickReleaseAsset(assets, platform);
    return picked?.browser_download_url || picked?.url || null;
  }
  if (assets && typeof assets === "object") {
    const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
    if (platform === "android" || /Android/i.test(ua)) {
      return assets.apk || null;
    }
    if (/Windows/i.test(ua) || platform === "windows" || platform === "electron") {
      return assets.windowsExe || assets.exe || null;
    }
    if (/Mac/i.test(ua)) {
      return assets.mac || null;
    }
    return assets.linux || null;
  }
  return null;
}

export async function fetchLatestReleaseInfo(platform = updaterState.platform) {
  // 1. Intento principal: latest.json desde GitHub Releases CDN (sin límite de 60 req/h de api.github.com).
  try {
    const manifestRes = await fetch(RELEASES_MANIFEST_URL, {
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (manifestRes.ok) {
      const manifest = await manifestRes.json().catch(() => null);
      const latest = cleanVersion(manifest?.version || manifest?.tag || "");
      if (latest) {
        return {
          status: "ok",
          source: "manifest",
          latest,
          releaseUrl: manifest.releaseUrl || RELEASES_PAGE_URL,
          downloadUrl: pickManifestDownloadUrl(manifest, platform),
          releaseNotes: String(manifest.notes || ""),
        };
      }
    }
  } catch {
    // Si falla el manifiesto (o aún no existe en un release antiguo), caer al API de GitHub.
  }

  // 2. Respaldo: GitHub Releases API (para compatibilidad con versiones anteriores sin latest.json).
  const res = await fetch(RELEASES_API_URL, {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store",
  });

  if (res.status === 404) {
    return { status: "not_found", source: "github_api" };
  }
  if (res.status === 403 || res.status === 429) {
    const err = new Error("Demasiadas comprobaciones desde esta red. Inténtalo más tarde.");
    err.rateLimited = true;
    throw err;
  }
  if (!res.ok) {
    throw new Error(`El servidor de actualizaciones respondió ${res.status}`);
  }

  const release = await res.json();
  const latest = cleanVersion(release.tag_name || release.name || "");
  if (!latest) {
    return { status: "empty", source: "github_api" };
  }
  const asset = pickReleaseAsset(release.assets, platform);
  return {
    status: "ok",
    source: "github_api",
    latest,
    releaseUrl: release.html_url || RELEASES_PAGE_URL,
    downloadUrl: asset?.browser_download_url || null,
    releaseNotes: release.body || "",
  };
}

export async function checkForUpdates({ manual = false, onStartup = false } = {}) {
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

  // 2. Comprobación contra latest.json (CDN sin límite):
  // - Al abrir la app (onStartup) siempre consulta al instante.
  // - En segundo plano / al volver a la app usa un margen corto de 5 min.
  if (!manual && !onStartup) {
    const last = Number(localStorage.getItem(KEY_LAST_CHECK) || "0");
    const lastSource = localStorage.getItem(KEY_LAST_SOURCE) || "";
    const cooldown = lastSource === "github_api" ? CHECK_COOLDOWN_MS : AUTO_MANIFEST_COOLDOWN_MS;
    if (last && Date.now() - last < cooldown) return;
  }

  updaterState.status = "checking";
  updaterState.message = "";
  renderUpdaterUI();

  try {
    const info = await fetchLatestReleaseInfo(updaterState.platform);
    localStorage.setItem(KEY_LAST_CHECK, String(Date.now()));
    localStorage.setItem(KEY_LAST_SOURCE, String(info.source || ""));

    if (info.status === "not_found" || info.status === "empty") {
      updaterState.status = "up-to-date";
      renderUpdaterUI();
      if (manual) toast("Ya tienes la versión más reciente disponible.", "info", 2800);
      return;
    }

    const latest = info.latest;
    updaterState.latestVersion = latest;
    updaterState.releaseUrl = info.releaseUrl || RELEASES_PAGE_URL;
    updaterState.downloadUrl = info.downloadUrl || null;
    updaterState.releaseNotes = info.releaseNotes || "";

    if (compareVersions(latest, updaterState.currentVersion) > 0) {
      if (!updaterState.downloadUrl) {
        updaterState.status = "pending-platform";
        updaterState.message = `La versión v${latest} ya está publicada, pero el instalador para ${platformLabel(updaterState.platform)} aún no está listo.`;
        renderUpdaterUI();
        if (manual) toast(updaterState.message, "info", 3800);
        return;
      }

      updaterState.status = "available";
      renderUpdaterUI();

      if (manual || shouldAutoOpenDialog(latest)) {
        autoShownVersion = latest;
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
    if (error?.rateLimited && !manual) {
      updaterState.status = "idle";
      updaterState.message = "";
      renderUpdaterUI();
      return;
    }
    updaterState.status = "error";
    updaterState.message = error?.rateLimited
      ? error.message
      : "No se pudo comprobar si hay actualizaciones. Revisa tu conexión a internet.";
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

  // Windows nativo (.exe o backend local en Windows): descarga con progreso y abre el instalador directo
  if (updaterState.canWinSelfUpdate && updaterState.downloadUrl && /\.exe$/i.test(updaterState.downloadUrl)) {
    dismissLatestUpdate();
    startWindowsSelfUpdate(updaterState.downloadUrl, updaterState.latestVersion || "");
    return;
  }

  // Descarga directa del instalador (Windows .exe / Android .apk) sin exponer la página del repositorio
  if (updaterState.downloadUrl) {
    dismissLatestUpdate();
    const link = document.createElement("a");
    link.href = updaterState.downloadUrl;
    link.rel = "noopener noreferrer";
    link.download = "";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    closeUpdateDialog();
    toast("Descargando el instalador de Sonora…", "success", 3200);
    return;
  }

  toast("No hay un instalador listo para este dispositivo todavía.", "info", 3200);
}

async function detectWindowsUpdaterCapability() {
  if (updaterState.platform === "android" || updaterState.platform === "electron") return;
  try {
    const res = await fetch(`${getBackendBase()}/api/updater/status`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.ok) {
      updaterState.canWinSelfUpdate = Boolean(data.canSelfUpdate);
      if (data.desktop || data.canSelfUpdate) {
        updaterState.platform = "windows";
      }
      if (data.version && compareVersions(data.version, updaterState.currentVersion) > 0) {
        updaterState.currentVersion = cleanVersion(data.version);
      }
      renderUpdaterUI();
    }
  } catch {
    /* noop */
  }
}

async function startWindowsSelfUpdate(url, version) {
  clearInterval(winPollTimer);
  winPollTimer = null;
  updaterState.status = "downloading";
  updaterState.percent = 0;
  updaterState.message = "";
  renderUpdaterUI();

  try {
    const res = await fetch(`${getBackendBase()}/api/updater/install`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url, version }),
    });
    if (!res.ok) {
      const errData = await res.json().catch(() => ({}));
      throw new Error(errData?.detail || `Error ${res.status}`);
    }
  } catch (err) {
    updaterState.status = "error";
    updaterState.message = err?.message || "No se pudo iniciar la descarga de la actualización.";
    renderUpdaterUI();
    toast(updaterState.message, "error", 3800);
    return;
  }

  winPollTimer = setInterval(async () => {
    try {
      const res = await fetch(`${getBackendBase()}/api/updater/status`, { cache: "no-store" });
      if (!res.ok) return;
      const data = await res.json();
      if (!data?.ok) return;
      if (typeof data.percent === "number") updaterState.percent = data.percent;
      if (data.message) updaterState.message = data.message;
      if (data.status === "downloading") {
        updaterState.status = "downloading";
      } else if (data.status === "installing") {
        updaterState.status = "installing";
        clearInterval(winPollTimer);
        winPollTimer = null;
        toast("Instalador abierto. Sigue los pasos en pantalla para completar la actualización.", "success", 5000);
      } else if (data.status === "error") {
        updaterState.status = "error";
        clearInterval(winPollTimer);
        winPollTimer = null;
        toast(updaterState.message || "Error al descargar la actualización.", "error", 4200);
      }
      renderUpdaterUI();
    } catch {
      /* noop */
    }
  }, 350);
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
      if (shouldAutoOpenDialog(updaterState.latestVersion)) {
        autoShownVersion = updaterState.latestVersion;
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
    dismissLatestUpdate();
    closeUpdateDialog();
  });

  // Cerrar con la X, Escape o clic fuera también silencia esa versión para evitar bucles infinitos.
  el("updateDialog")?.addEventListener("close", () => {
    if (updaterState.status === "available" || updaterState.status === "installing" || updaterState.status === "downloading") {
      dismissLatestUpdate();
    }
  });

  renderUpdaterUI();

  // Detecta el actualizador nativo de Windows primero y revisa automáticamente al abrir (2 s)
  detectWindowsUpdaterCapability().finally(() => {
    window.setTimeout(() => {
      checkForUpdates({ manual: false, onStartup: true });
    }, 2000);
  });

  // Revisa automáticamente también al volver a la app (móvil/PC) y cada 15 min si queda abierta
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      checkForUpdates({ manual: false });
    }
  });
  window.setInterval(() => {
    if (!document.hidden) {
      checkForUpdates({ manual: false });
    }
  }, AUTO_POLL_INTERVAL_MS);
}
