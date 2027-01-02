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
  hasStoredTasteProfile,
  isAppOffline,
  isFavorite,
  isOfflineBusy,
  isOfflineSaved,
  isTasteResetPending,
  markTasteResetPending,
  offlineTracks,
  recordImpressionClick,
  recordSearchIntent,
  recordTasteSignal,
  restoreTasteSnapshot,
  setNetworkOnline,
  toggleFavorite,
} from "./store.js";
import {
  downloadTrackOffline,
  formatBytes,
  getOfflineArtworkObjectUrl,
  removeOfflineTrack,
  repairMissingOfflineDurations,
  runSmartDownloads,
  verifyOfflineCacheIntegrity,
} from "./offline.js";
import {
  currentTrack,
  cycleRepeat,
  initAudio,
  playFromList,
  playTrackAsMix,
  preloadOfflineQueue,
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
  openArtistPage,
  openTrackAlbum,
  showView,
} from "./views.js";
import {
  applyImportedBackup,
  initOverlays,
  openAddDialog,
  openSleepTimerDialog,
  openSyncDialog,
  openTrackMenu,
  toggleQueueDialog,
} from "./overlays.js";
import { haptic, sonoraConfirm, toast } from "./ui.js";
import { checkBackend, fetchBackupShare, getBackendBase, prefetchLocalTrack, searchLocal } from "./api.js";
import { initUpdater } from "./updater.js";
import { initSync } from "./sync.js";
import { initStation } from "./station.js";
import { emit, on } from "./bus.js";
import { initVideoZone, showVideoView } from "./video-views.js";
import { pauseVideoIfPlaying } from "./video-player.js";
import { videoState } from "./video-store.js";

/* ------------------------------ Resolucion de pistas ---------------------------- */

