// Sonora — motor de audio Hi-Fi: doble reproductor (Gapless + Crossfade),
// DSP Web Audio (EQ 10 bandas, preamp anti-clipping, normalizacion de volumen,
// limitador de picos, modo puro, curva de volumen logaritmica), radio infinita
// e integracion con Media Session.

import { EQ_BANDS, isLocalSource } from "./config.js";
import { clamp } from "./utils.js";
import { state, saveSettings, addHistory, recordTasteSignal, isOfflineSaved } from "./store.js";
import { emit } from "./bus.js";
import { fetchAudioInfo, prefetchLocalTrack, streamUrlFor } from "./api.js";
import { getRadioRecommendations, warmUpRelated } from "./recommender.js";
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
let levelerNode = null;
let limiterNode = null;
let masterVolumeNode = null;

let errorStreak = 0;
let pendingErrorTimer = null;
let volumeSaveTimer = null;
let initialized = false;
let loadToken = 0;
let mixToken = 0;
let audioInfoAbort = null;

let plannedNextIndex = -1;
let standbyMeta = { index: -1, uid: "", ready: false, loading: false };
let crossfadeState = { active: false, timer: null, fadingDeck: null };
let currentLoudnessDb = null;

let listenSession = { uid: "", track: null, playedSec: 0, lastAudioTime: 0, reported: false };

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
  deck.removeAttribute("src");
  try {
    deck.load();
  } catch {
    /* noop */
  }
  revokeDeckObjectUrl(deck);
}

