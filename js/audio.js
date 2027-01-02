// Sonora — motor de audio Hi-Fi: doble reproductor (Gapless + Crossfade),
// DSP Web Audio (EQ 10 bandas, preamp anti-clipping, normalizacion de volumen,
// limitador de picos, modo puro, curva de volumen logaritmica), radio infinita
// e integracion con Media Session.

import { APP_VERSION, EQ_BANDS, isLocalSource } from "./config.js";
import { clamp } from "./utils.js";
import {
  state,
  saveSettings,
  addHistory,
  recordCoPlay,
  recordTasteSignal,
  isOfflineSaved,
  isAppOffline,
  cleanArtistName,
  matchesArtistStrict,
  normalizeArtistKey,
  offlineTracks,
  updateTrackDuration,
} from "./store.js";
import { emit } from "./bus.js";
import { fetchArtistProfile, fetchAudioInfo, getBackendBase, getLastAudioMeta, prefetchLocalTrack, searchLocal, streamUrlFor } from "./api.js";
import { getDiscoverRecommendations, getRadioRecommendations, rerankQueueTail, warmUpRelated } from "./recommender.js";
import { getOfflineObjectUrl } from "./offline.js";
import { SOURCE_LABEL, toast } from "./ui.js";

/* ---------------------------------- Decks A / B --------------------------------- */

const deckA = document.getElementById("audio");
const deckB = document.createElement("audio");
deckB.id = "audioB";
deckB.crossOrigin = "anonymous";
deckB.preload = "auto";
deckB.playsInline = true;

let activeDeck = deckA;
let standbyDeck = deckB;

const deckObjectUrls = new WeakMap();
const deckGainNodes = new WeakMap();
const deckSourceNodes = new WeakMap();

let audioContext = null;
let masterBus = null;
let normGainNode = null;
let preampNode = null;
let filterNodes = [];
let limiterNode = null;
let masterVolumeNode = null;
let lastDspTopologyKey = "";

let errorStreak = 0;

/* ----------------------------- Puente Sala Sonora (sync) ----------------------- */

let syncController = null;

export function setSyncController(controller) {
  syncController = controller || null;
}

function interceptSync(action, payload) {
  return Boolean(syncController?.interceptAction && syncController.interceptAction(action, payload));
}

function notifySyncHost(reason) {
  if (syncController?.onLocalStateChanged) {
    syncController.onLocalStateChanged(reason);
  }
}

/* ------------------------- Diagnóstico local ligero (P-005 #12) ----------------- */

const PERF_STORAGE_KEY = "sonora:v1:perf_diag";
const PERF_MAX_RECORDS = 60;
let perfDiagEnabled = false;
try {
  perfDiagEnabled = typeof localStorage !== "undefined" && localStorage.getItem(PERF_STORAGE_KEY) === "1";
} catch {
  perfDiagEnabled = false;
}
let perfSeq = 0;
let perfActiveRun = null;
const perfRecords = [];

function perfNow() {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

function perfStartRun(track, { offline = false, fromStandby = false } = {}) {
  if (!perfDiagEnabled || !track) {
    perfActiveRun = null;
    return;
  }
  const run = {
    runId: ++perfSeq,
    source: String(track.source || ""),
    offline: Boolean(offline),
    fromStandby: Boolean(fromStandby),
    orderedAt: perfNow(),
    metadataMs: null,
    canplayMs: null,
    playingMs: null,
    firstAdvanceMs: null,
    stalls: 0,
    error: false,
    audioInfoResolveMs: null,
    audioInfoCacheState: null,
    verificationRetry: false,
  };
  perfActiveRun = run;
  perfRecords.push(run);
  if (perfRecords.length > PERF_MAX_RECORDS) perfRecords.shift();
}

function perfMark(field) {
  if (!perfDiagEnabled || !perfActiveRun) return;
  if (perfActiveRun[field] !== null) return;
  perfActiveRun[field] = Math.max(0, Math.round(perfNow() - perfActiveRun.orderedAt));
}

function perfIncStall() {
  if (!perfDiagEnabled || !perfActiveRun || perfActiveRun.playingMs === null) return;
  perfActiveRun.stalls += 1;
}

function perfMarkError() {
  if (!perfDiagEnabled || !perfActiveRun) return;
  perfActiveRun.error = true;
}

function perfAttachAudioMeta(source, id) {
  if (!perfDiagEnabled || !perfActiveRun) return;
  const meta = getLastAudioMeta(source, id);
  if (!meta) return;
  perfActiveRun.audioInfoResolveMs = meta.resolveMs;
  perfActiveRun.audioInfoCacheState = meta.cacheState;
  perfActiveRun.verificationRetry = Boolean(meta.verificationRetry);
}

function perfPercentile(values, p) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

function perfSummary() {
  const summarize = (list) => {
    const playing = list.map((r) => r.playingMs).filter((v) => typeof v === "number");
    const advance = list.map((r) => r.firstAdvanceMs).filter((v) => typeof v === "number");
    const resolve = list.map((r) => r.audioInfoResolveMs).filter((v) => typeof v === "number");
    return {
      count: list.length,
      errors: list.filter((r) => r.error).length,
      stalls: list.reduce((acc, r) => acc + (r.stalls || 0), 0),
      playingMedianMs: perfPercentile(playing, 50),
      playingP95Ms: perfPercentile(playing, 95),
      firstAdvanceMedianMs: perfPercentile(advance, 50),
      resolveMedianMs: perfPercentile(resolve, 50),
    };
  };
  return {
    enabled: perfDiagEnabled,
    all: summarize(perfRecords),
    withoutVerification: summarize(perfRecords.filter((r) => !r.verificationRetry && !r.offline)),
    withVerification: summarize(perfRecords.filter((r) => r.verificationRetry && !r.offline)),
    offline: summarize(perfRecords.filter((r) => r.offline)),
    cacheHits: summarize(perfRecords.filter((r) => r.audioInfoCacheState === "hit")),
  };
}
let pendingErrorTimer = null;
let volumeSaveTimer = null;
let initialized = false;
let loadToken = 0;
let mixToken = 0;
let audioInfoAbort = null;

const STANDBY_LEAD_SEC = 25;
const STANDBY_MAX_AGE_MS = 120_000;
const STALL_WATCHDOG_MS = 12_000;
const STALL_INITIAL_WATCHDOG_MS = 9_000;
const QUEUE_MAX_LENGTH = 200;
const QUEUE_TRIM_KEEP_HISTORY = 40;
const EXTEND_AHEAD_THRESHOLD = 2;
const EXTEND_TIMEOUT_MS = 8_000;

let plannedNextIndex = -1;
let standbyMeta = { index: -1, uid: "", ready: false, loading: false, loadedAt: 0 };
let crossfadeState = { active: false, timer: null, fadingDeck: null };
let currentLoudnessDb = null;
let stallWatchdog = { timer: null, trackUid: "", lastTime: -1, retries: 0 };
let lastDesktopPlaybackActive = null;

/* ------------------------- Caja Negra de reproducción -------------------------- */

const PLAYBACK_LOG_KEY = "sonora:v1:playback_log";
const PLAYBACK_LOG_MAX = 200;
let playbackLogEntries = [];
let playbackLogSaveTimer = null;
let manualPauseAtMs = 0;
let lastLoadStartedAtMs = 0;

try {
  if (typeof localStorage !== "undefined") {
    const raw = localStorage.getItem(PLAYBACK_LOG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        playbackLogEntries = parsed.slice(-PLAYBACK_LOG_MAX);
      }
    }
  }
} catch {
  playbackLogEntries = [];
}

function flushPlaybackLogToStorage() {
  if (playbackLogSaveTimer) {
    clearTimeout(playbackLogSaveTimer);
    playbackLogSaveTimer = null;
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(PLAYBACK_LOG_KEY, JSON.stringify(playbackLogEntries));
    }
  } catch {
    /* sin espacio o storage bloqueado */
  }
}

function markManualPause() {
  manualPauseAtMs = Date.now();
}

function logPlaybackEvent(ev, extra = {}, { flushNow = false } = {}) {
  try {
    const cur = currentTrack();
    const pos = Number.isFinite(activeDeck?.currentTime) ? Math.round(activeDeck.currentTime) : Math.round(state.player.currentTime || 0);
    const dur = Number.isFinite(activeDeck?.duration) && activeDeck.duration > 0 ? Math.round(activeDeck.duration) : Math.round(state.player.duration || 0);
    const entry = {
      ts: Date.now(),
      ev: String(ev || ""),
      tr: cur?.title ? String(cur.title).slice(0, 42) : "",
      pos,
      dur,
      net: isAppOffline() ? 0 : 1,
      vis: typeof document !== "undefined" && document.visibilityState === "hidden" ? "bg" : "fg",
      ctx: audioContext ? String(audioContext.state || "unknown") : "none",
    };
    for (const [k, v] of Object.entries(extra || {})) {
      if (v !== undefined && v !== null && v !== "") {
        entry[k] = v;
      }
    }
    playbackLogEntries.push(entry);
    if (playbackLogEntries.length > PLAYBACK_LOG_MAX) {
      playbackLogEntries.splice(0, playbackLogEntries.length - PLAYBACK_LOG_MAX);
    }
    if (flushNow) {
      flushPlaybackLogToStorage();
    } else if (!playbackLogSaveTimer) {
      playbackLogSaveTimer = setTimeout(flushPlaybackLogToStorage, 1500);
    }
  } catch {
    /* el diagnóstico nunca interrumpe el audio */
  }
}

function detectPlatformLabel() {
  if (typeof window !== "undefined") {
    if (window.SonoraAndroid) return "Android APK";
    if (window.pywebview?.api) return "Windows .exe";
  }
  return "Web / PWA";
}

function formatLogClock(ts) {
  try {
    const d = new Date(ts);
    const pad = (n) => String(n).padStart(2, "0");
    return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
  } catch {
    return "--:--:--";
  }
}

export function getPlaybackDiagnosticsReport() {
  const list = playbackLogEntries;
  const counts = {
    total: list.length,
    loads: 0,
    swaps: 0,
    ended: 0,
    stalls: 0,
    recoveries: 0,
    skips: 0,
    unexpectedPauses: 0,
    errors: 0,
    ctxSuspends: 0,
  };
  for (const e of list) {
    if (e.ev === "load") counts.loads += 1;
    else if (e.ev === "swap") counts.swaps += 1;
    else if (e.ev === "ended") counts.ended += 1;
    else if (e.ev === "waiting" || e.ev === "stalled") counts.stalls += 1;
    else if (e.ev === "watchdog-retry") counts.recoveries += 1;
    else if (e.ev === "watchdog-skip") counts.skips += 1;
    else if (e.ev === "pause-unexpected") counts.unexpectedPauses += 1;
    else if (e.ev === "track-error" || e.ev === "play-rejected") counts.errors += 1;
    else if (e.ev === "ctx-suspended") counts.ctxSuspends += 1;
  }
  const alerts = counts.unexpectedPauses + counts.recoveries + counts.skips + counts.errors + counts.ctxSuspends;
  const lines = [
    `=== Sonora Caja Negra · v${APP_VERSION} (${detectPlatformLabel()}) ===`,
    `Fecha: ${new Date().toISOString()}`,
    `Eventos: ${counts.total} | Cambios: ${counts.loads + counts.swaps} | Finalizadas: ${counts.ended} | Esperas/cortes: ${counts.stalls}`,
    `Alertas: ${alerts} (pausas inesperadas: ${counts.unexpectedPauses}, rescates 12s: ${counts.recoveries}, saltos 12s: ${counts.skips}, errores: ${counts.errors}, audio dormido: ${counts.ctxSuspends})`,
    `Cola actual: ${state.player.queue.length} pistas (índice ${state.player.index}) | Radio infinita: ${state.settings.infiniteAutoplay ? "sí" : "no"} | Crossfade: ${state.settings.crossfadeSec || 0}s`,
    "",
  ];
  for (const e of list) {
    const extras = Object.entries(e)
      .filter(([k]) => !["ts", "ev", "tr", "pos", "dur", "net", "vis", "ctx"].includes(k))
      .map(([k, v]) => `${k}=${v}`)
      .join(" ");
    const posStr = e.dur > 0 ? `${e.pos}/${e.dur}s` : `${e.pos}s`;
    lines.push(
      `[${formatLogClock(e.ts)}] ${e.ev} | ${e.vis} | net:${e.net} | ctx:${e.ctx} | ${posStr}${e.tr ? ` | ${e.tr}` : ""}${extras ? ` | ${extras}` : ""}`
    );
  }
  return { count: list.length, alerts, counts, text: lines.join("\n") };
}