function resolveTrack(uid) {
  if (!uid) return null;
  const current = currentTrack();
  if (current?.uid === uid) return current;
  const pools = [
    state.home.moodTracks,
    state.home.sessionVibeTracks || [],
    state.home.mixShelfTracks || [],
    state.forYou.tracks,
    state.forYou.pool || [],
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
  if (context === "quickpicks") {
    if (state.home.mood && state.home.moodTracks.length) return state.home.moodTracks;
    return state.forYou.tracks.length ? state.forYou.tracks : state.discover.tracks;
  }
  if (context === "listenagain") {
    const seen = new Set();
    const list = [];
    for (const entry of state.history) {
      if (entry?.track?.uid && !seen.has(entry.track.uid)) {
        seen.add(entry.track.uid);
        list.push(entry.track);
      }
    }
    for (const track of offlineTracks()) {
      if (track?.uid && !seen.has(track.uid)) {
        seen.add(track.uid);
        list.push(track);
      }
    }
    return list.slice(0, 16);
  }
  if (context === "sessionvibe") return state.home.sessionVibeTracks || [];
  if (context === "regional") return state.discover.tracks;
  if (context === "foryou") return state.forYou.tracks;
  if (context === "offline") return offlineTracks();
  if (context === "collection") return state.search.openCollection?.tracks || [];
  if (context === "artist") return state.search.openArtist?.songs || [];
  if (context === "discover") return (state.home.mixShelfTracks && state.home.mixShelfTracks.length) ? state.home.mixShelfTracks : state.discover.tracks;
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

const MIX_CONTEXTS = new Set(["search", "discover", "foryou", "quickpicks", "listenagain", "sessionvibe", "regional"]);

function handlePlayClick(el) {
  const uid = el.dataset.uid || "";
  if (!uid) return;
  const contextEl = el.closest("[data-context]");
  let context = contextEl?.dataset.context || "";
  // Si estamos dentro de un álbum/playlist abierto o página de artista, la cola debe ser
  // todo el álbum o la lista de canciones del artista en orden (nunca mezclarla en un mix).
  if (context === "search" && state.search.openCollection?.tracks?.length) {
    context = "collection";
  } else if (context === "search" && state.search.openArtist?.songs?.length) {
    context = "artist";
  }
  const list = contextList(context);
  const track = list.find((item) => item.uid === uid) || resolveTrack(uid);
  if (!track) return;

  const current = currentTrack();
  if (current && current.uid === uid) {
    togglePlay();
    return;
  }

  // Señales de intención explícita (búsqueda o clic en recomendación)
  if (context === "search") {
    recordSearchIntent(state.search.searchedQuery || state.search.query, track);
  } else if (context === "foryou" || context === "quickpicks") {
    recordImpressionClick(track.uid);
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
  haptic(liked ? "success" : "light");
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
    recordTasteSignal(track, { type: "offline" });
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
  } else if (action === "open-album") {
    const track = resolveTrack(el.dataset.uid || "") || currentTrack();
    if (track) {
      const np = document.getElementById("nowPlaying");
      if (np && np.open) np.close();
      openTrackAlbum(track);
    }
  } else if (action === "open-artist") {
    const rawArtist = el.dataset.artist || resolveTrack(el.dataset.uid || "")?.artist || "";
    const clean = String(rawArtist).replace(/\s*-\s*Topic$/i, "").trim();
    if (clean) {
      const np = document.getElementById("nowPlaying");
      if (np && np.open) np.close();
      openArtistPage(clean);
    }
  } else if (action === "start-radio") {
    const track = resolveTrack(el.dataset.uid || "") || currentTrack();
    if (track) {
      playTrackAsMix(track);
      toast(`Creando mix basado en «${track.title}»…`, "info", 2400);
    }
  } else if (action === "track-menu") {
    const track = resolveTrack(el.dataset.uid || "");
    if (track) openTrackMenu(track);
  } else if (action === "sleep-timer") {
    openSleepTimerDialog();
  } else if (action === "add-to-playlist") {
    const track = resolveTrack(el.dataset.uid || "");
    if (track) openAddDialog(track);
  } else if (action === "download") {
    const track = resolveTrack(el.dataset.uid || "");
    if (track) downloadTrack(track);
  } else if (action === "load-offline-queue") {
    const shuffle = el.dataset.shuffle === "1";
    if (preloadOfflineQueue({ autoplay: true, shuffle })) {
      toast(
        shuffle ? "Reproduciendo tus descargas en aleatorio" : "Cola cargada con tus canciones descargadas",
        "success",
        2400
      );
    } else {
      toast("Aún no tienes canciones descargadas en este dispositivo.", "info", 2800);
    }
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
  const isLocalHost = location.hostname === "127.0.0.1" || location.hostname === "localhost";
  if (isLocalHost) {
    // En app local (Windows .exe / Android APK / localhost), los archivos ya están en disco.
    // Desregistramos cualquier Service Worker viejo para que jamás sirva una versión anterior,
    // preservando intacto el caché de canciones sin conexión (sonora-offline-audio-v1).
    const hadController = Boolean(navigator.serviceWorker.controller);
    navigator.serviceWorker
      .getRegistrations()
      .then((regs) => Promise.all(regs.map((r) => r.unregister())))
      .then(async (results) => {
        if ("caches" in window) {
          const keys = await caches.keys();
          await Promise.all(
            keys
              .filter(
                (k) =>
                  k !== "sonora-offline-audio-v1" &&
                  k !== "sonora-offline-art-v1" &&
                  k.startsWith("sonora-")
              )
              .map((k) => caches.delete(k))
          );
        }
        if (hadController && results.some(Boolean)) {
          window.location.reload();
        }
      })
      .catch(() => {});
    return;
  }

  let reloading = false;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (reloading) return;
    reloading = true;
    window.location.reload();
  });
  const register = () => {
    navigator.serviceWorker
      .register(new URL("./sw.js", location.href), { updateViaCache: "none" })
      .then((reg) => {
        reg.update().catch(() => {});
      })
      .catch((error) => console.warn("[sw] No se pudo registrar el service worker:", error));
  };
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}

/* ---------------------------------- Arranque ----------------------------------- */

let tasteSyncTimer = null;

function scheduleTasteDiskBackup() {
  if (isTasteResetPending() || !hasStoredTasteProfile()) return;
  clearTimeout(tasteSyncTimer);
  tasteSyncTimer = setTimeout(() => {
    if (isTasteResetPending() || !hasStoredTasteProfile()) return;
    fetch(`${getBackendBase()}/api/taste`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ taste: state.taste }),
    }).catch(() => {});
  }, 1500);
}

