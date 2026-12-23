// Sonora — descargas sin conexión para la Zona Video (soporta 360p/480p/720p/1080p/2K/4K).
// Guarda los archivos en CacheStorage ("sonora-offline-video-v1") y metadatos en "sonora:video:v1:offline".

import { emit } from "./bus.js";
import { streamUrlFor, videoStreamUrlFor } from "./api.js";
import { normalizeVideoMeta, saveOfflineVideosList, videoState } from "./video-store.js";

export const OFFLINE_VIDEO_CACHE = "sonora-offline-video-v1";

const activeDownloads = new Map(); // id -> { controller, percent, loadedBytes, totalBytes, quality }

function videoCacheKeyFor(id) {
  return `./offline-video/${encodeURIComponent(String(id || "").trim())}`;
}

function audioCacheKeyFor(id) {
  return `./offline-video-audio/${encodeURIComponent(String(id || "").trim())}`;
}

export function isVideoOfflineSaved(id) {
  return videoState.offlineVideos.some((v) => v.id === id);
}

export function isVideoDownloading(id) {
  return activeDownloads.has(id);
}

export function getVideoDownloadState(id) {
  return activeDownloads.get(id) || null;
}

export function getActiveVideoDownloads() {
  return [...activeDownloads.values()].map((d) => ({
    id: d.video.id,
    video: d.video,
    quality: d.quality,
    percent: d.percent,
    loadedBytes: d.loadedBytes,
    totalBytes: d.totalBytes,
    speedBps: d.speedBps,
  }));
}

export function formatVideoSpeed(bps) {
  const n = Number(bps) || 0;
  if (n <= 0) return "";
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB/s`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB/s`;
}

export function totalOfflineVideoBytes() {
  return videoState.offlineVideos.reduce((acc, v) => acc + (Number(v.bytes) || 0), 0);
}

export function formatVideoBytes(bytes) {
  const n = Number(bytes) || 0;
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

async function fetchBlobWithProgress(url, { signal, expectedPrefix = "video/", onProgress }) {
  const resp = await fetch(url, { signal, cache: "no-store" });
  if (!resp.ok) {
    throw new Error(`El servidor respondió ${resp.status} al descargar.`);
  }
  const contentType = (resp.headers.get("content-type") || "").toLowerCase();
  if (
    expectedPrefix &&
    !contentType.startsWith(expectedPrefix) &&
    !contentType.includes("octet-stream") &&
    !(expectedPrefix === "audio/" && contentType.startsWith("video/"))
  ) {
    throw new Error("La fuente no devolvió un archivo multimedia válido.");
  }
  const totalBytes = Number(resp.headers.get("content-length") || 0) || 0;
  let blob;
  if (resp.body && typeof resp.body.getReader === "function") {
    const reader = resp.body.getReader();
    const chunks = [];
    let loaded = 0;
    let lastPct = -1;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        loaded += value.byteLength;
        if (totalBytes > 0) {
          const pct = Math.min(99, Math.round((loaded / totalBytes) * 100));
          if (pct !== lastPct) {
            lastPct = pct;
            onProgress?.(pct, loaded, totalBytes);
          }
        }
      }
    }
    blob = new Blob(chunks, { type: contentType || (expectedPrefix === "audio/" ? "audio/webm" : "video/mp4") });
  } else {
    blob = await resp.blob();
  }
  if (!blob || blob.size < 2048) {
    throw new Error("El archivo descargado está vacío o incompleto.");
  }
  return {
    blob,
    contentType: blob.type || contentType,
    qualityHeader: resp.headers.get("x-sonora-video-quality") || "",
  };
}