export function clearPlaybackDiagnostics() {
  playbackLogEntries = [];
  flushPlaybackLogToStorage();
}

let listenSession = {
  uid: "",
  track: null,
  playedSec: 0,
  lastAudioTime: 0,
  replays: 0,
  earlyReported: false,
  reported: false,
};
let lastCompletedTrack = null;

function perceptualGain(vol) {
  const v = clamp(Number(vol) || 0, 0, 1);
  if (v <= 0.001) return 0;
  return Math.pow(v, 2.2);
}

function revokeDeckObjectUrl(deck) {
  const prev = deckObjectUrls.get(deck);
  if (prev) {
    try {
      URL.revokeObjectURL(prev);
    } catch {
      /* noop */
    }
    deckObjectUrls.delete(deck);
  }
}

function clearDeck(deck) {
  try {
    deck.pause();
  } catch {
    /* noop */
  }
  try {
    deck.playbackRate = 1;
  } catch {
    /* noop */
  }
  deck.removeAttribute("src");
  try {
    deck.load();
  } catch {
    /* noop */
  }
  revokeDeckObjectUrl(deck);
}

function resetStandby() {
  standbyMeta = { index: -1, uid: "", ready: false, loading: false, loadedAt: 0 };
  if (crossfadeState.fadingDeck !== standbyDeck) {
    clearDeck(standbyDeck);
  }
}

function resumeAudioContextIfNeeded() {
  if (!audioContext) return;
  if (audioContext.state === "suspended" || audioContext.state === "interrupted") {
    audioContext.resume().catch(() => {});
  }
}

function clearStallWatchdog({ resetRetries = false } = {}) {
  if (stallWatchdog.timer) {
    clearTimeout(stallWatchdog.timer);
    stallWatchdog.timer = null;
  }
  if (resetRetries) {
    stallWatchdog.retries = 0;
    stallWatchdog.trackUid = "";
    stallWatchdog.lastTime = -1;
  }
}

function armStallWatchdog(reason = "buffering") {
  clearStallWatchdog({ resetRetries: false });
  const track = currentTrack();
  const p = state.player;
  if (!track || (!p.playing && !p.buffering) || activeDeck.ended) return;

  const expectedUid = track.uid;
  const startTime = Number.isFinite(activeDeck.currentTime) ? activeDeck.currentTime : 0;
  if (stallWatchdog.trackUid !== expectedUid) {
    stallWatchdog.trackUid = expectedUid;
    stallWatchdog.retries = 0;
  }
  stallWatchdog.lastTime = startTime;

  const waitMs = startTime < 0.2 ? STALL_INITIAL_WATCHDOG_MS : STALL_WATCHDOG_MS;
  stallWatchdog.timer = setTimeout(() => {
    stallWatchdog.timer = null;
    const cur = currentTrack();
    if (!cur || cur.uid !== expectedUid) return;
    if ((!state.player.playing && !state.player.buffering) || activeDeck.ended) return;

    const nowPos = Number.isFinite(activeDeck.currentTime) ? activeDeck.currentTime : 0;
    if (!activeDeck.paused && nowPos - startTime >= 0.25) {
      stallWatchdog.retries = 0;
      return;
    }

    resumeAudioContextIfNeeded();
    if (stallWatchdog.retries < 1) {
      stallWatchdog.retries += 1;
      console.warn(`[audio] Recuperando pista atascada (${reason}) en ${nowPos.toFixed(1)}s:`, cur.title);
      logPlaybackEvent("watchdog-retry", { reason }, { flushNow: true });
      if (nowPos < 0.2) toast(`Reintentando «${cur.title}»…`, "info", 2200);
      loadIndex(state.player.index, {
        autoplay: true,
        fromRecovery: true,
        resumeAt: nowPos > 1 ? nowPos : 0,
      });
      return;
    }

    console.warn(`[audio] Pista atascada tras reintento (${reason}); saltando:`, cur.title);
    logPlaybackEvent("watchdog-skip", { reason }, { flushNow: true });
    clearStallWatchdog({ resetRetries: true });
    scheduleTrackError();
  }, waitMs);
}

function cancelCrossfade() {
  if (crossfadeState.timer) {
    clearTimeout(crossfadeState.timer);
    crossfadeState.timer = null;
  }
  if (crossfadeState.fadingDeck) {
    const oldDeck = crossfadeState.fadingDeck;
    crossfadeState.fadingDeck = null;
    if (oldDeck !== activeDeck) {
      clearDeck(oldDeck);
      setDeckGainImmediate(oldDeck, 0);
    }
  }
  crossfadeState.active = false;
  setDeckGainImmediate(activeDeck, 1);
}

function maybeRerankMixTail() {
  const p = state.player;
  if (!p.mixSeed || p.shuffle) return;
  const startIdx = standbyMeta.ready ? p.index + 2 : p.index + 1;
  if (startIdx >= p.queue.length - 1) return;
  const tail = p.queue.slice(startIdx);
  const reranked = rerankQueueTail(tail, { seed: currentTrack() });
  if (!reranked.length) return;
  p.queue.splice(startIdx, tail.length, ...reranked);
  emit("queuechange", { reason: "rerank" });
}

function flushListenSession({ completed = false, fromError = false } = {}) {
  const s = listenSession;
  if (!s.track || s.reported || fromError) return;
  const p = state.player;
  const dur = p.duration || s.track.duration || 0;
  const ratio = dur >= 15 ? clamp(s.playedSec / dur, 0, 1.5) : null;
  const isExploration = Boolean(s.track._exploration);

  if (completed && s.playedSec >= 5) {
    s.reported = true;
    const finalComp = ratio !== null ? Math.max(0.92, ratio) : 0.95;
    recordTasteSignal(s.track, {
      type: "complete",
      completion: finalComp,
      replays: s.replays,
      isExploration,
    });
    if (lastCompletedTrack && lastCompletedTrack.uid !== s.track.uid) {
      recordCoPlay(lastCompletedTrack, s.track, 1.0);
    }
    lastCompletedTrack = { ...s.track };
    warmUpRelated(s.track);
  } else if (!completed && s.playedSec >= 1.2 && s.playedSec < 5) {
    s.reported = true;
    recordTasteSignal(s.track, {
      type: "fast_skip",
      completion: ratio !== null ? ratio : 0.04,
      isExploration,
    });
    maybeRerankMixTail();
  } else if (!completed && s.playedSec >= 5 && s.playedSec < 18) {
    s.reported = true;
    recordTasteSignal(s.track, {
      type: "skip",
      completion: ratio !== null ? ratio : 0.14,
      isExploration,
    });
    maybeRerankMixTail();
  } else if (!completed && s.playedSec >= 18) {
    s.reported = true;
    const finalType = ratio !== null && ratio >= 0.85 ? "complete" : "play";
    recordTasteSignal(s.track, {
      type: finalType,
      completion: ratio !== null ? ratio : 0.55,
      replays: s.replays,
      isExploration,
    });
    if ((ratio === null && s.playedSec >= 45) || (ratio !== null && ratio >= 0.45)) {
      if (lastCompletedTrack && lastCompletedTrack.uid !== s.track.uid) {
        recordCoPlay(lastCompletedTrack, s.track, 0.85);
      }
      lastCompletedTrack = { ...s.track };
    }
  }
}

function resetListenSession(track) {
  const isSameReplay = Boolean(track?.uid && listenSession.uid === track.uid && listenSession.playedSec >= 20);
  if (isSameReplay) {
    recordTasteSignal(track, { type: "replay", completion: 1.25, replays: 1, isExploration: Boolean(track._exploration) });
  }
  listenSession = {
    uid: track?.uid || "",
    track: track ? { ...track } : null,
    playedSec: 0,
    lastAudioTime: 0,
    replays: 0,
    earlyReported: false,
    reported: false,
  };
}

/* ---------------------------------- Utilidades ---------------------------------- */

export function currentTrack() {
  const p = state.player;
  return p.index >= 0 && p.index < p.queue.length ? p.queue[p.index] : null;
}

function randomOtherIndex(len, current) {
  if (len <= 1) return current;
  let index = Math.floor(Math.random() * (len - 1));
  if (index >= current) index += 1;
  return index;
}

function clearPendingError() {
  if (pendingErrorTimer) {
    clearTimeout(pendingErrorTimer);
    pendingErrorTimer = null;
  }
}

function findNextPlayableIndex(startIndex, { allowWrap = false, shuffle = false } = {}) {
  const p = state.player;
  const len = p.queue.length;
  if (!len) return -1;
  const offlineOnly = isAppOffline();
  const isPlayable = (idx) => {
    const tr = p.queue[idx];
    if (!tr?.uid) return false;
    return !offlineOnly || isOfflineSaved(tr.uid);
  };

  if (shuffle && len > 1) {
    const candidates = [];
    for (let i = 0; i < len; i += 1) {
      if (i !== startIndex && isPlayable(i)) candidates.push(i);
    }
    if (candidates.length) {
      return candidates[Math.floor(Math.random() * candidates.length)];
    }
    return -1;
  }

  for (let i = startIndex + 1; i < len; i += 1) {
    if (isPlayable(i)) return i;
  }
  if (p.repeat === "all" || allowWrap) {
    for (let i = 0; i <= startIndex && i < len; i += 1) {
      if (i !== startIndex && isPlayable(i)) return i;
    }
    if (len === 1 && isPlayable(0)) return 0;
  }
  return -1;
}

function computeNextIndex({ allowWrap = false } = {}) {
  const p = state.player;
  const len = p.queue.length;
  if (!len) return -1;
  return findNextPlayableIndex(p.index, { allowWrap, shuffle: p.shuffle });
}

