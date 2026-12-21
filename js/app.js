// Sonora — punto de entrada: enrutado por hash, acciones globales de pista,
// atajos de teclado, sincronizacion visual y registro del service worker.

import { VIEWS } from "./config.js";
import { clamp, isTextInput, sanitizeFilename } from "./utils.js";
import { hydrateIcons } from "./icons.js";
import {
  state,
  dismissRecommendation,
  favoriteTracks,
  getPlaylist,
  isFavorite,
  isOfflineBusy,
  isOfflineSaved,
  offlineTracks,
  toggleFavorite,
} from "./store.js";
import { downloadTrackOffline, formatBytes, removeOfflineTrack } from "./offline.js";
import {
  currentTrack,
  cycleRepeat,
  initAudio,
  playFromList,
  playTrackAsMix,
  seekBy,
  setVolume,
  syncPlayerWithSettings,
  toggleMute,
  togglePlay,
  toggleShuffle,
} from "./audio.js";
import {
  getVisibleSearchResults,
  initViews,
  navigateTo,
  showView,
} from "./views.js";
import {
  applyImportedBackup,
  initOverlays,
  openAddDialog,
  toggleQueueDialog,
} from "./overlays.js";
import { toast } from "./ui.js";
import { checkBackend, fetchBackupShare } from "./api.js";
import { initUpdater } from "./updater.js";
import { emit, on } from "./bus.js";

/* ------------------------------ Resolucion de pistas ---------------------------- */

function resolveTrack(uid) {
  if (!uid) return null;
  const current = currentTrack();
  if (current?.uid === uid) return current;
  const pools = [
    state.forYou.tracks,
    state.discover.tracks,
    offlineTracks(),
    state.search.youtube,
    [...state.favorites.values()],
    ...state.playlists.map((playlist) => playlist.tracks),
    state.history.map((entry) => entry.track),
    state.player.queue,
  ];
  for (const pool of pools) {
    const found = pool.find((track) => track && track.uid === uid);
    if (found) return found;
  }
  return null;
}

function contextList(context) {
  if (!context) return [];
  if (context === "foryou") return state.forYou.tracks;
  if (context === "offline") return offlineTracks();
  if (context === "discover") return state.discover.tracks;
  if (context === "search") return getVisibleSearchResults();
  if (context === "favorites") return favoriteTracks();
  if (context === "history") return state.history.map((entry) => entry.track);
  if (context === "queue") return state.player.queue;
  if (context.startsWith("playlist:")) {
    return getPlaylist(context.slice("playlist:".length))?.tracks || [];
  }
  return [];
}

/* --------------------------------- Acciones UI --------------------------------- */

const MIX_CONTEXTS = new Set(["search", "discover", "foryou"]);

function handlePlayClick(el) {
  const uid = el.dataset.uid || "";
  if (!uid) return;
  const contextEl = el.closest("[data-context]");
  const context = contextEl?.dataset.context || "";
  const list = contextList(context);
  const track = list.find((item) => item.uid === uid) || resolveTrack(uid);
  if (!track) return;

  const current = currentTrack();
  if (current && current.uid === uid) {
    togglePlay();
    return;
  }

  // Estilo YouTube Music: al elegir una canción desde Buscar o Descubrir,
  // inicia un Mix instantáneo basado en esa canción.
  if (MIX_CONTEXTS.has(context)) {
    playTrackAsMix(track);
    return;
  }

  const playable = list.some((item) => item.uid === uid) ? list : [track];
  playFromList(uid, playable);
}

function handleLikeClick(el) {
  const uid = el.dataset.uid || el.dataset.likeUid || "";
  const track = resolveTrack(uid);
  if (!track) return;
  const liked = toggleFavorite(track);
  toast(liked ? "Añadido a favoritos" : "Quitado de favoritos", liked ? "success" : "info", 1800);
}

function downloadTrack(track) {
  if (!track?.downloadUrl) return;
  const link = document.createElement("a");
  link.href = track.downloadUrl;
  link.target = "_blank";
  link.rel = "noopener noreferrer";
  link.download = `${sanitizeFilename(`${track.artist} - ${track.title}`)}.mp3`;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  toast("Descarga abierta en una pestaña nueva", "info", 2600);
}

