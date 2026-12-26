// Sonora — almacenamiento de audio sin conexión usando Cache API del navegador,
// con seguimiento en tiempo real de peso, progreso y velocidad de descarga.

import { favoriteTracks, isAppOffline, isOfflineBusy, isOfflineSaved, saveOfflineMeta, state, updateTrackDuration } from "./store.js";
import { fetchLyrics, getBackendBase, streamUrlFor } from "./api.js";
import { emit } from "./bus.js";

export const OFFLINE_CACHE_NAME = "sonora-offline-audio-v1";
export const OFFLINE_ART_CACHE_NAME = "sonora-offline-art-v1";
const OFFLINE_IDB_NAME = "sonora-offline-db-v1";
const OFFLINE_IDB_STORE = "audio";

let idbPromise = null;
let storagePersistRequested = false;

function requestPersistentStorageOnce() {
  if (storagePersistRequested) return;
  storagePersistRequested = true;
  try {
    navigator?.storage?.persist?.().catch?.(() => {});
  } catch {
    /* noop */
  }
}

function openOfflineIdb() {
  if (typeof indexedDB === "undefined") return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(OFFLINE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OFFLINE_IDB_STORE)) {
          db.createObjectStore(OFFLINE_IDB_STORE, { keyPath: "uid" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
  return idbPromise;
}

async function idbPutAudio(uid, blob, mime) {
  const db = await openOfflineIdb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, "readwrite");
      tx.objectStore(OFFLINE_IDB_STORE).put({ uid, blob, mime, savedAt: Date.now() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    } catch {
      resolve(false);
    }
  });
}