function shuffleCopy(list) {
  const arr = [...list];
  for (let i = arr.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * Construye una cola 100% local usando solo canciones descargadas.
 */
function buildOfflineMix(seed, excludeUids = new Set(), { mode = "balanced", limit = 60 } = {}) {
  const all = offlineTracks().filter((t) => t?.uid && !excludeUids.has(t.uid));
  if (!all.length) return [];

  if (mode === "discover") {
    return shuffleCopy(all).slice(0, limit);
  }

  const seedArtist = normalizeArtistKey(seed?.artist || "");
  if (mode === "artist" && seed?.artist) {
    const strict = all.filter((t) => matchesArtistStrict(t, seed.artist));
    if (strict.length) return strict.slice(0, limit);
    const sameArtist = seedArtist ? all.filter((t) => normalizeArtistKey(t.artist) === seedArtist) : [];
    if (sameArtist.length) return sameArtist.slice(0, limit);
    return [];
  }

  // Modo equilibrado: prioriza mismo artista descargado al inicio y luego el resto por reproducciones.
  if (seedArtist) {
    const sameArtist = all.filter((t) => normalizeArtistKey(t.artist) === seedArtist);
    const others = all.filter((t) => normalizeArtistKey(t.artist) !== seedArtist);
    return [...sameArtist.slice(0, 4), ...others].slice(0, limit);
  }
  return all.slice(0, limit);
}

/**
 * Precarga la biblioteca de descargas en la cola (en pausa por defecto al entrar offline).
 */
export function preloadOfflineQueue({ autoplay = false, shuffle = false } = {}) {
  const list = offlineTracks();
  if (!list.length) return false;
  const p = state.player;
  mixToken += 1;
  p.mixSeed = { uid: list[0].uid, title: "Tus descargas", artist: "", offline: true };
  p.mixLoading = false;
  p.queue = (shuffle ? shuffleCopy(list) : list).map((track) => ({ ...track }));
  p.index = 0;
  errorStreak = 0;
  clearPendingError();
  emit("queuechange", { reason: "offline-preload" });
  loadIndex(0, { autoplay });
  return true;
}

/* ---------------------------------- Motor DSP Web Audio ------------------------- */

function setDeckGainImmediate(deck, value) {
  const g = deckGainNodes.get(deck);
  if (g && audioContext) {
    try {
      const now = audioContext.currentTime;
      g.gain.cancelScheduledValues(now);
      g.gain.setValueAtTime(value, now);
    } catch {
      g.gain.value = value;
    }
  } else {
    const base = state.player.muted ? 0 : perceptualGain(state.player.volume);
    try {
      deck.volume = clamp(base * value, 0, 1);
    } catch {
      /* noop */
    }
  }
}

function applyMasterVolume({ immediate = false } = {}) {
  const p = state.player;
  const target = p.muted ? 0 : perceptualGain(p.volume);
  if (masterVolumeNode && audioContext) {
    // Mantenemos los elementos <audio> a 1.0 para procesar volumen en 32-bit float sin ruido.
    deckA.volume = 1;
    deckB.volume = 1;
    deckA.muted = false;
    deckB.muted = false;
    try {
      const now = audioContext.currentTime;
      if (immediate) {
        masterVolumeNode.gain.cancelScheduledValues(now);
        masterVolumeNode.gain.setValueAtTime(target, now);
      } else {
        masterVolumeNode.gain.setTargetAtTime(target, now, 0.015);
      }
    } catch {
      masterVolumeNode.gain.value = target;
    }
  } else {
    activeDeck.volume = target;
    activeDeck.muted = p.muted;
    standbyDeck.muted = p.muted;
  }
}

function rebuildDspRouting({ force = false } = {}) {
  if (!audioContext || !masterBus || !masterVolumeNode) return;
  const s = state.settings;
  const topologyKey = s.pureMode ? "pure" : `dsp:lim=${s.limiterEnabled ? 1 : 0}`;
  if (!force && topologyKey === lastDspTopologyKey) return;
  lastDspTopologyKey = topologyKey;

  const nodesToClear = [masterBus, normGainNode, preampNode, ...filterNodes, limiterNode];
  for (const n of nodesToClear) {
    if (!n) continue;
    try {
      n.disconnect();
    } catch {
      /* noop */
    }
  }

  // Modo puro: señal directa sin EQ, sin normalizador y sin limitador.
  if (s.pureMode) {
    masterBus.connect(masterVolumeNode);
    return;
  }

  let tail = masterBus;
  if (normGainNode) {
    tail.connect(normGainNode);
    tail = normGainNode;
  }
  if (preampNode) {
    tail.connect(preampNode);
    tail = preampNode;
  }
  for (const node of filterNodes) {
    tail.connect(node);
    tail = node;
  }
  if (s.limiterEnabled && limiterNode) {
    tail.connect(limiterNode);
    tail = limiterNode;
  }
  tail.connect(masterVolumeNode);
}

function ensureAudioGraph() {
  if (audioContext) return;
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    try {
      audioContext = new Ctx({ latencyHint: "playback" });
    } catch {
      audioContext = new Ctx();
    }

    masterBus = audioContext.createGain();
    masterBus.gain.value = 1;

    for (const deck of [deckA, deckB]) {
      const src = audioContext.createMediaElementSource(deck);
      const gain = audioContext.createGain();
      gain.gain.value = deck === activeDeck ? 1 : 0;
      src.connect(gain);
      gain.connect(masterBus);
      deckSourceNodes.set(deck, src);
      deckGainNodes.set(deck, gain);
    }

    normGainNode = audioContext.createGain();
    normGainNode.gain.value = 1;

    preampNode = audioContext.createGain();
    preampNode.gain.value = 1;

    filterNodes = EQ_BANDS.map((band) => {
      const node = audioContext.createBiquadFilter();
      node.type = band.type;
      node.frequency.value = band.freq;
      // Q = 1.41 para filtros de 1 octava (estandar ISO 10 bandas), 0.7 para shelves.
      node.Q.value = band.type === "peaking" ? 1.41 : 0.7;
      node.gain.value = 0;
      return node;
    });

    // Limitador de picos de seguridad (evita clipping digital al subir graves o usar EQ).
    limiterNode = audioContext.createDynamicsCompressor();
    limiterNode.threshold.value = -1.0;
    limiterNode.knee.value = 3.0;
    limiterNode.ratio.value = 20.0;
    limiterNode.attack.value = 0.002;
    limiterNode.release.value = 0.08;

    masterVolumeNode = audioContext.createGain();
    masterVolumeNode.gain.value = state.player.muted ? 0 : perceptualGain(state.player.volume);
    masterVolumeNode.connect(audioContext.destination);

    rebuildDspRouting({ force: true });
    applyEQ();
    applyMasterVolume({ immediate: true });

    if (typeof audioContext.addEventListener === "function") {
      audioContext.addEventListener("statechange", () => {
        if (!audioContext) return;
        if (
          (audioContext.state === "suspended" || audioContext.state === "interrupted") &&
          state.player.playing &&
          !activeDeck.paused &&
          !activeDeck.ended
        ) {
          logPlaybackEvent("ctx-suspended", { state: audioContext.state }, { flushNow: true });
          audioContext.resume().catch(() => {});
        }
      });
    }
  } catch (error) {
    console.warn("[audio] Motor DSP Web Audio no disponible:", error);
    audioContext = null;
    masterBus = null;
    normGainNode = null;
    preampNode = null;
    filterNodes = [];
    limiterNode = null;
    masterVolumeNode = null;
    lastDspTopologyKey = "";
  }
}

function applyNormalizationGain() {
  if (!audioContext || !normGainNode) return;
  const s = state.settings;
  let db = 0;
  if (!s.pureMode && s.normalizeVolume && Number.isFinite(currentLoudnessDb)) {
    // YouTube entrega loudness relativo a -14 LUFS: si loudness > 0 suena mas fuerte y se atenua.
    db = clamp(-currentLoudnessDb, -9, 6);
  }
  const linear = Math.pow(10, db / 20);
  try {
    normGainNode.gain.setTargetAtTime(linear, audioContext.currentTime, 0.04);
  } catch {
    normGainNode.gain.value = linear;
  }
}

export function applyEQ() {
  if (!audioContext || !filterNodes.length) return;
  const s = state.settings;
  const active = Boolean(s.eqEnabled && !s.pureMode);
  const gains = (s.eqBands || []).map((v) => clamp(Number(v) || 0, -12, 12));

  let maxBoost = 0;
  filterNodes.forEach((node, index) => {
    const gain = active ? gains[index] ?? 0 : 0;
    if (gain > maxBoost) maxBoost = gain;
    try {
      node.gain.setTargetAtTime(gain, audioContext.currentTime, 0.02);
    } catch {
      node.gain.value = gain;
    }
  });

  // Headroom automatico: compensa 65% del pico cuando el limitador protege los picos
  // (mantiene volumen percibido sin distorsion) o 100% si el limitador esta apagado.
  const manualPreamp = active ? clamp(Number(s.eqPreamp) || 0, -6, 6) : 0;
  const headroomFactor = s.limiterEnabled ? 0.65 : 1.0;
  const autoHeadroom = active && maxBoost > 0 ? -(maxBoost * headroomFactor) : 0;
  const preampDb = clamp(autoHeadroom + manualPreamp, -18, 6);
  const preampGain = active ? Math.pow(10, preampDb / 20) : 1;

  if (preampNode) {
    try {
      preampNode.gain.setTargetAtTime(preampGain, audioContext.currentTime, 0.02);
    } catch {
      preampNode.gain.value = preampGain;
    }
  }

  rebuildDspRouting();
  applyNormalizationGain();
}

export function isEqAvailable() {
  return Boolean(window.AudioContext || window.webkitAudioContext);
}

/* ---------------------------------- Info de calidad ----------------------------- */

function setAudioInfo(info) {
  state.player.audioInfo = info || null;
  currentLoudnessDb = Number.isFinite(info?.loudnessDb) ? info.loudnessDb : null;
  applyNormalizationGain();
  emit("audioinfo", { audioInfo: state.player.audioInfo });
}

function loadTrackAudioInfo(track, { offline = false } = {}) {
  audioInfoAbort?.abort();
  audioInfoAbort = null;
  if (!track) {
    setAudioInfo(null);
    return;
  }
  if (!isLocalSource(track.source)) {
    setAudioInfo({ codec: "STREAM", abr: 0, asr: 0, loudnessDb: null, offline });
    return;
  }
  if (offline) {
    const savedInfo = state.offline.get(track.uid)?.audioInfo;
    if (savedInfo && (savedInfo.codec || Number(savedInfo.abr) > 0)) {
      setAudioInfo({ ...savedInfo, offline: true });
      return;
    }
    if (state.backend.status === "offline" || (typeof navigator !== "undefined" && navigator.onLine === false)) {
      setAudioInfo({ codec: "OFFLINE", abr: 0, asr: 0, loudnessDb: null, offline: true });
      return;
    }
  }
  const controller = new AbortController();
  audioInfoAbort = controller;
  const uid = track.uid;
  fetchAudioInfo(track.source, track.id, { signal: controller.signal }).then((info) => {
    if (controller.signal.aborted) return;
    if (currentTrack()?.uid !== uid) return;
    if (info) {
      perfAttachAudioMeta(track.source, track.id);
      setAudioInfo({ ...info, offline });
    } else if (offline) {
      setAudioInfo({ codec: "OFFLINE", abr: 0, asr: 0, loudnessDb: null, offline: true });
    }
  });
}

/* ---------------------------------- Media Session ------------------------------ */

function registerMusicMediaSessionHandlers() {
  if (!("mediaSession" in navigator)) return;
  const ms = navigator.mediaSession;
  const safe = (action, handler) => {
    try {
      ms.setActionHandler(action, handler);
    } catch {
      /* accion no soportada */
    }
  };
  safe("play", () => playAudio());
  safe("pause", () => {
    markManualPause();
    activeDeck.pause();
  });
  safe("previoustrack", () => prev());
  safe("nexttrack", () => next({ auto: false }));
  safe("stop", () => {
    markManualPause();
    activeDeck.pause();
  });
  safe("seekto", (details) => {
    if (details && typeof details.seekTime === "number") seekTo(details.seekTime);
  });
  safe("seekbackward", (details) => seekBy(-(details?.seekOffset || 10)));
  safe("seekforward", (details) => seekBy(details?.seekOffset || 10));
}

function syncNativeAndroidMedia(track = currentTrack(), { duration: overrideDuration, position: overridePosition } = {}) {
  const bridge = typeof window !== "undefined" ? window.SonoraAndroid : null;
  if (!bridge || typeof bridge.updateMedia !== "function") return;
  try {
    const p = state.player;
    const isFreshLoading = Boolean(p.buffering && (p.currentTime || 0) === 0);
    const duration =
      Number.isFinite(overrideDuration) && overrideDuration >= 0
        ? overrideDuration
        : !isFreshLoading && Number.isFinite(activeDeck.duration) && activeDeck.duration > 0
          ? activeDeck.duration
          : p.duration || 0;
    const position =
      Number.isFinite(overridePosition) && overridePosition >= 0
        ? overridePosition
        : !isFreshLoading && Number.isFinite(activeDeck.currentTime)
          ? activeDeck.currentTime
          : p.currentTime || 0;
    bridge.updateMedia(
      track?.title || "Sonora",
      track?.artist || "Sonora",
      track?.artworkLarge || track?.artwork || "",
      Boolean(p.playing),
      Number(duration) || 0,
      Number(position) || 0
    );
  } catch {
    /* puente nativo opcional */
  }
}

function updateMediaSession(track, mediaOpts = {}) {
  if (!track) return;
  syncNativeAndroidMedia(track, mediaOpts);
  if (!("mediaSession" in navigator)) return;
  try {
    const artwork = [];
    if (track.artworkLarge) artwork.push({ src: track.artworkLarge, sizes: "1000x1000" });
    if (track.artwork && track.artwork !== track.artworkLarge) artwork.push({ src: track.artwork, sizes: "480x480" });
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title || "Sonora",
      artist: track.artist || "",
      album: track.album || SOURCE_LABEL[track.source] || "",
      artwork,
    });
    registerMusicMediaSessionHandlers();
  } catch {
    /* MediaMetadata no disponible */
  }
}