export async function downloadVideoOffline(rawVideo, { quality = "720p", videoOnly = null } = {}) {
  const clean = normalizeVideoMeta(rawVideo);
  if (!clean) throw new Error("Video no válido.");
  if (typeof caches === "undefined") {
    throw new Error("Este navegador no permite guardar videos sin conexión.");
  }
  if (activeDownloads.has(clean.id)) {
    return videoState.offlineVideos.find((v) => v.id === clean.id) || clean;
  }

  const chosenQ = String(quality || "720p").trim().toLowerCase();
  const qInfo = (videoState.availableQualities || []).find((q) => q.quality.toLowerCase() === chosenQ);
  const needsSeparateAudio = videoOnly !== null ? Boolean(videoOnly) : Boolean(qInfo?.videoOnly);

  const controller = new AbortController();
  const startedAt = Date.now();
  const stateObj = {
    controller,
    video: clean,
    percent: 0,
    loadedBytes: 0,
    totalBytes: 0,
    speedBps: 0,
    quality: chosenQ,
  };
  activeDownloads.set(clean.id, stateObj);
  emit("video:offlinechange", { id: clean.id, status: "downloading", percent: 0 });

  try {
    const vRes = await fetchBlobWithProgress(videoStreamUrlFor(clean.id, chosenQ), {
      signal: controller.signal,
      expectedPrefix: "video/",
      onProgress: (pct, loaded, total) => {
        const elapsedSec = Math.max(0.25, (Date.now() - startedAt) / 1000);
        const scaled = needsSeparateAudio ? Math.round(pct * 0.85) : pct;
        stateObj.percent = scaled;
        stateObj.loadedBytes = loaded;
        stateObj.totalBytes = total;
        stateObj.speedBps = loaded / elapsedSec;
        emit("video:offlinechange", { id: clean.id, status: "downloading", percent: scaled });
      },
    });

    const cache = await caches.open(OFFLINE_VIDEO_CACHE);
    await cache.put(
      videoCacheKeyFor(clean.id),
      new Response(vRes.blob, {
        status: 200,
        headers: { "Content-Type": vRes.contentType || "video/mp4", "Content-Length": String(vRes.blob.size) },
      })
    );

    let totalSavedBytes = vRes.blob.size;
    if (needsSeparateAudio) {
      const aRes = await fetchBlobWithProgress(streamUrlFor({ source: "youtube", id: clean.id }), {
        signal: controller.signal,
        expectedPrefix: "audio/",
        onProgress: (pct) => {
          const scaled = 85 + Math.round(pct * 0.14);
          stateObj.percent = scaled;
          emit("video:offlinechange", { id: clean.id, status: "downloading", percent: scaled });
        },
      });
      await cache.put(
        audioCacheKeyFor(clean.id),
        new Response(aRes.blob, {
          status: 200,
          headers: { "Content-Type": aRes.contentType || "audio/webm", "Content-Length": String(aRes.blob.size) },
        })
      );
      totalSavedBytes += aRes.blob.size;
    } else {
      await cache.delete(audioCacheKeyFor(clean.id));
    }

    const entry = {
      ...clean,
      bytes: totalSavedBytes,
      quality: vRes.qualityHeader || chosenQ,
      dualAudio: needsSeparateAudio,
      savedAt: Date.now(),
    };
    const nextList = [entry, ...videoState.offlineVideos.filter((v) => v.id !== clean.id)];
    saveOfflineVideosList(nextList);
    emit("video:offlinechange", { id: clean.id, status: "saved", entry });
    return entry;
  } catch (err) {
    emit("video:offlinechange", { id: clean.id, status: "error", message: err?.message || "" });
    throw err;
  } finally {
    activeDownloads.delete(clean.id);
  }
}

export function cancelVideoDownload(id) {
  const item = activeDownloads.get(id);
  if (item?.controller) {
    try { item.controller.abort(); } catch { /* noop */ }
    activeDownloads.delete(id);
    emit("video:offlinechange", { id, status: "cancelled" });
  }
}

export async function removeOfflineVideo(id) {
  cancelVideoDownload(id);
  if (typeof caches !== "undefined") {
    try {
      const cache = await caches.open(OFFLINE_VIDEO_CACHE);
      await cache.delete(videoCacheKeyFor(id));
      await cache.delete(audioCacheKeyFor(id));
    } catch { /* noop */ }
  }
  const nextList = videoState.offlineVideos.filter((v) => v.id !== id);
  saveOfflineVideosList(nextList);
  emit("video:offlinechange", { id, status: "removed" });
}

export async function getOfflineVideoMedia(id) {
  if (!id || typeof caches === "undefined") return null;
  try {
    const cache = await caches.open(OFFLINE_VIDEO_CACHE);
    const vHit = await cache.match(videoCacheKeyFor(id));
    if (!vHit) return null;
    const vBlob = await vHit.blob();
    if (!vBlob || vBlob.size < 1024) return null;
    const videoUrl = URL.createObjectURL(vBlob);
    let audioUrl = "";
    const aHit = await cache.match(audioCacheKeyFor(id));
    if (aHit) {
      const aBlob = await aHit.blob();
      if (aBlob && aBlob.size >= 1024) {
        audioUrl = URL.createObjectURL(aBlob);
      }
    }
    const meta = videoState.offlineVideos.find((v) => v.id === id);
    return { videoUrl, audioUrl, quality: meta?.quality || "Offline" };
  } catch {
    return null;
  }
}
