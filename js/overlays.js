// Sonora — capas superpuestas: reproductor (barra + pantalla completa), cola,
// letras (LRCLIB), anadir a listas y ajustes (ecualizador, backend local, tema).

import { ACCENTS, EQ_BANDS, EQ_PRESETS, defaultBackendBase } from "./config.js";
import { clamp, escapeHtml, fmtTime } from "./utils.js";
import { icon } from "./icons.js";
import {
  state,
  addToPlaylist,
  createPlaylist,
  exportBackupPayload,
  importBackupPayload,
  resetAllData,
  saveSettings,
} from "./store.js";
import { downloadTracksBatch } from "./offline.js";
import { navigateTo } from "./views.js";
import {
  applyEQ,
  currentTrack,
  cycleRepeat,
  next as nextTrack,
  prev as prevTrack,
  seekTo,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
} from "./audio.js";
import {
  apiErrorMessage,
  checkBackend,
  createBackupShare,
  fetchLyrics,
  getBackendBase,
} from "./api.js";
import { SOURCE_LABEL, emptyState, sourcePill, toast, trackList } from "./ui.js";
import { emit, on } from "./bus.js";

const dom = {};
let seekInputs = [];
let activeSeek = null;

/* ---------------------------------- Utilidades ---------------------------------- */

function el(id) {
  return document.getElementById(id);
}

function openDialog(target) {
  const dialog = typeof target === "string" ? el(target) : target;
  if (!dialog || dialog.open) return;
  try {
    dialog.showModal();
  } catch {
    dialog.setAttribute("open", "");
  }
}

function closeDialog(target) {
  const dialog = typeof target === "string" ? el(target) : target;
  if (!dialog) return;
  if (dialog.open) dialog.close();
  else dialog.removeAttribute("open");
}

function setArtwork(node, url, alt = "") {
  if (!node) return;
  const src = typeof url === "string" ? url.trim() : "";
  if (src) {
    node.innerHTML = `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" decoding="async" referrerpolicy="no-referrer">`;
    node.classList.remove("no-art");
  } else {
    node.innerHTML = `<span class="art-fallback" aria-hidden="true">${icon("music")}</span>`;
    node.classList.add("no-art");
  }
}

function focusLater(node) {
  requestAnimationFrame(() => node?.focus());
}

/* ------------------------------- Diálogos genéricos ----------------------------- */

function bindDialogs() {
  document.querySelectorAll("dialog").forEach((dialog) => {
    dialog.addEventListener("click", (event) => {
      if (event.target === dialog) closeDialog(dialog);
    });
  });
  document.addEventListener("click", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;

    const closeBtn = target.closest("[data-close-dialog]");
    if (closeBtn) {
      closeDialog(closeBtn.dataset.closeDialog);
      return;
    }

    const openSettingsBtn = target.closest("[data-open-settings]");
    if (openSettingsBtn) {
      event.preventDefault();
      openSettingsDialog();
      return;
    }

    const playerBtn = target.closest("[data-player]");
    if (playerBtn) {
      handlePlayerCommand(playerBtn.dataset.player);
      return;
    }

    const addChoice = target.closest("[data-add-to]");
    if (addChoice && !addChoice.disabled) {
      handleAddToPlaylist(addChoice.dataset.addTo || "");
      return;
    }

    const accentBtn = target.closest("[data-accent-choice]");
    if (accentBtn) {
      saveSettings({ accent: accentBtn.dataset.accentChoice });
      return;
    }

    const regionBtn = target.closest("[data-discover-region]");
    if (regionBtn) {
      saveSettings({ discoverRegion: regionBtn.dataset.discoverRegion });
      return;
    }

    const presetBtn = target.closest("[data-eq-preset]");
    if (presetBtn) {
      applyEqPreset(presetBtn.dataset.eqPreset || "flat");
      return;
    }

    const npTabBtn = target.closest("[data-np-tab]");
    if (npTabBtn) {
      setNowPlayingTab(npTabBtn.dataset.npTab || "upnext");
      return;
    }

    if (target.closest('[data-action="save-mix"]')) {
      saveCurrentQueueAsPlaylist();
      return;
    }

    const lyricLine = target.closest("[data-lyric-time]");
    if (lyricLine) {
      seekTo(Number(lyricLine.dataset.lyricTime) || 0);
      return;
    }

    if (target.closest("[data-lyrics-retry]")) {
      loadLyrics(currentTrack(), { force: true });
      return;
    }

    if (target.closest("#eqResetBtn")) {
      saveSettings({ eqPreset: "flat", eqBands: Array(EQ_BANDS.length).fill(0), eqPreamp: 0 });
      applyEQ();
      toast("Ecualizador plano", "info", 1800);
      return;
    }

    if (target.closest("#exportBackupBtn")) {
      handleExportBackup();
      return;
    }

    if (target.closest("#importBackupBtn")) {
      el("importBackupInput")?.click();
      return;
    }

    if (target.closest("#shareQrBtn")) {
      handleShareQr();
      return;
    }

    if (target.closest("#copyQrUrlBtn")) {
      const urlInput = el("qrShareUrl");
      if (urlInput instanceof HTMLInputElement && urlInput.value) {
        navigator.clipboard?.writeText(urlInput.value).then(
          () => toast("Enlace copiado", "success", 2000),
          () => {
            urlInput.select();
            toast("Selecciona y copia el enlace", "info", 2200);
          }
        );
      }
      return;
    }

    if (target.closest("#resetDataBtn")) {
      handleResetAll();
    }
  });

  document.addEventListener("submit", (event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    if (form.id === "backendForm") {
      event.preventDefault();
      applyBackendFromSettings();
    } else if (form.id === "addNewForm") {
      event.preventDefault();
      handleCreateAndAdd();
    }
  });

  document.addEventListener("input", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLElement)) return;
    if (target.id === "settingBackendUrl") {
      const error = el("settingBackendError");
      if (error) error.hidden = true;
    }
    if (target instanceof HTMLInputElement && target.dataset.eqBand != null) {
      handleEqBandInput(Number(target.dataset.eqBand), Number(target.value) || 0);
    } else if (target instanceof HTMLInputElement && target.id === "settingEqPreamp") {
      const val = clamp(Number(target.value) || 0, -6, 6);
      saveSettings({ eqEnabled: true, pureMode: false, eqPreamp: val });
      applyEQ();
    } else if (target instanceof HTMLInputElement && target.id === "settingCrossfade") {
      const sec = Math.round(clamp(Number(target.value) || 0, 0, 8));
      saveSettings({ crossfadeSec: sec });
    }
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.id === "settingInfinite" || target.id === "queueInfiniteToggle") {
      saveSettings({ infiniteAutoplay: target.checked });
    } else if (target.id === "settingEqEnabled") {
      saveSettings({ eqEnabled: target.checked, ...(target.checked ? { pureMode: false } : {}) });
      applyEQ();
    } else if (target.id === "settingNormalize") {
      saveSettings({ normalizeVolume: target.checked, ...(target.checked ? { pureMode: false } : {}) });
      applyEQ();
    } else if (target.id === "settingLimiter") {
      saveSettings({ limiterEnabled: target.checked, ...(target.checked ? { pureMode: false } : {}) });
      applyEQ();
    } else if (target.id === "settingPureMode") {
      saveSettings({ pureMode: target.checked });
      applyEQ();
      toast(target.checked ? "Modo puro activado (señal directa)" : "Procesado de sonido activado", "info", 2000);
    }
  });
}