function updatePositionState() {
  if (!("mediaSession" in navigator) || typeof navigator.mediaSession.setPositionState !== "function") return;
  const p = state.player;
  const duration = Number.isFinite(activeDeck.duration) && activeDeck.duration > 0 ? activeDeck.duration : p.duration;
  if (!Number.isFinite(duration) || duration <= 0) return;
  try {
    navigator.mediaSession.setPositionState({
      duration,
      playbackRate: activeDeck.playbackRate || 1,
      position: clamp(activeDeck.currentTime || 0, 0, duration),
    });
  } catch {
    /* posición inválida */
  }
}

/* ---------------------------------- Emisión de estado -------------------------- */

function playerStateDetail() {
  const p = state.player;
  return {
    playing: p.playing,
    buffering: p.buffering,
    shuffle: p.shuffle,
    repeat: p.repeat,
    muted: p.muted,
    volume: p.volume,
    hasTrack: Boolean(currentTrack()),
  };
}

function syncDesktopPlaybackState() {
  const api = typeof window !== "undefined" ? window.pywebview?.api : null;
  if (!api || typeof api.set_playback_active !== "function") return;
  const active = Boolean(state.player.playing || state.player.buffering);
  if (active === lastDesktopPlaybackActive) return;
  lastDesktopPlaybackActive = active;
  try {
    api.set_playback_active(active);
  } catch {
    /* puente opcional en Windows .exe */
  }
}

function emitPlayerState() {
  syncNativeAndroidMedia();
  syncDesktopPlaybackState();
  if ("mediaSession" in navigator) {
    try {
      navigator.mediaSession.playbackState = state.player.playing ? "playing" : "paused";
    } catch {
      /* noop */
    }
  }
  emit("playerstate", playerStateDetail());
}

function emitProgress() {
  const p = state.player;
  emit("progress", {
    time: p.currentTime || 0,
    duration: p.duration || 0,
  });
}

/* ---------------------------------- Precarga (Deck standby) --------------------- */

function isStandbyReadyFor(track) {
  if (!track?.uid) return false;
  if (standbyMeta.uid !== track.uid) return false;
  const offline = isOfflineSaved(track.uid);
  const minReadyState = offline ? 2 : 3;
  if (standbyDeck.readyState < minReadyState) return false;
  if (!offline && (!standbyMeta.loadedAt || Date.now() - standbyMeta.loadedAt > STANDBY_MAX_AGE_MS)) {
    return false;
  }
  return true;
}

function prepareStandbyDeck(index) {
  const p = state.player;
  if (index < 0 || index >= p.queue.length) {
    resetStandby();
    return;
  }
  const track = p.queue[index];
  if (!track?.streamUrl) return;
  const offline = isOfflineSaved(track.uid);
  const isFresh = offline || (standbyMeta.loadedAt > 0 && Date.now() - standbyMeta.loadedAt <= STANDBY_MAX_AGE_MS);
  if (standbyMeta.uid === track.uid && (standbyMeta.loading || (standbyMeta.ready && isFresh))) {
    standbyMeta.index = index;
    return;
  }
  // No interrumpir el deck saliente si todavia esta en medio de un crossfade.
  if (crossfadeState.active && crossfadeState.fadingDeck === standbyDeck) return;

  standbyMeta = { index, uid: track.uid, ready: false, loading: true, loadedAt: 0 };
  const targetUid = track.uid;

  const loadIntoStandby = (src, isBlob = false) => {
    if (standbyMeta.uid !== targetUid) {
      if (isBlob) URL.revokeObjectURL(src);
      return;
    }
    if (crossfadeState.active && crossfadeState.fadingDeck === standbyDeck) {
      if (isBlob) URL.revokeObjectURL(src);
      return;
    }
    revokeDeckObjectUrl(standbyDeck);
    if (isBlob) deckObjectUrls.set(standbyDeck, src);
    setDeckGainImmediate(standbyDeck, 0);
    standbyMeta.loadedAt = Date.now();
    standbyDeck.preload = "auto";
    standbyDeck.src = src;
    standbyDeck.load();
  };

  if (offline) {
    getOfflineObjectUrl(track.uid).then((blobUrl) => {
      if (blobUrl) loadIntoStandby(blobUrl, true);
      else if (!isAppOffline()) loadIntoStandby(streamUrlFor(track), false);
      else standbyMeta.loading = false;
    });
    return;
  }

  if (isAppOffline()) {
    standbyMeta.loading = false;
    return;
  }

  if (track.source === "youtube") {
    // Pre-resuelve la URL en el backend y luego pre-bufera el audio en standbyDeck para Gapless / Crossfade.
    prefetchLocalTrack("youtube", track.id).then(() => {
      if (standbyMeta.uid !== targetUid) return;
      loadIntoStandby(streamUrlFor(track), false);
    });
    return;
  }

  if (isLocalSource(track.source)) {
    standbyMeta.loading = false;
    return;
  }

  loadIntoStandby(streamUrlFor(track), false);
}

let queuePrefetchToken = 0;

function prefetchQueueAhead(startIndex, count = 4) {
  const token = ++queuePrefetchToken;
  const p = state.player;
  if (!p.queue.length || startIndex < 0 || isAppOffline()) return;

  const upcoming = [];
  for (let offset = 0; offset <= count; offset += 1) {
    const idx = startIndex + offset;
    if (idx >= p.queue.length) break;
    const tr = p.queue[idx];
    if (tr?.source === "youtube" && tr.id && !isOfflineSaved(tr.uid)) {
      upcoming.push(tr.id);
    }
  }
  if (!upcoming.length) return;

  (async () => {
    for (const id of upcoming) {
      if (token !== queuePrefetchToken) return;
      await new Promise((resolve) => setTimeout(resolve, 700));
      if (token !== queuePrefetchToken) return;
      await prefetchLocalTrack("youtube", id);
    }
  })();
}

function prefetchNext() {
  const nextIndex = computeNextIndex({ allowWrap: false });
  plannedNextIndex = nextIndex;
  if (nextIndex < 0) {
    queuePrefetchToken += 1;
    resetStandby();
    return;
  }
  const nextTrack = state.player.queue[nextIndex];
  const curDur =
    Number.isFinite(activeDeck.duration) && activeDeck.duration > 0
      ? activeDeck.duration
      : Number(currentTrack()?.duration) || 0;
  const remaining = curDur > 0 ? curDur - (Number(activeDeck.currentTime) || 0) : 0;

  // Para pistas descargadas o canciones muy cortas (<30 s), precargamos el deck de inmediato;
  // para streams online largos, solo pre-resolvemos el enlace ahora y abrimos el stream en
  // standbyDeck cuando falten <= STANDBY_LEAD_SEC para evitar conexiones caducadas/colgadas.
  if (nextTrack && (isOfflineSaved(nextTrack.uid) || (curDur > 0 && remaining <= STANDBY_LEAD_SEC + 5))) {
    prepareStandbyDeck(nextIndex);
  } else {
    if (standbyMeta.uid && standbyMeta.uid !== nextTrack?.uid) {
      resetStandby();
    }
  }
  prefetchQueueAhead(nextIndex, 4);
}

/* ---------------------------------- Crossfade / Gapless ------------------------- */

function playDeck(deck, { onRejected = null } = {}) {
  ensureAudioGraph();
  resumeAudioContextIfNeeded();
  try {
    const promise = deck.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch((error) => {
        if (error?.name === "AbortError") return;
        console.warn("[audio] play() rechazado:", error);
        logPlaybackEvent("play-rejected", { name: error?.name || "Error" }, { flushNow: true });
        if (typeof onRejected === "function") {
          onRejected(error);
          return;
        }
        if (deck === activeDeck && deck.paused) {
          clearStallWatchdog({ resetRetries: false });
          state.player.playing = false;
          state.player.buffering = false;
          emitPlayerState();
        }
      });
    }
  } catch (error) {
    console.warn("[audio] No se pudo iniciar la reproducción:", error);
    if (typeof onRejected === "function") {
      onRejected(error);
    }
  }
}

function performDeckSwapTransition(nextIndex, fadeSec) {
  const p = state.player;
  if (nextIndex < 0 || nextIndex >= p.queue.length) return false;
  const nextTrack = p.queue[nextIndex];
  if (!isStandbyReadyFor(nextTrack)) {
    return false;
  }

  ensureAudioGraph();
  const outgoing = activeDeck;
  const incoming = standbyDeck;

  flushListenSession({ completed: true });
  resetListenSession(nextTrack);

  activeDeck = incoming;
  standbyDeck = outgoing;
  standbyMeta = { index: -1, uid: "", ready: false, loading: false, loadedAt: 0 };

  p.index = nextIndex;
  p.currentTime = 0;
  p.duration = Number.isFinite(incoming.duration) && incoming.duration > 0 ? incoming.duration : Number(nextTrack.duration) || 0;
  p.buffering = incoming.readyState < 3;
  p.playing = true;
  errorStreak = 0;
  lastLoadStartedAtMs = Date.now();
  const swapToken = ++loadToken;
  clearStallWatchdog({ resetRetries: true });
  logPlaybackEvent("swap", { fade: fadeSec || 0 });

  emit("trackchange", { track: nextTrack, index: nextIndex });
  addHistory(nextTrack);
  updateMediaSession(nextTrack);
  updatePositionState();
  emitProgress();
  emitPlayerState();
  loadTrackAudioInfo(nextTrack, { offline: isOfflineSaved(nextTrack.uid) });
  notifySyncHost("track-load");

  try {
    incoming.currentTime = 0;
  } catch {
    /* noop */
  }

  const handleSwapPlayRejected = () => {
    if (swapToken !== loadToken || currentTrack()?.uid !== nextTrack.uid) return;
    console.warn("[audio] Standby play() falló; recargando pista limpia:", nextTrack.title);
    loadIndex(nextIndex, { autoplay: true, fromRecovery: true });
  };

  if (fadeSec > 0 && audioContext && deckGainNodes.has(outgoing) && deckGainNodes.has(incoming)) {
    crossfadeState.active = true;
    crossfadeState.fadingDeck = outgoing;
    const now = audioContext.currentTime;
    const outGain = deckGainNodes.get(outgoing).gain;
    const inGain = deckGainNodes.get(incoming).gain;

    // Curva suave de potencia constante (sin caida de volumen en el centro del fundido).
    const steps = 24;
    const outCurve = new Float32Array(steps);
    const inCurve = new Float32Array(steps);
    for (let i = 0; i < steps; i += 1) {
      const t = i / (steps - 1);
      outCurve[i] = Math.cos(t * Math.PI * 0.5);
      inCurve[i] = Math.sin(t * Math.PI * 0.5);
    }

    try {
      outGain.cancelScheduledValues(now);
      inGain.cancelScheduledValues(now);
      outGain.setValueAtTime(outGain.value, now);
      inGain.setValueAtTime(0, now);
      outGain.setValueCurveAtTime(outCurve, now, fadeSec);
      inGain.setValueCurveAtTime(inCurve, now, fadeSec);
    } catch {
      outGain.setValueAtTime(1, now);
      outGain.linearRampToValueAtTime(0, now + fadeSec);
      inGain.setValueAtTime(0, now);
      inGain.linearRampToValueAtTime(1, now + fadeSec);
    }

    playDeck(incoming, { onRejected: handleSwapPlayRejected });
    armStallWatchdog("crossfade");

    crossfadeState.timer = setTimeout(() => {
      crossfadeState.timer = null;
      crossfadeState.active = false;
      crossfadeState.fadingDeck = null;
      clearDeck(outgoing);
      setDeckGainImmediate(outgoing, 0);
      setDeckGainImmediate(incoming, 1);
      prefetchNext();
    }, Math.round(fadeSec * 1000) + 120);
  } else {
    // Gapless instantaneo (0 ms de silencio).
    clearDeck(outgoing);
    setDeckGainImmediate(outgoing, 0);
    setDeckGainImmediate(incoming, 1);
    playDeck(incoming, { onRejected: handleSwapPlayRejected });
    armStallWatchdog("gapless");
    prefetchNext();
  }

  return true;
}

