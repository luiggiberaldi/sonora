// Sonora — almacenamiento de audio sin conexión usando Cache API del navegador,
// con seguimiento en tiempo real de peso, progreso y velocidad de descarga.

import { isOfflineBusy, isOfflineSaved, saveOfflineMeta, state } from "./store.js";
import { streamUrlFor } from "./api.js";
import { emit } from "./bus.js";

export const OFFLINE_CACHE_NAME = "sonora-offline-audio-v1";

// Descargas activas en curso: uid -> { uid, track, loadedBytes, totalBytes, speedBps, percent, phase, startedAt, controller }
const activeDownloads = new Map();

export function isOfflineSupported() {
  return typeof window !== "undefined" && typeof window.caches !== "undefined";
}

function cacheUrlFor(uid) {
  return new URL(`./offline-audio/${encodeURIComponent(uid)}`, window.location.href).href;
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
    if (myEpoch !== offlineResetEpoch || controller.signal.aborted) {
      await cache.delete(cacheUrlFor(track.uid)).catch(() => {});
      return { ok: false, reason: "cancelled", message: "Descarga cancelada." };
    }

    state.offline.set(track.uid, {
      ...track,
      savedAt: Date.now(),
      sizeBytes: blob.size,
      mime,
      ...(savedAudioInfo ? { audioInfo: savedAudioInfo } : {}),
    });
    saveOfflineMeta();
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
    } catch {
      /* noop */
    }
  }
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
    } catch {
      /* noop */
    }
  }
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
    if (!match) {
      // El navegador podó la caché: sincronizamos los metadatos.
      state.offline.delete(uid);
      saveOfflineMeta();
      emit("offlinechange", { uid, evicted: true });
      return "";
    }
    const blob = await match.blob();
    if (!blob || blob.size < 1024) return "";
    return URL.createObjectURL(blob);
  } catch {
    return "";
  }
}