/* --------------------------------- Reproductor --------------------------------- */

function handlePlayerCommand(command) {
  switch (command) {
    case "toggle":
      togglePlay();
      break;
    case "prev":
      prevTrack();
      break;
    case "next":
      nextTrack({ auto: false });
      break;
    case "shuffle":
      toggleShuffle();
      break;
    case "repeat":
      cycleRepeat();
      break;
    case "mute":
      toggleMute();
      break;
    case "queue":
      openQueueDialog();
      break;
    case "nowplaying":
      openNowPlaying();
      break;
    default:
      break;
  }
}

function syncTransportUI() {
  const p = state.player;
  const playing = Boolean(p.playing);
  const hasQueue = p.queue.length > 0;

  for (const btn of [dom.pbPlay, dom.npPlay]) {
    if (!btn) continue;
    btn.setAttribute("aria-pressed", String(playing));
    btn.setAttribute("aria-label", playing ? "Pausar" : "Reproducir");
    btn.classList.toggle("is-buffering", Boolean(p.buffering));
  }
  if (dom.pbPlay) dom.pbPlay.title = playing ? "Pausar (Espacio)" : "Reproducir (Espacio)";
  if (dom.npPlay) dom.npPlay.title = playing ? "Pausar" : "Reproducir";

  for (const btn of [dom.pbShuffle, dom.npShuffle]) {
    if (!btn) continue;
    btn.setAttribute("aria-pressed", String(Boolean(p.shuffle)));
    btn.setAttribute("aria-label", p.shuffle ? "Aleatorio: activado" : "Aleatorio: desactivado");
    btn.title = p.shuffle ? "Aleatorio: activado (S)" : "Aleatorio: desactivado (S)";
  }

  const repeatLabels = {
    off: ["Repetir: desactivado", "Repetir (R)"],
    all: ["Repetir: toda la cola", "Repitiendo toda la cola (R)"],
    one: ["Repetir: una canción", "Repitiendo una canción (R)"],
  };
  for (const btn of [dom.pbRepeat, dom.npRepeat]) {
    if (!btn) continue;
    const [label, title] = repeatLabels[p.repeat] || repeatLabels.off;
    btn.dataset.repeat = p.repeat;
    btn.setAttribute("aria-pressed", String(p.repeat !== "off"));
    btn.setAttribute("aria-label", label);
    btn.title = title;
  }

  const muted = Boolean(p.muted || p.volume === 0);
  if (dom.pbMute) {
    dom.pbMute.setAttribute("aria-pressed", String(muted));
    dom.pbMute.setAttribute("aria-label", muted ? "Activar sonido" : "Silenciar");
    dom.pbMute.title = muted ? "Activar sonido (M)" : "Silenciar (M)";
  }
  if (dom.pbVolume) {
    dom.pbVolume.value = String(clamp(p.volume, 0, 1));
    dom.pbVolume.style.setProperty("--pct", `${Math.round(clamp(p.volume, 0, 1) * 100)}%`);
    dom.pbVolume.setAttribute("aria-valuetext", `${Math.round(clamp(p.volume, 0, 1) * 100)} %`);
  }

  for (const btn of [dom.pbPrev, dom.npPrev, dom.pbNext, dom.npNext]) {
    if (btn) btn.disabled = !hasQueue;
  }
  for (const input of seekInputs) {
    input.disabled = !hasQueue;
  }
}

function formatSeek(time, duration) {
  const dur = Number.isFinite(duration) && duration > 0 ? duration : 0;
  const t = clamp(Number(time) || 0, 0, dur || 0);
  return { t, dur, pct: dur > 0 ? clamp((t / dur) * 100, 0, 100) : 0 };
}

function paintSeek(time, duration) {
  const { t, dur, pct } = formatSeek(time, duration);
  const max = dur > 0 ? dur : 100;
  for (const input of seekInputs) {
    input.max = String(max);
    input.value = String(t);
    input.style.setProperty("--pct", `${pct}%`);
    input.setAttribute("aria-valuetext", `${fmtTime(t)} de ${fmtTime(dur)}`);
  }
  if (dom.pbCurrent) dom.pbCurrent.textContent = fmtTime(t);
  if (dom.pbDuration) dom.pbDuration.textContent = fmtTime(dur);
  if (dom.npCurrent) dom.npCurrent.textContent = fmtTime(t);
  if (dom.npDuration) dom.npDuration.textContent = fmtTime(dur);
  if (dom.pbMobileProgress) dom.pbMobileProgress.style.width = `${pct}%`;
}

function updateProgressUI(detail) {
  if (activeSeek) return;
  const time = detail?.time ?? state.player.currentTime ?? 0;
  const duration = detail?.duration ?? state.player.duration ?? 0;
  paintSeek(time, duration);
}

function handleSeekInput(input) {
  if (input !== activeSeek) {
    seekTo(Number(input.value) || 0);
  } else {
    paintSeek(Number(input.value) || 0, state.player.duration || 0);
  }
}