/* ---------------------------------- Carga y reproduccion ----------------------- */

function playAudio() {
  const track = currentTrack();
  if (!track) return;
  playDeck(activeDeck);
}

export function loadIndex(
  index,
  { autoplay = true, fromError = false, fromSync = false, fromRecovery = false, resumeAt = 0 } = {}
) {
  const p = state.player;
  const len = p.queue.length;
  if (!len) return;
  if (!fromSync && !fromError && !fromRecovery && interceptSync("load-index", { index })) return;
  clearPendingError();
  clearStallWatchdog({ resetRetries: !fromRecovery });
  cancelCrossfade();
  if (!fromError && !fromRecovery) errorStreak = 0;
  const i = ((Math.trunc(index) % len) + len) % len;
  const track = p.queue[i];
  if (!fromRecovery && listenSession.track && listenSession.uid !== track?.uid) {
    flushListenSession({ completed: false, fromError });
  }
  if (!fromRecovery) {
    resetListenSession(track);
  }
  p.index = i;
  p.currentTime = resumeAt > 0 ? resumeAt : 0;
  p.duration = Number(track.duration) || 0;
  p.buffering = autoplay;
  if (autoplay) ensureAudioGraph();
  const token = ++loadToken;
  setAudioInfo(null);
  emit("trackchange", { track, index: i });
  if (!fromError && !fromRecovery) addHistory(track);
  updateMediaSession(track, { duration: p.duration, position: p.currentTime });
  updatePositionState();
  emitProgress();
  emitPlayerState();

  const offline = isOfflineSaved(track.uid);
  const fromStandby = Boolean(autoplay && !fromRecovery && resumeAt <= 0 && isStandbyReadyFor(track));
  lastLoadStartedAtMs = Date.now();
  logPlaybackEvent("load", {
    standby: fromStandby ? 1 : 0,
    recovery: fromRecovery ? 1 : 0,
    offline: offline ? 1 : 0,
  });
  perfStartRun(track, { offline, fromStandby });
  loadTrackAudioInfo(track, { offline });

  // Si standbyDeck ya tiene esta pista lista y fresca, la promovemos al instante.
  if (fromStandby) {
    const outgoing = activeDeck;
    activeDeck = standbyDeck;
    standbyDeck = outgoing;
    standbyMeta = { index: -1, uid: "", ready: false, loading: false, loadedAt: 0 };
    clearDeck(outgoing);
    setDeckGainImmediate(outgoing, 0);
    setDeckGainImmediate(activeDeck, 1);
    try {
      activeDeck.currentTime = 0;
    } catch {
      /* noop */
    }
    p.buffering = activeDeck.readyState < 3;
    playDeck(activeDeck, {
      onRejected: () => {
        if (token !== loadToken || currentTrack()?.uid !== track.uid) return;
        loadIndex(i, { autoplay: true, fromRecovery: true });
      },
    });
    armStallWatchdog("standby-load");
    prefetchNext();
    return;
  }

  resetStandby();
  revokeDeckObjectUrl(activeDeck);
  try {
    activeDeck.playbackRate = 1;
  } catch {
    /* noop */
  }
  setDeckGainImmediate(activeDeck, 1);

  const startSource = (src, isBlob = false) => {
    if (token !== loadToken) {
      if (isBlob) URL.revokeObjectURL(src);
      return;
    }
    if (isBlob) deckObjectUrls.set(activeDeck, src);
    activeDeck.src = src;
    activeDeck.load();
    if (resumeAt > 0) {
      const targetDeck = activeDeck;
      const applyResume = () => {
        if (token !== loadToken || activeDeck !== targetDeck) return;
        try {
          const maxPos = Number.isFinite(targetDeck.duration) && targetDeck.duration > 2 ? targetDeck.duration - 1 : resumeAt;
          targetDeck.currentTime = clamp(resumeAt, 0, maxPos);
        } catch {
          /* noop */
        }
      };
      targetDeck.addEventListener("loadedmetadata", applyResume, { once: true });
    }
    if (autoplay) {
      playAudio();
      armStallWatchdog(fromRecovery ? "recovery" : "load");
    }
    prefetchNext();
    notifySyncHost("track-load");
  };

  if (offline || track.source === "local") {
    getOfflineObjectUrl(track.uid).then((blobUrl) => {
      if (blobUrl) startSource(blobUrl, true);
      else if (track.source === "local") {
        p.playing = false;
        p.buffering = false;
        emitPlayerState();
        toast("Este archivo local ya no está en el dispositivo.", "error", 3600);
      } else if (!isAppOffline()) startSource(streamUrlFor(track), false);
      else {
        p.playing = false;
        p.buffering = false;
        emitPlayerState();
        toast("Esta descarga ya no está en el dispositivo y no hay conexión.", "error", 3600);
      }
    });
  } else if (isAppOffline()) {
    p.playing = false;
    p.buffering = false;
    emitPlayerState();
    const fallbackIdx = findNextPlayableIndex(i, { allowWrap: true, shuffle: false });
    if (fallbackIdx >= 0 && fallbackIdx !== i) {
      toast(`«${track.title}» requiere internet. Saltando a tu música descargada…`, "info", 2800);
      loadIndex(fallbackIdx, { autoplay });
      return;
    }
    toast("Sin conexión: esta canción no está descargada. Reproduce tu biblioteca de Descargas.", "info", 3800);
  } else {
    startSource(streamUrlFor(track), false);
  }
}

export function playList(list, startIndex = 0) {
  if (!Array.isArray(list) || !list.length) return;
  if (interceptSync("play-list", { list, index: startIndex })) return;
  const p = state.player;
  mixToken += 1;
  p.mixSeed = null;
  p.mixLoading = false;
  p.queue = list.map((track) => ({ ...track }));
  p.index = 0;
  errorStreak = 0;
  clearPendingError();
  emit("queuechange", { reason: "new" });
  const safeStart = clamp(Math.trunc(Number(startIndex) || 0), 0, p.queue.length - 1);
  loadIndex(safeStart, { autoplay: true });
}

function waitForPlaybackStable(expectedUid, expectedMixToken, { maxWaitMs = 4000, settleMs = 200 } = {}) {
  if (expectedMixToken !== mixToken) return Promise.resolve(false);
  if (currentTrack()?.uid === expectedUid && !activeDeck.paused && activeDeck.readyState >= 3) {
    return Promise.resolve(true);
  }
  return new Promise((resolve) => {
    let settled = false;
    let settleTimer = null;
    const deck = activeDeck;
    const cleanup = () => {
      clearTimeout(maxTimer);
      clearTimeout(settleTimer);
      deck.removeEventListener("playing", onPlaying);
      deck.removeEventListener("error", onDone);
    };
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(ok && expectedMixToken === mixToken);
    };
    const onPlaying = () => {
      if (expectedMixToken !== mixToken) {
        finish(false);
        return;
      }
      if (!settleTimer) {
        settleTimer = setTimeout(() => finish(true), settleMs);
      }
    };
    const onDone = () => finish(true);
    const maxTimer = setTimeout(() => finish(true), maxWaitMs);
    deck.addEventListener("playing", onPlaying, { once: true });
    deck.addEventListener("error", onDone, { once: true });
  });
}

/**
 * Estilo YouTube Music: reproduce la canción elegida de inmediato y arma
 * automáticamente una lista de ~20 canciones recomendadas basadas en ella.
 */
export async function playTrackAsMix(track) {
  if (!track?.uid) return;
  if (interceptSync("play-track", { track })) return;
  const p = state.player;
  const token = ++mixToken;
  const offlineNow = isAppOffline();

  if (offlineNow) {
    const offlineRest = buildOfflineMix(track, new Set([track.uid]), { mode: "balanced", limit: 80 });
    p.queue = [{ ...track }, ...offlineRest];
    p.index = 0;
    p.mixSeed = { uid: track.uid, title: track.title || "", artist: track.artist || "", offline: true };
    p.mixLoading = false;
    errorStreak = 0;
    clearPendingError();
    emit("queuechange", { reason: "mix-offline", seed: p.mixSeed });
    loadIndex(0, { autoplay: true });
    return;
  }

  p.queue = [{ ...track }];
  p.index = 0;
  p.mixSeed = { uid: track.uid, title: track.title || "", artist: track.artist || "" };
  p.mixLoading = true;
  errorStreak = 0;
  clearPendingError();
  emit("queuechange", { reason: "mix-start", seed: p.mixSeed });
  loadIndex(0, { autoplay: true });

  // Aplazamos las recomendaciones hasta que la pista elegida arranque estable (P-005 #04).
  const keepGoing = await waitForPlaybackStable(track.uid, token);
  if (!keepGoing || token !== mixToken) return;

  try {
    const existing = new Set([track.uid]);
    const fresh = await getRadioRecommendations(track, existing, { limit: 20 });
    if (token !== mixToken) return;
    if (fresh.length) {
      const currentIds = new Set(p.queue.map((t) => t.uid));
      const unique = fresh.filter((t) => t?.uid && !currentIds.has(t.uid));
      if (unique.length) {
        p.queue.push(...unique);
      }
    }
  } catch (error) {
    console.warn("[audio] No se pudo generar el Mix:", error);
  } finally {
    if (token === mixToken) {
      p.mixLoading = false;
      emit("queuechange", { reason: "mix-ready", seed: p.mixSeed });
      prefetchNext();
    }
  }
}

export function playFromList(uid, list) {
  if (!Array.isArray(list) || !list.length) return;
  const current = currentTrack();
  if (current && current.uid === uid) {
    togglePlay();
    return;
  }
  const index = list.findIndex((track) => track.uid === uid);
  if (index < 0) return;
  playList(list, index);
}

