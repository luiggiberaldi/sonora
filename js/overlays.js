// Sonora — capas superpuestas: reproductor (barra + pantalla completa), cola,
// letras (LRCLIB), anadir a listas y ajustes (ecualizador, backend local, tema).

import { ACCENTS, APP_VERSION, EQ_BANDS, EQ_PRESETS, defaultBackendBase } from "./config.js";
import { clamp, escapeHtml, fmtTime } from "./utils.js";
import { icon } from "./icons.js";
import {
  state,
  addToPlaylist,
  createPlaylist,
  exportBackupPayload,
  hasStoredTasteProfile,
  importBackupPayload,
  isAppOffline,
  isFavorite,
  isOfflineSaved,
  markTasteResetPending,
  offlineTracks,
  resetAllData,
  resetTasteOnly,
  saveSettings,
} from "./store.js";
import { clearAllOffline, downloadTracksBatch, formatBytes, getOfflineAudioBlob, mirrorOfflineTrackToPcFolder, runSmartDownloads, totalOfflineBytes } from "./offline.js";
import { exportVideoBackupSlice, importVideoBackupSlice } from "./video-store.js";
import { navigateTo, openArtistPage, openTrackAlbum } from "./views.js";
import {
  addToQueue,
  applyEQ,
  clearPlaybackDiagnostics,
  clearUpcomingQueue,
  currentTrack,
  cycleRepeat,
  getPlaybackDiagnosticsReport,
  getRadioTune,
  getSleepTimerState,
  moveQueueItem,
  next as nextTrack,
  playNext,
  prev as prevTrack,
  removeFromQueue,
  seekTo,
  setSleepTimer,
  setVolume,
  toggleMute,
  togglePlay,
  toggleShuffle,
  tuneQueue,
} from "./audio.js";
import {
  LYRICS_TRANSLATION_LANGUAGES,
  apiErrorMessage,
  checkBackend,
  createBackupShare,
  fetchBackupShare,
  fetchLyrics,
  getBackendBase,
  parseBackupImportInput,
  translateLyrics,
} from "./api.js";
import {
  normalizeP2PBackupCode,
  receiveP2PBackup,
  startP2PBackupShare,
} from "./transfer.js";
import { SOURCE_LABEL, emptyState, haptic, resolveArtworkUrl, sonoraConfirm, sourcePill, toast, trackList } from "./ui.js";
import { emit, on } from "./bus.js";
import {
  createRoom,
  formatRoomCode,
  getSyncStatus,
  joinRoom,
  kickPeer,
  leaveRoom,
  markChatRead,
  normalizeRoomCode,
  resyncNow,
  sendChatMessage,
  sendTypingIndicator,
  setDeviceName,
  setDjOnly,
  setManualOffsetMs,
  toggleChatReaction,
  transferHost,
  unlockGuestAudio,
  validateDeviceName,
} from "./sync.js";
import {
  BUILTIN_STICKERS,
  QUICK_CHIPS,
  QUICK_EMOJIS,
  QUICK_REACTIONS,
  clearSystemChatNotifications,
  deleteCustomSticker,
  getChatUserColor,
  getNotificationPermission,
  importStickerFiles,
  isChatMuted,
  isEmojiOnlyMessage,
  isSystemNotificationSupported,
  listCustomStickers,
  playChatAlertSound,
  renderBuiltinStickerHtml,
  renderEmojiHtml,
  renderEmojiOnlyHtml,
  requestChatNotificationPermission,
  setChatMuted,
  showSystemChatNotification,
  vibrateChatAlert,
} from "./chat.js";
import { renderQrSvg } from "./qr.js";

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