function bindPlayerControls() {
  seekInputs = [...document.querySelectorAll("[data-seek]")];
  for (const input of seekInputs) {
    input.addEventListener("pointerdown", () => {
      activeSeek = input;
    });
    input.addEventListener("input", () => handleSeekInput(input));
    input.addEventListener("change", () => {
      if (activeSeek === input) activeSeek = null;
      seekTo(Number(input.value) || 0);
    });
    input.addEventListener("pointercancel", () => {
      if (activeSeek === input) {
        activeSeek = null;
        paintSeek(state.player.currentTime || 0, state.player.duration || 0);
      }
    });
  }
  window.addEventListener("pointerup", () => {
    if (!activeSeek) return;
    const input = activeSeek;
    activeSeek = null;
    seekTo(Number(input.value) || 0);
  });

  if (dom.pbVolume) {
    dom.pbVolume.addEventListener("input", () => setVolume(Number(dom.pbVolume.value) || 0));
  }
}

function formatAudioQuality(info, { compact = false } = {}) {
  if (!info || !info.codec) return "";
  const parts = [info.codec];
  if (info.abr > 0) parts.push(compact ? `${info.abr}k` : `${info.abr} kbps`);
  if (!compact && info.asr > 0) {
    const khz = (info.asr / 1000).toFixed(info.asr % 1000 === 0 ? 0 : 1);
    parts.push(`${khz} kHz`);
  }
  if (info.offline && !compact) parts.unshift("Offline");
  return parts.join(compact ? " " : " · ");
}

function syncAudioQualityUI() {
  const track = currentTrack();
  const info = state.player.audioInfo;
  if (dom.pbQuality) {
    const compactText = track ? formatAudioQuality(info, { compact: true }) : "";
    dom.pbQuality.textContent = compactText;
    dom.pbQuality.hidden = !compactText;
    if (compactText) {
      const full = formatAudioQuality(info, { compact: false });
      dom.pbQuality.title = `Calidad de audio: ${full}${state.settings.pureMode ? " · Modo puro" : ""}`;
    }
  }
  if (dom.npSource) {
    if (!track) {
      dom.npSource.innerHTML = "";
    } else {
      const full = formatAudioQuality(info, { compact: false });
      const qualityHtml = full
        ? `<span class="quality-badge">${escapeHtml(full)}</span>`
        : "";
      dom.npSource.innerHTML = `${sourcePill(track.source)}${qualityHtml}`;
    }
  }
}

function updateCurrentTrackUI(track) {
  const has = Boolean(track);
  setArtwork(dom.pbArt, track?.artwork || track?.artworkLarge || "", "");
  if (dom.pbTitle) dom.pbTitle.textContent = track?.title || "Elige una canción";
  if (dom.pbArtist) dom.pbArtist.textContent = track ? track.artist : "Sonora";

  setArtwork(dom.npArt, track?.artworkLarge || track?.artwork || "", "");
  if (dom.npTitle) dom.npTitle.textContent = track?.title || "Nada en reproducción";
  if (dom.npArtist) {
    const parts = [];
    if (track) {
      parts.push(track.artist);
      if (track.album) parts.push(track.album);
    }
    dom.npArtist.textContent = track ? parts.join(" · ") : "Elige una canción para empezar";
  }
  syncAudioQualityUI();
  if (dom.npLyricsTitle) dom.npLyricsTitle.textContent = track ? track.title : "Letra";

  for (const btn of [dom.pbLike, dom.npLike]) {
    if (!btn) continue;
    btn.dataset.likeUid = track?.uid || "";
    btn.disabled = !has;
  }
  if (dom.npRadio) {
    dom.npRadio.dataset.uid = track?.uid || "";
    dom.npRadio.disabled = !has;
  }
  if (dom.npAdd) {
    dom.npAdd.dataset.uid = track?.uid || "";
    dom.npAdd.disabled = !has;
  }
  if (dom.npDownload) {
    dom.npDownload.dataset.uid = track?.uid || "";
    dom.npDownload.dataset.offlineUid = track?.uid || "";
    dom.npDownload.disabled = !has;
  }
  if (dom.pbOffline) {
    dom.pbOffline.dataset.uid = track?.uid || "";
    dom.pbOffline.dataset.offlineUid = track?.uid || "";
    dom.pbOffline.disabled = !has;
  }
  if (dom.npExternal) {
    if (track?.pageUrl) {
      dom.npExternal.href = track.pageUrl;
      dom.npExternal.hidden = false;
      dom.npExternal.setAttribute("aria-label", `Abrir en ${SOURCE_LABEL[track.source] || "la fuente"}`);
    } else {
      dom.npExternal.removeAttribute("href");
      dom.npExternal.hidden = true;
    }
  }

  // Cualquier boton de "me gusta" del documento (incluidas las tarjetas) se sincroniza.
  emit("ui:refresh");
}

/* ------------------------------------ Cola y Mix ------------------------------- */

let activeNpTab = "upnext";

function setNowPlayingTab(tab) {
  activeNpTab = tab === "lyrics" ? "lyrics" : "upnext";
  const isUpNext = activeNpTab === "upnext";
  if (dom.npTabUpNext) dom.npTabUpNext.setAttribute("aria-selected", String(isUpNext));
  if (dom.npTabLyrics) dom.npTabLyrics.setAttribute("aria-selected", String(!isUpNext));
  if (dom.npUpNextPanel) dom.npUpNextPanel.hidden = !isUpNext;
  if (dom.npLyricsPanel) dom.npLyricsPanel.hidden = isUpNext;
  if (dom.npSaveMix) dom.npSaveMix.hidden = !isUpNext || state.player.queue.length < 2;
  if (dom.npLyricsBadge) {
    dom.npLyricsBadge.hidden = isUpNext || !lyricsState.data?.syncedLines?.length;
  }
  if (!isUpNext) {
    loadLyrics(currentTrack());
  } else {
    renderUpNextPanel();
  }
}

function saveCurrentQueueAsPlaylist() {
  const p = state.player;
  if (p.queue.length < 2) return;
  const seedTitle = p.mixSeed?.title || currentTrack()?.title || "Sonora";
  const name = `Mix · ${seedTitle}`.slice(0, 50);
  const playlist = createPlaylist(name);
  if (!playlist) return;
  for (const track of p.queue) {
    addToPlaylist(playlist.id, track);
  }
  toast(`Mix guardado en Mis listas como «${playlist.name}» (${p.queue.length} canciones)`, "success", 3200);
}