export function playShuffled(list) {
  if (!Array.isArray(list) || !list.length) return;
  setShuffle(true);
  const start = Math.floor(Math.random() * list.length);
  playList(list, start);
}

export function moveQueueItem(fromIndex, toIndex) {
  const p = state.player;
  const len = p.queue.length;
  const from = Math.trunc(Number(fromIndex));
  const to = Math.trunc(Number(toIndex));
  if (!Number.isFinite(from) || !Number.isFinite(to)) return false;
  if (from < 0 || from >= len || to < 0 || to >= len || from === to) return false;

  const [moved] = p.queue.splice(from, 1);
  p.queue.splice(to, 0, moved);

  if (p.index === from) {
    p.index = to;
  } else if (from < p.index && to >= p.index) {
    p.index -= 1;
  } else if (from > p.index && to <= p.index) {
    p.index += 1;
  }

  resetStandby();
  prefetchNext();
  emit("queuechange", { reason: "reorder", from, to });
  return true;
}

export function clearUpcomingQueue() {
  const p = state.player;
  if (!p.queue.length || p.index < 0 || p.queue.length <= p.index + 1) return 0;
  const removedCount = p.queue.length - (p.index + 1);
  p.queue = p.queue.slice(0, p.index + 1);
  resetStandby();
  emit("queuechange", { reason: "clear-upcoming", removedCount });
  return removedCount;
}

export function removeFromQueue(index) {
  if (interceptSync("remove-queue", { index })) return null;
  const p = state.player;
  const len = p.queue.length;
  const i = Math.trunc(Number(index));
  if (!Number.isFinite(i) || i < 0 || i >= len) return null;

  const wasPlaying = p.playing;
  const isCurrent = i === p.index;
  const [removed] = p.queue.splice(i, 1);

  if (!p.queue.length) {
    cancelCrossfade();
    clearPendingError();
    resetStandby();
    clearDeck(activeDeck);
    clearDeck(standbyDeck);
    p.index = -1;
    p.playing = false;
    p.buffering = false;
    p.currentTime = 0;
    p.duration = 0;
    p.mixSeed = null;
    p.mixLoading = false;
    setAudioInfo(null);
    emit("queuechange", { reason: "remove", index: i, track: removed });
    emit("trackchange", { track: null, index: -1 });
    emitProgress();
    emitPlayerState();
    return removed;
  }

  if (isCurrent) {
    const nextIdx = Math.min(i, p.queue.length - 1);
    emit("queuechange", { reason: "remove", index: i, track: removed });
    loadIndex(nextIdx, { autoplay: wasPlaying });
    return removed;
  }

  if (i < p.index) {
    p.index -= 1;
  }
  resetStandby();
  prefetchNext();
  emit("queuechange", { reason: "remove", index: i, track: removed });
  notifySyncHost("queue");
  return removed;
}

export function playNext(track) {
  if (!track?.uid) return false;
  if (interceptSync("play-next", { track })) return true;
  const p = state.player;
  if (!p.queue.length || p.index < 0) {
    playList([track], 0);
    return true;
  }
  const existingIdx = p.queue.findIndex((t, idx) => idx > p.index && t?.uid === track.uid);
  if (existingIdx >= 0) {
    p.queue.splice(existingIdx, 1);
  }
  const insertAt = Math.min(p.index + 1, p.queue.length);
  p.queue.splice(insertAt, 0, { ...track });
  resetStandby();
  prefetchNext();
  emit("queuechange", { reason: "play-next", track });
  notifySyncHost("queue");
  return true;
}

export function addToQueue(track) {
  if (!track?.uid) return false;
  if (interceptSync("add-to-queue", { track })) return true;
  const p = state.player;
  if (!p.queue.length || p.index < 0) {
    playList([track], 0);
    return true;
  }
  p.queue.push({ ...track });
  prefetchNext();
  emit("queuechange", { reason: "add-end", track });
  notifySyncHost("queue");
  return true;
}

/* ---------------------------------- Temporizador de sueño ---------------------- */

let sleepTimerState = { mode: "off", endAt: 0, interval: null };

export function getSleepTimerState() {
  if (sleepTimerState.mode === "minutes") {
    const remainingSec = Math.max(0, Math.ceil((sleepTimerState.endAt - Date.now()) / 1000));
    return { active: remainingSec > 0, mode: "minutes", remainingSec };
  }
  if (sleepTimerState.mode === "end") {
    return { active: true, mode: "end", remainingSec: 0 };
  }
  return { active: false, mode: "off", remainingSec: 0 };
}

function clearSleepTimerInternal() {
  if (sleepTimerState.interval) {
    clearInterval(sleepTimerState.interval);
    sleepTimerState.interval = null;
  }
  sleepTimerState.mode = "off";
  sleepTimerState.endAt = 0;
}

function triggerSleepPause() {
  clearSleepTimerInternal();
  emit("sleeptimer", getSleepTimerState());
  if (activeDeck.paused) return;
  // Fade-out suave de 2.5 s antes de pausar
  const startGain = masterVolumeNode ? masterVolumeNode.gain.value : activeDeck.volume;
  if (audioContext && masterVolumeNode) {
    const now = audioContext.currentTime;
    try {
      masterVolumeNode.gain.cancelScheduledValues(now);
      masterVolumeNode.gain.setValueAtTime(startGain, now);
      masterVolumeNode.gain.linearRampToValueAtTime(0.0001, now + 2.5);
    } catch {
      /* noop */
    }
    setTimeout(() => {
      markManualPause();
      activeDeck.pause();
      applyMasterVolume({ immediate: true });
      toast("Temporizador finalizado · Reproducción pausada", "info", 3200);
    }, 2550);
  } else {
    markManualPause();
    activeDeck.pause();
    toast("Temporizador finalizado · Reproducción pausada", "info", 3200);
  }
}

export function setSleepTimer(option) {
  clearSleepTimerInternal();
  if (option === "end") {
    sleepTimerState.mode = "end";
    emit("sleeptimer", getSleepTimerState());
    return getSleepTimerState();
  }
  const mins = Number(option);
  if (Number.isFinite(mins) && mins > 0) {
    sleepTimerState.mode = "minutes";
    sleepTimerState.endAt = Date.now() + mins * 60 * 1000;
    sleepTimerState.interval = setInterval(() => {
      if (Date.now() >= sleepTimerState.endAt) {
        triggerSleepPause();
      } else {
        emit("sleeptimer", getSleepTimerState());
      }
    }, 1000);
  }
  emit("sleeptimer", getSleepTimerState());
  return getSleepTimerState();
}

/* ---------------------------------- Afinador de radio -------------------------- */

let activeRadioTune = "balanced";

export function getRadioTune() {
  return activeRadioTune;
}

export async function tuneQueue(mode = "balanced") {
  const p = state.player;
  const seed = currentTrack();
  if (!seed) return false;
  activeRadioTune = mode;
  p.mixLoading = true;
  emit("queuechange", { reason: "tune-start", mode });

  try {
    const kept = p.queue.slice(0, p.index + 1);
    const exclude = new Set(kept.map((t) => t.uid));
    let nextTracks = [];

    if (isAppOffline()) {
      nextTracks = buildOfflineMix(seed, exclude, { mode, limit: 60 });
    } else if (mode === "artist" && seed.artist) {
      const cleanArtist = cleanArtistName(seed.artist);
      const collected = [];
      const seen = new Set(exclude);
      const pushStrict = (list) => {
        for (const t of list || []) {
          if (!t?.uid || seen.has(t.uid)) continue;
          if (!matchesArtistStrict(t, cleanArtist)) continue;
          seen.add(t.uid);
          collected.push(t);
        }
      };
      // 1. Perfil oficial del artista (/api/artist, ya filtrado en servidor)
      try {
        const profile = await fetchArtistProfile(cleanArtist);
        pushStrict(profile?.songs || []);
      } catch {
        /* fallback a búsqueda directa */
      }
      // 2. Complemento con búsqueda directa filtrada estrictamente por el mismo artista
      if (collected.length < 14) {
        try {
          const found = await searchLocal("youtube", cleanArtist, { limit: 24 });
          pushStrict(found);
        } catch {
          /* noop */
        }
      }
      nextTracks = collected;
    } else if (mode === "discover") {
      nextTracks = await getDiscoverRecommendations(seed, exclude, { limit: 18 });
    } else {
      nextTracks = await getRadioRecommendations(seed, exclude, { limit: 18 });
    }

    if (nextTracks.length) {
      p.queue = [...kept, ...nextTracks.slice(0, 18)];
      resetStandby();
      prefetchNext();
    }
    return nextTracks.length > 0;
  } catch (err) {
    console.warn("[audio] Error afinando radio:", err);
    return false;
  } finally {
    p.mixLoading = false;
    emit("queuechange", { reason: "tune-ready", mode });
  }
}

export function togglePlay() {
  if (interceptSync("toggle")) return;
  const track = currentTrack();
  if (!track) {
    emit("needtrack");
    return;
  }
  if (activeDeck.paused) {
    if (activeDeck.ended) {
      try {
        activeDeck.currentTime = 0;
      } catch {
        /* noop */
      }
    }
    playAudio();
  } else {
    cancelCrossfade();
    markManualPause();
    activeDeck.pause();
  }
}

export function seekTo(seconds) {
  if (interceptSync("seek", { seconds })) return;
  const p = state.player;
  const track = currentTrack();
  if (!track) return;
  cancelCrossfade();
  const duration =
    Number.isFinite(activeDeck.duration) && activeDeck.duration > 0
      ? activeDeck.duration
      : p.duration || track.duration || 0;
  const target = clamp(Number(seconds) || 0, 0, duration);
  try {
    activeDeck.currentTime = target;
  } catch {
    /* noop */
  }
  p.currentTime = target;
  if (duration > 0) p.duration = duration;
  updatePositionState();
  emitProgress();
  notifySyncHost("seek");
}

export function seekBy(delta) {
  const current = Number.isFinite(activeDeck.currentTime) ? activeDeck.currentTime : state.player.currentTime || 0;
  seekTo(current + Number(delta || 0));
}

export function setVolume(value) {
  const p = state.player;
  const vol = clamp(Number(value), 0, 1);
  p.volume = vol;
  p.muted = false;
  applyMasterVolume();
  emitPlayerState();
  clearTimeout(volumeSaveTimer);
  volumeSaveTimer = setTimeout(() => {
    saveSettings({ volume: p.volume, muted: p.muted });
  }, 220);
}

export function toggleMute() {
  const p = state.player;
  p.muted = !p.muted;
  applyMasterVolume();
  saveSettings({ muted: p.muted });
  emitPlayerState();
}

export function setShuffle(value) {
  const p = state.player;
  p.shuffle = Boolean(value);
  saveSettings({ shuffle: p.shuffle });
  prefetchNext();
  emitPlayerState();
}

export function toggleShuffle() {
  setShuffle(!state.player.shuffle);
}

export function cycleRepeat() {
  const order = ["off", "all", "one"];
  const p = state.player;
  p.repeat = order[(order.indexOf(p.repeat) + 1) % order.length];
  saveSettings({ repeat: p.repeat });
  prefetchNext();
  emitPlayerState();
}

/* ---------------------------------- Radio infinita ----------------------------- */

function finishQueue({ error = false } = {}) {
  clearStallWatchdog({ resetRetries: true });
  const p = state.player;
  p.playing = false;
  p.buffering = false;
  emitPlayerState();
  emit("queueend", { error });
}