function setArtwork(node, url, alt = "", uid = "") {
  if (!node) return;
  const src = resolveArtworkUrl(url, uid);
  const uidAttr = uid ? ` data-offline-art-uid="${escapeHtml(uid)}"` : "";
  if (src) {
    node.innerHTML = `<img src="${escapeHtml(src)}" alt="${escapeHtml(alt)}" decoding="async" referrerpolicy="no-referrer"${uidAttr}>`;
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

    const openSyncBtn = target.closest("[data-open-sync]");
    if (openSyncBtn) {
      event.preventDefault();
      openSyncDialog();
      return;
    }

    const pbLink = target.closest('[data-action="pb-open-album"], [data-action="pb-open-artist"]');
    if (pbLink && window.matchMedia("(min-width: 769px)").matches) {
      const t = currentTrack();
      if (t && t.source !== "local" && t.artist !== "Archivo local") {
        if (pbLink.dataset.action === "pb-open-album") {
          openTrackAlbum(t);
          return;
        }
        if (pbLink.dataset.action === "pb-open-artist" && t.artist) {
          openArtistPage(t.artist);
          return;
        }
      }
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

    const tuneBtn = target.closest("[data-radio-tune]");
    if (tuneBtn) {
      const mode = tuneBtn.dataset.radioTune || "balanced";
      syncRadioTunerUI(mode);
      tuneQueue(mode).then((ok) => {
        if (ok) {
          const labels = { balanced: "Equilibrado", discover: "Descubrir más", artist: "Solo este artista" };
          toast(`Cola afinada: ${labels[mode] || mode}`, "info", 2200);
        }
      });
      return;
    }

    const sleepOpt = target.closest("[data-sleep-option]");
    if (sleepOpt) {
      const val = sleepOpt.dataset.sleepOption || "0";
      const st = setSleepTimer(val === "end" ? "end" : Number(val));
      closeDialog(dom.sleepTimerDialog);
      if (!st.active) toast("Temporizador desactivado", "info", 2000);
      else if (st.mode === "end") toast("Se pausará al terminar esta canción", "success", 2600);
      else toast(`Temporizador activado: ${val} min`, "success", 2400);
      return;
    }

    const sheetAct = target.closest("[data-sheet-action]");
    if (sheetAct && menuTrack) {
      const act = sheetAct.dataset.sheetAction;
      const track = menuTrack;
      closeDialog(dom.trackMenuDialog);
      if (act === "play-next") {
        playNext(track);
        toast(`Sonará a continuación: «${track.title}»`, "success", 2400);
      } else if (act === "add-to-queue") {
        addToQueue(track);
        toast(`Añadida a la cola: «${track.title}»`, "success", 2400);
      } else if (act === "open-downloads-folder") {
        openPcDownloadsFolder(track);
      }
      return;
    }

    const qUpBtn = target.closest('[data-action="queue-move-up"]');
    if (qUpBtn) {
      const idx = Number(qUpBtn.dataset.queueIndex);
      if (Number.isInteger(idx) && idx > 0) moveQueueItem(idx, idx - 1);
      return;
    }

    const qDownBtn = target.closest('[data-action="queue-move-down"]');
    if (qDownBtn) {
      const idx = Number(qDownBtn.dataset.queueIndex);
      if (Number.isInteger(idx) && idx < state.player.queue.length - 1) moveQueueItem(idx, idx + 1);
      return;
    }

    if (target.closest('[data-action="queue-page-prev"]')) {
      queuePage = Math.max(1, queuePage - 1);
      renderQueue();
      dom.queueList?.scrollTo?.({ top: 0, behavior: "smooth" });
      return;
    }

    if (target.closest('[data-action="queue-page-next"]')) {
      const totalPages = Math.max(1, Math.ceil(state.player.queue.length / QUEUE_PAGE_SIZE));
      queuePage = Math.min(totalPages, queuePage + 1);
      renderQueue();
      dom.queueList?.scrollTo?.({ top: 0, behavior: "smooth" });
      return;
    }

    const qRemoveBtn = target.closest('[data-action="queue-remove"]');
    if (qRemoveBtn) {
      const idx = Number(qRemoveBtn.dataset.queueIndex);
      if (Number.isInteger(idx)) {
        const removed = removeFromQueue(idx);
        if (removed) toast(`Quitada de la cola: «${removed.title}»`, "info", 2000);
      }
      return;
    }

    if (target.closest('[data-action="clear-upcoming-queue"]')) {
      const count = clearUpcomingQueue();
      if (count > 0) {
        toast(`Cola limpiada (${count} ${count === 1 ? "canción quitada" : "canciones quitadas"})`, "info", 2400);
      }
      return;
    }

    if (target.closest('[data-action="np-open-album"]')) {
      const t = currentTrack();
      if (t && t.source !== "local" && t.artist !== "Archivo local") {
        closeNpPopovers();
        closeDialog(dom.nowPlaying);
        openTrackAlbum(t);
      }
      return;
    }

    if (target.closest('[data-action="np-open-artist"]')) {
      const t = currentTrack();
      if (t?.artist && t.artist !== "Archivo local") {
        closeNpPopovers();
        closeDialog(dom.nowPlaying);
        openArtistPage(t.artist);
      }
      return;
    }

    if (target.closest("#npEqBtn")) {
      const menu = el("npEqMenu");
      const btn = el("npEqBtn");
      if (menu && btn) {
        const willOpen = menu.hidden;
        closeNpPopovers();
        if (willOpen) {
          renderQuickEqPresets();
          menu.hidden = false;
          btn.setAttribute("aria-expanded", "true");
        }
      }
      return;
    }

    if (target.closest("#npEqOpenFull")) {
      closeNpPopovers();
      closeDialog(dom.nowPlaying);
      openSettingsDialog({ tab: "audio" });
      return;
    }

    const quickEqOpt = target.closest("[data-quick-eq]");
    if (quickEqOpt) {
      const val = quickEqOpt.dataset.quickEq || "";
      if (val === "off") {
        state.settings.eqEnabled = false;
      } else {
        const preset = EQ_PRESETS.find((p) => p.id === val);
        if (preset) {
          state.settings.eqEnabled = true;
          state.settings.pureMode = false;
          state.settings.eqPreset = preset.id;
          state.settings.eqBands = [...(preset.gains || preset.bands || [])];
        }
      }
      saveSettings();
      applyEQ();
      syncQuickEqUI();
      closeNpPopovers();
      toast(
        state.settings.eqEnabled
          ? `Ecualizador: ${EQ_PRESETS.find((p) => p.id === state.settings.eqPreset)?.label || "Activo"}`
          : "Ecualizador apagado",
        "info",
        2000
      );
      return;
    }

    if (target.closest("#npMoreBtn")) {
      const menu = el("npMoreMenu");
      const btn = el("npMoreBtn");
      if (menu && btn) {
        const willOpen = menu.hidden;
        closeNpPopovers();
        if (willOpen) {
          menu.hidden = false;
          btn.setAttribute("aria-expanded", "true");
        }
      }
      return;
    }

    if (target.closest("#npMoreMenu")) {
      closeNpPopovers();
    } else if (!target.closest("#npEqWrap") && !target.closest("#npMoreWrap")) {
      closeNpPopovers();
    }

    const lyricOffsetBtn = target.closest("[data-lyrics-offset]");
    if (lyricOffsetBtn && lyricsState.uid) {
      const delta = Number(lyricOffsetBtn.dataset.lyricsOffset);
      if (delta === 0) setLyricsOffset(lyricsState.uid, 0);
      else setLyricsOffset(lyricsState.uid, getLyricsOffset(lyricsState.uid) + delta);
      syncLyricsOffsetUI();
      lyricsState.activeIndex = -1;
      updateLyricsActive(state.player.currentTime || 0);
      return;
    }

    const lyricLine = target.closest("[data-lyric-time]");
    if (lyricLine) {
      const lineTime = Number(lyricLine.dataset.lyricTime) || 0;
      const offset = getLyricsOffset(lyricsState.uid);
      seekTo(Math.max(0, lineTime - offset));
      return;
    }

    if (target.closest("[data-lyrics-retry]")) {
      loadLyrics(currentTrack(), { force: true });
      return;
    }

    if (target.closest("#npLyricsTranslateBtn")) {
      haptic("tick");
      toggleLyricsTranslation();
      return;
    }

    if (target.closest("#npLyricsLangTrigger")) {
      haptic("tick");
      toggleLyricsLangMenu();
      return;
    }

    const lyricsLangOpt = target.closest("[data-lyrics-lang]");
    if (lyricsLangOpt) {
      haptic("tick");
      const code = lyricsLangOpt.dataset.lyricsLang;
      closeLyricsLangMenu();
      if (code) selectLyricsTranslateLang(code);
      return;
    }

    if (dom.npLyricsLangMenu && !dom.npLyricsLangMenu.hidden && !target.closest("#npLyricsLangDropdown")) {
      closeLyricsLangMenu();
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

    const settingsTabBtn = target.closest("[data-settings-tab]");
    if (settingsTabBtn) {
      haptic("tick");
      setActiveSettingsTab(settingsTabBtn.dataset.settingsTab || "general");
      return;
    }

    if (target.closest("#loginYouTubeBtn")) {
      haptic("tick");
      if (!triggerNativeYouTubeLogin()) {
        toast("Usa Subir cookies.txt en el navegador o abre Sonora.exe.", "info", 2800);
      }
      return;
    }

    if (target.closest("#uploadCookiesBtn")) {
      el("uploadCookiesInput")?.click();
      return;
    }

    if (target.closest("#clearCookiesBtn")) {
      handleClearCookies();
      return;
    }

    if (target.closest("#shareQrBtn")) {
      handleShareQr();
      return;
    }

    if (target.closest("#receiveQrBtn")) {
      toggleReceiveQrPanel();
      return;
    }

    const qrModeBtn = target.closest("[data-qr-import-mode]");
    if (qrModeBtn) {
      setQrImportMode(qrModeBtn.dataset.qrImportMode === "replace" ? "replace" : "merge");
      return;
    }

    if (target.closest("#qrReceiveGoBtn")) {
      const inp = el("qrReceiveInput");
      if (inp instanceof HTMLInputElement) {
        handleReceiveBackupUrl(inp.value);
      }
      return;
    }

    if (target.closest("#qrReceiveScanBtn")) {
      startBackupQrScanner();
      return;
    }

    if (target.closest("#qrReceiveStopScanBtn")) {
      stopBackupQrScanner();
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
      return;
    }

    if (target.closest("#resetTasteBtn")) {
      handleResetTaste();
      return;
    }

    if (target.closest("#syncCreateBtn")) {
      stopQrScanner();
      if (!ensureSyncNameReady()) return;
      createRoom();
      return;
    }

    if (target.closest("#syncScanQrBtn")) {
      startQrScanner();
      return;
    }

    if (target.closest("#syncScannerCloseBtn")) {
      stopQrScanner();
      return;
    }

    if (target.closest("#syncCancelBtn") || target.closest("#syncLeaveBtn")) {
      leaveRoom();
      return;
    }

    if (target.closest("#syncLeaveHandoffBtn")) {
      haptic("tick");
      transferHost("", { andLeave: true });
      return;
    }

    const handoffBtn = target.closest("[data-sync-handoff]");
    if (handoffBtn) {
      haptic("tick");
      transferHost(handoffBtn.dataset.syncHandoff || "", { andLeave: false });
      return;
    }

    const kickBtn = target.closest("[data-sync-kick]");
    if (kickBtn) {
      haptic("tick");
      kickPeer(kickBtn.dataset.syncKick || "");
      return;
    }

    const syncTabBtn = target.closest("[data-sync-tab]");
    if (syncTabBtn) {
      haptic("tick");
      setActiveSyncTab(syncTabBtn.dataset.syncTab || "room");
      return;
    }

    if (target.closest("#syncChatNotifBtn")) {
      handleChatNotificationToggle();
      return;
    }

    if (target.closest("#syncChatMuteBtn")) {
      const nextMuted = !isChatMuted();
      setChatMuted(nextMuted);
      renderChatToolbarState();
      toast(nextMuted ? "Alertas de Sonora Chat silenciadas" : "Alertas de Sonora Chat activadas", "info", 2000);
      return;
    }

    const chipBtn = target.closest("[data-chat-chip]");
    if (chipBtn) {
      // Evita disparos accidentales por toque fantasma justo al abrir el chat en móvil
      if (Date.now() - chatOpenedAtMs < 320) return;
      const text = chipBtn.dataset.chatChip || "";
      if (text) {
        haptic("tick");
        const res = sendChatMessage({ text });
        if (!res.ok && res.error) toast(res.error, "error", 2200);
      }
      return;
    }

    if (target.closest("#syncChatEmojiBtn")) {
      toggleChatTray("emoji");
      return;
    }

    if (target.closest("#syncChatStickerBtn")) {
      toggleChatTray("builtin");
      return;
    }

    const reactBtn = target.closest("[data-chat-react]");
    if (reactBtn) {
      const msgId = reactBtn.dataset.msgId || "";
      const emoji = reactBtn.dataset.chatReact || "";
      if (msgId && emoji) {
        haptic("tick");
        toggleChatReaction(msgId, emoji);
        closeAllReactionPickers();
      }
      return;
    }

    // Si hay un selector de reacciones abierto y se toca fuera, ciérralo (ignorando el clic inmediato al soltar el toque largo).
    if (
      Date.now() - reactOpenedAtMs > 380 &&
      document.querySelector(".sc-msg.is-react-open") &&
      !target.closest(".sc-react-picker")
    ) {
      closeAllReactionPickers();
    }

    if (target.closest("#syncChatScrollDown")) {
      scrollChatToBottom(true);
      return;
    }

    if (target.closest("#syncChatFabPreview")) {
      hideChatFabPreview();
      openSyncDialog({ tab: "chat", dock: window.innerWidth > 768 });
      return;
    }

    if (target.closest("#syncChatTrayCloseBtn")) {
      closeChatTray();
      return;
    }

    const trayTabBtn = target.closest("[data-chat-tray-tab]");
    if (trayTabBtn) {
      setChatTrayTab(trayTabBtn.dataset.chatTrayTab || "emoji");
      return;
    }

    const emojiBtn = target.closest("[data-chat-emoji]");
    if (emojiBtn) {
      const emoji = emojiBtn.dataset.chatEmoji || "";
      if (emoji) {
        haptic("tick");
        const res = sendChatMessage({ text: emoji });
        if (!res.ok && res.error) {
          toast(res.error, "error", 2200);
        } else {
          closeChatTray();
        }
      }
      return;
    }

    const delStickerBtn = target.closest("[data-del-sticker]");
    if (delStickerBtn) {
      const id = delStickerBtn.dataset.delSticker || "";
      if (id) {
        deleteCustomSticker(id).then(() => {
          refreshCustomStickersUI();
          toast("Sticker eliminado de tu colección", "info", 1800);
        });
      }
      return;
    }

    const stickerBtn = target.closest("[data-chat-sticker]");
    if (stickerBtn) {
      const payload = stickerBtn.dataset.chatSticker || "";
      if (payload) {
        haptic("tick");
        const res = sendChatMessage({ sticker: payload });
        if (!res.ok && res.error) {
          toast(res.error, "error", 2400);
        } else {
          closeChatTray();
        }
      }
      return;
    }

    if (target.closest("#syncStickerImportBtn")) {
      const fileInput = el("syncStickerFileInput");
      if (fileInput instanceof HTMLInputElement) {
        fileInput.value = "";
        fileInput.click();
      }
      return;
    }

    if (target.closest("#syncResyncBtn")) {
      resyncNow();
      return;
    }

    if (target.closest("#syncUnlockAudioBtn")) {
      unlockGuestAudio();
      return;
    }

    if (target.closest("#syncCopyCodeBtn")) {
      const st = getSyncStatus();
      const text = st.formattedCode || st.code;
      if (text) {
        navigator.clipboard?.writeText(text).then(
          () => toast(`Código ${text} copiado`, "success", 2000),
          () => toast(`Tu código es ${text}`, "info", 2600)
        );
      }
      return;
    }

    const stepBtn = target.closest("[data-sync-offset-step]");
    if (stepBtn) {
      const delta = Number(stepBtn.dataset.syncOffsetStep) || 0;
      const st = getSyncStatus();
      haptic("tick");
      setManualOffsetMs((st.manualOffsetMs || 0) + delta);
      return;
    }

    if (target.closest("#syncOffsetResetBtn")) {
      haptic("tick");
      setManualOffsetMs(0);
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
    } else if (form.id === "syncJoinForm") {
      event.preventDefault();
      if (!ensureSyncNameReady()) return;
      const input = el("syncJoinInput");
      if (input instanceof HTMLInputElement) {
        joinRoom(input.value);
      }
    } else if (form.id === "syncChatForm") {
      event.preventDefault();
      const input = el("syncChatInput");
      if (input instanceof HTMLInputElement) {
        const res = sendChatMessage({ text: input.value });
        if (res.ok) {
          input.value = "";
          closeChatTray();
        } else if (res.error) {
          toast(res.error, "error", 2200);
        }
      }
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
    } else if (target instanceof HTMLInputElement && target.id === "syncOffsetRange") {
      setManualOffsetMs(Number(target.value) || 0);
    }
  });

  document.addEventListener("change", (event) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    if (target.id === "syncDjToggle") {
      haptic("tick");
      setDjOnly(target.checked);
      return;
    }
    if (target.id === "syncDeviceNameInput") {
      target.classList.remove("is-invalid");
      setDeviceName(target.value);
      return;
    }
    if (target.id === "syncStickerFileInput" && target.files?.length) {
      handleStickerImport(target.files);
      return;
    }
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
    } else if (target.id === "settingKeepPlayingOnCamera") {
      saveSettings({ keepPlayingOnCamera: target.checked });
      toast(
        target.checked
          ? "La música seguirá sonando al abrir la cámara (se pausará en llamadas)."
          : "Pausa automática al abrir cámara restaurada.",
        "info",
        2600
      );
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
  const canNavigate = Boolean(track && track.source !== "local" && track.artist !== "Archivo local");
  setArtwork(dom.pbArt, track?.artwork || track?.artworkLarge || "", "", track?.uid || "");
  if (dom.pbTitle) {
    dom.pbTitle.textContent = track?.title || "Elige una canción";
    dom.pbTitle.classList.toggle("is-link", canNavigate);
    dom.pbTitle.title = canNavigate ? "Abrir álbum" : "Pantalla completa";
  }
  if (dom.pbArtist) {
    dom.pbArtist.textContent = track ? track.artist : "Sonora";
    dom.pbArtist.classList.toggle("is-link", canNavigate && Boolean(track?.artist));
    dom.pbArtist.title = canNavigate ? "Abrir página del artista" : "Pantalla completa";
  }

  setArtwork(dom.npArt, track?.artworkLarge || track?.artwork || "", "", track?.uid || "");
  if (dom.npBackdrop) {
    const artUrl = resolveArtworkUrl(track?.artworkLarge || track?.artwork || "", track?.uid || "");
    dom.npBackdrop.style.backgroundImage = artUrl ? `url("${artUrl.replace(/"/g, '\\"')}")` : "";
    dom.npBackdrop.classList.toggle("has-art", Boolean(artUrl));
  }
  if (dom.npTitle) {
    dom.npTitle.textContent = track?.title || "Nada en reproducción";
    dom.npTitle.classList.toggle("is-link", canNavigate);
    dom.npTitle.title = canNavigate ? "Abrir álbum" : "";
  }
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

function syncLyricsKeepScreenOn() {
  try {
    const keep = Boolean(dom.nowPlaying?.open && activeNpTab === "lyrics");
    window.SonoraAndroid?.setKeepScreenOn?.(keep);
  } catch {
    /* noop */
  }
}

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
  if (isUpNext) closeLyricsLangMenu();
  syncLyricsOffsetUI();
  syncLyricsTranslateUI();
  syncLyricsKeepScreenOn();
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
    ? `<div data-context="queue">${trackList(queue, { queueMode: true })}</div>`
    : emptyState({
        iconName: "radio",
        title: "Elige una canción",
        text: "Al reproducir cualquier canción desde Buscar o Descubrir, Sonora armará aquí un mix recomendado automáticamente.",
        extraClass: "empty-state--compact",
      });
  emit("ui:refresh");
}

const QUEUE_PAGE_SIZE = 30;
let queuePage = 1;

function syncQueueTunerLabels(offline) {
  const tuner = document.getElementById("queueTuner");
  if (!tuner) return;
  const map = offline
    ? { balanced: "Más reproducidas", discover: "Aleatorio local", artist: "Este artista" }
    : { balanced: "Equilibrado", discover: "Descubrir más", artist: "Este artista" };
  tuner.querySelectorAll("[data-radio-tune]").forEach((btn) => {
    const mode = btn.dataset.radioTune;
    if (mode && map[mode]) btn.textContent = map[mode];
  });
}

function queueOfflineNoticeHtml(queue) {
  if (!isAppOffline()) return "";
  const dlCount = offlineTracks().length;
  const offlineInQueue = queue.filter((t) => isOfflineSaved(t?.uid)).length;
  const hasOnlineOnly = queue.length > offlineInQueue;
  const text = !dlCount
    ? "Sin conexión · Aún no tienes canciones descargadas."
    : hasOnlineOnly
      ? `Sin conexión · ${offlineInQueue} de ${queue.length} en esta cola están descargadas.`
      : `Sin conexión · Reproduciendo tus descargas (${dlCount} disponibles).`;
  const btn =
    dlCount > 0 && (hasOnlineOnly || queue.length === 0)
      ? `<button class="btn btn-primary btn-sm" type="button" data-action="load-offline-queue">${icon("download")} Cargar descargas</button>`
      : "";
  return `<div class="queue-offline-bar"><span>${escapeHtml(text)}</span>${btn}</div>`;
}

function renderQueue() {
  if (!dom.queueList) return;
  const p = state.player;
  const queue = p.queue;
  const offline = isAppOffline();
  syncQueueTunerLabels(offline);

  if (dom.queueEyebrow) {
    dom.queueEyebrow.textContent = offline
      ? "Modo sin conexión · Descargas"
      : p.mixSeed?.title
        ? `Mix basado en «${p.mixSeed.title}»`
        : "Sesión actual";
  }
  if (dom.queueSaveMix) {
    dom.queueSaveMix.hidden = queue.length < 2;
  }
  const clearBtn = el("queueClearBtn");
  if (clearBtn) {
    clearBtn.hidden = !(queue.length > Math.max(0, p.index) + 1);
  }
  if (dom.queueCount) {
    if (p.mixLoading) {
      dom.queueCount.textContent = "Cargando mix…";
    } else if (queue.length) {
      const remainingSec = queue
        .slice(Math.max(0, p.index))
        .reduce((sum, t) => sum + Math.max(0, Number(t?.duration) || 0), 0);
      const mins = Math.round(remainingSec / 60);
      const durText =
        mins >= 60
          ? ` · ${Math.floor(mins / 60)} h ${mins % 60} min restantes`
          : mins >= 1
            ? ` · ${mins} min restantes`
            : "";
      dom.queueCount.textContent = `${queue.length} ${queue.length === 1 ? "canción" : "canciones"}${durText}`;
    } else {
      dom.queueCount.textContent = "";
    }
  }

  const offlineBarHtml = queueOfflineNoticeHtml(queue);
  if (queue.length) {
    const totalPages = Math.max(1, Math.ceil(queue.length / QUEUE_PAGE_SIZE));
    queuePage = Math.min(totalPages, Math.max(1, queuePage));
    const startIdx = (queuePage - 1) * QUEUE_PAGE_SIZE;
    const slice = queue.slice(startIdx, startIdx + QUEUE_PAGE_SIZE);
    const pagerHtml =
      totalPages > 1
        ? `<nav class="pagination-bar pagination-bar--compact" aria-label="Paginación de la cola">
            <button class="btn btn-ghost btn-sm pagination-btn" type="button" data-action="queue-page-prev" ${queuePage <= 1 ? "disabled" : ""}>${icon("chevronLeft")} Anterior</button>
            <span class="pagination-info">Pág. <strong>${queuePage}</strong>/${totalPages}</span>
            <button class="btn btn-ghost btn-sm pagination-btn" type="button" data-action="queue-page-next" ${queuePage >= totalPages ? "disabled" : ""}>Siguiente ${icon("chevronRight")}</button>
          </nav>`
        : "";
    dom.queueList.innerHTML = `${offlineBarHtml}<div data-context="queue">${trackList(slice, {
      queueMode: true,
      queueOffset: startIdx,
      totalCount: queue.length,
    })}</div>${pagerHtml}`;
  } else {
    const dlCount = offlineTracks().length;
    dom.queueList.innerHTML = `${offlineBarHtml}${emptyState({
      iconName: offline ? "download" : "queue",
      title: offline && dlCount ? "Tus descargas están listas" : "La cola está vacía",
      text: offline
        ? dlCount
          ? `Tienes ${dlCount} canciones guardadas en este dispositivo para escuchar sin internet.`
          : "No hay internet y aún no tienes canciones descargadas en este dispositivo."
        : "Pulsa reproducir en cualquier canción y aparecerá aquí junto al mix recomendado.",
      actionHtml:
        offline && dlCount
          ? `<button class="btn btn-primary btn-sm" type="button" data-action="load-offline-queue">${icon("play")} Reproducir descargas</button>
             <button class="btn btn-ghost btn-sm" type="button" data-action="load-offline-queue" data-shuffle="1">${icon("shuffle")} Aleatorio</button>`
          : "",
      extraClass: "empty-state--compact",
    })}`;
  }
  if (dom.queueInfiniteToggle) dom.queueInfiniteToggle.checked = Boolean(state.settings.infiniteAutoplay);
  if (dom.queueHint) dom.queueHint.textContent = queueHintText();
  renderUpNextPanel();
  emit("ui:refresh");
}

function queueHintText() {
  if (isAppOffline()) {
    return state.settings.infiniteAutoplay
      ? "Sin conexión: al terminar la cola, Sonora continuará con tus canciones descargadas."
      : "Sin conexión: la música se detendrá al terminar esta cola.";
  }
  return state.settings.infiniteAutoplay
    ? "Radio infinita activada: al terminar la cola, Sonora añadirá más música relacionada de YouTube."
    : "Radio infinita desactivada: al terminar la cola, la música se detendrá.";
}

function openQueueDialog() {
  const p = state.player;
  if (p.index >= 0 && p.queue.length > QUEUE_PAGE_SIZE) {
    queuePage = Math.floor(p.index / QUEUE_PAGE_SIZE) + 1;
  } else {
    queuePage = 1;
  }
  renderQueue();
  openDialog(dom.queueDialog);
  focusLater(dom.queueDialog?.querySelector("[data-close-dialog]"));
}

function bindQueueReorder() {
  let drag = null;

  const findScrollContainer = (el) => {
    let cur = el?.parentElement;
    while (cur && cur !== document.body) {
      const style = getComputedStyle(cur);
      if ((style.overflowY === "auto" || style.overflowY === "scroll") && cur.scrollHeight > cur.clientHeight + 4) {
        return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  };

  const clearIndicators = (list) => {
    list?.querySelectorAll(".is-drop-before, .is-drop-after").forEach((el) => {
      el.classList.remove("is-drop-before", "is-drop-after");
    });
  };

  const updateDropTarget = () => {
    if (!drag) return;
    const rows = [...drag.list.querySelectorAll(".track-row--queue")];
    if (rows.length < 2) return;
    clearIndicators(drag.list);

    const y = drag.lastClientY;
    let chosenRow = rows[rows.length - 1];
    let markerClass = "is-drop-after";

    for (let i = 0; i < rows.length; i += 1) {
      const rect = rows[i].getBoundingClientRect();
      const mid = rect.top + rect.height / 2;
      if (y < mid) {
        chosenRow = rows[i];
        markerClass = "is-drop-before";
        break;
      }
    }

    const chosenQueueIdx = Number(chosenRow.dataset.queueIndex);
    if (!Number.isInteger(chosenQueueIdx)) return;

    let insertIndex = chosenQueueIdx;
    if (markerClass === "is-drop-after") {
      insertIndex = chosenQueueIdx;
    } else if (drag.fromIndex < chosenQueueIdx) {
      insertIndex = chosenQueueIdx - 1;
    }

    drag.targetIndex = insertIndex;
    if (chosenRow !== drag.row) {
      chosenRow.classList.add(markerClass);
    }

    const scrollDelta = drag.scroller ? drag.scroller.scrollTop - drag.startScrollTop : 0;
    const dy = (drag.lastClientY - drag.startClientY) + scrollDelta;
    drag.row.style.transform = `translate3d(0, ${dy}px, 0) scale(1.018)`;
  };

  const stepAutoScroll = () => {
    if (!drag) return;
    const scroller = drag.scroller;
    if (scroller) {
      const rect = scroller.getBoundingClientRect();
      const edge = 72;
      const y = drag.lastClientY;
      let speed = 0;
      if (y < rect.top + edge) {
        speed = -Math.ceil(((rect.top + edge - y) / edge) * 14);
      } else if (y > rect.bottom - edge) {
        speed = Math.ceil(((y - (rect.bottom - edge)) / edge) * 14);
      }
      if (speed !== 0) {
        const before = scroller.scrollTop;
        scroller.scrollTop += speed;
        if (scroller.scrollTop !== before) {
          updateDropTarget();
        }
      }
    }
    drag.rafId = requestAnimationFrame(stepAutoScroll);
  };

  const cleanup = () => {
    if (!drag) return;
    if (drag.rafId) cancelAnimationFrame(drag.rafId);
    drag.row.classList.remove("is-dragging");
    drag.row.style.transform = "";
    clearIndicators(drag.list);
    try {
      drag.handle.releasePointerCapture(drag.pointerId);
    } catch {
      /* noop */
    }
    drag = null;
  };

  document.addEventListener("pointerdown", (event) => {
    const target = event.target instanceof Element ? event.target : null;
    const handle = target?.closest("[data-queue-drag]");
    if (!handle) return;
    if (event.button && event.button !== 0) return;

    const row = handle.closest(".track-row--queue");
    const list = row?.closest(".track-list--queue");
    if (!row || !list) return;
    const fromIndex = Number(row.dataset.queueIndex);
    if (!Number.isInteger(fromIndex)) return;

    event.preventDefault();
    try {
      handle.setPointerCapture(event.pointerId);
    } catch {
      /* noop */
    }
    try {
      if (event.pointerType !== "mouse") navigator.vibrate?.(12);
    } catch {
      /* noop */
    }

    const scroller = findScrollContainer(list);
    row.classList.add("is-dragging");
    drag = {
      pointerId: event.pointerId,
      handle,
      row,
      list,
      scroller,
      fromIndex,
      targetIndex: fromIndex,
      startClientY: event.clientY,
      lastClientY: event.clientY,
      startScrollTop: scroller ? scroller.scrollTop : 0,
      rafId: 0,
    };
    drag.rafId = requestAnimationFrame(stepAutoScroll);
  });

  document.addEventListener("pointermove", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    event.preventDefault();
    drag.lastClientY = event.clientY;
    updateDropTarget();
  });

  document.addEventListener("pointerup", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    const { fromIndex, targetIndex, list } = drag;
    cleanup();
    if (fromIndex !== targetIndex) {
      moveQueueItem(fromIndex, targetIndex);
      try {
        if (event.pointerType !== "mouse") navigator.vibrate?.(8);
      } catch {
        /* noop */
      }
      requestAnimationFrame(() => {
        const moved = list.querySelector(`.track-row--queue[data-queue-index="${targetIndex}"]`);
        if (moved) {
          moved.classList.remove("is-just-moved");
          void moved.offsetWidth;
          moved.classList.add("is-just-moved");
        }
      });
    }
  });

  document.addEventListener("pointercancel", (event) => {
    if (!drag || event.pointerId !== drag.pointerId) return;
    cleanup();
  });
}

export function toggleQueueDialog() {
  if (dom.queueDialog?.open) closeDialog(dom.queueDialog);
  else openQueueDialog();
}

/* ------------------------------ Menú contextual & Sleep Timer ------------------ */

let menuTrack = null;

export function openTrackMenu(track) {
  if (!track || !dom.trackMenuDialog) return;
  menuTrack = track;
  setArtwork(dom.trackMenuArt, track.artwork || track.artworkLarge || "", "", track.uid || "");
  if (dom.trackMenuTitle) dom.trackMenuTitle.textContent = track.title || "Canción";
  if (dom.trackMenuArtist) dom.trackMenuArtist.textContent = track.artist || "";

  const uid = escapeHtml(track.uid);
  const liked = isFavorite(track.uid);
  const saved = isOfflineSaved(track.uid);

  const rawArtist = String(track.artist || "").replace(/\s*-\s*Topic$/i, "").trim();
  const isOnlineTrack = track.source !== "local" && rawArtist !== "Archivo local";
  const albumBtnHtml = isOnlineTrack
    ? `<button class="sheet-item" type="button" data-action="open-album" data-uid="${uid}" data-close-dialog="trackMenuDialog">${icon("disc")}<span>Ir al álbum${track.album ? ` · ${escapeHtml(track.album)}` : ""}</span></button>`
    : "";
  const artistBtnHtml = rawArtist && rawArtist.toLowerCase() !== "youtube" && rawArtist !== "Archivo local"
    ? `<button class="sheet-item" type="button" data-action="open-artist" data-artist="${escapeHtml(rawArtist)}" data-close-dialog="trackMenuDialog">${icon("users")}<span>Ir al artista · ${escapeHtml(rawArtist)}</span></button>`
    : "";
  const pcDownloadsHtml = !isAndroidRuntime()
    ? `<button class="sheet-item" type="button" data-sheet-action="open-downloads-folder">${icon("folder")}<span>Ir a Descargas</span></button>`
    : "";

  if (dom.trackMenuActions) {
    dom.trackMenuActions.innerHTML = `
      ${albumBtnHtml}
      ${artistBtnHtml}
      <button class="sheet-item" type="button" data-sheet-action="play-next">${icon("playNext")}<span>Reproducir a continuación</span></button>
      <button class="sheet-item" type="button" data-sheet-action="add-to-queue">${icon("queue")}<span>Añadir a la cola</span></button>
      <button class="sheet-item" type="button" data-action="start-radio" data-uid="${uid}" data-close-dialog="trackMenuDialog">${icon("radio")}<span>Iniciar radio</span></button>
      <button class="sheet-item" type="button" data-action="offline-toggle" data-uid="${uid}" data-close-dialog="trackMenuDialog">${icon(saved ? "check" : "download")}<span>${saved ? "Quitar descarga sin conexión" : "Descargar sin conexión"}</span></button>
      <button class="sheet-item" type="button" data-action="add-to-playlist" data-uid="${uid}" data-close-dialog="trackMenuDialog">${icon("playlistAdd")}<span>Añadir a una lista</span></button>
      <button class="sheet-item" type="button" data-action="like" data-uid="${uid}" data-close-dialog="trackMenuDialog">${icon("heart")}<span>${liked ? "Quitar de favoritos" : "Añadir a favoritos"}</span></button>
      ${pcDownloadsHtml}`;
  }
  openDialog(dom.trackMenuDialog);
}

async function openPcDownloadsFolder(track) {
  if (isAndroidRuntime()) return;
  const base = getBackendBase();
  if (!base) {
    toast("No se pudo conectar con Sonora en este PC para abrir la carpeta.", "error", 3200);
    return;
  }
  let filename = "";
  if (track?.uid && isOfflineSaved(track.uid)) {
    const cached = await getOfflineAudioBlob(track.uid);
    if (cached?.blob) {
      const mirrored = await mirrorOfflineTrackToPcFolder(track, cached.blob, cached.mime);
      if (mirrored?.filename) filename = mirrored.filename;
    }
  }
  try {
    const resp = await fetch(`${base}/api/open-downloads`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ filename }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.ok) {
      throw new Error(data?.detail || "No se pudo abrir la carpeta de descargas.");
    }
    toast(
      data.selected
        ? `Abriendo carpeta de descargas (${data.selected})`
        : "Abriendo carpeta de descargas (Música/Sonora)",
      "success",
      2800
    );
  } catch (err) {
    toast(err?.message || "No se pudo abrir la carpeta de descargas.", "error", 3600);
  }
}

export function openSleepTimerDialog() {
  if (!dom.sleepTimerDialog) return;
  syncSleepTimerUI();
  openDialog(dom.sleepTimerDialog);
}

function syncSleepTimerUI(st = getSleepTimerState()) {
  if (dom.npSleepBtn) {
    dom.npSleepBtn.setAttribute("aria-pressed", String(st.active));
    dom.npSleepBtn.classList.toggle("is-active", st.active);
  }
  let shortLabel = "";
  let fullLabel = "Desactivado";
  if (st.active) {
    if (st.mode === "end") {
      shortLabel = "Fin";
      fullLabel = "Pausar al terminar la canción";
    } else {
      const m = Math.floor(st.remainingSec / 60);
      const s = st.remainingSec % 60;
      shortLabel = m > 0 ? `${m}m` : `${s}s`;
      fullLabel = `Pausa en ${m}:${String(s).padStart(2, "0")}`;
    }
  }
  if (dom.npSleepBadge) {
    dom.npSleepBadge.textContent = shortLabel;
    dom.npSleepBadge.hidden = !shortLabel;
  }
  if (dom.sleepTimerStatus) dom.sleepTimerStatus.textContent = fullLabel;
  if (dom.sleepTimerOffBtn) dom.sleepTimerOffBtn.hidden = !st.active;
}

function syncRadioTunerUI(mode = getRadioTune()) {
  document.querySelectorAll("[data-radio-tune]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.radioTune === mode));
  });
}