function renderUpNextPanel() {
  if (!dom.npUpNextList) return;
  const p = state.player;
  const queue = p.queue;

  if (dom.npSaveMix) {
    dom.npSaveMix.hidden = activeNpTab !== "upnext" || queue.length < 2;
  }

  if (dom.npUpNextMeta) {
    if (p.mixSeed?.title) {
      const loadingHtml = p.mixLoading
        ? `<span class="np-mix-loading"><span class="spinner spinner--sm" aria-hidden="true"></span> Buscando canciones parecidas…</span>`
        : `<span class="np-mix-count">${queue.length} ${queue.length === 1 ? "canción" : "canciones"}</span>`;
      dom.npUpNextMeta.innerHTML = `<span class="np-mix-label">${icon("radio")} Mix basado en <strong>${escapeHtml(p.mixSeed.title)}</strong></span>${loadingHtml}`;
      dom.npUpNextMeta.hidden = false;
    } else if (queue.length) {
      dom.npUpNextMeta.innerHTML = `<span class="np-mix-label">Reproduciendo cola</span><span class="np-mix-count">${queue.length} ${queue.length === 1 ? "canción" : "canciones"}</span>`;
      dom.npUpNextMeta.hidden = false;
    } else {
      dom.npUpNextMeta.innerHTML = "";
      dom.npUpNextMeta.hidden = true;
    }
  }

  dom.npUpNextList.innerHTML = queue.length
    ? `<div data-context="queue">${trackList(queue)}</div>`
    : emptyState({
        iconName: "radio",
        title: "Elige una canción",
        text: "Al reproducir cualquier canción desde Buscar o Descubrir, Sonora armará aquí un mix recomendado automáticamente.",
        extraClass: "empty-state--compact",
      });
  emit("ui:refresh");
}

function renderQueue() {
  if (!dom.queueList) return;
  const p = state.player;
  const queue = p.queue;
  if (dom.queueEyebrow) {
    dom.queueEyebrow.textContent = p.mixSeed?.title ? `Mix basado en «${p.mixSeed.title}»` : "Sesión actual";
  }
  if (dom.queueSaveMix) {
    dom.queueSaveMix.hidden = queue.length < 2;
  }
  if (dom.queueCount) {
    dom.queueCount.textContent = p.mixLoading
      ? "· cargando mix…"
      : queue.length
        ? `${queue.length} ${queue.length === 1 ? "canción" : "canciones"}`
        : "";
  }
  dom.queueList.innerHTML = queue.length
    ? `<div data-context="queue">${trackList(queue)}</div>`
    : emptyState({
        iconName: "queue",
        title: "La cola está vacía",
        text: "Pulsa reproducir en cualquier canción y aparecerá aquí junto al mix recomendado.",
        extraClass: "empty-state--compact",
      });
  if (dom.queueInfiniteToggle) dom.queueInfiniteToggle.checked = Boolean(state.settings.infiniteAutoplay);
  if (dom.queueHint) dom.queueHint.textContent = queueHintText();
  renderUpNextPanel();
  emit("ui:refresh");
}

function queueHintText() {
  return state.settings.infiniteAutoplay
    ? "Radio infinita activada: al terminar la cola, Sonora añadirá más música relacionada de YouTube."
    : "Radio infinita desactivada: al terminar la cola, la música se detendrá.";
}

function openQueueDialog() {
  renderQueue();
  openDialog(dom.queueDialog);
  focusLater(dom.queueDialog?.querySelector("[data-close-dialog]"));
}

export function toggleQueueDialog() {
  if (dom.queueDialog?.open) closeDialog(dom.queueDialog);
  else openQueueDialog();
}

/* ------------------------------ Añadir a una lista ------------------------------ */

let addDialogTrack = null;

function renderAddDialog() {
  if (!dom.addTrackInfo || !dom.addPlaylistChoices) return;
  const track = addDialogTrack;
  if (!track) return;

  dom.addTrackInfo.innerHTML = `
    <span class="add-track-art art-box${track.artwork ? "" : " no-art"}">${
      track.artwork
        ? `<img src="${escapeHtml(track.artwork)}" alt="" referrerpolicy="no-referrer">`
        : `<span class="art-fallback" aria-hidden="true">${icon("music")}</span>`
    }</span>
    <span class="add-track-text">
      <strong>${escapeHtml(track.title)}</strong>
      <small>${escapeHtml(track.artist)}</small>
    </span>
    ${sourcePill(track.source)}`;

  const playlists = state.playlists;
  dom.addPlaylistChoices.innerHTML = playlists.length
    ? playlists
        .map((playlist) => {
          const exists = playlist.tracks.some((t) => t.uid === track.uid);
          return `<button class="add-choice${exists ? " is-added" : ""}" type="button" data-add-to="${escapeHtml(playlist.id)}" ${exists ? "disabled" : ""}>
            <span class="add-choice-icon">${icon(exists ? "check" : "list")}</span>
            <span class="add-choice-text"><strong>${escapeHtml(playlist.name)}</strong><small>${playlist.tracks.length} ${playlist.tracks.length === 1 ? "canción" : "canciones"}</small></span>
            <span class="add-choice-state">${exists ? "Ya está" : "Añadir"}</span>
          </button>`;
        })
        .join("")
    : `<p class="add-empty">Aún no tienes listas. Crea la primera aquí abajo.</p>`;
  if (dom.addNewInput) dom.addNewInput.value = "";
}

export function openAddDialog(track) {
  if (!track?.uid) return;
  addDialogTrack = track;
  renderAddDialog();
  openDialog(dom.addDialog);
  focusLater(dom.addDialog?.querySelector("[data-close-dialog]"));
}

function handleAddToPlaylist(playlistId) {
  if (!addDialogTrack) return;
  const result = addToPlaylist(playlistId, addDialogTrack);
  const playlistName = state.playlists.find((p) => p.id === playlistId)?.name || "la lista";
  if (result === "added") toast(`Añadida a «${playlistName}»`, "success", 2400);
  else if (result === "exists") toast("Ya estaba en esa lista", "info", 2000);
  renderAddDialog();
}