function buildLocalFallbackExtension(existingUids, limit = 15) {
  const picked = [];
  const seen = new Set(existingUids);
  const push = (tr) => {
    if (!tr?.uid || seen.has(tr.uid)) return;
    if (isAppOffline() && !isOfflineSaved(tr.uid)) return;
    seen.add(tr.uid);
    picked.push({ ...tr });
  };
  for (const tr of offlineTracks()) {
    push(tr);
    if (picked.length >= limit) return picked;
  }
  for (const entry of state.history || []) {
    if (entry?.track) push(entry.track);
    if (picked.length >= limit) return picked;
  }
  return picked;
}

async function extendQueue({ silent = false } = {}) {
  const p = state.player;
  if (p.extending) return false;
  p.extending = true;
  emit("queueextend", { active: true });
  try {
    // Si la cola llegó al máximo en una sesión larga, recortamos pistas antiguas ya escuchadas
    // en lugar de apagar la Radio Infinita.
    if (p.queue.length >= QUEUE_MAX_LENGTH && p.index > QUEUE_TRIM_KEEP_HISTORY) {
      const trimCount = Math.min(40, p.index - QUEUE_TRIM_KEEP_HISTORY);
      if (trimCount > 0) {
        p.queue.splice(0, trimCount);
        p.index = Math.max(0, p.index - trimCount);
        if (plannedNextIndex >= 0) {
          plannedNextIndex = Math.max(-1, plannedNextIndex - trimCount);
        }
        emit("queuechange", { reason: "trim", removed: trimCount });
      }
    }

    const seed = currentTrack();
    const existing = new Set(p.queue.map((track) => track.uid));
    const room = Math.max(0, Math.min(20, QUEUE_MAX_LENGTH - p.queue.length));
    if (room <= 0) return false;

    let fresh = [];
    if (isAppOffline()) {
      fresh = buildOfflineMix(seed, existing, { mode: "discover", limit: room });
    } else {
      let timeoutId = null;
      try {
        fresh = await Promise.race([
          getRadioRecommendations(seed, existing, { limit: room }).catch(() => []),
          new Promise((resolve) => {
            timeoutId = setTimeout(() => resolve([]), EXTEND_TIMEOUT_MS);
          }),
        ]);
      } finally {
        if (timeoutId) clearTimeout(timeoutId);
      }
      if (!Array.isArray(fresh) || !fresh.length) {
        fresh = buildLocalFallbackExtension(existing, Math.min(12, room));
      }
    }

    if (Array.isArray(fresh) && fresh.length) {
      p.queue.push(...fresh);
      emit("queuechange", { reason: "extend", added: fresh.length });
      prefetchNext();
      if (!silent) {
        toast(
          isAppOffline()
            ? `Cola sin conexión: ${fresh.length} descargas añadidas`
            : `Radio infinita: ${fresh.length} pistas nuevas en la cola`,
          "info",
          3000
        );
      }
      return true;
    }
    return false;
  } finally {
    p.extending = false;
    emit("queueextend", { active: false });
  }
}

/* ---------------------------------- Navegacion de cola ------------------------- */

export async function next({ auto = false } = {}) {
  if (!auto && interceptSync("next")) return;
  const p = state.player;
  const len = p.queue.length;
  if (!len) return;
  clearPendingError();
  clearStallWatchdog({ resetRetries: true });

  if (auto && sleepTimerState.mode === "end") {
    clearSleepTimerInternal();
    emit("sleeptimer", getSleepTimerState());
    activeDeck.pause();
    toast("Temporizador: fin de canción alcanzado", "info", 3000);
    return;
  }

  if (auto && p.repeat === "one") {
    activeDeck.currentTime = 0;
    playAudio();
    return;
  }

  let nextIndex = -1;
  const offlineNow = isAppOffline();
  if (
    plannedNextIndex >= 0 &&
    plannedNextIndex < len &&
    (auto || p.shuffle) &&
    (!offlineNow || isOfflineSaved(p.queue[plannedNextIndex]?.uid))
  ) {
    nextIndex = plannedNextIndex;
  } else {
    nextIndex = findNextPlayableIndex(p.index, {
      allowWrap: !auto || p.repeat === "all",
      shuffle: p.shuffle,
    });
  }

  if (nextIndex < 0 && auto && state.settings.infiniteAutoplay) {
    const tokenBeforeExtend = loadToken;
    p.buffering = true;
    emitPlayerState();
    const extended = await extendQueue();
    if (tokenBeforeExtend !== loadToken) return;
    if (extended) {
      nextIndex = findNextPlayableIndex(p.index, { allowWrap: false, shuffle: false });
    }
  }

  plannedNextIndex = -1;

  if (nextIndex < 0) {
    finishQueue({ error: false });
    return;
  }

  if (auto && performDeckSwapTransition(nextIndex, 0)) {
    return;
  }
  loadIndex(nextIndex, { autoplay: true });
}

export function prev() {
  if (interceptSync("prev")) return;
  const p = state.player;
  const len = p.queue.length;
  if (!len) return;
  clearPendingError();
  if (activeDeck.currentTime > 3 && !activeDeck.ended) {
    seekTo(0);
    return;
  }
  if (len === 1) {
    seekTo(0);
    playAudio();
    return;
  }
  loadIndex((p.index - 1 + len) % len, { autoplay: true });
}

function handleEnded(deck) {
  if (deck !== activeDeck) return;
  clearStallWatchdog({ resetRetries: true });
  logPlaybackEvent("ended", {}, { flushNow: true });
  flushListenSession({ completed: true });
  const p = state.player;
  if (!p.queue.length) return;
  if (syncController?.shouldSuppressAutoAdvance?.()) {
    p.playing = false;
    emitPlayerState();
    return;
  }
  next({ auto: true });
}

let lastBotPromptAtMs = 0;

async function checkYouTubeBotBlock(track) {
  if (!track || track.source !== "youtube" || !track.id) return false;
  try {
    const res = await fetch(
      `${getBackendBase()}/api/audio-info?source=youtube&id=${encodeURIComponent(track.id)}`,
      { cache: "no-store" }
    );
    if (!res.ok) return false;
    const data = await res.json().catch(() => null);
    return Boolean(data?.botBlock);
  } catch {
    return false;
  }
}

function showYouTubeLoginRequiredToast() {
  const now = Date.now();
  if (now - lastBotPromptAtMs < 6000) return;
  lastBotPromptAtMs = now;
  const hasAndroidLogin = typeof window !== "undefined" && typeof window.SonoraAndroid?.openYouTubeLogin === "function";
  const hasDesktopLogin = typeof window !== "undefined" && typeof window.pywebview?.api?.open_youtube_login === "function";
  toast(
    "YouTube pide iniciar sesión en esta red para reproducir.",
    "error",
    9000,
    {
      actionLabel: "Iniciar sesión",
      onAction: () => {
        if (hasAndroidLogin) {
          window.SonoraAndroid.openYouTubeLogin();
        } else if (hasDesktopLogin) {
          window.pywebview.api.open_youtube_login();
        } else {
          emit("sonora:open-cookies-settings");
        }
      },
    }
  );
}

function scheduleTrackError() {
  const p = state.player;
  const track = currentTrack();
  if (!track) return;
  const len = p.queue.length;
  errorStreak += 1;
  logPlaybackEvent("track-error", { streak: errorStreak }, { flushNow: true });
  const maxStreak = Math.min(len, 3);
  if (len <= 1 || errorStreak >= maxStreak) {
    finishQueue({ error: true });
    checkYouTubeBotBlock(track).then((isBotBlock) => {
      if (isBotBlock) {
        showYouTubeLoginRequiredToast();
      } else {
        toast(
          errorStreak >= 3
            ? "Varias canciones fallaron seguidas. Revisa tu conexión o inicia sesión en YouTube desde Ajustes."
            : "No se pudo reproducir esta canción.",
          "error",
          5000
        );
      }
    });
    return;
  }
  toast(`No se pudo reproducir «${track.title}». Probando con la siguiente…`, "error", 3000);
  clearPendingError();
  pendingErrorTimer = setTimeout(() => {
    pendingErrorTimer = null;
    const queueLen = state.player.queue.length;
    if (!queueLen) return;
    loadIndex((state.player.index + 1) % queueLen, { autoplay: true, fromError: true });
  }, 650);
}

/* ---------------------------------- Eventos por deck --------------------------- */

let cameraResumeTimer = null;
let cameraResumeWindowAt = 0;
let cameraResumeAttempts = 0;

function clearCameraResume() {
  if (cameraResumeTimer) {
    clearTimeout(cameraResumeTimer);
    cameraResumeTimer = null;
  }
}

function isAndroidInPhoneCall() {
  try {
    return typeof window !== "undefined" && window.SonoraAndroid?.isInPhoneCall?.() === true;
  } catch {
    return false;
  }
}