function bindTouchGestures() {
  // 1. Swipe izquierda/derecha en carátula Now Playing + swipe abajo para cerrar (solo si está arriba del todo)
  const npArt = dom.npArt?.closest(".np-art-frame") || dom.npArt;
  if (npArt) {
    let sx = 0;
    let sy = 0;
    let startScrollTop = 0;
    let tracking = false;
    npArt.addEventListener("pointerdown", (e) => {
      if (e.pointerType === "mouse" && e.button !== 0) return;
      const npBody = dom.nowPlaying?.querySelector(".np-body");
      sx = e.clientX;
      sy = e.clientY;
      startScrollTop = npBody ? npBody.scrollTop : 0;
      tracking = true;
    });
    npArt.addEventListener("pointerup", (e) => {
      if (!tracking) return;
      tracking = false;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        if (dx < 0) nextTrack({ auto: false });
        else prevTrack();
      } else if (startScrollTop <= 2 && dy > 90 && dy > Math.abs(dx) * 1.5) {
        closeDialog(dom.nowPlaying);
      }
    });
    npArt.addEventListener("pointercancel", () => {
      tracking = false;
    });
  }

  // 2. Swipe hacia abajo en la cabecera o píldora superior de Now Playing para cerrar
  const npHead = dom.nowPlaying?.querySelector(".np-head");
  const npPill = dom.nowPlaying?.querySelector(".np-drag-pill");
  [npHead, npPill].filter(Boolean).forEach((el) => {
    let sy = 0;
    let tracking = false;
    el.addEventListener("pointerdown", (e) => {
      if (e.target instanceof Element && e.target.closest("button")) return;
      sy = e.clientY;
      tracking = true;
    });
    el.addEventListener("pointerup", (e) => {
      if (!tracking) return;
      tracking = false;
      if (e.clientY - sy > 55) closeDialog(dom.nowPlaying);
    });
    el.addEventListener("pointercancel", () => {
      tracking = false;
    });
  });

  // 3. Swipe izquierda/derecha en el mini-reproductor móvil para saltar de pista
  const pbTrack = dom.playerBar?.querySelector(".pb-track");
  if (pbTrack) {
    let sx = 0;
    let sy = 0;
    let tracking = false;
    pbTrack.addEventListener("pointerdown", (e) => {
      sx = e.clientX;
      sy = e.clientY;
      tracking = true;
    });
    pbTrack.addEventListener("pointerup", (e) => {
      if (!tracking) return;
      tracking = false;
      const dx = e.clientX - sx;
      const dy = e.clientY - sy;
      if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.4) {
        if (dx < 0) nextTrack({ auto: false });
        else prevTrack();
      }
    });
    pbTrack.addEventListener("pointercancel", () => {
      tracking = false;
    });
  }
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
  const keepCam = el("settingKeepPlayingOnCamera");
  if (keepCam instanceof HTMLInputElement) keepCam.checked = Boolean(s.keepPlayingOnCamera);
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
  if (dom.eqPanel) {
    const eqOff = !s.eqEnabled || s.pureMode;
    dom.eqPanel.classList.toggle("is-off", eqOff);
    dom.eqPanel.classList.toggle("is-collapsed", eqOff);
  }
  const eqHint = el("settingEqHint");
  if (eqHint) {
    eqHint.textContent = s.pureMode
      ? "Desactiva el Modo puro arriba si quieres usar el ecualizador."
      : s.eqEnabled
      ? "10 bandas con protección anti-distorsión. Los cambios suenan al instante."
      : "Activa el interruptor para elegir perfiles de sonido o ajustar las 10 bandas.";
  }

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
  syncPlaybackLogUI();
  syncSmartDownloadsUI();
  syncQuickEqUI();
}

function closeNpPopovers() {
  const eqMenu = el("npEqMenu");
  const eqBtn = el("npEqBtn");
  if (eqMenu) eqMenu.hidden = true;
  if (eqBtn) eqBtn.setAttribute("aria-expanded", "false");
  const moreMenu = el("npMoreMenu");
  const moreBtn = el("npMoreBtn");
  if (moreMenu) moreMenu.hidden = true;
  if (moreBtn) moreBtn.setAttribute("aria-expanded", "false");
}

function syncQuickEqUI() {
  const chip = el("npEqBtn");
  const label = el("npEqChipLabel");
  if (!chip || !label) return;
  const enabled = state.settings.eqEnabled === true;
  chip.classList.toggle("is-active", enabled);
  if (enabled) {
    const preset = EQ_PRESETS.find((p) => p.id === state.settings.eqPreset);
    label.textContent = preset ? preset.label : "EQ";
  } else {
    label.textContent = "EQ";
  }
}

function renderQuickEqPresets() {
  const host = el("npEqPresets");
  if (!host) return;
  const enabled = state.settings.eqEnabled === true;
  const activeId = state.settings.eqPreset || "flat";
  const items = [
    `<button class="np-eq-opt${!enabled ? " is-selected" : ""}" type="button" data-quick-eq="off">Apagado</button>`,
    ...EQ_PRESETS.map(
      (p) =>
        `<button class="np-eq-opt${enabled && activeId === p.id ? " is-selected" : ""}" type="button" data-quick-eq="${escapeHtml(p.id)}">${escapeHtml(p.label)}</button>`
    ),
  ];
  host.innerHTML = items.join("");
}

function setSmartDownloadsLimitValue(value) {
  const num = [10, 20, 35, 50].includes(Number(value)) ? Number(value) : 20;
  const wrap = el("smartDownloadsLimitDropdown");
  const labelEl = el("smartDownloadsLimitLabel");
  const menu = el("smartDownloadsLimitMenu");
  if (wrap) wrap.dataset.value = String(num);
  if (labelEl) labelEl.textContent = `Límite: ${num} canciones`;
  menu?.querySelectorAll("[data-dropdown-value]").forEach((opt) => {
    const selected = Number(opt.dataset.dropdownValue) === num;
    opt.classList.toggle("is-selected", selected);
    opt.setAttribute("aria-selected", String(selected));
  });
}