function resetStandby() {
  standbyMeta = { index: -1, uid: "", ready: false, loading: false };
  if (crossfadeState.fadingDeck !== standbyDeck) {
    clearDeck(standbyDeck);
  }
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

function flushListenSession({ completed = false, fromError = false } = {}) {
  const s = listenSession;
  if (!s.track || s.reported || fromError) return;
  if (completed && s.playedSec >= 5) {
    s.reported = true;
    recordTasteSignal(s.track, { type: "play" });
    warmUpRelated(s.track);
  } else if (!completed && s.playedSec >= 1.5 && s.playedSec < 15) {
    s.reported = true;
    recordTasteSignal(s.track, { type: "skip" });
  }
}

function resetListenSession(track) {
  listenSession = {
    uid: track?.uid || "",
    track: track ? { ...track } : null,
    playedSec: 0,
    lastAudioTime: 0,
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

function computeNextIndex({ allowWrap = false } = {}) {
  const p = state.player;
  const len = p.queue.length;
  if (!len) return -1;
  if (p.shuffle && len > 1) return randomOtherIndex(len, p.index);
  if (p.index + 1 < len) return p.index + 1;
  if (p.repeat === "all" || allowWrap) return 0;
  return -1;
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

function rebuildDspRouting() {
  if (!audioContext || !masterBus || !masterVolumeNode) return;
  const s = state.settings;

  const nodesToClear = [masterBus, normGainNode, preampNode, ...filterNodes, levelerNode, limiterNode];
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
  if (s.normalizeVolume && levelerNode) {
    tail.connect(levelerNode);
    tail = levelerNode;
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

    // Nivelador suave transparente (mantiene volumen consistente entre temas antiguos y modernos).
    levelerNode = audioContext.createDynamicsCompressor();
    levelerNode.threshold.value = -18;
    levelerNode.knee.value = 18;
    levelerNode.ratio.value = 2.2;
    levelerNode.attack.value = 0.02;
    levelerNode.release.value = 0.25;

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

    rebuildDspRouting();
    applyEQ();
    applyMasterVolume({ immediate: true });
  } catch (error) {
    console.warn("[audio] Motor DSP Web Audio no disponible:", error);
    audioContext = null;
    masterBus = null;
    normGainNode = null;
    preampNode = null;
    filterNodes = [];
    levelerNode = null;
    limiterNode = null;
    masterVolumeNode = null;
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

  // Headroom automatico completo (-maxBoost) para cero saturacion + preamp manual opcional.
  const manualPreamp = active ? clamp(Number(s.eqPreamp) || 0, -6, 6) : 0;
  const autoHeadroom = active && maxBoost > 0 ? -maxBoost : 0;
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
  const controller = new AbortController();
  audioInfoAbort = controller;
  const uid = track.uid;
  fetchAudioInfo(track.source, track.id, { signal: controller.signal }).then((info) => {
    if (controller.signal.aborted) return;
    if (currentTrack()?.uid !== uid) return;
    if (info) {
      setAudioInfo({ ...info, offline });
    } else if (offline) {
      setAudioInfo({ codec: "OFFLINE", abr: 0, asr: 0, loudnessDb: null, offline: true });
    }
  });
}

/* ---------------------------------- Media Session ------------------------------ */

function updateMediaSession(track) {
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

function emitPlayerState() {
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

function prepareStandbyDeck(index) {
  const p = state.player;
  if (index < 0 || index >= p.queue.length) {
    resetStandby();
    return;
  }
  const track = p.queue[index];
  if (!track?.streamUrl) return;
  if (standbyMeta.uid === track.uid && (standbyMeta.ready || standbyMeta.loading)) {
    standbyMeta.index = index;
    return;
  }
  // No interrumpir el deck saliente si todavia esta en medio de un crossfade.
  if (crossfadeState.active && crossfadeState.fadingDeck === standbyDeck) return;

  standbyMeta = { index, uid: track.uid, ready: false, loading: true };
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
    standbyDeck.preload = "auto";
    standbyDeck.src = src;
    standbyDeck.load();
  };

  if (isOfflineSaved(track.uid)) {
    getOfflineObjectUrl(track.uid).then((blobUrl) => {
      if (blobUrl) loadIntoStandby(blobUrl, true);
      else loadIntoStandby(streamUrlFor(track), false);
    });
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

function prefetchNext() {
  const nextIndex = computeNextIndex({ allowWrap: false });
  plannedNextIndex = nextIndex;
  if (nextIndex < 0) {
    resetStandby();
    return;
  }
  prepareStandbyDeck(nextIndex);
}

/* ---------------------------------- Crossfade / Gapless ------------------------- */

function playDeck(deck) {
  if (audioContext && audioContext.state === "suspended") {
    audioContext.resume().catch(() => {});
  }
  try {
    const promise = deck.play();
    if (promise && typeof promise.catch === "function") {
      promise.catch((error) => {
        if (["AbortError", "NotAllowedError", "NotSupportedError"].includes(error?.name)) return;
        console.warn("[audio] play() rechazado:", error);
      });
    }
  } catch (error) {
    console.warn("[audio] No se pudo iniciar la reproducción:", error);
  }
}

function performDeckSwapTransition(nextIndex, fadeSec) {
  const p = state.player;
  if (nextIndex < 0 || nextIndex >= p.queue.length) return false;
  const nextTrack = p.queue[nextIndex];
  if (!nextTrack || standbyMeta.uid !== nextTrack.uid || standbyDeck.readyState < 2) {
    return false;
  }

  ensureAudioGraph();
  const outgoing = activeDeck;
  const incoming = standbyDeck;

  flushListenSession({ completed: true });
  resetListenSession(nextTrack);

  activeDeck = incoming;
  standbyDeck = outgoing;
  standbyMeta = { index: -1, uid: "", ready: false, loading: false };

  p.index = nextIndex;
  p.currentTime = 0;
  p.duration = Number.isFinite(incoming.duration) && incoming.duration > 0 ? incoming.duration : Number(nextTrack.duration) || 0;
  p.buffering = false;
  p.playing = true;
  errorStreak = 0;
  loadToken += 1;

  emit("trackchange", { track: nextTrack, index: nextIndex });
  addHistory(nextTrack);
  updateMediaSession(nextTrack);
  updatePositionState();
  emitProgress();
  emitPlayerState();
  loadTrackAudioInfo(nextTrack, { offline: isOfflineSaved(nextTrack.uid) });

  try {
    incoming.currentTime = 0;
  } catch {
    /* noop */
  }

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

    playDeck(incoming);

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
    playDeck(incoming);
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

export function loadIndex(index, { autoplay = true, fromError = false } = {}) {
  const p = state.player;
  const len = p.queue.length;
  if (!len) return;
  clearPendingError();
  cancelCrossfade();
  if (!fromError) errorStreak = 0;
  const i = ((Math.trunc(index) % len) + len) % len;
  const track = p.queue[i];
  if (listenSession.track && listenSession.uid !== track?.uid) {
    flushListenSession({ completed: false, fromError });
  }
  resetListenSession(track);
  p.index = i;
  p.currentTime = 0;
  p.duration = Number(track.duration) || 0;
  p.buffering = autoplay;
  if (autoplay) ensureAudioGraph();
  const token = ++loadToken;
  setAudioInfo(null);
  emit("trackchange", { track, index: i });
  if (!fromError) addHistory(track);
  updateMediaSession(track);
  updatePositionState();
  emitProgress();
  emitPlayerState();

  const offline = isOfflineSaved(track.uid);
  loadTrackAudioInfo(track, { offline });

  // Si standbyDeck ya tiene esta pista lista y precargada, la promovemos al instante.
  if (autoplay && standbyMeta.uid === track.uid && standbyDeck.readyState >= 2) {
    const outgoing = activeDeck;
    activeDeck = standbyDeck;
    standbyDeck = outgoing;
    standbyMeta = { index: -1, uid: "", ready: false, loading: false };
    clearDeck(outgoing);
    setDeckGainImmediate(outgoing, 0);
    setDeckGainImmediate(activeDeck, 1);
    try {
      activeDeck.currentTime = 0;
    } catch {
      /* noop */
    }
    p.buffering = activeDeck.readyState < 3;
    playAudio();
    prefetchNext();
    return;
  }

  resetStandby();
  revokeDeckObjectUrl(activeDeck);
  setDeckGainImmediate(activeDeck, 1);

  const startSource = (src, isBlob = false) => {
    if (token !== loadToken) {
      if (isBlob) URL.revokeObjectURL(src);
      return;
    }
    if (isBlob) deckObjectUrls.set(activeDeck, src);
    activeDeck.src = src;
    activeDeck.load();
    if (autoplay) playAudio();
    prefetchNext();
  };

  if (offline) {
    getOfflineObjectUrl(track.uid).then((blobUrl) => {
      if (blobUrl) startSource(blobUrl, true);
      else startSource(streamUrlFor(track), false);
    });
  } else {
    startSource(streamUrlFor(track), false);
  }
}

export function playList(list, startIndex = 0) {
  if (!Array.isArray(list) || !list.length) return;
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

/**
 * Estilo YouTube Music: reproduce la canción elegida de inmediato y arma
 * automáticamente una lista de ~20 canciones recomendadas basadas en ella.
 */
export async function playTrackAsMix(track) {
  if (!track?.uid) return;
  const p = state.player;
  const token = ++mixToken;
  p.queue = [{ ...track }];
  p.index = 0;
  p.mixSeed = { uid: track.uid, title: track.title || "", artist: track.artist || "" };
  p.mixLoading = true;
  errorStreak = 0;
  clearPendingError();
  emit("queuechange", { reason: "mix-start", seed: p.mixSeed });
  loadIndex(0, { autoplay: true });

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

export function togglePlay() {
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
    activeDeck.pause();
  }
}

export function seekTo(seconds) {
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
  const p = state.player;
  p.playing = false;
  p.buffering = false;
  emitPlayerState();
  emit("queueend", { error });
}

async function extendQueue() {
  const p = state.player;
  if (p.extending) return false;
  p.extending = true;
  emit("queueextend", { active: true });
  try {
    const seed = currentTrack();
    const existing = new Set(p.queue.map((track) => track.uid));
    const room = Math.max(0, Math.min(20, 200 - p.queue.length));
    if (room <= 0) return false;

    const fresh = await getRadioRecommendations(seed, existing, { limit: room });
    if (fresh.length) {
      p.queue.push(...fresh);
      emit("queuechange", { reason: "extend", added: fresh.length });
      toast(`Radio infinita: ${fresh.length} pistas nuevas en la cola`, "info", 3000);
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
  const p = state.player;
  const len = p.queue.length;
  if (!len) return;
  clearPendingError();

  if (auto && p.repeat === "one") {
    activeDeck.currentTime = 0;
    playAudio();
    return;
  }

  let nextIndex = -1;
  if (plannedNextIndex >= 0 && plannedNextIndex < len && (auto || p.shuffle)) {
    nextIndex = plannedNextIndex;
  } else if (p.shuffle && len > 1) {
    nextIndex = randomOtherIndex(len, p.index);
  } else if (p.index + 1 < len) {
    nextIndex = p.index + 1;
  } else if (auto && p.repeat === "all") {
    nextIndex = 0;
  } else if (auto && state.settings.infiniteAutoplay) {
    const extended = await extendQueue();
    if (extended && p.index + 1 < p.queue.length) nextIndex = p.index + 1;
  } else if (!auto && len > 0) {
    nextIndex = (p.index + 1) % len;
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
  flushListenSession({ completed: true });
  const p = state.player;
  if (!p.queue.length) return;
  next({ auto: true });
}

function scheduleTrackError() {
  const p = state.player;
  const track = currentTrack();
  if (!track) return;
  const len = p.queue.length;
  errorStreak += 1;
  if (len <= 1 || errorStreak > Math.min(len, 8)) {
    toast("No se pudo continuar la reproducción de esta lista.", "error");
    finishQueue({ error: true });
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

function bindDeckEvents(deck) {
  deck.addEventListener("play", () => {
    if (deck !== activeDeck) return;
    const p = state.player;
    p.playing = true;
    p.buffering = deck.readyState < 3;
    emitPlayerState();
  });

  deck.addEventListener("pause", () => {
    if (deck !== activeDeck) return;
    const p = state.player;
    p.playing = false;
    p.buffering = false;
    emitPlayerState();
  });

  deck.addEventListener("playing", () => {
    if (deck !== activeDeck) return;
    const p = state.player;
    p.playing = true;
    p.buffering = false;
    errorStreak = 0;
    emitPlayerState();
    updatePositionState();
  });

  deck.addEventListener("waiting", () => {
    if (deck !== activeDeck) return;
    const p = state.player;
    if (!p.buffering) {
      p.buffering = true;
      emitPlayerState();
    }
  });

  deck.addEventListener("canplay", () => {
    if (deck === standbyDeck) {
      standbyMeta.ready = true;
      standbyMeta.loading = false;
      return;
    }
    if (deck !== activeDeck) return;
    const p = state.player;
    if (p.buffering && !deck.paused) {
      p.buffering = false;
      emitPlayerState();
    }
  });

  const updateDuration = () => {
    if (deck !== activeDeck) return;
    const p = state.player;
    if (Number.isFinite(deck.duration) && deck.duration > 0) {
      p.duration = deck.duration;
    }
    updatePositionState();
    emitProgress();
  };
  deck.addEventListener("loadedmetadata", updateDuration);
  deck.addEventListener("durationchange", updateDuration);

  deck.addEventListener("timeupdate", () => {
    if (deck !== activeDeck) return;
    const p = state.player;
    const nowTime = Number.isFinite(deck.currentTime) ? deck.currentTime : 0;
    p.currentTime = nowTime;
    if (Number.isFinite(deck.duration) && deck.duration > 0) p.duration = deck.duration;

    if (!deck.paused && listenSession.track) {
      const delta = nowTime - listenSession.lastAudioTime;
      if (delta > 0 && delta < 2.5) {
        listenSession.playedSec += delta;
      }
      listenSession.lastAudioTime = nowTime;
      if (!listenSession.reported) {
        const dur = p.duration || listenSession.track.duration || 0;
        const reachedHalf = dur >= 20 && listenSession.playedSec / dur >= 0.45;
        if (listenSession.playedSec >= 30 || reachedHalf) {
          listenSession.reported = true;
          recordTasteSignal(listenSession.track, { type: "play" });
          warmUpRelated(listenSession.track);
        }
      }
    }

    // Disparo automatico de Crossfade cuando queda el tiempo configurado.
    const fadeSec = Number(state.settings.crossfadeSec) || 0;
    const dur = Number.isFinite(deck.duration) && deck.duration > 0 ? deck.duration : 0;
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
  });

  deck.addEventListener("ended", () => handleEnded(deck));

  deck.addEventListener("error", () => {
    if (deck === standbyDeck) {
      standbyMeta.ready = false;
      standbyMeta.loading = false;
      return;
    }
    if (deck !== activeDeck) return;
    if (!deck.getAttribute("src")) return;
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

  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    const safe = (action, handler) => {
      try {
        ms.setActionHandler(action, handler);
      } catch {
        /* accion no soportada */
      }
    };
    safe("play", () => playAudio());
    safe("pause", () => activeDeck.pause());
    safe("previoustrack", () => prev());
    safe("nexttrack", () => next({ auto: false }));
    safe("stop", () => activeDeck.pause());
    safe("seekto", (details) => {
      if (details && typeof details.seekTime === "number") seekTo(details.seekTime);
    });
    safe("seekbackward", (details) => seekBy(-(details?.seekOffset || 10)));
    safe("seekforward", (details) => seekBy(details?.seekOffset || 10));
  }

  emitPlayerState();
  emitProgress();
}

export function getAudioElement() {
  return activeDeck;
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