function bindDeckEvents(deck) {
  deck.addEventListener("play", () => {
    if (deck !== activeDeck) return;
    emit("audio:play");
    clearCameraResume();
    resumeAudioContextIfNeeded();
    const p = state.player;
    p.playing = true;
    p.buffering = deck.readyState < 3;
    if (p.buffering) armStallWatchdog("play-buffering");
    emitPlayerState();
    notifySyncHost("play");
  });

  deck.addEventListener("pause", () => {
    if (deck !== activeDeck) return;
    clearStallWatchdog({ resetRetries: false });
    const p = state.player;
    const wasPlaying = Boolean(p.playing);
    const isManual = Date.now() - manualPauseAtMs <= 1200;
    if (!deck.ended) {
      if (isManual) {
        clearCameraResume();
        cameraResumeAttempts = 0;
        logPlaybackEvent("pause-manual");
      } else {
        logPlaybackEvent("pause-unexpected", { reason: "system-or-focus" }, { flushNow: true });
      }
    }
    p.playing = false;
    p.buffering = false;
    emitPlayerState();
    notifySyncHost("pause");

    // Si el usuario activó «Seguir sonando al grabar video», reanudar pausas externas
    // causadas por foco de audio (cámara/otras apps), respetando siempre llamadas telefónicas.
    if (!deck.ended && !isManual && wasPlaying && state.settings.keepPlayingOnCamera === true && !isAndroidInPhoneCall()) {
      const now = Date.now();
      if (now - cameraResumeWindowAt > 5000) {
        cameraResumeWindowAt = now;
        cameraResumeAttempts = 0;
      }
      if (cameraResumeAttempts < 3) {
        cameraResumeAttempts += 1;
        clearCameraResume();
        const attemptNum = cameraResumeAttempts;
        cameraResumeTimer = setTimeout(() => {
          cameraResumeTimer = null;
          if (deck !== activeDeck || !activeDeck.paused || activeDeck.ended) return;
          if (Date.now() - manualPauseAtMs <= 1200) return;
          if (state.settings.keepPlayingOnCamera !== true) return;
          if (isAndroidInPhoneCall()) {
            logPlaybackEvent("camera-keep-playing-skip-call");
            return;
          }
          logPlaybackEvent("camera-keep-playing-resume", { attempt: attemptNum });
          playAudio();
        }, 180);
      }
    }
  });

  deck.addEventListener("playing", () => {
    if (deck !== activeDeck) return;
    perfMark("playingMs");
    clearStallWatchdog({ resetRetries: false });
    const waitMs = lastLoadStartedAtMs > 0 ? Math.max(0, Date.now() - lastLoadStartedAtMs) : 0;
    lastLoadStartedAtMs = 0;
    logPlaybackEvent("playing", waitMs > 0 ? { waitMs } : {});
    const p = state.player;
    p.playing = true;
    p.buffering = false;
    errorStreak = 0;
    const cur = currentTrack();
    if (cur) updateMediaSession(cur);
    emitPlayerState();
    updatePositionState();
  });

  deck.addEventListener("waiting", () => {
    if (deck !== activeDeck) return;
    perfIncStall();
    logPlaybackEvent("waiting");
    const p = state.player;
    if (!p.buffering) {
      p.buffering = true;
      emitPlayerState();
    }
    armStallWatchdog("waiting");
  });

  deck.addEventListener("stalled", () => {
    if (deck === standbyDeck) {
      standbyMeta.ready = false;
      standbyMeta.loading = false;
      standbyMeta.loadedAt = 0;
      return;
    }
    if (deck !== activeDeck) return;
    const p = state.player;
    if ((!p.playing && !p.buffering) || deck.ended) return;
    perfIncStall();
    logPlaybackEvent("stalled", {}, { flushNow: true });
    if (!p.buffering) {
      p.buffering = true;
      emitPlayerState();
    }
    armStallWatchdog("stalled");
  });

  deck.addEventListener("canplay", () => {
    if (deck === standbyDeck) {
      standbyMeta.ready = true;
      standbyMeta.loading = false;
      standbyMeta.loadedAt = Date.now();
      return;
    }
    if (deck !== activeDeck) return;
    perfMark("canplayMs");
    const p = state.player;
    if (p.buffering && !deck.paused) {
      p.buffering = false;
      emitPlayerState();
    }
  });

  const updateDuration = () => {
    if (deck !== activeDeck) return;
    perfMark("metadataMs");
    const p = state.player;
    if (Number.isFinite(deck.duration) && deck.duration > 0) {
      p.duration = deck.duration;
      const cur = currentTrack();
      if (cur?.uid) updateTrackDuration(cur.uid, deck.duration);
    }
    updatePositionState();
    syncNativeAndroidMedia();
    emitProgress();
  };
  deck.addEventListener("loadedmetadata", updateDuration);
  deck.addEventListener("durationchange", updateDuration);

  deck.addEventListener("timeupdate", () => {
    if (deck !== activeDeck) return;
    const p = state.player;
    const nowTime = Number.isFinite(deck.currentTime) ? deck.currentTime : 0;
    if (!deck.paused && nowTime >= 0.1) perfMark("firstAdvanceMs");
    if (!deck.paused && stallWatchdog.trackUid && nowTime - stallWatchdog.lastTime >= 0.5) {
      clearStallWatchdog({ resetRetries: true });
    }
    p.currentTime = nowTime;
    if (Number.isFinite(deck.duration) && deck.duration > 0) p.duration = deck.duration;

    if (!deck.paused && listenSession.track) {
      const delta = nowTime - listenSession.lastAudioTime;
      if (delta > 0 && delta < 2.5) {
        listenSession.playedSec += delta;
      } else if (delta < -12 && listenSession.playedSec >= 20) {
        // El usuario retrocedió >=12 s para volver a escuchar un pasaje (señal VIP de replay)
        listenSession.replays += 1;
      }
      listenSession.lastAudioTime = nowTime;
      if (!listenSession.earlyReported) {
        const dur = p.duration || listenSession.track.duration || 0;
        const reachedHalf = dur >= 20 && listenSession.playedSec / dur >= 0.45;
        if (listenSession.playedSec >= 30 || reachedHalf) {
          listenSession.earlyReported = true;
          const ratio = dur >= 15 ? clamp(listenSession.playedSec / dur, 0.3, 1.0) : 0.6;
          recordTasteSignal(listenSession.track, {
            type: "play",
            completion: ratio,
            replays: listenSession.replays,
            isExploration: Boolean(listenSession.track._exploration),
          });
          warmUpRelated(listenSession.track);
        }
      }
    }

    const fadeSec = Number(state.settings.crossfadeSec) || 0;
    const dur = Number.isFinite(deck.duration) && deck.duration > 0 ? deck.duration : 0;

    // Prepara el audio real en standbyDeck solo en los últimos ~25 s de la canción actual
    // para que la conexión llegue fresca al cambio de pista sin caducar.
    if (
      !deck.paused &&
      !crossfadeState.active &&
      p.repeat !== "one" &&
      plannedNextIndex >= 0 &&
      dur > 0 &&
      dur - nowTime <= Math.max(STANDBY_LEAD_SEC, fadeSec + 10)
    ) {
      prepareStandbyDeck(plannedNextIndex);
    }

    // Extiende la Radio Infinita con anticipación cuando falten <= 2 canciones para el final.
    if (
      !deck.paused &&
      state.settings.infiniteAutoplay &&
      !p.extending &&
      !p.mixLoading &&
      !p.shuffle &&
      p.repeat === "off" &&
      p.queue.length > 0 &&
      p.queue.length - 1 - p.index <= EXTEND_AHEAD_THRESHOLD &&
      nowTime >= 10
    ) {
      extendQueue({ silent: true });
    }

    // Disparo automatico de Crossfade cuando queda el tiempo configurado.
    if (
      fadeSec > 0 &&
      !crossfadeState.active &&
      !deck.paused &&
      p.repeat !== "one" &&
      dur > fadeSec + 5 &&
      dur - nowTime <= fadeSec &&
      plannedNextIndex >= 0
    ) {
      performDeckSwapTransition(plannedNextIndex, fadeSec);
    }

    emitProgress();
    if (syncController?.onAudioTimeUpdate) {
      syncController.onAudioTimeUpdate();
    }
  });

  deck.addEventListener("ended", () => handleEnded(deck));

  deck.addEventListener("error", () => {
    if (deck === standbyDeck) {
      standbyMeta.ready = false;
      standbyMeta.loading = false;
      standbyMeta.loadedAt = 0;
      return;
    }
    if (deck !== activeDeck) return;
    if (!deck.getAttribute("src")) return;
    clearStallWatchdog({ resetRetries: true });
    perfMarkError();
    scheduleTrackError();
  });
}

/* ---------------------------------- Inicializacion ----------------------------- */

export function initAudio() {
  if (initialized) return;
  initialized = true;

  const p = state.player;
  p.volume = clamp(state.settings.volume, 0, 1);
  p.muted = state.settings.muted === true;
  p.shuffle = state.settings.shuffle === true;
  p.repeat = ["off", "all", "one"].includes(state.settings.repeat) ? state.settings.repeat : "off";
  applyMasterVolume({ immediate: true });

  bindDeckEvents(deckA);
  bindDeckEvents(deckB);

  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (!state.player.playing) return;
      logPlaybackEvent("visibility", { state: document.visibilityState }, { flushNow: document.visibilityState === "hidden" });
      resumeAudioContextIfNeeded();
      if (document.visibilityState === "visible" && activeDeck.paused && !activeDeck.ended && currentTrack()) {
        playDeck(activeDeck);
      }
    });
  }

  registerMusicMediaSessionHandlers();

  if (typeof window !== "undefined") {
    window.__sonoraPerf = {
      isEnabled: () => perfDiagEnabled,
      setEnabled: (flag) => {
        perfDiagEnabled = Boolean(flag);
        try {
          if (perfDiagEnabled) localStorage.setItem(PERF_STORAGE_KEY, "1");
          else localStorage.removeItem(PERF_STORAGE_KEY);
        } catch {
          /* noop */
        }
        return perfDiagEnabled;
      },
      records: () => perfRecords.map((r) => ({ ...r })),
      summary: () => perfSummary(),
      reset: () => {
        perfRecords.length = 0;
        perfActiveRun = null;
      },
    };
    window.__sonoraNativeMedia = (action, arg) => {
      switch (action) {
        case "play":
          if (activeDeck.paused) togglePlay();
          break;
        case "pause":
          if (!activeDeck.paused) {
            markManualPause();
            activeDeck.pause();
          }
          break;
        case "toggle":
          togglePlay();
          break;
        case "next":
          next({ auto: false });
          break;
        case "prev":
          prev();
          break;
        case "seek": {
          const sec = Number(arg);
          if (Number.isFinite(sec)) seekTo(sec);
          break;
        }
        default:
          break;
      }
    };
  }

  emitPlayerState();
  emitProgress();
}

export function getAudioElement() {
  return activeDeck;
}

export function pauseMusic() {
  markManualPause();
  cancelCrossfade();
  let pausedAny = false;
  for (const deck of [deckA, deckB]) {
    if (deck && !deck.paused) {
      deck.pause();
      pausedAny = true;
    }
  }
  if (pausedAny || state.player.playing || state.player.buffering) {
    state.player.playing = false;
    state.player.buffering = false;
    emitPlayerState();
  }
}

// Aplica estado remoto de Sala Sonora en modo invitado sin disparar bucles ni perder tono.
export function applySyncPlayback({ track, queue = [], index = 0, playing = false, positionSec = 0, playbackRate = 1.0 } = {}) {
  const p = state.player;
  const current = currentTrack();
  const targetPos = Math.max(0, Number(positionSec) || 0);

  if (!track) {
    cancelCrossfade();
    clearPendingError();
    activeDeck.pause();
    p.playing = false;
    p.buffering = false;
    emitPlayerState();
    return Promise.resolve({ blocked: false });
  }

  if (Array.isArray(queue) && queue.length) {
    p.queue = queue.map((t) => ({ ...t }));
    const foundIdx = p.queue.findIndex((t) => t.uid === track.uid);
    p.index = foundIdx >= 0 ? foundIdx : clamp(index, 0, p.queue.length - 1);
    emit("queuechange", { reason: "sync" });
  }

  const sameTrack = Boolean(current && current.uid === track.uid && activeDeck.getAttribute("src"));

  const applyPosAndPlay = () => {
    try {
      if ("preservesPitch" in activeDeck) activeDeck.preservesPitch = true;
      activeDeck.playbackRate = playbackRate;
      const diff = Math.abs((activeDeck.currentTime || 0) - targetPos);
      if (diff > 0.35 || !playing) {
        activeDeck.currentTime = targetPos;
      }
    } catch {
      /* noop */
    }
    p.currentTime = targetPos;
    emitProgress();

    if (!playing) {
      if (!activeDeck.paused) activeDeck.pause();
      return Promise.resolve({ blocked: false });
    }

    ensureAudioGraph();
    if (audioContext && audioContext.state === "suspended") {
      audioContext.resume().catch(() => {});
    }
    try {
      const res = activeDeck.play();
      if (res && typeof res.then === "function") {
        return res
          .then(() => ({ blocked: false }))
          .catch((err) => ({ blocked: err?.name === "NotAllowedError" }));
      }
      return Promise.resolve({ blocked: false });
    } catch (err) {
      return Promise.resolve({ blocked: err?.name === "NotAllowedError" });
    }
  };

  if (sameTrack) {
    return applyPosAndPlay();
  }

  // Cargar nueva pista desde el backend local del invitado y saltar a targetPos al estar lista
  loadIndex(p.index >= 0 ? p.index : 0, { autoplay: false, fromSync: true });
  return new Promise((resolve) => {
    const deck = activeDeck;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(fallbackTimer);
      deck.removeEventListener("loadedmetadata", onReady);
      deck.removeEventListener("canplay", onReady);
      applyPosAndPlay().then(resolve);
    };
    const onReady = () => finish();
    const fallbackTimer = setTimeout(finish, 2600);
    if (deck.readyState >= 1) {
      finish();
    } else {
      deck.addEventListener("loadedmetadata", onReady, { once: true });
      deck.addEventListener("canplay", onReady, { once: true });
    }
  });
}

// Reaplica los ajustes persistidos al reproductor (util tras un restablecimiento o cambio).
export function syncPlayerWithSettings() {
  const p = state.player;
  const s = state.settings;
  p.volume = clamp(Number(s.volume) || 0, 0, 1);
  p.muted = s.muted === true;
  p.shuffle = s.shuffle === true;
  p.repeat = ["off", "all", "one"].includes(s.repeat) ? s.repeat : "off";
  applyMasterVolume();
  applyEQ();
  emitPlayerState();
}