async function syncTastePersistence() {
  if (isTasteResetPending()) {
    try {
      const res = await fetch(`${getBackendBase()}/api/taste/reset`, { method: "POST" });
      if (res.ok) markTasteResetPending(false);
    } catch {
      // Se reintentará en el próximo arranque; nunca restaurar mientras esté pendiente.
    }
    return;
  }
  if (hasStoredTasteProfile()) {
    scheduleTasteDiskBackup();
    return;
  }
  try {
    const res = await fetch(`${getBackendBase()}/api/taste`, { cache: "no-store" });
    if (!res.ok) return;
    const data = await res.json();
    if (data?.ok && data.taste && !isTasteResetPending()) {
      restoreTasteSnapshot(data.taste);
    }
  } catch {
    // Backend local opcional
  }
}

let hoverPrefetchTimer = null;
let hoverPrefetchLastId = "";
let homePrewarmDone = false;

function extractPlayIdFromEvent(event) {
  const target = event.target instanceof Element ? event.target.closest("[data-action='play'][data-uid]") : null;
  if (!target) return "";
  const uid = target.getAttribute("data-uid") || "";
  return uid.startsWith("youtube:") ? uid.slice("youtube:".length) : "";
}

function bindHoverPrefetch() {
  document.addEventListener("pointerover", (event) => {
    if (event.pointerType === "touch") return;
    if (state.player.buffering) return;
    const id = extractPlayIdFromEvent(event);
    if (!id || id === hoverPrefetchLastId) return;
    clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTimer = setTimeout(() => {
      if (state.player.buffering) return;
      hoverPrefetchLastId = id;
      prefetchLocalTrack("youtube", id);
    }, 260);
  });

  document.addEventListener("pointerout", (event) => {
    if (event.pointerType === "touch") return;
    if (!hoverPrefetchTimer) return;
    const leaving = extractPlayIdFromEvent(event);
    if (leaving) {
      clearTimeout(hoverPrefetchTimer);
      hoverPrefetchTimer = null;
    }
  });

  // Al presionar (antes de soltar el clic), dispara prefetch inmediato sin esperar.
  document.addEventListener("pointerdown", (event) => {
    const id = extractPlayIdFromEvent(event);
    if (!id) return;
    clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTimer = null;
    hoverPrefetchLastId = id;
    prefetchLocalTrack("youtube", id);
  });
}

const PREWARM_MAX_TRACKED = 120;
const prewarmedIds = new Set();
let prewarmEpoch = 0;
let prewarmAbort = null;

function cancelObsoletePrewarm() {
  prewarmEpoch += 1;
  if (prewarmAbort) {
    prewarmAbort.abort();
    prewarmAbort = null;
  }
}

function prewarmTrackList(tracks, maxCount = 1) {
  if (state.player.buffering) return;
  // Solo inspecciona las primeras maxCount pistas probables: nunca recorre todo el catálogo (P-005 #02).
  const candidates = (tracks || []).slice(0, Math.max(0, maxCount));
  const picks = [];
  for (const t of candidates) {
    if (t?.source === "youtube" && t?.id && !prewarmedIds.has(t.id)) {
      if (prewarmedIds.size >= PREWARM_MAX_TRACKED) {
        const oldest = prewarmedIds.values().next().value;
        if (oldest !== undefined) prewarmedIds.delete(oldest);
      }
      prewarmedIds.add(t.id);
      picks.push(t.id);
    }
  }
  if (!picks.length) return;
  cancelObsoletePrewarm();
  const epoch = prewarmEpoch;
  const controller = new AbortController();
  prewarmAbort = controller;

  (async () => {
    for (const id of picks) {
      if (epoch !== prewarmEpoch || controller.signal.aborted || state.player.buffering) break;
      await prefetchLocalTrack("youtube", id, { signal: controller.signal });
    }
  })();
}