async function handleOfflineToggle(el) {
  const uid = el.dataset.uid || el.dataset.offlineUid || "";
  const track = resolveTrack(uid);
  if (!track) return;
  if (isOfflineBusy(track.uid)) return;
  if (isOfflineSaved(track.uid)) {
    await removeOfflineTrack(track.uid);
    toast("Quitada de descargas sin conexión", "info", 2200);
    return;
  }
  toast(`Descargando «${track.title}» para escuchar sin conexión…`, "info", 2600);
  const res = await downloadTrackOffline(track);
  if (res.ok) {
    const size = res.sizeBytes ? ` (${formatBytes(res.sizeBytes)})` : "";
    toast(`Guardada sin conexión${size}`, "success", 2800);
  } else if (res.reason === "cancelled") {
    toast("Descarga cancelada", "info", 2000);
  } else if (res.reason !== "busy") {
    toast(res.message || "No se pudo descargar la canción.", "error", 3600);
  }
}

function handleDismissRec(el) {
  const uid = el.dataset.uid || "";
  const track = resolveTrack(uid);
  if (!track) return;
  if (dismissRecommendation(track)) {
    toast("Ocultada de Para ti", "info", 2000);
  }
}

function handleActionClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;
  const el = target.closest("[data-action]");
  if (!el) return;
  const action = el.dataset.action;
  if (action === "play") {
    handlePlayClick(el);
  } else if (action === "like") {
    handleLikeClick(el);
  } else if (action === "offline-toggle") {
    handleOfflineToggle(el);
  } else if (action === "dismiss-rec") {
    handleDismissRec(el);
  } else if (action === "start-radio") {
    const track = resolveTrack(el.dataset.uid || "") || currentTrack();
    if (track) {
      playTrackAsMix(track);
      toast(`Creando mix basado en «${track.title}»…`, "info", 2400);
    }
  } else if (action === "add-to-playlist") {
    const track = resolveTrack(el.dataset.uid || "");
    if (track) openAddDialog(track);
  } else if (action === "download") {
    const track = resolveTrack(el.dataset.uid || "");
    if (track) downloadTrack(track);
  }
}

/* --------------------------------- Sincronizacion ------------------------------- */

function syncLikeButtons() {
  document.querySelectorAll("[data-like-uid]").forEach((btn) => {
    const uid = btn.dataset.likeUid || "";
    if (!uid) return;
    const liked = isFavorite(uid);
    btn.classList.toggle("is-liked", liked);
    btn.setAttribute("aria-pressed", String(liked));
    const label = liked ? "Quitar de favoritos" : "Añadir a favoritos";
    btn.setAttribute("aria-label", label);
    if (btn.id === "pbLike" || btn.id === "npLike") btn.title = label;
  });
}

function syncPlaybackUI() {
  const current = currentTrack();
  const currentUid = current?.uid || "";
  const playing = Boolean(state.player.playing);

  document.querySelectorAll('[data-action="play"][data-uid]').forEach((btn) => {
    const isCurrent = Boolean(currentUid) && btn.dataset.uid === currentUid;
    btn.setAttribute("aria-pressed", String(isCurrent && playing));
  });

  document
    .querySelectorAll(".track-card[data-card-uid], .track-row[data-row-uid], .feature-card[data-feature-uid]")
    .forEach((node) => {
      const uid = node.dataset.cardUid || node.dataset.rowUid || node.dataset.featureUid || "";
      const isCurrent = Boolean(currentUid) && uid === currentUid;
      node.classList.toggle("is-current", isCurrent);
      if (isCurrent) node.setAttribute("aria-current", "true");
      else node.removeAttribute("aria-current");
    });
}

function syncOfflineButtons() {
  document.querySelectorAll("[data-offline-uid]").forEach((btn) => {
    const uid = btn.dataset.offlineUid || "";
    if (!uid) {
      btn.classList.remove("is-saved", "is-busy");
      btn.setAttribute("aria-pressed", "false");
      return;
    }
    const saved = isOfflineSaved(uid);
    const busy = isOfflineBusy(uid);
    btn.classList.toggle("is-saved", saved);
    btn.classList.toggle("is-busy", busy);
    btn.setAttribute("aria-pressed", String(saved));
    btn.disabled = busy;
    const label = busy
      ? "Descargando para escuchar sin conexión…"
      : saved
        ? "Guardada sin conexión (pulsar para quitar)"
        : "Descargar para escuchar sin conexión";
    btn.setAttribute("aria-label", label);
    btn.title = label;
  });
}

function syncAllUI() {
  syncLikeButtons();
  syncOfflineButtons();
  syncPlaybackUI();
}

function applyAccent() {
  const accent = state.settings.accent || "lime";
  document.documentElement.dataset.accent = accent;
}

/* --------------------------------- Atajos de teclado ---------------------------- */

function focusSearchInput() {
  navigateTo("search");
  const focus = () => document.getElementById("searchInput")?.focus({ preventScroll: true });
  requestAnimationFrame(focus);
  setTimeout(focus, 120);
}