function closeSmartDownloadsDropdown() {
  const btn = el("smartDownloadsLimitBtn");
  const menu = el("smartDownloadsLimitMenu");
  if (menu) menu.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function syncSmartDownloadsUI() {
  const toggle = el("settingSmartDownloads");
  if (toggle instanceof HTMLInputElement) toggle.checked = state.settings.smartDownloads === true;
  const limit = Number(state.settings.smartDownloadsLimit) || 20;
  setSmartDownloadsLimitValue(limit);
  const badge = el("smartDownloadsStatus");
  if (badge) {
    badge.textContent = state.settings.smartDownloads ? `Activo · ${limit} máx` : "Apagado";
    badge.dataset.state = state.settings.smartDownloads ? "ok" : "";
  }
}

function syncPlaybackLogUI() {
  const statusEl = el("playbackLogStatus");
  const report = getPlaybackDiagnosticsReport();
  if (statusEl) {
    statusEl.textContent =
      report.alerts > 0
        ? `${report.count} eventos · ${report.alerts} ${report.alerts === 1 ? "alerta" : "alertas"}`
        : `${report.count} ${report.count === 1 ? "evento" : "eventos"}`;
  }
  const batteryBtn = el("openBatterySettingsBtn");
  if (batteryBtn) {
    const hasAndroidBattery = typeof window !== "undefined" && typeof window.SonoraAndroid?.openBatteryOptimizationSettings === "function";
    batteryBtn.hidden = !hasAndroidBattery;
  }
}

function downloadPlaybackLogFile(text) {
  const dateStr = new Date().toISOString().slice(0, 10);
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `sonora-caja-negra-${dateStr}.txt`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

let activeSettingsTab = "general";

function setActiveSettingsTab(tab = "general") {
  const valid = ["general", "audio", "youtube", "data"].includes(tab) ? tab : "general";
  activeSettingsTab = valid;
  document.querySelectorAll("[data-settings-tab]").forEach((btn) => {
    const isAct = btn.dataset.settingsTab === valid;
    btn.classList.toggle("is-active", isAct);
    btn.setAttribute("aria-selected", String(isAct));
  });
  document.querySelectorAll("[data-settings-panel]").forEach((panel) => {
    panel.hidden = panel.dataset.settingsPanel !== valid;
  });
  const body = dom.settingsDialog?.querySelector(".settings-body");
  if (body) body.scrollTop = 0;
}

function openSettingsDialog({ tab = "general" } = {}) {
  setActiveSettingsTab(tab);
  syncSettingsUI();
  refreshCookiesUI();
  const backendError = el("settingBackendError");
  if (backendError) backendError.hidden = true;
  openDialog(dom.settingsDialog);
  focusLater(dom.settingsDialog?.querySelector("[data-close-dialog]"));
  checkBackend();
}

function setCookiesDropdownValue(value) {
  const wrap = el("cookiesBrowserDropdown");
  const labelEl = el("cookiesBrowserLabel");
  const menu = el("cookiesBrowserMenu");
  const clean = String(value || "").trim().toLowerCase();
  if (wrap) wrap.dataset.value = clean;
  if (labelEl) {
    labelEl.textContent = clean
      ? `Desde navegador: ${clean.charAt(0).toUpperCase() + clean.slice(1)}`
      : "Desde navegador: Ninguno";
  }
  menu?.querySelectorAll("[data-dropdown-value]").forEach((opt) => {
    const selected = (opt.dataset.dropdownValue || "") === clean;
    opt.classList.toggle("is-selected", selected);
    opt.setAttribute("aria-selected", String(selected));
  });
}

function closeCookiesDropdown() {
  const btn = el("cookiesBrowserBtn");
  const menu = el("cookiesBrowserMenu");
  if (menu) menu.hidden = true;
  if (btn) btn.setAttribute("aria-expanded", "false");
}

function renderCookiesStatus(info) {
  const badge = el("settingCookiesStatus");
  const detail = el("settingCookiesDetail");
  const clearBtn = el("clearCookiesBtn");
  if (!badge) return;

  if (!info || !info.ok) {
    badge.textContent = "Sin conexión";
    badge.dataset.state = "warn";
    if (detail) detail.textContent = "Arranca el backend local para gestionar las cookies.";
    if (clearBtn) clearBtn.hidden = true;
    setCookiesDropdownValue("");
    return;
  }

  setCookiesDropdownValue(info.mode === "browser" ? (info.browser || "") : "");

  const section = el("settingsCookiesSection");
  const loginBtn = el("loginYouTubeBtn");
  const uploadBtn = el("uploadCookiesBtn");
  const isConnected = Boolean(info && info.active);
  if (section) section.classList.toggle("is-connected", isConnected);
  const hasNativeLogin = hasNativeYouTubeLogin();
  if (loginBtn) {
    loginBtn.hidden = !hasNativeLogin;
    loginBtn.classList.toggle("btn-primary", !isConnected && hasNativeLogin);
    loginBtn.classList.toggle("btn-ghost", isConnected || !hasNativeLogin);
  }
  if (uploadBtn) {
    const primaryUpload = !isConnected && !hasNativeLogin;
    uploadBtn.classList.toggle("btn-primary", primaryUpload);
    uploadBtn.classList.toggle("btn-ghost", !primaryUpload);
  }

  if (info.mode === "file") {
    badge.textContent = "Conectado · cookies.txt";
    badge.classList.add("is-on");
    if (detail) {
      const n = Number(info.cookie_count) || 0;
      const where = isAndroidRuntime() ? "en este dispositivo" : "en este PC";
      detail.textContent = n > 0
        ? `Usando cookies.txt (${n} cookies guardadas ${where}).`
        : `Usando cookies.txt guardado ${where}.`;
    }
    if (clearBtn) clearBtn.hidden = false;
  } else if (info.mode === "browser" && info.browser) {
    const label = info.browser.charAt(0).toUpperCase() + info.browser.slice(1);
    badge.textContent = `Conectado · ${label}`;
    badge.classList.add("is-on");
    if (detail) detail.textContent = `yt-dlp leerá tu sesión de YouTube directamente desde ${label}.`;
    if (clearBtn) clearBtn.hidden = false;
  } else {
    badge.textContent = "Sin cookies";
    badge.classList.remove("is-on");
    if (detail) {
      detail.textContent = isAndroidRuntime()
        ? "Modo anónimo. Si YouTube bloquea canciones en tu red, sube tu archivo cookies.txt."
        : "Modo anónimo. Si YouTube bloquea canciones, sube cookies.txt o elige Firefox.";
    }
    if (clearBtn) clearBtn.hidden = true;
  }
}

function isAndroidRuntime() {
  return Boolean(window.SonoraAndroid) || /-android$/i.test(String(state.backend?.info?.version || ""));
}

function hasNativeYouTubeLogin() {
  return (
    typeof window.SonoraAndroid?.openYouTubeLogin === "function" ||
    typeof window.pywebview?.api?.open_youtube_login === "function"
  );
}

function triggerNativeYouTubeLogin() {
  if (typeof window.SonoraAndroid?.openYouTubeLogin === "function") {
    window.SonoraAndroid.openYouTubeLogin();
    return true;
  }
  if (typeof window.pywebview?.api?.open_youtube_login === "function") {
    window.pywebview.api.open_youtube_login();
    return true;
  }
  return false;
}

async function refreshCookiesUI() {
  const section = el("settingsCookiesSection");
  const browserDrop = el("cookiesBrowserDropdown");
  const loginBtn = el("loginYouTubeBtn");
  const uploadBtn = el("uploadCookiesBtn");
  const cookiesHelp = el("settingCookiesHelp");
  const dataHelp = el("settingDataHelp");
  const isAndroid = isAndroidRuntime();
  const hasNativeLogin = hasNativeYouTubeLogin();
  if (loginBtn) loginBtn.hidden = !hasNativeLogin;
  if (isAndroid) {
    if (browserDrop) browserDrop.hidden = true;
    if (cookiesHelp) {
      cookiesHelp.textContent = hasNativeLogin
        ? "Conecta tu cuenta en 1 toque solo si tu red pide verificación. Todo se guarda privado en tu teléfono."
        : "Si YouTube bloquea canciones en tu red, sube un archivo cookies.txt para conectar tu sesión en este teléfono.";
    }
    if (dataHelp) {
      dataHelp.textContent =
        "Tu algoritmo, favoritos, listas y descargas se guardan en este dispositivo. Puedes pasarlos a otro dispositivo por código QR en tu misma Wi-Fi.";
    }
  } else {
    if (browserDrop) browserDrop.hidden = false;
    if (cookiesHelp) {
      cookiesHelp.textContent = hasNativeLogin
        ? "Conecta tu cuenta en 1 clic si YouTube pide verificación en tu red. Tus cookies se guardan privadas solo en este PC."
        : "Conecta tu cuenta solo si tu red pide verificar que no eres un bot. Tus datos se guardan únicamente en este dispositivo.";
    }
  }
  if (uploadBtn) {
    uploadBtn.classList.toggle("btn-primary", !hasNativeLogin);
    uploadBtn.classList.toggle("btn-ghost", hasNativeLogin);
  }
  try {
    const res = await fetch(`${getBackendBase()}/api/cookies/status`, { cache: "no-store" });
    if (res.status === 404) {
      if (section) section.hidden = true;
      return;
    }
    if (!res.ok) throw new Error();
    if (section) section.hidden = false;
    const data = await res.json();
    renderCookiesStatus(data);
  } catch {
    renderCookiesStatus(null);
  }
}

async function handleUploadCookiesFile(file) {
  try {
    const content = await file.text();
    const res = await fetch(`${getBackendBase()}/api/cookies/upload`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      toast(data.detail || "No se pudo guardar cookies.txt.", "error", 4000);
      return;
    }
    renderCookiesStatus(data);
    checkBackend({ force: true });
    toast(`Sesión de YouTube conectada (${data.cookie_count || 0} cookies).`, "success", 3600);
  } catch {
    toast("No se pudo conectar con el backend local.", "error", 3600);
  }
}

async function handleCookiesBrowserChange(browser) {
  try {
    const res = await fetch(`${getBackendBase()}/api/cookies/browser`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ browser }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      refreshCookiesUI();
      toast(data.detail || "No se pudo configurar el navegador.", "error", 5200);
      return;
    }
    renderCookiesStatus(data);
    checkBackend({ force: true });
    toast(
      browser ? `Cookies conectadas desde ${browser}. Ya puedes dar play.` : "Lectura de navegador desactivada.",
      "success",
      3200
    );
  } catch {
    toast("No se pudo conectar con el backend local.", "error", 3600);
  }
}

async function handleClearCookies() {
  try {
    const res = await fetch(`${getBackendBase()}/api/cookies/clear`, { method: "POST" });
    const data = await res.json().catch(() => ({}));
    renderCookiesStatus(res.ok ? data : null);
    checkBackend({ force: true });
    toast("Cookies de YouTube desconectadas.", "info", 2600);
  } catch {
    toast("No se pudo conectar con el backend local.", "error", 3200);
  }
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
  const payload = { ...exportBackupPayload(), video: exportVideoBackupSlice() };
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

function askImportDownload(count) {
  const dialog = el("importDownloadDialog");
  const textEl = el("importDownloadText");
  const confirmBtn = el("importDownloadConfirmBtn");
  const cancelBtn = el("importDownloadCancelBtn");
  if (!(dialog instanceof HTMLDialogElement) || !confirmBtn || !cancelBtn) {
    return Promise.resolve(false);
  }
  const label = count === 1 ? "1 canción" : `${count} canciones`;
  const approxMb = Math.max(4, Math.round(count * 3.8));
  if (textEl) {
    textEl.textContent = `Este respaldo incluye ${label} para escuchar sin conexión (~${approxMb} MB aprox.). ¿Quieres descargarlas ahora en este dispositivo?`;
  }
  confirmBtn.innerHTML = `${icon("download")} Descargar ${label}`;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (choice) => {
      if (settled) return;
      settled = true;
      confirmBtn.removeEventListener("click", onConfirm);
      cancelBtn.removeEventListener("click", onCancel);
      dialog.removeEventListener("close", onClose);
      closeDialog(dialog);
      resolve(choice);
    };
    const onConfirm = () => finish(true);
    const onCancel = () => finish(false);
    const onClose = () => finish(false);

    confirmBtn.addEventListener("click", onConfirm, { once: true });
    cancelBtn.addEventListener("click", onCancel, { once: true });
    dialog.addEventListener("close", onClose, { once: true });
    openDialog(dialog);
    focusLater(cancelBtn);
  });
}

export async function applyImportedBackup(raw, { replaceTaste = false } = {}) {
  const result = importBackupPayload(raw, { replaceTaste });
  if (!result.ok) {
    toast(result.error || "No se pudo importar el respaldo.", "error", 3600);
    return false;
  }
  const vCounts = raw?.video ? importVideoBackupSlice(raw.video, { replaceTaste }) : null;
  syncSettingsUI();
  const c = result.counts;
  const modeLabel = replaceTaste ? "algoritmo reemplazado" : "algoritmo combinado";
  const videoPart = vCounts
    ? ` · Video: ${vCounts.channels} suscripciones, ${vCounts.history} vistos`
    : "";
  toast(
    `Respaldo importado (${modeLabel}): ${c.favorites} favoritos, ${c.playlists} listas, ${c.tasteArtists} artistas${videoPart}`,
    "success",
    4800
  );

  const missing = result.missingOfflineTracks || [];
  if (missing.length > 0) {
    closeDialog(dom.settingsDialog);
    const wantsDownload = await askImportDownload(missing.length);
    if (wantsDownload) {
      navigateTo("library");
      toast(`Descargando ${missing.length} ${missing.length === 1 ? "canción" : "canciones"} sin conexión…`, "info", 3200);
      const summary = await downloadTracksBatch(missing, { concurrency: 1, delayMs: 1500 });
      if (summary.downloaded > 0) {
        const parts = [];
        if (summary.cancelled > 0) parts.push(`${summary.cancelled} canceladas`);
        if (summary.failed > 0) parts.push(`${summary.failed} fallaron`);
        const extraNote = parts.length ? ` (${parts.join(", ")})` : "";
        toast(
          `Listo: ${summary.downloaded} ${summary.downloaded === 1 ? "canción guardada" : "canciones guardadas"} sin conexión${extraNote}`,
          "success",
          4200
        );
      } else if (summary.failed > 0) {
        toast("No se pudieron descargar las canciones. Comprueba la conexión o el backend local.", "error", 4000);
      } else if (summary.cancelled > 0) {
        toast("Descarga cancelada.", "info", 2600);
      }
    }
  }
  return true;
}

function askImportTasteMode(incomingArtistsCount) {
  const dialog = el("importModeDialog");
  const textEl = el("importModeText");
  const mergeBtn = el("importModeMergeBtn");
  const replaceBtn = el("importModeReplaceBtn");
  if (!(dialog instanceof HTMLDialogElement) || !mergeBtn || !replaceBtn) {
    return Promise.resolve("merge");
  }
  if (textEl) {
    const countNote = incomingArtistsCount > 0 ? ` (${incomingArtistsCount} artistas)` : "";
    textEl.innerHTML =
      `Ya tienes un algoritmo guardado en este dispositivo. Elige si quieres <strong>unificar</strong> ambos algoritmos o <strong>sobrescribir</strong> el anterior con este respaldo${countNote} (tus favoritos y listas se conservan).`;
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (choice) => {
      if (settled) return;
      settled = true;
      mergeBtn.removeEventListener("click", onMerge);
      replaceBtn.removeEventListener("click", onReplace);
      dialog.removeEventListener("close", onClose);
      closeDialog(dialog);
      resolve(choice);
    };
    const onMerge = () => finish("merge");
    const onReplace = () => finish("replace");
    const onClose = () => finish("cancel");

    mergeBtn.addEventListener("click", onMerge, { once: true });
    replaceBtn.addEventListener("click", onReplace, { once: true });
    dialog.addEventListener("close", onClose, { once: true });
    openDialog(dialog);
    focusLater(mergeBtn);
  });
}

async function handleImportBackupFile(file) {
  if (!file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    let replaceTaste = false;
    const incomingArtists = Object.keys(parsed?.taste?.artists || {}).length;
    const incomingTracks = Object.keys(parsed?.taste?.tracks || {}).length;
    if ((incomingArtists > 0 || incomingTracks > 0) && hasStoredTasteProfile()) {
      const choice = await askImportTasteMode(incomingArtists);
      if (choice === "cancel") return;
      replaceTaste = choice === "replace";
    }
    await applyImportedBackup(parsed, { replaceTaste });
  } catch {
    toast("No se pudo leer el archivo JSON de respaldo.", "error", 3600);
  }
}

let qrImportMode = "merge";
let backupScanStream = null;
let backupScanTimer = null;
let activeP2PShare = null;

function stopActiveP2PShare() {
  if (activeP2PShare) {
    try { activeP2PShare.stop(); } catch { /* noop */ }
    activeP2PShare = null;
  }
}