function prewarmVisibleView(view) {
  if (state.player.buffering) return;
  if (view === "discover") {
    const primary = state.home.mood && state.home.moodTracks.length
      ? state.home.moodTracks
      : state.forYou.tracks.length
        ? state.forYou.tracks
        : state.discover.tracks;
    prewarmTrackList(primary, 2);
  } else if (view === "search") {
    prewarmTrackList(getVisibleSearchResults(), 1);
  } else if (view === "favorites") {
    prewarmTrackList(favoriteTracks(), 1);
  } else {
    cancelObsoletePrewarm();
  }
}

function registerBusHandlers() {
  on("views:rendered", (info) => {
    syncAllUI();
    if (info?.view) prewarmVisibleView(info.view);
  });
  on("trackchange", syncAllUI);
  on("playerstate", syncAllUI);
  on("favoriteschange", syncAllUI);
  on("offlinechange", () => {
    syncOfflineBanner();
    syncAllUI();
  });
  on("audio:play", () => pauseVideoIfPlaying());
  on("ui:refresh", syncAllUI);
  on("queuechange", syncAllUI);
  on("networkchange", () => {
    syncOfflineBanner();
    syncAllUI();
  });
  on("backendchange", () => {
    syncOfflineBanner();
    if (isAppOffline()) ensureOfflineQueueIfEmpty();
  });
  on("trackmeta", syncAllUI);
  on("tastechange", ({ reason } = {}) => {
    if (reason === "reset") {
      clearTimeout(tasteSyncTimer);
      tasteSyncTimer = null;
      return;
    }
    scheduleTasteDiskBackup();
  });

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

function ensureOfflineQueueIfEmpty() {
  if (!isAppOffline()) return false;
  if (state.player.queue.length > 0) return false;
  const downloads = offlineTracks();
  if (!downloads.length) return false;
  return preloadOfflineQueue({ autoplay: false });
}

function syncOfflineBanner() {
  const banner = document.getElementById("offlineBanner");
  const offline = isAppOffline();
  document.documentElement.dataset.offline = offline ? "1" : "0";
  if (!banner) return;
  banner.hidden = !offline;
  if (!offline) return;
  const count = offlineTracks().length;
  const textEl = document.getElementById("offlineBannerText");
  const playBtn = document.getElementById("offlineBannerPlayBtn");
  if (textEl) {
    textEl.textContent = count
      ? `Sin conexión · Tienes ${count} ${count === 1 ? "canción descargada" : "canciones descargadas"} listas para escuchar`
      : "Sin conexión · Descarga música cuando vuelvas a tener internet para escucharla sin red";
  }
  if (playBtn) {
    playBtn.hidden = count === 0;
  }
}

function bindNetworkListeners() {
  setNetworkOnline(typeof navigator === "undefined" ? true : navigator.onLine !== false);
  window.addEventListener("offline", () => {
    setNetworkOnline(false);
    syncOfflineBanner();
    const loaded = ensureOfflineQueueIfEmpty();
    toast(
      loaded
        ? "Sin conexión · Tu biblioteca de descargas está lista en la cola"
        : "Sin conexión · Modo descargas activo",
      "info",
      3200
    );
  });
  window.addEventListener("online", () => {
    setNetworkOnline(true);
    syncOfflineBanner();
    checkBackend({ force: true });
    toast("Conexión restablecida", "success", 2200);
  });
}

function bindOfflineArtworkFallback() {
  document.addEventListener(
    "error",
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement)) return;
      if (img.dataset.artFallbackDone === "1") {
        img.style.display = "none";
        img.closest(".art-box")?.classList.add("no-art");
        return;
      }
      const holder = img.closest("[data-row-uid], [data-card-uid], [data-uid]");
      const uid =
        img.dataset.offlineArtUid ||
        holder?.dataset?.rowUid ||
        holder?.dataset?.cardUid ||
        holder?.dataset?.uid ||
        "";
      img.dataset.artFallbackDone = "1";
      if (uid && isOfflineSaved(uid)) {
        getOfflineArtworkObjectUrl(uid).then((blobUrl) => {
          if (blobUrl) {
            img.src = blobUrl;
          } else {
            img.style.display = "none";
            img.closest(".art-box")?.classList.add("no-art");
          }
        });
      } else {
        img.style.display = "none";
        img.closest(".art-box")?.classList.add("no-art");
      }
    },
    true
  );
}