function handleCreateAndAdd() {
  if (!addDialogTrack || !dom.addNewInput) return;
  const input = dom.addNewInput;
  const name = input.value.trim();
  if (!name) {
    input.setCustomValidity("Escribe un nombre para la lista.");
    input.reportValidity();
    return;
  }
  input.setCustomValidity("");
  const playlist = createPlaylist(name);
  if (!playlist) return;
  addToPlaylist(playlist.id, addDialogTrack);
  toast(`Añadida a «${playlist.name}»`, "success", 2400);
  renderAddDialog();
  focusLater(dom.addNewInput);
}

/* ---------------------------------- Ajustes ----------------------------------- */

function buildSettingsControls() {
  if (dom.accentSwatches) {
    dom.accentSwatches.innerHTML = ACCENTS.map(
      (accent) => `<button class="accent-swatch" type="button" data-accent-choice="${accent.id}" aria-pressed="false" style="--swatch:${accent.color}">
        <span class="accent-dot" style="background:${accent.color}"></span><span>${escapeHtml(accent.label)}</span>
      </button>`
    ).join("");
  }

  if (dom.eqPresets) {
    dom.eqPresets.innerHTML = EQ_PRESETS.map(
      (preset) => `<button class="chip chip--sm" type="button" data-eq-preset="${preset.id}" aria-pressed="false">${escapeHtml(preset.label)}</button>`
    ).join("");
  }

  if (dom.eqBands) {
    dom.eqBands.innerHTML = EQ_BANDS.map(
      (band, index) => `<div class="eq-band">
        <div class="eq-band-head">
          <label for="eqBand${index}">${escapeHtml(band.label)}</label>
          <output id="eqVal${index}" for="eqBand${index}">0 dB</output>
        </div>
        <input class="seek seek--eq" id="eqBand${index}" data-eq-band="${index}" type="range" min="-12" max="12" step="0.5" value="0" aria-label="${escapeHtml(band.label)}">
      </div>`
    ).join("");
  }
}

function formatDb(value) {
  const n = Number(value) || 0;
  return `${n > 0 ? "+" : ""}${n} dB`;
}

function syncQueueHint() {
  if (!dom.queueHint) return;
  dom.queueHint.textContent = queueHintText();
}

function syncBackendUI() {
  const backend = state.backend || { status: "unknown", info: null, error: null };
  const status = backend.status;
  if (dom.settingBackendStatus) {
    dom.settingBackendStatus.textContent =
      status === "online" ? "Conectado" : status === "checking" ? "Comprobando…" : status === "offline" ? "Sin conexión" : "Sin comprobar";
    dom.settingBackendStatus.classList.toggle("is-on", status === "online");
  }
  if (dom.settingBackendUrl && document.activeElement !== dom.settingBackendUrl) {
    dom.settingBackendUrl.value = state.settings.backendUrl || "";
  }
  if (dom.settingBackendUrl) dom.settingBackendUrl.placeholder = `Automático (${defaultBackendBase()})`;
  if (dom.settingBackendApply && dom.settingBackendApply.dataset.busy !== "1") {
    dom.settingBackendApply.disabled = false;
    dom.settingBackendApply.innerHTML = `${icon("radio")} Probar y guardar`;
  }
  if (dom.settingBackendDetail) {
    let text = "";
    let isError = false;
    if (status === "online") {
      const info = backend.info || {};
      const parts = [];
      if (info.yt_dlp) parts.push(`yt-dlp ${info.yt_dlp}`);
      parts.push("YouTube listo");
      text = parts.join(" · ");
    } else if (status === "checking") {
      text = "Comprobando el backend local…";
    } else if (status === "offline") {
      text = `${backend.error || "El backend local no responde."} Arranca el servidor con iniciar-sonora.bat o python server/app.py.`;
      isError = true;
    } else {
      text = `Aún no se ha comprobado. URL automática: ${defaultBackendBase()}`;
    }
    dom.settingBackendDetail.textContent = text;
    dom.settingBackendDetail.classList.toggle("is-error", isError);
  }
}

function syncSettingsUI() {
  const s = state.settings;
  syncBackendUI();

  if (dom.accentSwatches) {
    dom.accentSwatches.querySelectorAll("[data-accent-choice]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.accentChoice === s.accent));
    });
  }

  if (dom.settingInfinite) dom.settingInfinite.checked = Boolean(s.infiniteAutoplay);
  if (dom.settingNormalize) {
    dom.settingNormalize.checked = Boolean(s.normalizeVolume && !s.pureMode);
    dom.settingNormalize.disabled = Boolean(s.pureMode);
  }
  if (dom.settingLimiter) {
    dom.settingLimiter.checked = Boolean(s.limiterEnabled && !s.pureMode);
    dom.settingLimiter.disabled = Boolean(s.pureMode);
  }
  if (dom.settingPureMode) dom.settingPureMode.checked = Boolean(s.pureMode);
  if (dom.settingCrossfade) {
    const sec = Math.round(clamp(Number(s.crossfadeSec) || 0, 0, 8));
    if (document.activeElement !== dom.settingCrossfade) dom.settingCrossfade.value = String(sec);
    dom.settingCrossfade.style.setProperty("--pct", `${(sec / 8) * 100}%`);
    if (dom.settingCrossfadeVal) {
      dom.settingCrossfadeVal.textContent = sec === 0 ? "Sin corte (Gapless)" : `${sec} s`;
    }
  }

  if (dom.settingEqEnabled) {
    dom.settingEqEnabled.checked = Boolean(s.eqEnabled && !s.pureMode);
    dom.settingEqEnabled.disabled = Boolean(s.pureMode);
  }
  if (dom.eqPanel) dom.eqPanel.classList.toggle("is-off", !s.eqEnabled || s.pureMode);

  if (dom.settingEqPreamp) {
    const preamp = clamp(Number(s.eqPreamp) || 0, -6, 6);
    if (document.activeElement !== dom.settingEqPreamp) dom.settingEqPreamp.value = String(preamp);
    dom.settingEqPreamp.style.setProperty("--pct", `${((preamp + 6) / 12) * 100}%`);
    if (dom.settingEqPreampVal) dom.settingEqPreampVal.textContent = formatDb(preamp);
  }

  if (dom.eqBands) {
    dom.eqBands.querySelectorAll("[data-eq-band]").forEach((input) => {
      const index = Number(input.dataset.eqBand);
      const value = clamp(Number(s.eqBands[index]) || 0, -12, 12);
      if (document.activeElement !== input) input.value = String(value);
      input.style.setProperty("--pct", `${((value + 12) / 24) * 100}%`);
      const out = el(`eqVal${index}`);
      if (out) out.textContent = formatDb(value);
    });
  }

  if (dom.eqPresets) {
    const match = EQ_PRESETS.find((preset) => preset.gains.every((g, i) => g === s.eqBands[i]));
    dom.eqPresets.querySelectorAll("[data-eq-preset]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(Boolean(s.eqEnabled && !s.pureMode && match && match.id === btn.dataset.eqPreset)));
    });
  }

  if (dom.queueInfiniteToggle) dom.queueInfiniteToggle.checked = Boolean(s.infiniteAutoplay);
  if (dom.discoverRegionSeg) {
    const region = s.discoverRegion || "latam_intl";
    dom.discoverRegionSeg.querySelectorAll("[data-discover-region]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.dataset.discoverRegion === region));
    });
  }
  syncQueueHint();
  syncAudioQualityUI();
}