function setQrImportMode(mode) {
  qrImportMode = mode === "replace" ? "replace" : "merge";
  document.querySelectorAll("[data-qr-import-mode]").forEach((btn) => {
    const active = btn.dataset.qrImportMode === qrImportMode;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
}

function stopBackupQrScanner() {
  if (backupScanTimer) {
    clearInterval(backupScanTimer);
    backupScanTimer = null;
  }
  if (backupScanStream) {
    try {
      backupScanStream.getTracks().forEach((t) => t.stop());
    } catch {
      /* noop */
    }
    backupScanStream = null;
  }
  const video = el("qrReceiveScannerVideo");
  if (video instanceof HTMLVideoElement) {
    video.srcObject = null;
  }
  const wrap = el("qrReceiveScannerWrap");
  if (wrap) wrap.hidden = true;
}

function toggleReceiveQrPanel() {
  const receivePanel = el("qrReceivePanel");
  const sharePanel = el("qrSharePanel");
  if (!receivePanel) return;
  const willOpen = receivePanel.hidden;
  if (willOpen) {
    stopActiveP2PShare();
    if (sharePanel) sharePanel.hidden = true;
  } else {
    stopBackupQrScanner();
  }
  receivePanel.hidden = !willOpen;
  if (willOpen) {
    const inp = el("qrReceiveInput");
    if (inp instanceof HTMLInputElement) focusLater(inp);
  }
}

async function startBackupQrScanner() {
  const wrap = el("qrReceiveScannerWrap");
  const video = el("qrReceiveScannerVideo");
  const hint = el("qrReceiveScannerHint");
  if (!wrap || !(video instanceof HTMLVideoElement)) return;

  if (backupScanStream) {
    stopBackupQrScanner();
    return;
  }

  if (typeof window.BarcodeDetector === "undefined") {
    toast("Este equipo no soporta lectura de QR por cámara; pega el enlace arriba.", "info", 3600);
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    toast("No se encontró cámara disponible. Pega el enlace de respaldo arriba.", "error", 3400);
    return;
  }

  let detector;
  try {
    detector = new window.BarcodeDetector({ formats: ["qr_code"] });
  } catch {
    toast("No se pudo iniciar el lector de QR; pega el enlace arriba.", "error", 3200);
    return;
  }

  wrap.hidden = false;
  if (hint) hint.textContent = "Abriendo cámara…";

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    backupScanStream = stream;
    video.srcObject = stream;
    await video.play().catch(() => {});
    if (hint) hint.textContent = "Apunta la cámara al código QR de respaldo…";

    let busy = false;
    backupScanTimer = setInterval(async () => {
      if (busy || !backupScanStream || video.readyState < 2) return;
      busy = true;
      try {
        const codes = await detector.detect(video);
        for (const item of codes || []) {
          const rawVal = String(item?.rawValue || "").trim();
          const p2pCode = normalizeP2PBackupCode(rawVal);
          if (p2pCode || parseBackupImportInput(rawVal)) {
            stopBackupQrScanner();
            const inp = el("qrReceiveInput");
            if (inp instanceof HTMLInputElement) inp.value = p2pCode || rawVal;
            haptic("success");
            handleReceiveBackupUrl(p2pCode || rawVal);
            break;
          }
        }
      } catch {
        /* noop */
      } finally {
        busy = false;
      }
    }, 220);
  } catch (err) {
    stopBackupQrScanner();
    const denied = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
    toast(
      denied
        ? "Permite el acceso a la cámara para escanear el código QR."
        : "No se pudo abrir la cámara. Puedes pegar el enlace arriba.",
      "error",
      3800
    );
  }
}

async function handleReceiveBackupUrl(rawInput) {
  const clean = String(rawInput || "").trim();
  if (!clean) {
    toast("Escribe el código de 6 letras o escanea el QR primero.", "info", 2800);
    return;
  }
  const btn = el("qrReceiveGoBtn");
  if (btn) btn.disabled = true;
  const p2pCode = normalizeP2PBackupCode(clean);
  toast(
    p2pCode
      ? `Conectando por P2P con el código ${p2pCode}…`
      : "Descargando respaldo desde el otro dispositivo…",
    "info",
    2400
  );
  try {
    const backup = p2pCode
      ? await receiveP2PBackup(p2pCode)
      : await fetchBackupShare(clean);
    if (backup?.type === "sonora-playlist-v1" && Array.isArray(backup.tracks)) {
      const created = createPlaylist(String(backup.name || "Lista importada").slice(0, 50));
      let added = 0;
      for (const t of backup.tracks) {
        if (t?.uid && t.title && addToPlaylist(created.id, t)) added += 1;
      }
      toast(`Lista «${created.name}» importada con ${added} ${added === 1 ? "canción" : "canciones"}.`, "success", 4200);
      const panel = el("qrReceivePanel");
      const inp = el("qrReceiveInput");
      if (inp instanceof HTMLInputElement) inp.value = "";
      if (panel) panel.hidden = true;
      closeDialog(dom.settingsDialog);
      navigateTo("playlists");
      return;
    }
    const favCount = Array.isArray(backup?.favorites) ? backup.favorites.length : 0;
    const plCount = Array.isArray(backup?.playlists) ? backup.playlists.length : 0;
    const histCount = Array.isArray(backup?.history) ? backup.history.length : 0;
    const artistCount = backup?.taste?.artists ? Object.keys(backup.taste.artists).length : 0;
    const dlCount = Array.isArray(backup?.offlineList) ? backup.offlineList.length : 0;
    const replaceTaste = qrImportMode === "replace";
    const modeDesc = replaceTaste
      ? "Tu algoritmo actual será REEMPLAZADO por este (tus favoritos y listas se conservan)."
      : "Se combinará con tu algoritmo y biblioteca actual sin borrar nada.";
    const confirmed = await sonoraConfirm({
      eyebrow: "Importar respaldo",
      title: "¿Importar este respaldo?",
      message: `${favCount} favoritos · ${plCount} listas · ${histCount} en historial · ${artistCount} artistas · ${dlCount} descargas. ${modeDesc}`,
      confirmText: "Importar",
      cancelText: "Cancelar",
    });
    if (!confirmed) {
      toast("Importación cancelada.", "info", 2200);
      return;
    }
    const ok = await applyImportedBackup(backup, { replaceTaste });
    if (ok) {
      const panel = el("qrReceivePanel");
      const inp = el("qrReceiveInput");
      if (inp instanceof HTMLInputElement) inp.value = "";
      if (panel) panel.hidden = true;
    }
  } catch (error) {
    toast(error?.message || "No se pudo importar el respaldo.", "error", 4800);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleShareQr() {
  const btn = el("shareQrBtn");
  const panel = el("qrSharePanel");
  const receivePanel = el("qrReceivePanel");
  const codeBox = el("qrShareCode");
  const urlInput = el("qrShareUrl");
  const statusEl = el("qrShareStatus");
  if (btn) btn.disabled = true;
  stopBackupQrScanner();
  stopActiveP2PShare();
  if (receivePanel) receivePanel.hidden = true;
  const payload = { ...exportBackupPayload(), video: exportVideoBackupSlice() };

  try {
    // 1. Transferencia directa P2P WebRTC (funciona en cualquier red, sin Firewall)
    try {
      const session = await startP2PBackupShare(payload, {
        onStatus: (text) => {
          if (statusEl) statusEl.textContent = text;
        },
        onSent: () => {
          haptic("success");
          toast("Respaldo enviado al otro dispositivo", "success", 3200);
        },
      });
      activeP2PShare = session;
      const svg = renderQrSvg(session.qrText);
      if (codeBox) codeBox.innerHTML = svg;
      if (urlInput instanceof HTMLInputElement) urlInput.value = session.code;
      if (statusEl) {
        statusEl.textContent = `Listo para escanear o escribir el código ${session.code} (cifrado E2E, sin Firewall).`;
      }
      if (panel) panel.hidden = false;
      toast(`Código listo: ${session.code} (sin Firewall)`, "success", 3000);
      return;
    } catch (err) {
      // Si no hay internet o falla el relay cifrado, cae al modo Wi-Fi local (LAN)
      console.warn("[Sonora transfer] Relay E2E no disponible, usando modo LAN:", err);
    }

    // 2. Respaldo LAN local
    const data = await createBackupShare(payload);
    const svg = (data.url ? renderQrSvg(data.url) : "") || data.qrSvg || "";
    if (codeBox) codeBox.innerHTML = svg;
    if (urlInput instanceof HTMLInputElement) urlInput.value = data.url || "";
    if (statusEl) statusEl.textContent = "Modo red local (misma Wi-Fi). Válido por 10 minutos.";
    if (panel) panel.hidden = false;
    toast("Código QR listo en red local (válido por 10 minutos)", "success", 2600);
  } catch (error) {
    toast(error?.message || "No se pudo generar el código QR.", "error", 3800);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function handleResetAll() {
  const dlCount = state.offline.size;
  const dlSize = dlCount > 0 ? formatBytes(totalOfflineBytes()) : "";
  const ok = await sonoraConfirm({
    eyebrow: "Zona de peligro",
    title: "¿Restablecer los datos de Sonora?",
    message: `Se borrarán favoritos, listas, historial, búsquedas recientes y ajustes. Tu algoritmo de gustos NO se borrará.${
      dlCount > 0
        ? ` Tu música descargada (${dlCount} ${dlCount === 1 ? "canción" : "canciones"} · ${dlSize}) se conservará salvo que elijas borrarla en el paso siguiente.`
        : ""
    }`,
    confirmText: "Continuar",
    cancelText: "Cancelar",
    danger: true,
  });
  if (!ok) return;
  let keepOffline = true;
  if (dlCount > 0) {
    const deleteDownloads = await sonoraConfirm({
      eyebrow: "Música descargada",
      title: `¿Borrar también ${dlCount} ${dlCount === 1 ? "canción descargada" : "canciones descargadas"}?`,
      message: `Ocupan ${dlSize} sin conexión. Pulsa «Conservar descargas» si quieres seguir escuchándolas sin internet.`,
      confirmText: "Borrar descargas",
      cancelText: "Conservar descargas",
      danger: true,
    });
    keepOffline = !deleteDownloads;
  }
  if (!keepOffline) {
    await clearAllOffline();
  }
  resetAllData({ keepTaste: true, keepOffline });
  syncSettingsUI();
  toast(
    keepOffline && dlCount > 0
      ? "Datos restablecidos. Se conservaron tu algoritmo y tu música descargada."
      : "Datos de la app borrados. Tu algoritmo se ha conservado.",
    "success",
    3600
  );
}

async function handleResetTaste() {
  const onAndroid = isAndroidRuntime();
  const ok = await sonoraConfirm({
    eyebrow: "Algoritmo",
    title: "¿Eliminar definitivamente tu algoritmo?",
    message: onAndroid
      ? "Se borrará tu perfil de gustos de este dispositivo. Esta acción no se puede deshacer."
      : "Se borrará tanto de este navegador como del respaldo guardado en este PC. Esta acción no se puede deshacer.",
    confirmText: "Eliminar algoritmo",
    cancelText: "Cancelar",
    danger: true,
  });
  if (!ok) return;
  resetTasteOnly();
  if (onAndroid) {
    markTasteResetPending(false);
    syncSettingsUI();
    toast("Algoritmo eliminado de este dispositivo.", "info", 3200);
    return;
  }
  let serverCleared = false;
  try {
    const res = await fetch(`${getBackendBase()}/api/taste/reset`, { method: "POST" });
    if (res.ok) {
      markTasteResetPending(false);
      serverCleared = true;
    }
  } catch {
    serverCleared = false;
  }
  syncSettingsUI();
  if (serverCleared) {
    toast("Algoritmo eliminado de este navegador y de este PC.", "info", 3200);
  } else {
    toast(
      "Algoritmo borrado en este navegador. La copia en el PC se eliminará al reconectar el servidor.",
      "info",
      4600
    );
  }
}

/* ------------------------------------ Letras ----------------------------------- */

const lyricsCache = new Map();
const lyricsTranslateCache = new Map();
let lyricsAbort = null;
let lyricsTranslateAbort = null;
let lyricsState = { uid: null, loading: false, error: null, data: null, activeIndex: -1 };

const LYRICS_OFFSETS_KEY = "sonora:v1:lyrics-offsets";
const LYRICS_TRANSLATE_LANG_KEY = "sonora:v1:lyrics-translate-lang";

function readLyricsTranslateLang() {
  try {
    const saved = localStorage.getItem(LYRICS_TRANSLATE_LANG_KEY);
    if (saved && LYRICS_TRANSLATION_LANGUAGES.some((l) => l.code === saved)) {
      return saved;
    }
  } catch {
    /* noop */
  }
  return "es";
}

function saveLyricsTranslateLang(code) {
  try {
    localStorage.setItem(LYRICS_TRANSLATE_LANG_KEY, code);
  } catch {
    /* noop */
  }
}

function lyricsLangInfo(code) {
  return LYRICS_TRANSLATION_LANGUAGES.find((l) => l.code === code) || LYRICS_TRANSLATION_LANGUAGES[0];
}

let lyricsTranslateState = {
  uid: null,
  active: false,
  loading: false,
  lang: readLyricsTranslateLang(),
  translations: null,
  detectedLang: "",
  sameLanguage: false,
  fromCache: false,
};

function hasTranslatableLyrics(data) {
  if (!data || data.instrumental) return false;
  return Boolean(data.syncedLines?.length || (data.plain && data.plain.trim()));
}

function extractLyricsSourceLines(data) {
  if (!data || data.instrumental) return [];
  if (data.syncedLines?.length) {
    return data.syncedLines.map((line) => String(line.text || ""));
  }
  if (data.plain) {
    return String(data.plain).replace(/\r\n/g, "\n").split("\n");
  }
  return [];
}

function renderLyricsLangMenu() {
  const menu = dom.npLyricsLangMenu;
  if (!menu) return;
  const current = lyricsTranslateState.lang;
  menu.innerHTML = LYRICS_TRANSLATION_LANGUAGES.map(
    (lang) =>
      `<button class="sonora-dropdown-option${lang.code === current ? " is-selected" : ""}" type="button" role="option" aria-selected="${lang.code === current}" data-lyrics-lang="${lang.code}">
        <span>${escapeHtml(lang.label)}</span>
        <span class="lyrics-lang-short">${escapeHtml(lang.short)}</span>
      </button>`
  ).join("");
}

function closeLyricsLangMenu() {
  if (dom.npLyricsLangMenu) dom.npLyricsLangMenu.hidden = true;
  if (dom.npLyricsLangTrigger) dom.npLyricsLangTrigger.setAttribute("aria-expanded", "false");
}

function toggleLyricsLangMenu() {
  const menu = dom.npLyricsLangMenu;
  const trigger = dom.npLyricsLangTrigger;
  if (!menu || !trigger) return;
  const willOpen = menu.hidden;
  if (willOpen) renderLyricsLangMenu();
  menu.hidden = !willOpen;
  trigger.setAttribute("aria-expanded", String(willOpen));
}

function syncLyricsTranslateUI() {
  const canTranslate =
    activeNpTab === "lyrics" &&
    !lyricsState.loading &&
    !lyricsState.error &&
    hasTranslatableLyrics(lyricsState.data);
  if (dom.npLyricsTranslateWrap) dom.npLyricsTranslateWrap.hidden = !canTranslate;
  if (!canTranslate) {
    closeLyricsLangMenu();
    return;
  }

  const lang = lyricsLangInfo(lyricsTranslateState.lang);
  if (dom.npLyricsLangLabel) dom.npLyricsLangLabel.textContent = lang.label;

  const btn = dom.npLyricsTranslateBtn;
  const textEl = dom.npLyricsTranslateText;
  if (btn) {
    const isActive = Boolean(lyricsTranslateState.active && lyricsTranslateState.translations?.length);
    btn.classList.toggle("is-active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
    btn.disabled = lyricsTranslateState.loading;
    const iconSlot = btn.querySelector("[data-icon='translate'], .lyrics-translate-icon");
    if (lyricsTranslateState.loading) {
      if (iconSlot) iconSlot.innerHTML = `<span class="spinner" aria-hidden="true"></span>`;
      if (textEl) textEl.textContent = "Traduciendo…";
    } else {
      if (iconSlot) iconSlot.innerHTML = icon("translate");
      if (textEl) textEl.textContent = isActive ? "Bilingüe" : "Traducir";
    }
  }

  if (dom.npLyricsTranslateNote) {
    const isActive = Boolean(lyricsTranslateState.active && lyricsTranslateState.translations?.length);
    if (isActive) {
      const isAi = lyricsTranslateState.provider === "workers-ai";
      dom.npLyricsTranslateNote.textContent = lyricsTranslateState.fromCache
        ? `Guardada · ${lang.short}`
        : isAi
          ? `IA · ${lang.short}`
          : `Traducida · ${lang.short}`;
      dom.npLyricsTranslateNote.hidden = false;
    } else {
      dom.npLyricsTranslateNote.hidden = true;
    }
  }
}

async function requestLyricsTranslation(targetLang) {
  const data = lyricsState.data;
  const uid = lyricsState.uid;
  if (!uid || !hasTranslatableLyrics(data)) return;

  const lines = extractLyricsSourceLines(data);
  if (!lines.length) return;

  const lang = lyricsLangInfo(targetLang || lyricsTranslateState.lang).code;
  lyricsTranslateAbort?.abort();
  lyricsTranslateAbort = null;

  const memKey = `${uid}::${lang}`;
  const memHit = lyricsTranslateCache.get(memKey);
  if (memHit && Array.isArray(memHit.translations) && memHit.translations.length === lines.length) {
    if (memHit.sameLanguage) {
      lyricsTranslateState = {
        ...lyricsTranslateState,
        uid,
        lang,
        active: false,
        loading: false,
        translations: null,
        sameLanguage: true,
      };
      syncLyricsTranslateUI();
      toast(`Esta letra ya está en ${lyricsLangInfo(lang).label}. Elige otro idioma si quieres traducirla.`, "info", 2800);
      return;
    }
    lyricsTranslateState = {
      uid,
      active: true,
      loading: false,
      lang,
      translations: memHit.translations,
      detectedLang: memHit.detectedLang || "",
      sameLanguage: false,
      fromCache: Boolean(memHit.fromCache),
      provider: memHit.provider || "",
    };
    renderLyrics({ preserveScroll: true });
    updateLyricsActive(state.player.currentTime || 0);
    return;
  }

  const controller = new AbortController();
  lyricsTranslateAbort = controller;
  lyricsTranslateState = {
    ...lyricsTranslateState,
    uid,
    lang,
    loading: true,
  };
  syncLyricsTranslateUI();

  try {
    const track = currentTrack()?.uid === uid ? currentTrack() : { uid };
    const res = await translateLyrics(track, lines, lang, { signal: controller.signal });
    if (controller.signal.aborted || lyricsState.uid !== uid) return;

    lyricsTranslateCache.set(memKey, res);
    if (res.sameLanguage) {
      lyricsTranslateState = {
        uid,
        active: false,
        loading: false,
        lang,
        translations: null,
        detectedLang: res.detectedLang || "",
        sameLanguage: true,
        fromCache: Boolean(res.fromCache),
      };
      renderLyrics({ preserveScroll: true });
      toast(`Esta letra ya está en ${lyricsLangInfo(lang).label}. Elige otro idioma si quieres traducirla.`, "info", 2800);
      return;
    }

    lyricsTranslateState = {
      uid,
      active: true,
      loading: false,
      lang,
      translations: res.translations,
      detectedLang: res.detectedLang || "",
      sameLanguage: false,
      fromCache: Boolean(res.fromCache),
      provider: res.provider || "",
    };
    renderLyrics({ preserveScroll: true });
    updateLyricsActive(state.player.currentTime || 0);
  } catch (err) {
    if (err?.name === "AbortError" || controller.signal.aborted) return;
    lyricsTranslateState = {
      ...lyricsTranslateState,
      loading: false,
      active: false,
    };
    syncLyricsTranslateUI();
    toast("No se pudo traducir la letra. Revisa tu conexión a internet.", "error", 2800);
  } finally {
    if (lyricsTranslateAbort === controller) lyricsTranslateAbort = null;
  }
}

function toggleLyricsTranslation() {
  if (lyricsTranslateState.loading) return;
  if (lyricsTranslateState.active) {
    lyricsTranslateState = {
      ...lyricsTranslateState,
      active: false,
    };
    renderLyrics({ preserveScroll: true });
    updateLyricsActive(state.player.currentTime || 0);
    return;
  }
  requestLyricsTranslation(lyricsTranslateState.lang);
}

function selectLyricsTranslateLang(code) {
  const valid = lyricsLangInfo(code).code;
  saveLyricsTranslateLang(valid);
  lyricsTranslateState = {
    ...lyricsTranslateState,
    lang: valid,
  };
  renderLyricsLangMenu();
  syncLyricsTranslateUI();
  if (hasTranslatableLyrics(lyricsState.data)) {
    requestLyricsTranslation(valid);
  }
}

function readLyricsOffsets() {
  try {
    const raw = localStorage.getItem(LYRICS_OFFSETS_KEY);
    const parsed = raw ? JSON.parse(raw) : {};
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

function getLyricsOffset(uid) {
  if (!uid) return 0;
  const map = readLyricsOffsets();
  const v = Number(map[uid]);
  return Number.isFinite(v) ? Math.max(-30, Math.min(30, v)) : 0;
}

function setLyricsOffset(uid, value) {
  if (!uid) return;
  const map = readLyricsOffsets();
  const rounded = Math.round(Math.max(-30, Math.min(30, Number(value) || 0)) * 10) / 10;
  if (rounded === 0) delete map[uid];
  else map[uid] = rounded;
  const keys = Object.keys(map);
  if (keys.length > 120) {
    for (const k of keys.slice(0, keys.length - 120)) delete map[k];
  }
  try {
    localStorage.setItem(LYRICS_OFFSETS_KEY, JSON.stringify(map));
  } catch {
    /* noop */
  }
}

function syncLyricsOffsetUI() {
  const show = activeNpTab === "lyrics" && Boolean(lyricsState.data?.syncedLines?.length);
  if (dom.npLyricsSyncCtrl) dom.npLyricsSyncCtrl.hidden = !show;
  if (dom.npLyricsOffsetVal) {
    const offset = getLyricsOffset(lyricsState.uid);
    dom.npLyricsOffsetVal.textContent = `${offset > 0 ? "+" : ""}${offset.toFixed(1)}s`;
    dom.npLyricsOffsetVal.classList.toggle("is-adjusted", offset !== 0);
  }
}

function lyricsBadge(show) {
  if (dom.npLyricsBadge) dom.npLyricsBadge.hidden = !show || activeNpTab !== "lyrics";
  syncLyricsOffsetUI();
  syncLyricsTranslateUI();
}

function renderLyrics({ preserveScroll = false } = {}) {
  const container = dom.npLyrics;
  if (!container) return;
  const prevScroll = preserveScroll ? container.scrollTop : 0;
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

  const hasTranslation =
    lyricsTranslateState.active &&
    lyricsTranslateState.uid === state_.uid &&
    Array.isArray(lyricsTranslateState.translations);
  const trLines = hasTranslation ? lyricsTranslateState.translations : null;

  if (data.syncedLines?.length) {
    lyricsBadge(true);
    container.innerHTML = `<div class="lyrics-synced" role="list">${data.syncedLines
      .map((line, index) => {
        const orig = String(line.text || "");
        const tr = trLines && index < trLines.length ? String(trLines[index] || "").trim() : "";
        const showTr = tr && tr.toLowerCase() !== orig.trim().toLowerCase();
        const inner = showTr
          ? `<span class="lyric-orig">${escapeHtml(orig)}</span><span class="lyric-tr">${escapeHtml(tr)}</span>`
          : `<span class="lyric-orig">${escapeHtml(orig)}</span>`;
        return `<button class="lyric-line" type="button" role="listitem" data-lyric-line="${index}" data-lyric-time="${line.time.toFixed(2)}">${inner}</button>`;
      })
      .join("")}</div>`;
    container.scrollTop = preserveScroll ? prevScroll : 0;
    return;
  }

  if (data.plain) {
    if (trLines) {
      const origLines = String(data.plain).replace(/\r\n/g, "\n").split("\n");
      container.innerHTML = `<div class="lyrics-plain lyrics-plain--bilingual">${origLines
        .map((orig, index) => {
          const cleanOrig = orig.trim();
          if (!cleanOrig) return `<div class="lyric-plain-gap" aria-hidden="true"></div>`;
          const tr = index < trLines.length ? String(trLines[index] || "").trim() : "";
          const showTr = tr && tr.toLowerCase() !== cleanOrig.toLowerCase();
          return `<div class="lyric-plain-row"><span class="lyric-plain-orig">${escapeHtml(cleanOrig)}</span>${
            showTr ? `<span class="lyric-plain-tr">${escapeHtml(tr)}</span>` : ""
          }</div>`;
        })
        .join("")}</div>`;
    } else {
      container.innerHTML = `<div class="lyrics-plain">${escapeHtml(data.plain)}</div>`;
    }
    container.scrollTop = preserveScroll ? prevScroll : 0;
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
    lyricsTranslateAbort?.abort();
    lyricsTranslateAbort = null;
    lyricsTranslateState = {
      ...lyricsTranslateState,
      uid: null,
      active: false,
      loading: false,
      translations: null,
      sameLanguage: false,
    };
    lyricsState = { uid: null, loading: false, error: null, data: null, activeIndex: -1 };
    renderLyrics();
    return;
  }
  const uid = track.uid;

  if (lyricsTranslateState.uid !== uid) {
    lyricsTranslateAbort?.abort();
    lyricsTranslateAbort = null;
    lyricsTranslateState = {
      ...lyricsTranslateState,
      uid,
      active: false,
      loading: false,
      translations: null,
      sameLanguage: false,
    };
  }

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
    const cur = currentTrack();
    const effectiveDuration =
      Number(track.duration) > 0
        ? Number(track.duration)
        : cur?.uid === uid && Number(state.player.duration) > 0
          ? Number(state.player.duration)
          : 0;
    const reqTrack = effectiveDuration > 0 && effectiveDuration !== track.duration
      ? { ...track, duration: effectiveDuration }
      : track;
    const data = await fetchLyrics(reqTrack, { signal: controller.signal, bypassCache: force });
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

  const t = (Number(time) || 0) + getLyricsOffset(lyricsState.uid);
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
    npLyricsSyncCtrl: el("npLyricsSyncCtrl"),
    npLyricsOffsetVal: el("npLyricsOffsetVal"),
    npLyricsTranslateWrap: el("npLyricsTranslateWrap"),
    npLyricsTranslateBtn: el("npLyricsTranslateBtn"),
    npLyricsTranslateText: el("npLyricsTranslateText"),
    npLyricsLangDropdown: el("npLyricsLangDropdown"),
    npLyricsLangTrigger: el("npLyricsLangTrigger"),
    npLyricsLangLabel: el("npLyricsLangLabel"),
    npLyricsLangMenu: el("npLyricsLangMenu"),
    npLyricsTranslateNote: el("npLyricsTranslateNote"),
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
    playerBar: el("playerBar"),
    npBackdrop: el("npBackdrop"),
    npSleepBtn: el("npSleepBtn"),
    npSleepBadge: el("npSleepBadge"),
    trackMenuDialog: el("trackMenuDialog"),
    trackMenuArt: el("trackMenuArt"),
    trackMenuTitle: el("trackMenuTitle"),
    trackMenuArtist: el("trackMenuArtist"),
    trackMenuActions: el("trackMenuActions"),
    sleepTimerDialog: el("sleepTimerDialog"),
    sleepTimerStatus: el("sleepTimerStatus"),
    sleepTimerOffBtn: el("sleepTimerOffBtn"),
  });

  // Unifica la versión mostrada en toda la interfaz (PWA y APK)
  document.querySelectorAll("[data-app-version]").forEach((node) => {
    node.textContent = `v${APP_VERSION}`;
  });

  buildSettingsControls();
  bindDialogs();
  bindPlayerControls();
  bindQueueReorder();
  bindTouchGestures();
  syncSleepTimerUI();
  syncRadioTunerUI();

  const importInput = el("importBackupInput");
  if (importInput) {
    importInput.addEventListener("change", () => {
      const file = importInput.files?.[0];
      importInput.value = "";
      if (file) handleImportBackupFile(file);
    });
  }
  const cookiesInput = el("uploadCookiesInput");
  if (cookiesInput) {
    cookiesInput.addEventListener("change", () => {
      const file = cookiesInput.files?.[0];
      cookiesInput.value = "";
      if (file) handleUploadCookiesFile(file);
    });
  }
  const cookiesBtn = el("cookiesBrowserBtn");
  const cookiesMenu = el("cookiesBrowserMenu");
  const cookiesWrap = el("cookiesBrowserDropdown");
  if (cookiesBtn && cookiesMenu) {
    cookiesBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = cookiesMenu.hidden;
      cookiesMenu.hidden = !willOpen;
      cookiesBtn.setAttribute("aria-expanded", String(willOpen));
    });
    cookiesMenu.addEventListener("click", (e) => {
      const opt = e.target instanceof Element ? e.target.closest("[data-dropdown-value]") : null;
      if (!opt) return;
      const val = opt.dataset.dropdownValue || "";
      setCookiesDropdownValue(val);
      closeCookiesDropdown();
      handleCookiesBrowserChange(val);
    });
    document.addEventListener("click", (e) => {
      if (!cookiesMenu.hidden && cookiesWrap && !(e.target instanceof Node && cookiesWrap.contains(e.target))) {
        closeCookiesDropdown();
      }
    });
    document.addEventListener(
      "keydown",
      (e) => {
        if (e.key === "Escape" && !cookiesMenu.hidden) {
          e.preventDefault();
          e.stopPropagation();
          closeCookiesDropdown();
          cookiesBtn.focus();
        }
      },
      true
    );
    dom.settingsDialog?.addEventListener("cancel", (e) => {
      if (!cookiesMenu.hidden) {
        e.preventDefault();
        closeCookiesDropdown();
        cookiesBtn.focus();
      }
    });
  }
  const smartToggle = el("settingSmartDownloads");
  if (smartToggle instanceof HTMLInputElement) {
    smartToggle.addEventListener("change", () => {
      state.settings.smartDownloads = smartToggle.checked;
      saveSettings();
      syncSmartDownloadsUI();
      if (smartToggle.checked) {
        toast("Descargas inteligentes activadas (solo Wi-Fi).", "success", 2800);
        runSmartDownloads({ force: false, maxPerRun: 4 }).catch(() => {});
      } else {
        toast("Descargas inteligentes desactivadas.", "info", 2200);
      }
    });
  }
  const smartLimitBtn = el("smartDownloadsLimitBtn");
  const smartLimitMenu = el("smartDownloadsLimitMenu");
  const smartLimitWrap = el("smartDownloadsLimitDropdown");
  if (smartLimitBtn && smartLimitMenu) {
    smartLimitBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      const willOpen = smartLimitMenu.hidden;
      smartLimitMenu.hidden = !willOpen;
      smartLimitBtn.setAttribute("aria-expanded", String(willOpen));
    });
    smartLimitMenu.addEventListener("click", (e) => {
      const opt = e.target instanceof Element ? e.target.closest("[data-dropdown-value]") : null;
      if (!opt) return;
      const val = Number(opt.dataset.dropdownValue) || 20;
      state.settings.smartDownloadsLimit = [10, 20, 35, 50].includes(val) ? val : 20;
      saveSettings();
      syncSmartDownloadsUI();
      closeSmartDownloadsDropdown();
    });
    document.addEventListener("click", (e) => {
      if (!smartLimitMenu.hidden && smartLimitWrap && !(e.target instanceof Node && smartLimitWrap.contains(e.target))) {
        closeSmartDownloadsDropdown();
      }
    });
  }
  const runSmartBtn = el("runSmartDownloadsBtn");
  if (runSmartBtn) {
    runSmartBtn.addEventListener("click", async () => {
      runSmartBtn.disabled = true;
      toast("Revisando tus canciones más repetidas para descargar…", "info", 2400);
      try {
        const res = await runSmartDownloads({ force: true, maxPerRun: 20 });
        if (res.reason === "offline") {
          toast("Sin internet: conéctate para sincronizar tus descargas.", "error", 3200);
        } else if (res.reason === "busy") {
          toast("Ya hay una sincronización inteligente en curso.", "info", 2400);
        } else if (res.reason === "up-to-date") {
          toast(
            res.totalTargets
              ? `Tus ${res.totalTargets} canciones más repetidas ya están descargadas.`
              : "Escucha o marca favoritos para activar las descargas inteligentes.",
            "info",
            3400
          );
        } else if (res.downloaded > 0) {
          toast(`Listo: ${res.downloaded} ${res.downloaded === 1 ? "canción guardada" : "canciones guardadas"} automáticamente.`, "success", 4000);
        } else {
          toast("No se descargaron nuevas canciones en este momento.", "info", 2800);
        }
      } finally {
        runSmartBtn.disabled = false;
      }
    });
  }
  if (dom.settingsDialog) {
    // Escuchar eventos del chat (escribiendo, cerrar bandeja al enfocar, scroll y burbuja)
    bindChatEnhancements();
  }
  dom.settingsDialog?.addEventListener("close", () => {
    closeCookiesDropdown();
    closeSmartDownloadsDropdown();
    stopBackupQrScanner();
    stopActiveP2PShare();
    const panel = el("qrSharePanel");
    if (panel) panel.hidden = true;
    const receivePanel = el("qrReceivePanel");
    if (receivePanel) receivePanel.hidden = true;
  });

  const qrReceiveInput = el("qrReceiveInput");
  if (qrReceiveInput instanceof HTMLInputElement) {
    qrReceiveInput.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        handleReceiveBackupUrl(qrReceiveInput.value);
      }
    });
  }
  el("copyPlaybackLogBtn")?.addEventListener("click", async () => {
    const report = getPlaybackDiagnosticsReport();
    syncPlaybackLogUI();
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(report.text);
        toast(`Reporte copiado (${report.count} eventos). Pégalo para revisarlo.`, "ok", 3200);
        return;
      }
    } catch {
      /* respaldo por textarea/descarga */
    }
    try {
      const ta = document.createElement("textarea");
      ta.value = report.text;
      ta.setAttribute("readonly", "");
      ta.style.position = "fixed";
      ta.style.opacity = "0";
      document.body.appendChild(ta);
      ta.select();
      const copied = document.execCommand("copy");
      ta.remove();
      if (copied) {
        toast(`Reporte copiado (${report.count} eventos). Pégalo para revisarlo.`, "ok", 3200);
        return;
      }
    } catch {
      /* respaldo descarga */
    }
    downloadPlaybackLogFile(report.text);
    toast("Reporte descargado como archivo .txt.", "info", 3200);
  });

  el("downloadPlaybackLogBtn")?.addEventListener("click", () => {
    const report = getPlaybackDiagnosticsReport();
    syncPlaybackLogUI();
    downloadPlaybackLogFile(report.text);
    toast(`Reporte descargado (${report.count} eventos).`, "ok", 2800);
  });

  el("clearPlaybackLogBtn")?.addEventListener("click", () => {
    clearPlaybackDiagnostics();
    syncPlaybackLogUI();
    toast("Caja Negra limpia.", "info", 2200);
  });

  el("openBatterySettingsBtn")?.addEventListener("click", () => {
    if (typeof window !== "undefined" && typeof window.SonoraAndroid?.openBatteryOptimizationSettings === "function") {
      window.SonoraAndroid.openBatteryOptimizationSettings();
    }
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

  on("sleeptimer", (st) => {
    syncSleepTimerUI(st);
  });

  on("settingschange", () => {
    syncSettingsUI();
  });

  on("backendchange", () => {
    syncBackendUI();
    if (dom.queueDialog?.open) renderQueue();
  });

  on("networkchange", () => {
    if (dom.queueDialog?.open) renderQueue();
    if (dom.nowPlaying?.open && activeNpTab === "upnext") renderUpNextPanel();
  });

  on("trackmeta", () => {
    if (dom.queueDialog?.open) renderQueue();
    if (dom.nowPlaying?.open && activeNpTab === "upnext") renderUpNextPanel();
  });

  on("syncchange", (st) => {
    renderSyncUI(st);
  });

  on("sync:chat-message", ({ message, isSelf, silent } = {}) => {
    handleIncomingChatAlert(message, { isSelf, silent });
  });

  on("sync:open-prefill", ({ code } = {}) => {
    openSyncDialog({ prefillCode: code });
  });

  el("syncDialog")?.addEventListener("close", () => {
    stopQrScanner();
    closeChatTray();
  });

  el("syncDialog")?.addEventListener("paste", (ev) => {
    if (activeSyncTab !== "chat" || getSyncStatus().status !== "open") return;
    const items = ev.clipboardData?.items;
    if (!items) return;
    const files = [];
    for (const item of items) {
      if (item.kind === "file" && /^image\//i.test(item.type)) {
        const f = item.getAsFile();
        if (f) files.push(f);
      }
    }
    if (files.length) {
      ev.preventDefault();
      handleStickerImport(files, { sendFirst: true });
    }
  });

  if (typeof window !== "undefined") {
    window.addEventListener("pywebviewready", () => {
      refreshCookiesUI();
    });
    window.addEventListener("sonora:cookies-changed", (ev) => {
      const detail = ev?.detail || {};
      refreshCookiesUI();
      checkBackend({ force: true });
      if (detail.ok) {
        toast(detail.message || "Sesión de YouTube conectada. Ya puedes dar Play.", "success", 3800);
      } else if (detail.message) {
        toast(detail.message, "info", 3400);
      }
    });
  }

  on("sonora:open-cookies-settings", () => {
    openSettingsDialog({ tab: "youtube" });
  });

  if (typeof navigator !== "undefined" && navigator.serviceWorker) {
    navigator.serviceWorker.addEventListener("message", (ev) => {
      if (ev.data?.type === "OPEN_SONORA_CHAT") {
        openSyncDialog({ tab: "chat" });
      }
    });
  }

  dom.nowPlaying?.addEventListener("close", () => {
    syncLyricsKeepScreenOn();
  });

  renderSyncUI(getSyncStatus());
}

let qrScanStream = null;
let qrScanTimer = null;

function stopQrScanner() {
  if (qrScanTimer) {
    clearInterval(qrScanTimer);
    qrScanTimer = null;
  }
  if (qrScanStream) {
    try {
      qrScanStream.getTracks().forEach((t) => t.stop());
    } catch {
      /* noop */
    }
    qrScanStream = null;
  }
  const video = el("syncScannerVideo");
  if (video instanceof HTMLVideoElement) {
    video.srcObject = null;
  }
  const wrap = el("syncScannerWrap");
  if (wrap) wrap.hidden = true;
}

async function startQrScanner() {
  const wrap = el("syncScannerWrap");
  const video = el("syncScannerVideo");
  const hint = el("syncScannerHint");
  if (!wrap || !(video instanceof HTMLVideoElement)) return;

  if (qrScanStream) {
    stopQrScanner();
    return;
  }

  if (typeof window.BarcodeDetector === "undefined") {
    toast("Este equipo no soporta lectura de QR por cámara; escribe las 6 letras del código.", "info", 3600);
    return;
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    toast("No se encontró cámara disponible en este dispositivo.", "error", 3200);
    return;
  }

  let detector;
  try {
    detector = new window.BarcodeDetector({ formats: ["qr_code"] });
  } catch {
    toast("No se pudo iniciar el lector de QR en este navegador.", "error", 3200);
    return;
  }

  wrap.hidden = false;
  if (hint) hint.textContent = "Abriendo cámara…";

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" } },
      audio: false,
    });
    qrScanStream = stream;
    video.srcObject = stream;
    await video.play().catch(() => {});
    if (hint) hint.textContent = "Apunta la cámara al código QR de la sala…";

    let busy = false;
    qrScanTimer = setInterval(async () => {
      if (busy || !qrScanStream || video.readyState < 2) return;
      busy = true;
      try {
        const codes = await detector.detect(video);
        for (const item of codes || []) {
          const code = normalizeRoomCode(item?.rawValue || "");
          if (code.length === 6) {
            stopQrScanner();
            const input = el("syncJoinInput");
            if (input instanceof HTMLInputElement) {
              input.value = formatRoomCode(code);
            }
            haptic("success");
            toast(`Código detectado: ${formatRoomCode(code)}`, "success", 2000);
            if (ensureSyncNameReady()) {
              joinRoom(code);
            }
            break;
          }
        }
      } catch {
        /* noop */
      } finally {
        busy = false;
      }
    }, 220);
  } catch (err) {
    stopQrScanner();
    const denied = err?.name === "NotAllowedError" || err?.name === "PermissionDeniedError";
    toast(
      denied
        ? "Permite el acceso a la cámara para escanear el código QR."
        : "No se pudo abrir la cámara. Puedes escribir las 6 letras del código.",
      "error",
      3800
    );
  }
}