function handleKeydown(event) {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target;
  const key = event.key;
  const dialogOpen = Boolean(document.querySelector("dialog[open]"));

  if (key === "Escape") {
    if (!dialogOpen && isTextInput(target) && target instanceof HTMLElement) {
      target.blur();
    }
    return;
  }
  if (dialogOpen) return;
  if (isTextInput(target)) return;

  const onControl = target instanceof Element && Boolean(target.closest("button, a, summary, [role='button']"));

  if (key === " " || key === "Spacebar") {
    if (onControl) return; // deja que el boton enfocado reciba el espacio
    event.preventDefault();
    togglePlay();
    return;
  }

  if (key === "/") {
    event.preventDefault();
    focusSearchInput();
    return;
  }

  if (key === "ArrowLeft") {
    event.preventDefault();
    seekBy(-5);
    return;
  }
  if (key === "ArrowRight") {
    event.preventDefault();
    seekBy(5);
    return;
  }
  if (key === "ArrowUp") {
    event.preventDefault();
    setVolume(clamp((state.player.volume || 0) + 0.05, 0, 1));
    return;
  }
  if (key === "ArrowDown") {
    event.preventDefault();
    setVolume(clamp((state.player.volume || 0) - 0.05, 0, 1));
    return;
  }

  if (event.repeat) return;
  switch (key.toLowerCase()) {
    case "m":
      toggleMute();
      break;
    case "s":
      toggleShuffle();
      break;
    case "r":
      cycleRepeat();
      break;
    case "l": {
      const track = currentTrack();
      if (track) {
        const liked = toggleFavorite(track);
        toast(liked ? "Añadido a favoritos" : "Quitado de favoritos", liked ? "success" : "info", 1800);
      }
      break;
    }
    case "q":
      toggleQueueDialog();
      break;
    default:
      break;
  }
}

/* ---------------------------------- Enrutado ----------------------------------- */

function viewFromHash() {
  const raw = location.hash.replace(/^#\/?/, "").split(/[?&]/)[0];
  let view = raw;
  try {
    view = decodeURIComponent(raw);
  } catch {
    view = raw;
  }
  return VIEWS.includes(view) ? view : "discover";
}

function syncFromHash() {
  const view = viewFromHash();
  if (location.hash !== `#${view}`) {
    history.replaceState(null, "", `${location.pathname}${location.search}#${view}`);
  }
  showView(view);
}

/* ------------------------------- Service worker -------------------------------- */

function registerServiceWorker() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  const register = () => {
    navigator.serviceWorker
      .register(new URL("./sw.js", location.href))
      .catch((error) => console.warn("[sw] No se pudo registrar el service worker:", error));
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/* ---------------------------------- Arranque ----------------------------------- */

function registerBusHandlers() {
  on("views:rendered", syncAllUI);
  on("trackchange", syncAllUI);
  on("playerstate", syncAllUI);
  on("favoriteschange", syncAllUI);
  on("offlinechange", syncAllUI);
  on("ui:refresh", syncAllUI);
  on("queuechange", syncAllUI);

  on("settingschange", () => {
    applyAccent();
    syncPlayerWithSettings();
  });

  on("needtrack", () => {
    toast("Elige una canción para empezar.", "info", 2200);
  });

  on("queueend", ({ error } = {}) => {
    if (error) return;
    toast(
      state.settings.infiniteAutoplay
        ? "No hay más música disponible para continuar la radio."
        : "Fin de la cola. Activa la Radio infinita o reproduce otra lista.",
      "info",
      3600
    );
  });
}

function boot() {
  hydrateIcons();
  applyAccent();

  initOverlays();
  initAudio();
  initViews();
  registerBusHandlers();

  document.addEventListener("click", handleActionClick);
  document.addEventListener("keydown", handleKeydown);
  window.addEventListener("hashchange", syncFromHash);

  syncAllUI();
  syncFromHash();
  registerServiceWorker();
  checkBackend();
  checkIncomingBackupToken();
  initUpdater();

  // API minima de depuracion manual en la consola del navegador.
  window.__sonora = { state, emit, checkBackend };
}

async function checkIncomingBackupToken() {
  const params = new URLSearchParams(location.search);
  const token = (params.get("import") || "").trim();
  if (!token) return;
  params.delete("import");
  const cleanSearch = params.toString();
  const cleanUrl = `${location.pathname}${cleanSearch ? "?" + cleanSearch : ""}${location.hash}`;
  history.replaceState(null, "", cleanUrl);
  toast("Importando respaldo desde QR…", "info", 2600);
  try {
    const backup = await fetchBackupShare(token);
    await applyImportedBackup(backup);
  } catch (error) {
    toast(error?.message || "No se pudo importar el respaldo.", "error", 4200);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