function openSettingsDialog() {
  syncSettingsUI();
  const backendError = el("settingBackendError");
  if (backendError) backendError.hidden = true;
  openDialog(dom.settingsDialog);
  focusLater(dom.settingsDialog?.querySelector("[data-close-dialog]"));
  checkBackend();
}

async function applyBackendFromSettings() {
  if (!dom.settingBackendUrl) return;
  const raw = dom.settingBackendUrl.value.trim();
  const errorEl = el("settingBackendError");
  if (errorEl) errorEl.hidden = true;
  let normalized = "";
  if (raw) {
    try {
      const url = new URL(raw);
      if (!/^https?:$/.test(url.protocol)) throw new Error("protocolo no soportado");
      normalized = raw.replace(/\/+$/, "");
    } catch {
      if (errorEl) {
        errorEl.textContent = "Escribe una URL válida, por ejemplo http://127.0.0.1:8787 (o déjalo vacío para usar la automática).";
        errorEl.hidden = false;
      }
      dom.settingBackendUrl.focus();
      return;
    }
  }
  if (normalized !== state.settings.backendUrl) {
    saveSettings({ backendUrl: normalized });
    syncBackendUI();
  }
  const button = dom.settingBackendApply;
  if (button) {
    button.dataset.busy = "1";
    button.disabled = true;
    button.innerHTML = `<span class="spinner spinner--sm" aria-hidden="true"></span> Comprobando…`;
  }
  const result = await checkBackend({ force: true });
  if (button) button.dataset.busy = "";
  syncBackendUI();
  if (result.status === "online") {
    toast("Backend local conectado: YouTube listo", "success", 2600);
  } else if (errorEl) {
    errorEl.textContent = `No se pudo conectar con ${getBackendBase()}. Comprueba que el servidor esté arrancado e inténtalo de nuevo.`;
    errorEl.hidden = false;
  }
}

function applyEqPreset(presetId) {
  const preset = EQ_PRESETS.find((p) => p.id === presetId);
  if (!preset) return;
  saveSettings({ eqEnabled: true, pureMode: false, eqPreset: preset.id, eqBands: [...preset.gains] });
  applyEQ();
}

function handleEqBandInput(index, value) {
  if (!Number.isInteger(index) || index < 0 || index >= EQ_BANDS.length) return;
  const gains = [...state.settings.eqBands];
  const next = clamp(Number(value) || 0, -12, 12);
  if (gains[index] === next && state.settings.eqEnabled && !state.settings.pureMode) return;
  gains[index] = next;
  saveSettings({ eqEnabled: true, pureMode: false, eqPreset: "custom", eqBands: gains });
  applyEQ();
}

function handleExportBackup() {
  const payload = exportBackupPayload();
  const json = JSON.stringify(payload, null, 2);
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const date = new Date().toISOString().slice(0, 10);
  const link = document.createElement("a");
  link.href = url;
  link.download = `sonora-respaldo-${date}.json`;
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  const dlCount = payload.offlineList?.length || 0;
  toast(
    dlCount
      ? `Respaldo exportado (incluye algoritmo y lista de ${dlCount} descargas)`
      : "Respaldo exportado (algoritmo, favoritos, listas e historial)",
    "success",
    3600
  );
}

export async function applyImportedBackup(raw) {
  const result = importBackupPayload(raw);
  if (!result.ok) {
    toast(result.error || "No se pudo importar el respaldo.", "error", 3600);
    return false;
  }
  syncSettingsUI();
  const c = result.counts;
  toast(
    `Respaldo importado: ${c.favorites} favoritos, ${c.playlists} listas, ${c.tasteArtists} artistas en tu algoritmo`,
    "success",
    4200
  );

  const missing = result.missingOfflineTracks || [];
  if (missing.length > 0) {
    const label = missing.length === 1 ? "1 canción descargada" : `${missing.length} canciones descargadas`;
    const wantsDownload = window.confirm(
      `Este respaldo incluye ${label} sin conexión.\n\n¿Quieres descargarlas ahora en este dispositivo para escucharlas sin internet?`
    );
    if (wantsDownload) {
      closeDialog(dom.settingsDialog);
      navigateTo("playlists");
      toast(`Descargando ${missing.length} ${missing.length === 1 ? "canción" : "canciones"} sin conexión…`, "info", 3200);
      const summary = await downloadTracksBatch(missing, { concurrency: 2 });
      if (summary.downloaded > 0) {
        const errNote = summary.failed > 0 ? ` (${summary.failed} fallaron)` : "";
        toast(
          `Listo: ${summary.downloaded} ${summary.downloaded === 1 ? "canción guardada" : "canciones guardadas"} sin conexión${errNote}`,
          "success",
          4200
        );
      } else if (summary.failed > 0) {
        toast("No se pudieron descargar las canciones. Comprueba la conexión o el backend local.", "error", 4000);
      }
    }
  }
  return true;
}