let activeSyncTab = "room";
let activeChatTrayTab = "emoji";
let chatStaticHydrated = false;
let customStickersCache = [];
let chatFabPreviewTimer = null;
let chatEnhancementsBound = false;
let chatScrollUnread = 0;
let chatOpenedAtMs = 0;
let reactOpenedAtMs = 0;

function closeAllReactionPickers() {
  document.querySelectorAll(".sc-msg.is-react-open, .sc-msg.is-holding").forEach((n) => {
    n.classList.remove("is-react-open", "is-react-below", "is-holding");
  });
  document.querySelectorAll(".sc-react-opt.is-hovered").forEach((n) => n.classList.remove("is-hovered"));
}

function openReactionPickerForMessage(msgEl) {
  if (!msgEl) return;
  closeAllReactionPickers();
  const list = el("syncChatMessages");
  let openBelow = false;
  if (list) {
    const listRect = list.getBoundingClientRect();
    const msgRect = msgEl.getBoundingClientRect();
    if (msgRect.top - listRect.top < 54) {
      openBelow = true;
    }
  }
  msgEl.classList.toggle("is-react-below", openBelow);
  msgEl.classList.add("is-react-open");
  reactOpenedAtMs = Date.now();
  haptic("tick");
}

function isTouchOrAndroid() {
  return Boolean(
    document.documentElement.dataset.androidApp === "1" ||
      (typeof window !== "undefined" && window.SonoraAndroid) ||
      (typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)")?.matches)
  );
}