async function idbGetAudio(uid) {
  const db = await openOfflineIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, "readonly");
      const req = tx.objectStore(OFFLINE_IDB_STORE).get(uid);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbHasKeySet() {
  const db = await openOfflineIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, "readonly");
      const req = tx.objectStore(OFFLINE_IDB_STORE).getAllKeys();
      req.onsuccess = () => resolve(new Set(Array.isArray(req.result) ? req.result : []));
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbDeleteAudio(uid) {
  const db = await openOfflineIdb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, "readwrite");
      tx.objectStore(OFFLINE_IDB_STORE).delete(uid);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbClearAllAudio() {
  const db = await openOfflineIdb();
  if (!db) return;
  await new Promise((resolve) => {
    try {
      const tx = db.transaction(OFFLINE_IDB_STORE, "readwrite");
      tx.objectStore(OFFLINE_IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

// Descargas activas en curso: uid -> { uid, track, loadedBytes, totalBytes, speedBps, percent, phase, startedAt, controller }
const activeDownloads = new Map();

export function isOfflineSupported() {
  return typeof window !== "undefined" && typeof window.caches !== "undefined";
}

function cacheUrlFor(uid) {
  return new URL(`./offline-audio/${encodeURIComponent(uid)}`, window.location.href).href;
}

export function offlineArtworkUrl(uid) {
  return `./offline-art/${encodeURIComponent(uid)}`;
}

function artCacheUrlFor(uid) {
  return new URL(offlineArtworkUrl(uid), window.location.href).href;
}

function probeBlobDuration(blob, timeoutMs = 2500) {
  if (typeof document === "undefined" || !blob || blob.size < 1024) return Promise.resolve(0);
  return new Promise((resolve) => {
    let settled = false;
    let url = "";
    const audio = document.createElement("audio");
    audio.preload = "metadata";
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.onloadedmetadata = null;
      audio.ondurationchange = null;
      audio.onerror = null;
      try {
        audio.removeAttribute("src");
        audio.load();
      } catch {
        /* noop */
      }
      if (url) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          /* noop */
        }
      }
      const n = Math.round(Number(val) || 0);
      resolve(Number.isFinite(n) && n >= 3 && n <= 43200 ? n : 0);
    };
    const timer = setTimeout(() => finish(0), timeoutMs);
    const check = () => {
      if (Number.isFinite(audio.duration) && audio.duration >= 3) finish(audio.duration);
    };
    audio.onloadedmetadata = check;
    audio.ondurationchange = check;
    audio.onerror = () => finish(0);
    try {
      url = URL.createObjectURL(blob);
      audio.src = url;
    } catch {
      finish(0);
    }
  });
}

const artObjectUrlCache = new Map();

async function cacheOfflineArtwork(uid, artworkUrl) {
  if (!uid || !artworkUrl || !isOfflineSupported()) return false;
  if (!/^https?:\/\//i.test(String(artworkUrl).trim())) return false;
  try {
    let response = null;
    try {
      const corsResp = await fetch(artworkUrl, { mode: "cors", credentials: "omit" });
      if (corsResp && corsResp.ok) response = corsResp;
    } catch {
      /* fallback no-cors */
    }
    if (!response) {
      const opaqueResp = await fetch(artworkUrl, { mode: "no-cors", credentials: "omit" });
      if (opaqueResp && (opaqueResp.type === "opaque" || opaqueResp.ok)) {
        response = opaqueResp;
      }
    }
    if (!response) return false;
    const artCache = await caches.open(OFFLINE_ART_CACHE_NAME);
    await artCache.put(artCacheUrlFor(uid), response);
    return true;
  } catch {
    return false;
  }
}

export async function getOfflineArtworkObjectUrl(uid) {
  if (!uid || !isOfflineSupported()) return "";
  if (artObjectUrlCache.has(uid)) return artObjectUrlCache.get(uid) || "";
  try {
    const artCache = await caches.open(OFFLINE_ART_CACHE_NAME);
    const match = await artCache.match(artCacheUrlFor(uid));
    if (!match || match.type === "opaque") {
      artObjectUrlCache.set(uid, "");
      return "";
    }
    const blob = await match.blob();
    if (!blob || blob.size < 64) {
      artObjectUrlCache.set(uid, "");
      return "";
    }
    const url = URL.createObjectURL(blob);
    artObjectUrlCache.set(uid, url);
    return url;
  } catch {
    return "";
  }
}

export function formatBytes(bytes) {
  const n = Math.max(0, Number(bytes) || 0);
  if (n < 1024) return `${Math.round(n)} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function formatSpeed(bytesPerSec) {
  const n = Math.max(0, Number(bytesPerSec) || 0);
  if (n < 1024) return `${Math.round(n)} B/s`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function getActiveDownloads() {
  return [...activeDownloads.values()].map(({ controller: _c, ...rest }) => rest);
}

export function cancelOfflineDownload(uid) {
  const job = activeDownloads.get(uid);
  if (!job) return false;
  try {
    job.controller.abort();
  } catch {
    /* noop */
  }
  return true;
}

export function totalOfflineBytes() {
  let sum = 0;
  for (const item of state.offline.values()) {
    sum += Number(item.sizeBytes) || 0;
  }
  return sum;
}

let offlineResetEpoch = 0;

function isRejectedNonAudioMime(mime) {
  const m = String(mime || "").toLowerCase();
  if (!m) return false;
  return (
    m.startsWith("text/") ||
    m.includes("json") ||
    m.includes("html") ||
    m.includes("xml") ||
    m.startsWith("image/")
  );
}

async function hasValidAudioSignature(blob) {
  try {
    const head = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
    if (head.length < 4) return false;
    // WebM / Matroska (EBML: 1A 45 DF A3)
    if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return true;
    // Ogg ("OggS")
    if (head[0] === 0x4f && head[1] === 0x67 && head[2] === 0x67 && head[3] === 0x53) return true;
    // MP4 / M4A ("ftyp" at offset 4)
    if (head.length >= 8 && head[4] === 0x66 && head[5] === 0x74 && head[6] === 0x79 && head[7] === 0x70) return true;
    // MP3 ("ID3" or frame sync FF FB / FF F3 / FF F2 / FF E3)
    if (head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) return true;
    if (head[0] === 0xff && (head[1] & 0xe0) === 0xe0) return true;
    // FLAC ("fLaC")
    if (head[0] === 0x66 && head[1] === 0x4c && head[2] === 0x61 && head[3] === 0x43) return true;
    // WAV ("RIFF")
    if (head[0] === 0x52 && head[1] === 0x49 && head[2] === 0x46 && head[3] === 0x46) return true;
    return false;
  } catch {
    return false;
  }
}

function extractAudioInfoFromHeaders(headers, mime) {
  if (!headers) return null;
  const codec = String(headers.get("x-sonora-codec") || "").trim().toUpperCase();
  const abrRaw = Number(headers.get("x-sonora-bitrate"));
  const asrRaw = Number(headers.get("x-sonora-samplerate"));
  const loudRaw = headers.get("x-sonora-loudness");
  const abr = Number.isFinite(abrRaw) && abrRaw > 0 ? Math.round(abrRaw) : 0;
  const asr = Number.isFinite(asrRaw) && asrRaw > 0 ? Math.round(asrRaw) : 0;
  const loudnessNum = loudRaw !== null && loudRaw !== "" ? Number(loudRaw) : NaN;
  const loudnessDb = Number.isFinite(loudnessNum) ? loudnessNum : null;
  if (!codec && abr <= 0) return null;
  const ext = mime.includes("webm") ? "webm" : mime.includes("mp4") ? "m4a" : mime.includes("mpeg") ? "mp3" : "";
  return { codec, abr, asr, ext, loudnessDb };
}

export async function downloadTrackOffline(track) {
  if (!track?.uid) return { ok: false, reason: "invalid" };
  if (!isOfflineSupported()) {
    return { ok: false, reason: "unsupported", message: "Tu navegador no admite guardado sin conexión." };
  }
  if (isOfflineBusy(track.uid)) {
    return { ok: false, reason: "busy" };
  }
  if (isOfflineSaved(track.uid)) {
    return { ok: true, already: true };
  }

  const url = streamUrlFor(track);
  if (!url) return { ok: false, reason: "no_url", message: "No se encontró el enlace de audio." };

  const myEpoch = offlineResetEpoch;
  const controller = new AbortController();
  const job = {
    uid: track.uid,
    track: { ...track },
    loadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    percent: null,
    phase: "connecting",
    startedAt: Date.now(),
    controller,
  };

  activeDownloads.set(track.uid, job);
  state.offlineBusy.add(track.uid);
  emit("offlinechange", { uid: track.uid, busy: true });
  emit("offlineprogress", { uid: track.uid });

  try {
    const response = await fetch(url, { mode: "cors", credentials: "omit", signal: controller.signal });
    if (!response.ok) {
      throw new Error(`El servidor respondió ${response.status}.`);
    }

    const contentLength = Number(response.headers.get("content-length")) || 0;
    const headerMime = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    if (isRejectedNonAudioMime(headerMime)) {
      throw new Error("El servidor devolvió un formato que no es audio.");
    }
    const savedAudioInfo = extractAudioInfoFromHeaders(response.headers, headerMime);
    job.totalBytes = contentLength > 0 ? contentLength : 0;
    job.phase = "downloading";
    emit("offlineprogress", { uid: track.uid });

    let blob;
    if (response.body && typeof response.body.getReader === "function") {
      const reader = response.body.getReader();
      const chunks = [];
      let lastTickTime = performance.now();
      let lastTickBytes = 0;
      let lastEmitTime = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value && value.byteLength) {
          chunks.push(value);
          job.loadedBytes += value.byteLength;

          const now = performance.now();
          const dtSec = (now - lastTickTime) / 1000;
          if (dtSec >= 0.25) {
            const instBps = (job.loadedBytes - lastTickBytes) / dtSec;
            job.speedBps = job.speedBps > 0 ? job.speedBps * 0.45 + instBps * 0.55 : instBps;
            lastTickTime = now;
            lastTickBytes = job.loadedBytes;
          }
          if (job.totalBytes > 0) {
            job.percent = Math.min(100, Math.round((job.loadedBytes / job.totalBytes) * 100));
          }
          if (now - lastEmitTime >= 150) {
            lastEmitTime = now;
            emit("offlineprogress", { uid: track.uid });
          }
        }
      }

      const elapsedSec = Math.max(0.05, (Date.now() - job.startedAt) / 1000);
      if (!job.speedBps && job.loadedBytes > 0) {
        job.speedBps = job.loadedBytes / elapsedSec;
      }
      job.percent = 100;
      job.phase = "saving";
      emit("offlineprogress", { uid: track.uid });

      blob = new Blob(chunks, {
        type: headerMime && headerMime !== "application/octet-stream" ? headerMime : "audio/mp4",
      });
    } else {
      blob = await response.blob();
      job.loadedBytes = blob?.size || 0;
      job.totalBytes = job.loadedBytes;
      job.percent = 100;
      job.phase = "saving";
      emit("offlineprogress", { uid: track.uid });
    }

    if (!blob || blob.size < 1024) {
      throw new Error("El archivo de audio llegó vacío o incompleto.");
    }
    if (job.totalBytes > 0 && blob.size < job.totalBytes) {
      throw new Error("La descarga de audio llegó incompleta (archivo truncado).");
    }
    const mime =
      (blob.type && blob.type !== "application/octet-stream" ? blob.type : headerMime) || "audio/mp4";
    if (isRejectedNonAudioMime(mime) || !(await hasValidAudioSignature(blob))) {
      throw new Error("El archivo descargado no contiene audio válido.");
    }
    if (myEpoch !== offlineResetEpoch || controller.signal.aborted) {
      return { ok: false, reason: "cancelled", message: "Descarga cancelada." };
    }
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    const cacheResponse = new Response(blob, {
      status: 200,
      headers: {
        "Content-Type": mime,
        "Content-Length": String(blob.size),
      },
    });
    await cache.put(cacheUrlFor(track.uid), cacheResponse);
    // Respaldo persistente en IndexedDB (Android conserva IndexedDB al actualizar el APK).
    requestPersistentStorageOnce();
    await idbPutAudio(track.uid, blob, mime);
    if (myEpoch !== offlineResetEpoch || controller.signal.aborted) {
      await cache.delete(cacheUrlFor(track.uid)).catch(() => {});
      await idbDeleteAudio(track.uid).catch(() => {});
      return { ok: false, reason: "cancelled", message: "Descarga cancelada." };
    }

    const existingDuration = Math.round(Number(track.duration) || 0);
    const detectedDuration = existingDuration > 0 ? existingDuration : await probeBlobDuration(blob);
    const artCached = await cacheOfflineArtwork(track.uid, track.artwork);

    state.offline.set(track.uid, {
      ...track,
      duration: detectedDuration || existingDuration || 0,
      savedAt: Date.now(),
      sizeBytes: blob.size,
      mime,
      ...(artCached ? { artCached: true } : {}),
      ...(savedAudioInfo ? { audioInfo: savedAudioInfo } : {}),
    });
    saveOfflineMeta();
    if (detectedDuration > 0) {
      updateTrackDuration(track.uid, detectedDuration);
    }
    // Guarda también la letra en caché local en segundo plano para tenerla sin conexión.
    if (typeof document !== "undefined" && track?.title) {
      fetchLyrics(track).catch(() => {});
    }
    // En PC, guarda también una copia legible en la carpeta Música/Sonora.
    mirrorOfflineTrackToPcFolder(track, blob, mime).catch(() => {});
    return { ok: true, sizeBytes: blob.size };
  } catch (error) {
    if (error?.name === "AbortError" || controller.signal.aborted) {
      return { ok: false, reason: "cancelled", message: "Descarga cancelada." };
    }
    const msg = error?.message || "No se pudo descargar el audio. Comprueba la conexión o el backend local.";
    return { ok: false, reason: "fetch_failed", message: msg };
  } finally {
    activeDownloads.delete(track.uid);
    state.offlineBusy.delete(track.uid);
    emit("offlineprogress", { uid: track.uid });
    emit("offlinechange", { uid: track.uid, busy: false });
  }
}

export async function removeOfflineTrack(uid) {
  if (!uid) return false;
  const existed = state.offline.delete(uid);
  saveOfflineMeta();
  if (isOfflineSupported()) {
    try {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      await cache.delete(cacheUrlFor(uid));
      const artCache = await caches.open(OFFLINE_ART_CACHE_NAME);
      await artCache.delete(artCacheUrlFor(uid));
    } catch {
      /* noop */
    }
  }
  await idbDeleteAudio(uid).catch(() => {});
  emit("offlinechange", { uid, removed: true });
  return existed;
}

export async function clearAllOffline() {
  offlineResetEpoch += 1;
  for (const job of activeDownloads.values()) {
    try {
      job.controller.abort();
    } catch {
      /* noop */
    }
  }
  activeDownloads.clear();
  state.offline.clear();
  state.offlineBusy.clear();
  saveOfflineMeta();
  if (isOfflineSupported()) {
    try {
      await caches.delete(OFFLINE_CACHE_NAME);
      await caches.delete(OFFLINE_ART_CACHE_NAME);
    } catch {
      /* noop */
    }
  }
  await idbClearAllAudio().catch(() => {});
  emit("offlineprogress", { cleared: true });
  emit("offlinechange", { cleared: true });
}

export async function downloadTracksBatch(tracks, { concurrency = 1, delayMs = 1500 } = {}) {
  const queue = (Array.isArray(tracks) ? tracks : []).filter((t) => t?.uid && !isOfflineSaved(t.uid) && !isOfflineBusy(t.uid));
  if (!queue.length) return { downloaded: 0, cancelled: 0, failed: 0 };
  const myEpoch = offlineResetEpoch;
  let downloaded = 0;
  let cancelled = 0;
  let failed = 0;
  let cursor = 0;
  const worker = async () => {
    while (cursor < queue.length) {
      if (myEpoch !== offlineResetEpoch) break;
      const idx = cursor;
      cursor += 1;
      const res = await downloadTrackOffline(queue[idx]);
      if (res.ok) downloaded += 1;
      else if (res.reason === "cancelled" || res.reason === "aborted") cancelled += 1;
      else if (res.reason !== "busy") failed += 1;
      if (delayMs > 0 && cursor < queue.length && myEpoch === offlineResetEpoch) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }
  };
  const workers = Array.from({ length: Math.min(concurrency, queue.length) }, () => worker());
  await Promise.all(workers);
  return { downloaded, cancelled, failed };
}

/**
 * Devuelve un ObjectURL listo para <audio src="..."> si la pista está guardada
 * en la caché sin conexión. Si el navegador borró la caché, limpia los metadatos.
 */
export async function getOfflineObjectUrl(uid) {
  if (!uid || !isOfflineSupported() || !isOfflineSaved(uid)) return "";
  try {
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    const match = await cache.match(cacheUrlFor(uid));
    if (match) {
      const blob = await match.blob();
      if (blob && blob.size >= 1024) return URL.createObjectURL(blob);
    }
    // Si Android limpió Cache API tras actualizar el APK, recuperamos desde IndexedDB persistente.
    const backup = await idbGetAudio(uid);
    if (backup?.blob && backup.blob.size >= 1024) {
      try {
        await cache.put(
          cacheUrlFor(uid),
          new Response(backup.blob, {
            status: 200,
            headers: {
              "Content-Type": backup.mime || backup.blob.type || "audio/mp4",
              "Content-Length": String(backup.blob.size),
            },
          })
        );
      } catch {
        /* noop */
      }
      return URL.createObjectURL(backup.blob);
    }
    state.offline.delete(uid);
    saveOfflineMeta();
    emit("offlinechange", { uid, evicted: true });
    return "";
  } catch {
    return "";
  }
}

/**
 * Devuelve el Blob + MIME de una pista guardada sin conexión (Cache API o IndexedDB).
 */
export async function getOfflineAudioBlob(uid) {
  if (!uid || !isOfflineSaved(uid)) return null;
  try {
    if (isOfflineSupported()) {
      const cache = await caches.open(OFFLINE_CACHE_NAME);
      const match = await cache.match(cacheUrlFor(uid));
      if (match) {
        const blob = await match.blob();
        if (blob && blob.size >= 1024) {
          return { blob, mime: match.headers.get("Content-Type") || blob.type || "audio/mp4" };
        }
      }
    }
    const backup = await idbGetAudio(uid);
    if (backup?.blob && backup.blob.size >= 1024) {
      return { blob: backup.blob, mime: backup.mime || backup.blob.type || "audio/mp4" };
    }
  } catch {
    /* noop */
  }
  return null;
}

/**
 * Guarda una copia legible y permanente del audio descargado en la carpeta
 * real de Música/Sonora del dispositivo (Windows/PC vía server/app.py y
 * Android vía LocalSonoraServer.kt + MediaStore).
 */
export async function mirrorOfflineTrackToPcFolder(track, blob, mime = "") {
  if (typeof window === "undefined") return null;
  if (!track || !blob || blob.size < 1024) return null;
  const base = getBackendBase();
  if (!base) return null;
  const params = new URLSearchParams({
    title: String(track.title || ""),
    artist: String(track.artist || ""),
    mime: String(mime || blob.type || ""),
  });
  try {
    const resp = await fetch(`${base}/api/offline/save-file?${params.toString()}`, {
      method: "POST",
      headers: { "Content-Type": mime || blob.type || "application/octet-stream" },
      body: blob,
    });
    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    return data && data.ok ? data : null;
  } catch {
    return null;
  }
}

let durationRepairRunning = false;

/**
 * Autocuración local (100% sin internet): lee la duración real de los archivos
 * ya descargados en caché cuya duración quedó en 0:00 (por ejemplo, importados
 * desde Google Takeout) y actualiza Descargas, Favoritos, Listas y Cola.
 */
export async function repairMissingOfflineDurations() {
  if (durationRepairRunning || !isOfflineSupported()) return 0;
  const targets = [...state.offline.values()].filter((t) => t?.uid && !(Number(t.duration) > 0));
  if (!targets.length) return 0;
  durationRepairRunning = true;
  let fixed = 0;
  try {
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    for (const item of targets) {
      if (!state.offline.has(item.uid)) continue;
      try {
        const match = await cache.match(cacheUrlFor(item.uid));
        if (!match) continue;
        const blob = await match.blob();
        const dur = await probeBlobDuration(blob, 2200);
        if (dur > 0 && updateTrackDuration(item.uid, dur)) {
          fixed += 1;
        }
      } catch {
        /* continuar con la siguiente pista */
      }
      // Ceder el hilo principal brevemente para mantener la interfaz a 60 fps.
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } catch {
    /* noop */
  } finally {
    durationRepairRunning = false;
  }
  return fixed;
}

/**
 * Comprueba silenciosamente que los archivos registrados en state.offline
 * sigan existiendo en la caché local (por si el sistema operativo liberó espacio).
 */
export async function verifyOfflineCacheIntegrity() {
  if (!isOfflineSupported() || !state.offline.size) return 0;
  requestPersistentStorageOnce();
  try {
    const cache = await caches.open(OFFLINE_CACHE_NAME);
    const keys = await cache.keys();
    const presentUrls = new Set(keys.map((req) => req.url));
    const idbKeys = await idbHasKeySet();
    let removed = 0;
    for (const uid of [...state.offline.keys()]) {
      const inCache = presentUrls.has(cacheUrlFor(uid));
      const inIdb = Boolean(idbKeys && idbKeys.has(uid));
      if (!inCache && !inIdb) {
        state.offline.delete(uid);
        removed += 1;
      }
    }
    if (removed > 0) {
      saveOfflineMeta();
      emit("offlinechange", { evictedCount: removed });
    }
    return removed;
  } catch {
    return 0;
  }
}

/* --------------------- P-009: Archivos de música locales ---------------------- */

const LOCAL_AUDIO_EXT_RE = /\.(mp3|flac|m4a|aac|ogg|opus|wav|webm)$/i;

function hashLocalFileKey(name, size) {
  const input = `${String(name || "").toLowerCase()}|${Number(size) || 0}`;
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function parseLocalFileMeta(filename) {
  const extMatch = String(filename || "").match(LOCAL_AUDIO_EXT_RE);
  const codec = extMatch ? extMatch[1].toUpperCase() : "AUDIO";
  const base = String(filename || "Archivo local").replace(LOCAL_AUDIO_EXT_RE, "").trim();
  // Quita prefijos de número de pista ("01 - ", "02. ")
  const cleaned = base.replace(/^\d{1,3}\s*[-._)]\s*/, "").trim();
  const dashIdx = cleaned.indexOf(" - ");
  if (dashIdx > 1 && dashIdx < cleaned.length - 3) {
    return {
      artist: cleaned.slice(0, dashIdx).trim() || "Archivo local",
      title: cleaned.slice(dashIdx + 3).trim() || cleaned,
      codec,
    };
  }
  return {
    artist: "Archivo local",
    title: cleaned || "Pista local",
    codec,
  };
}

/**
 * Importa archivos de audio locales (MP3, FLAC, M4A, OGG/OPUS, WAV, AAC)
 * directamente a la biblioteca sin conexión (IndexedDB + Cache API), listos
 * para reproducirse con el ecualizador de 10 bandas y añadirse a playlists.
 */
export async function importLocalAudioFiles(fileList) {
  const files = Array.from(fileList || []);
  const imported = [];
  let skipped = 0;
  if (!files.length) return { imported: 0, skipped: 0, tracks: [] };

  requestPersistentStorageOnce();
  let cache = null;
  if (isOfflineSupported()) {
    try {
      cache = await caches.open(OFFLINE_CACHE_NAME);
    } catch {
      cache = null;
    }
  }

  for (const file of files) {
    const isAudioMime = typeof file?.type === "string" && file.type.startsWith("audio/");
    const isAudioExt = LOCAL_AUDIO_EXT_RE.test(file?.name || "");
    if (!file || (!isAudioMime && !isAudioExt) || file.size < 1024) {
      skipped += 1;
      continue;
    }

    const id = `f-${hashLocalFileKey(file.name, file.size)}`;
    const uid = `local:${id}`;
    const { title, artist, codec } = parseLocalFileMeta(file.name);
    const mime = file.type || (codec === "FLAC" ? "audio/flac" : codec === "MP3" ? "audio/mpeg" : "audio/mp4");
    const duration = await probeBlobDuration(file, 2600);

    try {
      await idbPutAudio(uid, file, mime);
      if (cache) {
        await cache.put(
          cacheUrlFor(uid),
          new Response(file, {
            status: 200,
            headers: {
              "Content-Type": mime,
              "Content-Length": String(file.size),
            },
          })
        );
      }
      const track = {
        uid,
        id,
        source: "local",
        localFile: true,
        title,
        artist,
        album: "Archivos locales",
        artwork: "",
        duration,
        streamUrl: "local-offline",
        savedAt: Date.now(),
        sizeBytes: file.size,
        mimeType: mime,
        audioInfo: {
          codec,
          bitrate: duration > 0 ? Math.round((file.size * 8) / duration / 1000) : 0,
        },
      };
      state.offline.set(uid, track);
      imported.push(track);
    } catch {
      skipped += 1;
    }
  }

  if (imported.length) {
    saveOfflineMeta();
    emit("offlinechange", { importedLocal: imported.length });
  }
  return { imported: imported.length, skipped, tracks: imported };
}

/* ------------------ P-008: Descargas inteligentes en Wi-Fi -------------------- */

let smartDownloadRunning = false;

export function isSmartDownloadNetworkAllowed() {
  if (isAppOffline()) return false;
  try {
    const conn = navigator?.connection || navigator?.mozConnection || navigator?.webkitConnection;
    if (!conn) return true;
    if (conn.saveData === true) return false;
    const t = String(conn.type || "").toLowerCase();
    if (t === "cellular" || t === "none") return false;
    return true;
  } catch {
    return true;
  }
}

export function getSmartDownloadCandidates(limit = state.settings.smartDownloadsLimit || 20) {
  const cap = Math.max(5, Math.min(50, Number(limit) || 20));
  const dismissed = state.taste?.dismissed || {};
  const scored = new Map();

  for (const entry of Object.values(state.taste?.tracks || {})) {
    const t = entry?.track;
    if (!t?.uid || t.source !== "youtube" || dismissed[t.uid]) continue;
    const plays = Number(entry.plays) || 0;
    const skips = Number(entry.skips) || 0;
    const replays = Number(entry.replays) || 0;
    if (plays < 1 || skips > plays) continue;
    const score = plays * 2 + replays * 3 + (entry.completionAvg ?? 0.75) * 2;
    scored.set(t.uid, { track: t, score });
  }

  for (const fav of favoriteTracks()) {
    if (!fav?.uid || fav.source !== "youtube" || dismissed[fav.uid]) continue;
    const existing = scored.get(fav.uid);
    if (existing) existing.score += 4;
    else scored.set(fav.uid, { track: fav, score: 4 });
  }

  return [...scored.values()]
    .sort((a, b) => b.score - a.score)
    .slice(0, cap)
    .map((x) => x.track);
}

/**
 * Descarga automáticamente en segundo plano (solo en Wi-Fi) tus canciones más
 * repetidas hasta el límite configurado en Ajustes.
 */
export async function runSmartDownloads({ force = false, maxPerRun = 6 } = {}) {
  if (smartDownloadRunning) return { ok: false, reason: "busy", downloaded: 0 };
  if (!force && !state.settings.smartDownloads) return { ok: false, reason: "disabled", downloaded: 0 };
  if (isAppOffline()) return { ok: false, reason: "offline", downloaded: 0 };
  if (!force && !isSmartDownloadNetworkAllowed()) return { ok: false, reason: "cellular", downloaded: 0 };

  const limit = Number(state.settings.smartDownloadsLimit) || 20;
  const candidates = getSmartDownloadCandidates(limit);
  const pending = candidates.filter((t) => t?.uid && !isOfflineSaved(t.uid) && !isOfflineBusy(t.uid));
  if (!pending.length) {
    return { ok: true, reason: "up-to-date", downloaded: 0, totalTargets: candidates.length };
  }

  smartDownloadRunning = true;
  try {
    const slice = force ? pending : pending.slice(0, maxPerRun);
    const summary = await downloadTracksBatch(slice, { concurrency: 1, delayMs: 1400 });
    return { ok: true, ...summary, pendingRemaining: Math.max(0, pending.length - slice.length), totalTargets: candidates.length };
  } finally {
    smartDownloadRunning = false;
  }
}