async function handleImportBackupFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    await applyImportedBackup(parsed);
  } catch {
    toast("No se pudo leer el archivo JSON de respaldo.", "error", 3600);
  }
}

async function handleShareQr() {
  const btn = el("shareQrBtn");
  const panel = el("qrSharePanel");
  const codeBox = el("qrShareCode");
  const urlInput = el("qrShareUrl");
  if (btn) btn.disabled = true;
  try {
    const payload = exportBackupPayload();
    const data = await createBackupShare(payload);
    if (codeBox) codeBox.innerHTML = data.qrSvg || "";
    if (urlInput instanceof HTMLInputElement) urlInput.value = data.url || "";
    if (panel) panel.hidden = false;
    toast("Código QR listo (válido por 10 minutos)", "success", 2600);
  } catch (error) {
    toast(error?.message || "No se pudo generar el código QR.", "error", 3800);
  } finally {
    if (btn) btn.disabled = false;
  }
}

function handleResetAll() {
  const ok = window.confirm(
    "¿Borrar todos tus datos de Sonora? Se eliminarán favoritos, listas, historial y ajustes. Esta acción no se puede deshacer."
  );
  if (!ok) return;
  resetAllData();
  syncSettingsUI();
  toast("Datos borrados. Sonora vuelve a estar como nueva.", "success");
}

/* ------------------------------------ Letras ----------------------------------- */

const lyricsCache = new Map();
let lyricsAbort = null;
let lyricsState = { uid: null, loading: false, error: null, data: null, activeIndex: -1 };

function lyricsBadge(show) {
  if (dom.npLyricsBadge) dom.npLyricsBadge.hidden = !show || activeNpTab !== "lyrics";
}

function renderLyrics() {
  const container = dom.npLyrics;
  if (!container) return;
  const state_ = lyricsState;
  lyricsBadge(false);

  if (state_.loading) {
    container.innerHTML = `<div class="lyrics-state"><span class="spinner" aria-hidden="true"></span><p>Buscando la letra…</p></div>`;
    container.scrollTop = 0;
    return;
  }

  if (state_.error) {
    container.innerHTML = `<div class="lyrics-state lyrics-state--error">
      <span class="lyrics-state-icon">${icon("alert")}</span>
      <h4>No se pudo cargar la letra</h4>
      <p>${escapeHtml(state_.error)}</p>
      <button class="btn btn-ghost btn-sm" type="button" data-lyrics-retry>${icon("radio")} Reintentar</button>
    </div>`;
    container.scrollTop = 0;
    return;
  }

  const data = state_.data;
  if (!data) {
    container.innerHTML = `<div class="lyrics-state">
      <span class="lyrics-state-icon">${icon("lyrics")}</span>
      <h4>Sin letra disponible</h4>
      <p>No encontramos la letra de esta canción en LRCLIB. Aun así, puedes disfrutar de la música.</p>
    </div>`;
    container.scrollTop = 0;
    return;
  }

  if (data.instrumental) {
    container.innerHTML = `<div class="lyrics-state">
      <span class="lyrics-state-icon">${icon("wave")}</span>
      <h4>Instrumental</h4>
      <p>Esta canción no tiene letra: déjate llevar por la música.</p>
    </div>`;
    container.scrollTop = 0;
    return;
  }

  if (data.syncedLines?.length) {
    lyricsBadge(true);
    container.innerHTML = `<div class="lyrics-synced" role="list">${data.syncedLines
      .map(
        (line, index) =>
          `<button class="lyric-line" type="button" role="listitem" data-lyric-line="${index}" data-lyric-time="${line.time.toFixed(2)}">${escapeHtml(line.text)}</button>`
      )
      .join("")}</div>`;
    container.scrollTop = 0;
    return;
  }

  if (data.plain) {
    container.innerHTML = `<div class="lyrics-plain">${escapeHtml(data.plain)}</div>`;
    container.scrollTop = 0;
    return;
  }

  container.innerHTML = `<div class="lyrics-state">
    <span class="lyrics-state-icon">${icon("lyrics")}</span>
    <h4>Sin letra disponible</h4>
    <p>No encontramos la letra de esta canción en LRCLIB.</p>
  </div>`;
  container.scrollTop = 0;
}

async function loadLyrics(track, { force = false } = {}) {
  lyricsAbort?.abort();
  lyricsAbort = null;

  if (!track?.uid) {
    lyricsState = { uid: null, loading: false, error: null, data: null, activeIndex: -1 };
    renderLyrics();
    return;
  }
  const uid = track.uid;

  if (!force && lyricsCache.has(uid)) {
    lyricsState = { uid, loading: false, error: null, data: lyricsCache.get(uid), activeIndex: -1 };
    renderLyrics();
    updateLyricsActive(state.player.currentTime || 0);
    return;
  }

  const controller = new AbortController();
  lyricsAbort = controller;
  lyricsState = { uid, loading: true, error: null, data: null, activeIndex: -1 };
  renderLyrics();

  try {
    const data = await fetchLyrics(track, { signal: controller.signal });
    if (controller.signal.aborted) return;
    lyricsCache.set(uid, data);
    lyricsState = { uid, loading: false, error: null, data, activeIndex: -1 };
    if (dom.nowPlaying?.open) {
      renderLyrics();
      updateLyricsActive(state.player.currentTime || 0);
    }
  } catch (error) {
    if (error?.name === "AbortError" || controller.signal.aborted) return;
    lyricsState = { uid, loading: false, error: apiErrorMessage(error, "la letra"), data: null, activeIndex: -1 };
    if (dom.nowPlaying?.open) renderLyrics();
  } finally {
    if (lyricsAbort === controller) lyricsAbort = null;
  }
}