export function openSyncDialog({ prefillCode = "", tab = "", dock = false } = {}) {
  const dialog = el("syncDialog");
  const st = getSyncStatus();
  if (tab === "chat" && st.status === "open") {
    activeSyncTab = "chat";
  } else if (tab === "room") {
    activeSyncTab = "room";
  }
  renderSyncUI(st);
  if (prefillCode) {
    const input = el("syncJoinInput");
    if (input instanceof HTMLInputElement) {
      input.value = formatRoomCode(prefillCode);
    }
  }
  if (dialog) {
    const useDock = Boolean(dock && window.innerWidth > 768 && st.status === "open");
    dialog.classList.toggle("is-floating-dock", useDock);
    if (useDock) {
      if (dialog.open) {
        try {
          dialog.close();
        } catch {
          /* noop */
        }
      }
      try {
        dialog.show();
      } catch {
        openDialog(dialog);
      }
    } else {
      openDialog(dialog);
    }
  }
  syncChatFabState(st);
  if (activeSyncTab === "chat" && st.status === "open") {
    chatOpenedAtMs = Date.now();
    markChatRead();
    clearSystemChatNotifications();
    scrollChatToBottom(true);
  }
}

function ensureSyncNameReady() {
  const input = el("syncDeviceNameInput");
  const raw = input instanceof HTMLInputElement ? input.value : getSyncStatus().deviceName;
  const check = validateDeviceName(raw);
  if (!check.valid) {
    if (input instanceof HTMLInputElement) {
      input.classList.add("is-invalid");
      input.focus();
    }
    const errEl = el("syncErrorText");
    if (errEl) {
      errEl.textContent = check.reason;
      errEl.hidden = false;
    }
    toast(check.reason, "error", 2600);
    return false;
  }
  if (input instanceof HTMLInputElement) {
    input.classList.remove("is-invalid");
    input.value = check.name;
  }
  setDeviceName(check.name);
  return true;
}

function setActiveSyncTab(tab) {
  activeSyncTab = tab === "chat" ? "chat" : "room";
  const roomTab = el("syncTabRoom");
  const chatTab = el("syncTabChat");
  const btnRoom = el("syncTabBtnRoom");
  const btnChat = el("syncTabBtnChat");
  const dialog = el("syncDialog");
  const isChat = activeSyncTab === "chat";
  if (dialog) dialog.classList.toggle("is-chat-view", isChat && getSyncStatus().status === "open");
  if (roomTab) roomTab.hidden = isChat;
  if (chatTab) chatTab.hidden = !isChat;
  if (btnRoom) {
    btnRoom.classList.toggle("is-active", !isChat);
    btnRoom.setAttribute("aria-selected", String(!isChat));
  }
  if (btnChat) {
    btnChat.classList.toggle("is-active", isChat);
    btnChat.setAttribute("aria-selected", String(isChat));
  }
  if (isChat) {
    hydrateChatStaticUI();
    markChatRead();
    clearSystemChatNotifications();
    scrollChatToBottom();
  } else {
    closeChatTray();
  }
}

function hydrateChatStaticUI() {
  if (chatStaticHydrated) return;
  chatStaticHydrated = true;

  const chipsWrap = el("syncChatChips");
  if (chipsWrap) {
    chipsWrap.innerHTML = QUICK_CHIPS.map(
      (c) => `<button class="sc-chip" type="button" data-chat-chip="${escapeHtml(c)}">${escapeHtml(c)}</button>`
    ).join("");
  }

  const emojiGrid = el("syncEmojiGrid");
  if (emojiGrid) {
    emojiGrid.innerHTML = QUICK_EMOJIS.map(
      (em) => `<button class="sc-emoji-btn" type="button" data-chat-emoji="${em}" aria-label="Enviar emoji ${em}">${renderEmojiHtml(em, { size: 26 })}</button>`
    ).join("");
  }

  const builtinGrid = el("syncBuiltinStickerGrid");
  if (builtinGrid) {
    builtinGrid.innerHTML = BUILTIN_STICKERS.map(
      (s) => `<button class="sc-sticker-pick" type="button" data-chat-sticker="${s.id}" title="${escapeHtml(s.label)}">${renderBuiltinStickerHtml(s.id)}</button>`
    ).join("");
  }

  const hintEl = el("syncStickerHint");
  if (hintEl) {
    hintEl.innerHTML = isTouchOrAndroid()
      ? "Elige tus stickers <code>.webp</code> de WhatsApp o imágenes de tu galería."
      : "Importa tus <code>.webp</code> de WhatsApp o pega con <code>Ctrl+V</code>.";
  }

  refreshCustomStickersUI();
  renderChatToolbarState();
}

async function refreshCustomStickersUI() {
  customStickersCache = await listCustomStickers();
  const grid = el("syncCustomStickerGrid");
  if (!grid) return;
  if (!customStickersCache.length) {
    const mobileCopy =
      "Aún no has importado stickers. Toca <strong>Importar</strong> y elige archivos <code>.webp</code> o imágenes de tu galería.";
    const pcCopy =
      "Aún no has importado stickers. Toca <strong>Importar</strong> y elige archivos <code>.webp</code> de WhatsApp o pega uno con <code>Ctrl+V</code>.";
    grid.innerHTML = `<p class="sc-empty" style="grid-column:1/-1;padding:10px 4px">${isTouchOrAndroid() ? mobileCopy : pcCopy}</p>`;
    return;
  }
  grid.innerHTML = customStickersCache
    .map(
      (st) => `<div class="sc-custom-card">
        <button class="sc-sticker-pick" type="button" data-chat-sticker="${escapeHtml(st.dataUrl)}" title="Enviar sticker">
          <img src="${escapeHtml(st.dataUrl)}" alt="${escapeHtml(st.name || "Sticker")}" loading="lazy">
        </button>
        <button class="sc-custom-del" type="button" data-del-sticker="${escapeHtml(st.id)}" aria-label="Quitar sticker" title="Quitar">&times;</button>
      </div>`
    )
    .join("");
}

async function handleStickerImport(files, { sendFirst = false } = {}) {
  const total = files?.length || 0;
  if (!total) {
    toast("No se recibieron archivos. En Android, elige lotes de hasta 40–50 stickers a la vez.", "info", 3600);
    return;
  }
  toast(total > 20 ? `Importando ${Math.min(total, 200)} stickers…` : "Procesando stickers…", "info", 2200);
  const res = await importStickerFiles(files);
  await refreshCustomStickersUI();
  if (res.imported.length) {
    if (sendFirst) {
      sendChatMessage({ sticker: res.imported[0].dataUrl });
      closeChatTray();
      toast("Sticker pegado, enviado y guardado en Mis stickers", "success", 2400);
    } else {
      const count = res.imported.length;
      const suffix = res.limitReached ? " (límite máximo de 200 alcanzado)" : "";
      toast(
        (count === 1 ? "1 sticker guardado en Mis stickers" : `${count} stickers guardados en Mis stickers`) + suffix,
        "success",
        3000
      );
    }
  } else if (res.limitReached) {
    toast("Llegaste al límite de 200 stickers guardados. Quita alguno para añadir más.", "info", 3200);
  } else if (res.errors) {
    toast("No se pudo importar la imagen. Usa archivos WebP, PNG, JPG o GIF.", "error", 3000);
  } else {
    toast("No se detectaron imágenes compatibles (.webp, .png, .jpg o .gif).", "info", 3000);
  }
}

function toggleChatTray(tab) {
  const tray = el("syncChatTray");
  if (!tray) return;
  hydrateChatStaticUI();
  if (!tray.hidden && activeChatTrayTab === tab) {
    closeChatTray();
    return;
  }
  // En móvil, oculta el teclado nativo para que la bandeja ocupe su lugar limpiamente.
  if (isTouchOrAndroid()) {
    const input = el("syncChatInput");
    if (input instanceof HTMLInputElement) input.blur();
  }
  tray.hidden = false;
  el("syncTabChat")?.classList.add("is-tray-open");
  setChatTrayTab(tab);
  scrollChatToBottom(false);
}

function closeChatTray() {
  const tray = el("syncChatTray");
  if (tray) tray.hidden = true;
  el("syncTabChat")?.classList.remove("is-tray-open");
  el("syncChatEmojiBtn")?.classList.remove("is-active");
  el("syncChatStickerBtn")?.classList.remove("is-active");
}

function setChatTrayTab(tab) {
  activeChatTrayTab = tab === "builtin" || tab === "custom" ? tab : "emoji";
  const emojiGrid = el("syncEmojiGrid");
  const builtinGrid = el("syncBuiltinStickerGrid");
  const customPanel = el("syncCustomStickerPanel");
  if (emojiGrid) emojiGrid.hidden = activeChatTrayTab !== "emoji";
  if (builtinGrid) builtinGrid.hidden = activeChatTrayTab !== "builtin";
  if (customPanel) customPanel.hidden = activeChatTrayTab !== "custom";
  document.querySelectorAll("[data-chat-tray-tab]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.chatTrayTab === activeChatTrayTab);
  });
  el("syncChatEmojiBtn")?.classList.toggle("is-active", activeChatTrayTab === "emoji");
  el("syncChatStickerBtn")?.classList.toggle("is-active", activeChatTrayTab !== "emoji");
  if (activeChatTrayTab === "custom") refreshCustomStickersUI();
}

function insertChatEmoji(emoji) {
  const input = el("syncChatInput");
  if (!(input instanceof HTMLInputElement) || !emoji) return;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? input.value.length;
  const next = `${input.value.slice(0, start)}${emoji}${input.value.slice(end)}`.slice(0, 160);
  input.value = next;
  const pos = Math.min(next.length, start + emoji.length);
  input.focus();
  try {
    input.setSelectionRange(pos, pos);
  } catch {
    /* noop */
  }
}

function renderChatToolbarState() {
  const muted = isChatMuted();
  const muteBtn = el("syncChatMuteBtn");
  const muteIcon = el("syncChatMuteIcon");
  if (muteBtn) {
    muteBtn.classList.toggle("is-active", muted);
    muteBtn.title = muted ? "Activar sonido de Sonora Chat" : "Silenciar alertas de Sonora Chat";
    muteBtn.setAttribute("aria-label", muteBtn.title);
  }
  if (muteIcon) {
    muteIcon.innerHTML = icon(muted ? "volumeOff" : "volume");
  }

  const notifBtn = el("syncChatNotifBtn");
  const notifLabel = el("syncChatNotifLabel");
  if (notifBtn && notifLabel) {
    if (!isSystemNotificationSupported()) {
      notifBtn.hidden = true;
    } else {
      const perm = getNotificationPermission();
      notifBtn.hidden = false;
      notifBtn.classList.toggle("is-active", perm === "granted");
      notifLabel.textContent =
        perm === "granted"
          ? "Avisos ON"
          : perm === "denied"
          ? "Bloqueados"
          : "Avisos";
    }
  }
}

async function handleChatNotificationToggle() {
  const perm = await requestChatNotificationPermission();
  renderChatToolbarState();
  if (perm === "granted") {
    toast("Notificaciones de Sonora Chat activadas", "success", 2400);
  } else if (perm === "denied") {
    toast("Permiso de notificaciones bloqueado en el navegador", "info", 3000);
  }
}

function formatChatHour(ts) {
  try {
    return new Date(ts || Date.now()).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  } catch {
    return "";
  }
}

function renderChatMessages(st) {
  const list = el("syncChatMessages");
  if (!list) return;
  const msgs = Array.isArray(st.chatMessages) ? st.chatMessages : [];

  // Indicador «escribiendo…»
  const typingEl = el("syncChatTyping");
  if (typingEl) {
    const typing = Array.isArray(st.typingPeers) ? st.typingPeers : [];
    if (typing.length) {
      const names = typing.map((p) => p.name).slice(0, 2).join(" y ");
      typingEl.textContent =
        typing.length === 1 ? `${names} está escribiendo…` : `${names} están escribiendo…`;
      typingEl.hidden = false;
    } else {
      typingEl.hidden = true;
    }
  }

  if (!msgs.length) {
    list.innerHTML = `<p class="sc-empty">Aún no hay mensajes en <strong>Sonora Chat</strong>.<br>Saluda, manda un emoji o un sticker a los conectados.</p>`;
    updateChatScrollDownBtn();
    return;
  }
  const nearBottom = list.scrollHeight - list.scrollTop - list.clientHeight < 72;
  list.innerHTML = msgs
    .map((m, idx) => {
      if (m.kind === "system") {
        return `<div class="sc-msg is-system"><span class="sc-msg-system">${escapeHtml(m.text)}</span></div>`;
      }
      const prev = idx > 0 ? msgs[idx - 1] : null;
      const isGrouped = Boolean(
        prev &&
          prev.kind !== "system" &&
          prev.senderId === m.senderId &&
          Math.abs((m.ts || 0) - (prev.ts || 0)) < 3 * 60 * 1000
      );
      const isSelf = Boolean(st.myPeerId && m.senderId === st.myPeerId);
      const userColor = getChatUserColor(m.senderId, st);
      const timeStr = formatChatHour(m.ts);
      const timeHtml = `<span class="sc-bubble-time">${escapeHtml(timeStr)}</span>`;
      let bubble = "";
      if (m.kind === "sticker") {
        if (m.sticker.startsWith("builtin:")) {
          bubble = `<div class="sc-bubble sc-bubble--sticker">${renderBuiltinStickerHtml(m.sticker)}${timeHtml}</div>`;
        } else {
          bubble = `<div class="sc-bubble sc-bubble--sticker"><img class="sc-sticker-img" src="${escapeHtml(m.sticker)}" alt="Sticker de ${escapeHtml(m.senderName)}">${timeHtml}</div>`;
        }
      } else if (isEmojiOnlyMessage(m.text)) {
        bubble = `<div class="sc-bubble sc-bubble--emoji"><span class="sc-emoji-big-row">${renderEmojiOnlyHtml(m.text, { size: 42 })}</span>${timeHtml}</div>`;
      } else {
        bubble = `<div class="sc-bubble"><span class="sc-bubble-text">${escapeHtml(m.text)}</span>${timeHtml}</div>`;
      }

      const reactions = m.reactions && typeof m.reactions === "object" ? Object.entries(m.reactions) : [];
      const reactionsHtml = reactions.length
        ? `<div class="sc-reactions">${reactions
            .map(([em, peers]) => {
              const count = Array.isArray(peers) ? peers.length : 0;
              if (!count) return "";
              const mine = st.myPeerId && peers.includes(st.myPeerId);
              return `<button class="sc-react-pill${mine ? " is-mine" : ""}" type="button" data-msg-id="${escapeHtml(m.id)}" data-chat-react="${escapeHtml(em)}">${renderEmojiHtml(em, { size: 15, className: "sc-react-img" })}${count > 1 ? ` <span>${count}</span>` : ""}</button>`;
            })
            .join("")}</div>`
        : "";

      const pickerHtml = `<div class="sc-react-picker" role="group" aria-label="Reaccionar">${QUICK_REACTIONS.map(
        (em) =>
          `<button class="sc-react-opt" type="button" data-msg-id="${escapeHtml(m.id)}" data-chat-react="${em}" aria-label="Reaccionar ${em}">${renderEmojiHtml(em, { size: 22, className: "sc-react-img" })}</button>`
      ).join("")}</div>`;

      const nameHtml = isGrouped
        ? ""
        : `<div class="sc-msg-meta"><span class="sc-msg-name" style="color:${userColor}">${escapeHtml(isSelf ? "Tú" : m.senderName || "Equipo")}</span></div>`;

      return `<div class="sc-msg${isSelf ? " is-self" : ""}${isGrouped ? " is-grouped" : ""}" data-msg-id="${escapeHtml(m.id)}" style="--user-color:${userColor}">
        ${nameHtml}
        <div class="sc-bubble-wrap">${bubble}${pickerHtml}</div>
        ${reactionsHtml}
      </div>`;
    })
    .join("");
  if (nearBottom) {
    scrollChatToBottom(true);
  } else {
    updateChatScrollDownBtn();
  }
}