function boot() {
  if (typeof window !== "undefined" && window.SonoraAndroid) {
    document.documentElement.dataset.androidApp = "1";
  }
  hydrateIcons();
  applyAccent();

  initOverlays();
  initAudio();
  initViews();
  initVideoZone();
  initStation();
  registerBusHandlers();

  document.addEventListener("click", (event) => {
    const t = event.target instanceof Element ? event.target : null;
    if (t?.closest(".bottom-nav-item, [data-player='toggle']")) {
      haptic("light");
    }
    handleActionClick(event);
  });
  document.addEventListener("keydown", handleKeydown);
  window.addEventListener("hashchange", syncFromHash);
  bindHoverPrefetch();

  // Ocultar barras inferiores fijas en móvil mientras el teclado está abierto para no tapar campos de texto.
  let kbTimer = null;
  const isTextField = (el) => {
    if (!el || typeof el.tagName !== "string") return false;
    const tag = el.tagName.toUpperCase();
    if (tag === "TEXTAREA") return true;
    if (tag !== "INPUT") return false;
    const t = String(el.type || "text").toLowerCase();
    return !["range", "checkbox", "radio", "button", "submit", "reset", "file", "color"].includes(t);
  };
  document.addEventListener("focusin", (ev) => {
    if (window.innerWidth > 980 || !isTextField(ev.target)) return;
    if (kbTimer) { clearTimeout(kbTimer); kbTimer = null; }
    document.body.classList.add("is-keyboard-open");
  });
  document.addEventListener("focusout", () => {
    if (kbTimer) clearTimeout(kbTimer);
    kbTimer = setTimeout(() => {
      kbTimer = null;
      if (!isTextField(document.activeElement)) {
        document.body.classList.remove("is-keyboard-open");
      }
    }, 120);
  });

  syncAllUI();
  syncOfflineBanner();
  syncFromHash();
  registerServiceWorker();
  checkBackend();
  syncTastePersistence();
  checkIncomingBackupToken();
  initSync();
  initUpdater();
  bindNativeActions();
  bindNetworkListeners();
  bindOfflineArtworkFallback();
  ensureOfflineQueueIfEmpty();

  // Autocuración local (sin internet): verifica integridad de caché y repara duraciones 0:00.
  setTimeout(() => {
    verifyOfflineCacheIntegrity()
      .then(() => repairMissingOfflineDurations())
      .catch(() => {});
  }, 1200);

  // Descargas inteligentes en Wi-Fi (P-008): diferido 18 s para cero impacto en el arranque.
  setTimeout(() => {
    if (state.settings.smartDownloads) {
      runSmartDownloads({ force: false, maxPerRun: 4 }).catch(() => {});
    }
  }, 18000);

  // Manejador de botón/gesto Atrás en Android: cierra paneles, listas o vuelve a Principal antes de salir.
  window.__sonoraHandleBack = () => {
    const cookiesMenu = document.getElementById("cookiesBrowserMenu");
    if (cookiesMenu && !cookiesMenu.hidden) {
      cookiesMenu.hidden = true;
      document.getElementById("cookiesBrowserBtn")?.setAttribute("aria-expanded", "false");
      return true;
    }
    const smartMenu = document.getElementById("smartDownloadsLimitMenu");
    if (smartMenu && !smartMenu.hidden) {
      smartMenu.hidden = true;
      document.getElementById("smartDownloadsLimitBtn")?.setAttribute("aria-expanded", "false");
      return true;
    }
    const openDialogs = [...document.querySelectorAll("dialog[open]")];
    if (openDialogs.length > 0) {
      const topDialog = openDialogs[openDialogs.length - 1];
      try {
        topDialog.close();
      } catch {
        topDialog.removeAttribute("open");
      }
      return true;
    }
    if (videoState.zone === "video") {
      if (videoState.view !== "video-home") {
        showVideoView("video-home");
        return true;
      }
      return false;
    }
    if (state.view === "playlists" && state.playlistsUI?.openId) {
      state.playlistsUI.openId = null;
      state.playlistsUI.showForm = false;
      showView("playlists");
      return true;
    }
    if (state.view && state.view !== "discover") {
      showView("discover");
      if (location.hash !== "#discover") {
        history.replaceState(null, "", `${location.pathname}${location.search}#discover`);
      }
      return true;
    }
    return false;
  };

  // API minima de depuracion manual en la consola del navegador.
  window.__sonora = { state, emit, checkBackend };
}