function updateLyricsActive(time) {
  const data = lyricsState.data;
  const container = dom.npLyrics;
  if (!data?.syncedLines?.length || !container) return;
  const lines = container.querySelectorAll(".lyric-line");
  if (!lines.length) return;

  const t = Number(time) || 0;
  let index = -1;
  for (let i = 0; i < data.syncedLines.length; i += 1) {
    if (data.syncedLines[i].time <= t + 0.25) index = i;
    else break;
  }
  if (index === lyricsState.activeIndex) return;
  lyricsState.activeIndex = index;

  lines.forEach((line, i) => {
    line.classList.toggle("is-active", i === index);
    line.classList.toggle("is-past", i < index);
    if (i === index) line.setAttribute("aria-current", "true");
    else line.removeAttribute("aria-current");
  });

  if (index >= 0 && dom.nowPlaying?.open) {
    const active = lines[index];
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const top = active.offsetTop - container.clientHeight / 2 + active.offsetHeight / 2;
    container.scrollTo({ top: Math.max(0, top), behavior: reduce ? "auto" : "smooth" });
  }
}

/* -------------------------------- Pantalla completa ----------------------------- */

function openNowPlaying() {
  updateCurrentTrackUI(currentTrack());
  updateProgressUI({ time: state.player.currentTime || 0, duration: state.player.duration || 0 });
  syncTransportUI();
  setNowPlayingTab(activeNpTab);
  openDialog(dom.nowPlaying);
  if (activeNpTab === "lyrics") loadLyrics(currentTrack());
  emit("ui:refresh");
  focusLater(dom.nowPlaying?.querySelector("[data-close-dialog]"));
}

/* --------------------------------- Inicialización ------------------------------- */

export function initOverlays() {
  Object.assign(dom, {
    pbArt: el("pbArt"),
    pbTitle: el("pbTitle"),
    pbArtist: el("pbArtist"),
    pbLike: el("pbLike"),
    pbOffline: el("pbOffline"),
    pbPlay: el("pbPlay"),
    pbPrev: el("pbPrev"),
    pbNext: el("pbNext"),
    pbShuffle: el("pbShuffle"),
    pbRepeat: el("pbRepeat"),
    pbCurrent: el("pbCurrent"),
    pbDuration: el("pbDuration"),
    pbVolume: el("pbVolume"),
    pbMute: el("pbMute"),
    pbQuality: el("pbQuality"),
    pbMobileProgress: el("pbMobileProgress"),
    queueDialog: el("queueDialog"),
    queueEyebrow: el("queueEyebrow"),
    queueSaveMix: el("queueSaveMix"),
    queueList: el("queueList"),
    queueCount: el("queueCount"),
    queueHint: el("queueHint"),
    queueInfiniteToggle: el("queueInfiniteToggle"),
    addDialog: el("addDialog"),
    addTrackInfo: el("addTrackInfo"),
    addPlaylistChoices: el("addPlaylistChoices"),
    addNewForm: el("addNewForm"),
    addNewInput: el("addNewInput"),
    nowPlaying: el("nowPlaying"),
    npArt: el("npArt"),
    npTitle: el("npTitle"),
    npArtist: el("npArtist"),
    npSource: el("npSource"),
    npLike: el("npLike"),
    npRadio: el("npRadio"),
    npAdd: el("npAdd"),
    npDownload: el("npDownload"),
    npExternal: el("npExternal"),
    npCurrent: el("npCurrent"),
    npDuration: el("npDuration"),
    npPlay: el("npPlay"),
    npPrev: el("npPrev"),
    npNext: el("npNext"),
    npShuffle: el("npShuffle"),
    npRepeat: el("npRepeat"),
    npTabUpNext: el("npTabUpNext"),
    npTabLyrics: el("npTabLyrics"),
    npSaveMix: el("npSaveMix"),
    npUpNextPanel: el("npUpNextPanel"),
    npUpNextMeta: el("npUpNextMeta"),
    npUpNextList: el("npUpNextList"),
    npLyricsPanel: el("npLyricsPanel"),
    npLyrics: el("npLyrics"),
    npLyricsTitle: el("npLyricsTitle"),
    npLyricsBadge: el("npLyricsBadge"),
    settingsDialog: el("settingsDialog"),
    settingBackendForm: el("backendForm"),
    settingBackendUrl: el("settingBackendUrl"),
    settingBackendApply: el("settingBackendApply"),
    settingBackendStatus: el("settingBackendStatus"),
    settingBackendDetail: el("settingBackendDetail"),
    accentSwatches: el("accentSwatches"),
    discoverRegionSeg: el("discoverRegionSeg"),
    settingInfinite: el("settingInfinite"),
    settingNormalize: el("settingNormalize"),
    settingLimiter: el("settingLimiter"),
    settingPureMode: el("settingPureMode"),
    settingCrossfade: el("settingCrossfade"),
    settingCrossfadeVal: el("settingCrossfadeVal"),
    settingEqEnabled: el("settingEqEnabled"),
    settingEqPreamp: el("settingEqPreamp"),
    settingEqPreampVal: el("settingEqPreampVal"),
    eqPanel: el("eqPanel"),
    eqPresets: el("eqPresets"),
    eqBands: el("eqBands"),
  });

  buildSettingsControls();
  bindDialogs();
  bindPlayerControls();

  const importInput = el("importBackupInput");
  if (importInput) {
    importInput.addEventListener("change", () => {
      const file = importInput.files?.[0];
      importInput.value = "";
      if (file) handleImportBackupFile(file);
    });
  }
  dom.settingsDialog?.addEventListener("close", () => {
    const panel = el("qrSharePanel");
    if (panel) panel.hidden = true;
  });
  syncSettingsUI();
  syncTransportUI();
  updateCurrentTrackUI(null);
  paintSeek(0, 0);
  renderQueue();

  on("trackchange", ({ track } = {}) => {
    updateCurrentTrackUI(track);
    syncTransportUI();
    if (dom.nowPlaying?.open) {
      lyricsState = { uid: null, loading: false, error: null, data: null, activeIndex: -1 };
      loadLyrics(track);
    }
  });

  on("playerstate", () => {
    syncTransportUI();
  });

  on("audioinfo", () => {
    syncAudioQualityUI();
  });

  on("progress", (detail) => {
    updateProgressUI(detail);
    if (!activeSeek) updateLyricsActive(detail?.time ?? state.player.currentTime ?? 0);
  });

  on("queuechange", () => {
    if (dom.queueDialog?.open) renderQueue();
    if (dom.nowPlaying?.open && activeNpTab === "upnext") renderUpNextPanel();
  });

  on("settingschange", () => {
    syncSettingsUI();
  });

  on("backendchange", () => {
    syncBackendUI();
  });
}