function updateChatScrollDownBtn() {
  const list = el("syncChatMessages");
  const btn = el("syncChatScrollDown");
  const badge = el("syncChatScrollBadge");
  if (!list || !btn) return;
  const distFromBottom = list.scrollHeight - list.scrollTop - list.clientHeight;
  const show = distFromBottom > 90;
  btn.hidden = !show;
  if (!show) chatScrollUnread = 0;
  if (badge) {
    badge.textContent = chatScrollUnread > 9 ? "9+" : String(chatScrollUnread);
    badge.hidden = chatScrollUnread <= 0;
  }
}

function scrollChatToBottom(resetUnread = false) {
  const list = el("syncChatMessages");
  if (!list) return;
  if (resetUnread) chatScrollUnread = 0;
  requestAnimationFrame(() => {
    list.scrollTop = list.scrollHeight;
    updateChatScrollDownBtn();
  });
}

function showChatFabPreview(senderName, text) {
  const preview = el("syncChatFabPreview");
  const nameEl = el("syncChatFabPreviewName");
  const textEl = el("syncChatFabPreviewText");
  if (!preview || !nameEl || !textEl) return;
  nameEl.textContent = senderName || "Sonora Chat";
  textEl.textContent = text || "";
  preview.hidden = false;
  clearTimeout(chatFabPreviewTimer);
  chatFabPreviewTimer = setTimeout(() => {
    preview.hidden = true;
  }, 4200);
}

function hideChatFabPreview() {
  clearTimeout(chatFabPreviewTimer);
  const preview = el("syncChatFabPreview");
  if (preview) preview.hidden = true;
}

function syncChatFabState(st = getSyncStatus()) {
  const wrap = el("syncChatFabWrap");
  const badge = el("syncChatFabBadge");
  if (!wrap) return;
  const dialog = el("syncDialog");
  const chatVisible = Boolean(dialog?.open && activeSyncTab === "chat");
  const shouldShow = st.status === "open" && !chatVisible;
  wrap.hidden = !shouldShow;
  if (!shouldShow) {
    hideChatFabPreview();
    return;
  }
  const unread = Number(st.unreadChat) || 0;
  if (badge) {
    badge.textContent = unread > 9 ? "9+" : String(unread);
    badge.hidden = unread <= 0;
  }
  wrap.classList.toggle("has-unread", unread > 0);
}

function bindChatEnhancements() {
  if (chatEnhancementsBound) return;
  chatEnhancementsBound = true;

  const input = el("syncChatInput");
  if (input instanceof HTMLInputElement) {
    input.addEventListener("focus", () => {
      closeChatTray();
    });
    input.addEventListener("input", () => {
      if (input.value.trim().length > 0) sendTypingIndicator();
    });
  }

  const msgList = el("syncChatMessages");
  msgList?.addEventListener("scroll", () => {
    updateChatScrollDownBtn();
    closeAllReactionPickers();
  }, { passive: true });

  // Reacciones al dejar pulsado un mensaje (~420 ms), arrastrar y soltar sobre un emoji, o clic derecho en PC
  if (msgList) {
    let pressTimer = null;
    let pressInfo = null;
    let dragReact = null;

    const clearHoverReact = () => {
      document.querySelectorAll(".sc-react-opt.is-hovered").forEach((n) => n.classList.remove("is-hovered"));
    };

    const cancelLongPress = () => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }
      if (pressInfo?.msgEl) {
        pressInfo.msgEl.classList.remove("is-holding");
      }
      pressInfo = null;
    };

    msgList.addEventListener("pointerdown", (event) => {
      if (event.button && event.button !== 0) return;
      if (event.target.closest("button")) return;
      const bubble = event.target.closest(".sc-msg[data-msg-id] .sc-bubble");
      if (!bubble) return;
      const msgEl = bubble.closest(".sc-msg[data-msg-id]");
      if (!msgEl) return;
      cancelLongPress();
      dragReact = null;
      msgEl.classList.add("is-holding");
      pressInfo = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        msgEl,
      };
      pressTimer = setTimeout(() => {
        const targetMsg = pressInfo?.msgEl;
        const pid = pressInfo?.pointerId;
        pressTimer = null;
        pressInfo = null;
        if (targetMsg) {
          targetMsg.classList.remove("is-holding");
          openReactionPickerForMessage(targetMsg);
          dragReact = { pointerId: pid, msgId: targetMsg.dataset.msgId || "" };
        }
      }, 420);
    });

    const handleGlobalPointerMove = (event) => {
      if (pressInfo && event.pointerId === pressInfo.pointerId) {
        if (Math.hypot(event.clientX - pressInfo.startX, event.clientY - pressInfo.startY) > 10) {
          cancelLongPress();
        }
        return;
      }
      if (dragReact && event.pointerId === dragReact.pointerId) {
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const opt = hit?.closest?.(".sc-react-opt[data-chat-react]");
        clearHoverReact();
        if (opt) opt.classList.add("is-hovered");
      }
    };

    const handleGlobalPointerUp = (event) => {
      if (pressInfo && event.pointerId === pressInfo.pointerId) {
        cancelLongPress();
      }
      if (dragReact && event.pointerId === dragReact.pointerId) {
        const hit = document.elementFromPoint(event.clientX, event.clientY);
        const opt = hit?.closest?.(".sc-react-opt[data-chat-react]");
        dragReact = null;
        clearHoverReact();
        if (opt) {
          const msgId = opt.dataset.msgId || "";
          const emoji = opt.dataset.chatReact || "";
          if (msgId && emoji) {
            haptic("tick");
            toggleChatReaction(msgId, emoji);
            closeAllReactionPickers();
          }
        }
      }
    };

    document.addEventListener("pointermove", handleGlobalPointerMove, { passive: true });
    document.addEventListener("pointerup", handleGlobalPointerUp);
    document.addEventListener("pointercancel", handleGlobalPointerUp);
    msgList.addEventListener("contextmenu", (event) => {
      const bubble = event.target.closest(".sc-msg[data-msg-id] .sc-bubble");
      if (!bubble) return;
      const msgEl = bubble.closest(".sc-msg[data-msg-id]");
      if (!msgEl) return;
      event.preventDefault();
      cancelLongPress();
      dragReact = null;
      openReactionPickerForMessage(msgEl);
    });
  }

  const syncDialog = el("syncDialog");
  syncDialog?.addEventListener("close", () => {
    syncDialog.classList.remove("is-floating-dock");
    closeAllReactionPickers();
    closeChatTray();
    syncChatFabState();
  });

  // Burbuja flotante: clic abre mini-ventana en PC o chat completo en móvil; arrastrable con imán en móvil.
  const fabWrap = el("syncChatFabWrap");
  const fabBtn = el("syncChatFab");
  if (fabWrap && fabBtn) {
    let drag = null;
    let suppressNextFabClick = false;

    fabBtn.addEventListener("pointerdown", (event) => {
      if (event.button && event.button !== 0) return;
      const rect = fabWrap.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        origX: rect.left,
        origY: rect.top,
        moved: false,
      };
      try {
        fabBtn.setPointerCapture(event.pointerId);
      } catch {
        /* noop */
      }
    });

    fabBtn.addEventListener("pointermove", (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 8) {
        drag.moved = true;
        fabWrap.classList.add("is-dragging");
        hideChatFabPreview();
      }
      if (!drag.moved) return;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const nextY = clamp(drag.origY + dy, 68, vh - 148);
      const nextX = clamp(drag.origX + dx, 8, vw - 60);
      fabWrap.style.top = `${nextY}px`;
      fabWrap.style.left = `${nextX}px`;
      fabWrap.style.right = "auto";
      fabWrap.style.bottom = "auto";
    });

    const endDrag = (event) => {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const wasDragged = drag.moved;
      drag = null;
      fabWrap.classList.remove("is-dragging");
      try {
        fabBtn.releasePointerCapture(event.pointerId);
      } catch {
        /* noop */
      }
      if (wasDragged) {
        suppressNextFabClick = true;
        setTimeout(() => {
          suppressNextFabClick = false;
        }, 350);
        // Imán al borde izquierdo o derecho
        const rect = fabWrap.getBoundingClientRect();
        const snapLeft = rect.left + rect.width / 2 < window.innerWidth / 2;
        fabWrap.classList.toggle("is-left", snapLeft);
        if (snapLeft) {
          fabWrap.style.left = "10px";
          fabWrap.style.right = "auto";
        } else {
          fabWrap.style.left = "auto";
          fabWrap.style.right = "10px";
        }
      }
    };

    fabBtn.addEventListener("pointerup", endDrag);
    fabBtn.addEventListener("pointercancel", endDrag);

    // Abrir el chat en 'click' (nunca en pointerup) evita el toque fantasma sobre chips del diálogo en móvil.
    fabBtn.addEventListener("click", (event) => {
      if (suppressNextFabClick) {
        event.preventDefault();
        suppressNextFabClick = false;
        return;
      }
      haptic("tick");
      hideChatFabPreview();
      openSyncDialog({ tab: "chat", dock: window.innerWidth > 768 });
    });
  }
}

function handleIncomingChatAlert(message, { isSelf = false, silent = false } = {}) {
  if (!message || isSelf || silent || message.kind === "system") return;
  const dialog = el("syncDialog");
  const viewingChat = Boolean(dialog?.open && activeSyncTab === "chat" && !document.hidden);

  if (viewingChat) {
    markChatRead();
    clearSystemChatNotifications();
    playChatAlertSound();
    const list = el("syncChatMessages");
    const nearBottom = !list || list.scrollHeight - list.scrollTop - list.clientHeight < 72;
    if (nearBottom) {
      scrollChatToBottom(true);
    } else {
      chatScrollUnread += 1;
      updateChatScrollDownBtn();
    }
    return;
  }

  playChatAlertSound();
  vibrateChatAlert();

  const bodyText = message.kind === "sticker" ? "Envió un sticker" : message.text;
  if (window.innerWidth > 768) {
    showChatFabPreview(message.senderName, bodyText);
  } else {
    toast(`${message.senderName}: ${bodyText}`, "chat", 4200, {
      onClick: () => openSyncDialog({ tab: "chat" }),
    });
  }

  if (document.hidden) {
    showSystemChatNotification(message, {
      onFocus: () => openSyncDialog({ tab: "chat" }),
    });
  }
}

let lastQrRendered = "";

function renderSyncUI(st = getSyncStatus()) {
  const isOpen = st.status === "open";
  const isConnecting = st.status === "connecting";

  // Badges e indicadores en barra inferior, cabecera móvil y pantalla completa
  document.querySelectorAll("[data-open-sync]").forEach((btn) => {
    btn.classList.toggle("is-active", isOpen);
    btn.setAttribute("aria-pressed", String(isOpen));
  });
  document.querySelectorAll("[data-sync-badge]").forEach((badge) => {
    if (isOpen) {
      const unread = Number(st.unreadChat) || 0;
      badge.textContent = unread > 0 ? String(unread) : String(st.peerCount || 1);
      badge.classList.toggle("has-unread", unread > 0);
      badge.hidden = false;
    } else {
      badge.classList.remove("has-unread");
      badge.hidden = true;
    }
  });

  const nameInput = el("syncDeviceNameInput");
  if (nameInput instanceof HTMLInputElement && document.activeElement !== nameInput) {
    nameInput.value = st.deviceName || "";
  }

  const errEl = el("syncErrorText");
  if (errEl) {
    errEl.textContent = st.error || "";
    errEl.hidden = !st.error;
  }

  const idlePanel = el("syncIdlePanel");
  const connectingPanel = el("syncConnectingPanel");
  const activePanel = el("syncActivePanel");
  if (idlePanel) idlePanel.hidden = isOpen || isConnecting;
  if (connectingPanel) connectingPanel.hidden = !isConnecting;
  if (activePanel) activePanel.hidden = !isOpen;

  const connectingText = el("syncConnectingText");
  if (connectingText && isConnecting) {
    connectingText.textContent =
      st.role === "host"
        ? "Creando tu Sala Sonora…"
        : `Conectando con la sala ${st.formattedCode || ""}…`;
  }

  if (!isOpen) {
    lastQrRendered = "";
    activeSyncTab = "room";
    el("syncDialog")?.classList.remove("is-chat-view");
    closeChatTray();
    syncChatFabState(st);
    return;
  }

  setActiveSyncTab(activeSyncTab);
  hydrateChatStaticUI();
  renderChatToolbarState();
  renderChatMessages(st);
  syncChatFabState(st);

  const chatBadge = el("syncChatTabBadge");
  if (chatBadge) {
    const unread = Number(st.unreadChat) || 0;
    chatBadge.textContent = unread > 9 ? "9+" : String(unread);
    chatBadge.hidden = unread <= 0;
  }

  const leaveHandoffBtn = el("syncLeaveHandoffBtn");
  if (leaveHandoffBtn) {
    leaveHandoffBtn.hidden = !(st.role === "host" && (st.peers || []).length > 0);
  }

  const roleBadge = el("syncRoleBadge");
  if (roleBadge) {
    roleBadge.textContent = st.role === "host" ? "Anfitrión" : "Conectado";
  }

  const codeDisplay = el("syncCodeDisplay");
  if (codeDisplay) {
    codeDisplay.textContent = st.formattedCode || st.code;
  }

  const qrBox = el("syncQrBox");
  if (qrBox && st.shareText && st.shareText !== lastQrRendered) {
    lastQrRendered = st.shareText;
    qrBox.innerHTML = renderQrSvg(st.shareText);
  }

  const statsEl = el("syncStatsText");
  if (statsEl) {
    const countLabel = st.peerCount === 1 ? "1 equipo" : `${st.peerCount} equipos`;
    const rttPart = st.role === "guest" && st.rttMs != null ? ` · Latencia ${st.rttMs} ms` : "";
    statsEl.textContent = `${countLabel} de ${st.maxDevices} conectados${rttPart}`;
  }

  const autoplayBanner = el("syncAutoplayBanner");
  if (autoplayBanner) {
    autoplayBanner.hidden = !st.autoplayBlocked;
  }

  const djBox = el("syncDjBox");
  const djToggle = el("syncDjToggle");
  if (djBox) djBox.hidden = st.role !== "host";
  if (djToggle instanceof HTMLInputElement) djToggle.checked = Boolean(st.djOnly);

  const djNotice = el("syncDjNotice");
  if (djNotice) djNotice.hidden = !(st.role === "guest" && st.djOnly);

  const offsetBox = el("syncOffsetBox");
  const offsetRange = el("syncOffsetRange");
  const offsetVal = el("syncOffsetValue");
  if (offsetBox) offsetBox.hidden = st.role !== "guest";
  if (offsetRange instanceof HTMLInputElement) offsetRange.value = String(st.manualOffsetMs || 0);
  if (offsetVal) {
    const ms = Number(st.manualOffsetMs) || 0;
    offsetVal.textContent = `${ms > 0 ? "+" : ""}${ms} ms`;
  }

  const peersList = el("syncPeersList");
  if (peersList) {
    const isHost = st.role === "host";
    const rows = [
      {
        id: st.myPeerId || "",
        color: getChatUserColor(st.myPeerId, st),
        name: `${st.deviceName || "Este equipo"} (Tú)`,
        role: isHost ? "Anfitrión" : "Invitado",
        meta: st.role === "guest" && st.rttMs != null ? `${st.rttMs} ms` : "Local",
        canModerate: false,
      },
      ...(st.peers || []).map((p) => ({
        id: p.id || "",
        color: getChatUserColor(p.id, st),
        name: p.name || "Equipo",
        role: p.role === "host" ? "Anfitrión" : "Invitado",
        meta: p.rttMs != null && p.rttMs > 0 ? `${p.rttMs} ms` : "En línea",
        canModerate: isHost && Boolean(p.id),
      })),
    ];
    peersList.innerHTML = rows
      .map(
        (r) => `<li class="sync-peer-item">
          <div class="sync-peer-main">
            <span class="sync-peer-dot" style="background:${r.color};box-shadow:0 0 8px ${r.color}66" aria-hidden="true"></span>
            <strong style="color:${r.color}">${escapeHtml(r.name)}</strong>
            <span class="sync-peer-role">${escapeHtml(r.role)}</span>
          </div>
          <div class="sync-peer-right">
            <span class="sync-peer-meta">${escapeHtml(r.meta)}</span>
            ${
              r.canModerate
                ? `<button class="btn btn-ghost sync-peer-btn" type="button" data-sync-handoff="${escapeHtml(r.id)}" title="Pasar el relevo de anfitrión">Relevo</button>
                   <button class="btn btn-ghost btn-danger sync-peer-btn" type="button" data-sync-kick="${escapeHtml(r.id)}" title="Expulsar de la sala">Expulsar</button>`
                : ""
            }
          </div>
        </li>`
      )
      .join("");
  }
}