function extractSharedYouTubeId(text) {
  const raw = String(text || "");
  const m =
    raw.match(/(?:youtube\.com\/(?:watch\?.*?v=|shorts\/|embed\/|live\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/i) ||
    raw.match(/[?&]v=([A-Za-z0-9_-]{11})/i);
  return m ? m[1] : "";
}

async function handleNativeAction(payload) {
  if (!payload || typeof payload !== "object") return;
  if (payload.type === "shortcut") {
    const target = String(payload.target || "");
    if (target === "search") {
      focusSearchInput();
    } else if (target === "favorites") {
      navigateTo("favorites");
    } else if (target === "library") {
      navigateTo("library");
    } else if (target === "sync") {
      openSyncDialog();
    } else if (target === "chat") {
      openSyncDialog({ tab: "chat" });
    }
    return;
  }

  if (payload.type === "share") {
    const text = String(payload.text || "").trim();
    const subject = String(payload.subject || "").trim();
    const ytId = extractSharedYouTubeId(`${text} ${subject}`);
    if (ytId) {
      toast("Abriendo canción compartida…", "info", 2400);
      try {
        const found = await searchLocal("youtube", ytId, { limit: 1 });
        if (found?.length) {
          playTrackAsMix(found[0]);
          return;
        }
      } catch {
        /* fallback directo por ID */
      }
      const fallbackTrack = {
        uid: `youtube:${ytId}`,
        source: "youtube",
        id: ytId,
        title: subject || "Canción compartida",
        artist: "YouTube",
        artistHandle: "",
        album: "",
        artwork: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
        artworkLarge: `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`,
        duration: 0,
        genre: "",
        mood: "",
        playCount: 0,
        streamUrl: `${getBackendBase()}/api/stream?source=youtube&id=${encodeURIComponent(ytId)}`,
        pageUrl: `https://www.youtube.com/watch?v=${ytId}`,
        downloadUrl: "",
        licenseUrl: "",
      };
      playTrackAsMix(fallbackTrack);
      return;
    }

    const query = (subject || text).replace(/https?:\/\/\S+/gi, "").trim().slice(0, 80);
    if (query) {
      focusSearchInput();
      const input = document.getElementById("searchInput");
      const form = document.getElementById("searchForm");
      if (input instanceof HTMLInputElement) {
        input.value = query;
        form?.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
      }
    }
  }
}

function bindNativeActions() {
  window.__sonoraHandleNativeAction = (payload) => {
    handleNativeAction(payload);
  };
  try {
    const raw = window.SonoraAndroid?.consumePendingAction?.();
    if (raw) {
      const parsed = JSON.parse(raw);
      setTimeout(() => handleNativeAction(parsed), 250);
    }
  } catch {
    /* noop */
  }
}

async function checkIncomingBackupToken() {
  const params = new URLSearchParams(location.search);
  const token = (params.get("import") || "").trim();
  if (!token) return;
  params.delete("import");
  const cleanSearch = params.toString();
  const cleanUrl = `${location.pathname}${cleanSearch ? "?" + cleanSearch : ""}${location.hash}`;
  history.replaceState(null, "", cleanUrl);
  toast("Leyendo respaldo desde QR…", "info", 2200);
  try {
    const backup = await fetchBackupShare(token);
    const favCount = Array.isArray(backup?.favorites) ? backup.favorites.length : 0;
    const plCount = Array.isArray(backup?.playlists) ? backup.playlists.length : 0;
    const histCount = Array.isArray(backup?.history) ? backup.history.length : 0;
    const artistCount = backup?.taste?.artists ? Object.keys(backup.taste.artists).length : 0;
    const dlCount = Array.isArray(backup?.offlineList) ? backup.offlineList.length : 0;
    const confirmed = await sonoraConfirm({
      eyebrow: "Respaldo por QR",
      title: "¿Importar este respaldo?",
      message: `${favCount} favoritos · ${plCount} listas · ${histCount} en historial · ${artistCount} artistas · ${dlCount} descargas. Se combinará con tu biblioteca actual sin borrar nada.`,
      confirmText: "Importar",
      cancelText: "Cancelar",
    });
    if (!confirmed) {
      toast("Importación por QR cancelada.", "info", 2400);
      return;
    }
    await applyImportedBackup(backup);
  } catch (error) {
    toast(error?.message || "No se pudo importar el respaldo.", "error", 4200);
  }
}

function bindGlobalArtworkFallback() {
  if (typeof document === "undefined") return;
  document.addEventListener(
    "error",
    (event) => {
      const img = event.target;
      if (!(img instanceof HTMLImageElement)) return;
      const step = Number(img.dataset.artRetry || 0);
      if (step >= 3) {
        const box = img.closest(".art-box");
        if (box) box.classList.add("no-art");
        img.style.display = "none";
        return;
      }

      let ytId = "";
      const uidAttr =
        img.getAttribute("data-offline-art-uid") ||
        img.closest("[data-uid]")?.getAttribute("data-uid") ||
        img.closest("[data-row-uid]")?.getAttribute("data-row-uid") ||
        img.closest("[data-card-uid]")?.getAttribute("data-card-uid") ||
        "";
      if (uidAttr.startsWith("youtube:")) {
        ytId = uidAttr.slice("youtube:".length).trim();
      }
      if (!ytId) {
        const src = img.currentSrc || img.getAttribute("src") || "";
        const m = src.match(/\/vi(?:_webp)?\/([A-Za-z0-9_-]{6,15})\//);
        if (m) ytId = m[1];
      }

      if (!ytId) {
        img.dataset.artRetry = "3";
        return;
      }

      const candidates = [
        `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`,
        `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/mqdefault.jpg`,
        `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/default.jpg`,
      ];
      const curSrc = img.getAttribute("src") || "";
      let nextIdx = step;
      while (nextIdx < candidates.length && candidates[nextIdx] === curSrc) {
        nextIdx += 1;
      }
      if (nextIdx >= candidates.length) {
        img.dataset.artRetry = "3";
        const box = img.closest(".art-box");
        if (box) box.classList.add("no-art");
        img.style.display = "none";
        return;
      }
      img.dataset.artRetry = String(nextIdx + 1);
      img.src = candidates[nextIdx];
    },
    true
  );
}

bindGlobalArtworkFallback();

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot, { once: true });
} else {
  boot();
}
