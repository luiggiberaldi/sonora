// Sonora — Reproductor Sonora Pro (1080p / 2K / 4K con motor dual sincronizado + audio Hi-Fi).
// Si la calidad elegida es video-only (1080p/1440p/2160p), reproduce la imagen HD/4K en <video>
// sincronizada al milisegundo con el audio de máxima calidad en <audio id="sonoraVideoAudioEl">.

import { emit } from "./bus.js";
import { fetchVideoInfo, fetchVideoRelated, streamUrlFor, videoStreamUrlFor } from "./api.js";
import { pauseMusic } from "./audio.js";
import { toast } from "./ui.js";
import {
  getVideoProgress,
  normalizeVideoMeta,
  recordVideoProgress,
  recordVideoTasteSignal,
  updateVideoSettings,
  videoState,
} from "./video-store.js";
import { getOfflineVideoMedia, isVideoOfflineSaved } from "./video-offline.js";

let videoEl = null;
let audioEl = null;
let syncController = null;
let applyingSync = false;
let progressTimer = null;
let dualSyncTimer = null;
let stallWatchdogTimer = null;
let audioBufferingPausedVideo = false;
let audioRetryHandler = null;
let fallbackTriedQualities = new Set();
let loadSeq = 0;
let pinnedOnTop = false;
let docPipWin = null;
let stageHomeParent = null;
let stageHomeNextSibling = null;
let currentOfflineObjectUrl = "";
let currentOfflineAudioUrl = "";
let dualMode = false;
let activeQualityObj = null;
let userVolume = 0.9;
let userMuted = false;

export function setVideoSyncController(ctrl) {
  syncController = ctrl || null;
}

export function getVideoElement() {
  return videoEl;
}

export function getPlayerDoc() {
  return docPipWin && !docPipWin.closed ? docPipWin.document : document;
}

export function isVideoPlaying() {
  return Boolean(videoEl && !videoEl.paused && !videoEl.ended && videoState.currentVideo);
}

export function getActiveVideoQuality() {
  return activeQualityObj?.quality || "";
}

export function getVideoVolume() {
  return userVolume;
}

export function isVideoMuted() {
  return userMuted;
}

export function pauseVideoIfPlaying() {
  if (videoEl && !videoEl.paused) videoEl.pause();
  if (audioEl && !audioEl.paused) audioEl.pause();
  closeDocumentPiP();
  if (document.pictureInPictureElement && document.pictureInPictureElement === videoEl) {
    document.exitPictureInPicture().catch(() => {});
  }
}

export function pauseMusicIfPlaying() {
  pauseMusic?.();
}

function applyVolumeAndMute() {
  if (dualMode) {
    if (videoEl) videoEl.muted = true;
    if (audioEl) {
      audioEl.volume = userVolume;
      audioEl.muted = userMuted;
    }
  } else {
    if (audioEl) {
      audioEl.pause();
      audioEl.muted = true;
    }
    if (videoEl) {
      videoEl.volume = userVolume;
      videoEl.muted = userMuted;
    }
  }
  emit("video:volumechange", { volume: userVolume, muted: userMuted });
}

export function setVideoVolume(vol) {
  userVolume = Math.max(0, Math.min(1, Number(vol) || 0));
  if (userVolume > 0 && userMuted) userMuted = false;
  applyVolumeAndMute();
}

export function toggleVideoMute() {
  userMuted = !userMuted;
  applyVolumeAndMute();
}

function setKeepScreenOn(enabled) {
  try {
    if (window.SonoraAndroid && typeof window.SonoraAndroid.setKeepScreenOn === "function") {
      window.SonoraAndroid.setKeepScreenOn(Boolean(enabled));
    }
  } catch {
    // noop
  }
}

function updateMediaSession(video) {
  if (!video) return;
  try {
    const bridge = typeof window !== "undefined" ? window.SonoraAndroid : null;
    if (bridge && typeof bridge.updateMedia === "function") {
      const dur = Number.isFinite(videoEl?.duration) && videoEl.duration > 0 ? videoEl.duration : Number(video.duration) || 0;
      const pos = Number.isFinite(videoEl?.currentTime) ? videoEl.currentTime : 0;
      bridge.updateMedia(
        video.title || "Video",
        video.channel || "Sonora Video",
        video.thumbnail || "",
        Boolean(videoEl && !videoEl.paused),
        dur,
        pos
      );
    }
  } catch {
    // noop
  }
  if (!("mediaSession" in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: video.title || "Video",
      artist: video.channel || "Sonora Video",
      album: "Sonora Video",
      artwork: video.thumbnail ? [{ src: video.thumbnail, sizes: "480x360", type: "image/jpeg" }] : [],
    });
    navigator.mediaSession.setActionHandler("play", () => playActiveMedia());
    navigator.mediaSession.setActionHandler("pause", () => pauseActiveMedia());
    navigator.mediaSession.setActionHandler("seekbackward", () => seekVideoBy(-10));
    navigator.mediaSession.setActionHandler("seekforward", () => seekVideoBy(10));
    navigator.mediaSession.setActionHandler("nexttrack", () => playNextRelatedVideo());
    navigator.mediaSession.setActionHandler("previoustrack", () => playPrevHistoryVideo());
  } catch {
    // noop
  }
}

export function playNextRelatedVideo() {
  const next = videoState.relatedItems?.[0];
  if (next?.id) {
    toast(`Siguiente: ${next.title}`);
    playVideo(next);
    return true;
  }
  return false;
}

export function playPrevHistoryVideo() {
  if (videoEl && (videoEl.currentTime || 0) > 5) {
    seekVideoTo(0);
    return true;
  }
  const prev = videoState.history?.find((h) => h.id !== videoState.currentVideo?.id);
  if (prev?.id) {
    toast(`Anterior: ${prev.title}`);
    playVideo(prev);
    return true;
  }
  return false;
}

function clearStallWatchdog() {
  if (stallWatchdogTimer) {
    clearTimeout(stallWatchdogTimer);
    stallWatchdogTimer = null;
  }
}

function tryAutoQualityFallback(reason = "error") {
  if (!videoEl || !videoState.currentVideo || currentOfflineObjectUrl) return false;
  const curH = activeQualityObj?.height || 1080;
  const curQ = String(activeQualityObj?.quality || "").toLowerCase();
  if (curQ) fallbackTriedQualities.add(curQ);

  const ladder = reason === "audio_error" ? ["360p"] : ["720p", "480p", "360p"];
  const nextQ = ladder.find((q) => {
    const h = Number(q.replace(/[^0-9]/g, "")) || 360;
    return (reason === "audio_error" || h < curH) && !fallbackTriedQualities.has(q);
  });
  if (!nextQ) return false;

  fallbackTriedQualities.add(nextQ);
  clearStallWatchdog();
  const pos = Number.isFinite(videoEl.currentTime) ? videoEl.currentTime : 0;
  const nextObj = pickQualityFromList(videoState.availableQualities, nextQ);
  if (nextQ === "360p") nextObj.videoOnly = false;
  const seq = ++loadSeq;
  loadMediaSource({
    videoId: videoState.currentVideo.id,
    qualityObj: nextObj,
    resumeSec: pos,
    autoPlay: true,
    seq,
  });
  toast(
    nextQ === "360p"
      ? "Cambiando a 360p (pista combinada) para mantener el video fluido…"
      : `Bajando automáticamente a ${nextQ} para evitar cortes…`,
    "info",
    2600
  );
  emit("video:info", { video: videoState.currentVideo, qualities: videoState.availableQualities });
  return true;
}

function armStallWatchdog() {
  clearStallWatchdog();
  if (!videoState.currentVideo || currentOfflineObjectUrl) return;
  const expectedSeq = loadSeq;
  stallWatchdogTimer = setTimeout(() => {
    if (expectedSeq !== loadSeq || !videoEl || !videoState.currentVideo) return;
    const videoStuck = !videoEl.paused && videoEl.readyState < 3;
    const audioStuck = dualMode && audioEl && !audioEl.paused && audioEl.readyState < 3;
    if (videoStuck || audioStuck || audioBufferingPausedVideo) {
      if (!tryAutoQualityFallback("stall")) {
        try {
          const cur = videoEl.currentTime || 0;
          videoEl.currentTime = Math.max(0, cur - 0.1);
          playActiveMedia();
        } catch { /* noop */ }
      }
    }
  }, 12000);
}

function detachAudioRetry() {
  if (audioEl && audioRetryHandler) {
    audioEl.removeEventListener("canplay", audioRetryHandler);
    audioRetryHandler = null;
  }
}

function playActiveMedia() {
  if (!videoEl) return;
  pauseMusicIfPlaying();
  audioBufferingPausedVideo = false;
  detachAudioRetry();
  const p = videoEl.play();
  if (p && typeof p.catch === "function") {
    p.catch((err) => {
      if (err?.name === "NotAllowedError") {
        emit("video:autoplayblocked");
      }
    });
  }
  if (dualMode && audioEl) {
    if (Math.abs((audioEl.currentTime || 0) - (videoEl.currentTime || 0)) > 0.15) {
      try { audioEl.currentTime = videoEl.currentTime || 0; } catch { /* noop */ }
    }
    audioEl.playbackRate = videoEl.playbackRate || 1;
    const expectedSeq = loadSeq;
    const ap = audioEl.play();
    if (ap && typeof ap.catch === "function") {
      ap.catch((err) => {
        if (expectedSeq !== loadSeq) return;
        if (err?.name === "NotAllowedError") {
          // Evita que el video corra mudo si el navegador móvil bloqueó la pista de audio
          try { videoEl.pause(); } catch { /* noop */ }
          emit("video:autoplayblocked");
        } else if (dualMode && videoEl && !videoEl.paused) {
          // Si falló de forma transitoria (ej. AbortError mientras carga), reintentar al estar listo
          const retryFn = () => {
            audioRetryHandler = null;
            if (expectedSeq !== loadSeq || !dualMode || !videoEl || videoEl.paused || !audioEl.paused) return;
            try { audioEl.currentTime = videoEl.currentTime || 0; } catch { /* noop */ }
            audioEl.playbackRate = videoEl.playbackRate || 1;
            audioEl.play().catch((e2) => {
              if (e2?.name === "NotAllowedError") {
                try { videoEl.pause(); } catch { /* noop */ }
                emit("video:autoplayblocked");
              }
            });
          };
          audioRetryHandler = retryFn;
          audioEl.addEventListener("canplay", retryFn, { once: true });
        }
      });
    }
  }
}

function pauseActiveMedia() {
  clearStallWatchdog();
  detachAudioRetry();
  audioBufferingPausedVideo = false;
  if (videoEl) videoEl.pause();
  if (audioEl) audioEl.pause();
}

function pickQualityFromList(qualities, wanted) {
  const list = Array.isArray(qualities) ? qualities : [];
  const q = String(wanted || "recommended").trim().toLowerCase();
  if (!list.length) {
    const cleanQ = q === "recommended" || q === "auto" ? "recommended" : q;
    return { quality: cleanQ, height: Number(cleanQ.replace(/[^0-9]/g, "")) || 720, videoOnly: cleanQ !== "360p" };
  }
  if (q === "recommended" || q === "auto") {
    for (const target of ["1080p", "720p", "480p", "360p"]) {
      const hit = list.find((item) => item.quality === target);
      if (hit) return hit;
    }
    return list[0];
  }
  const exact = list.find((item) => item.quality.toLowerCase() === q);
  if (exact) return exact;
  const wantH = Number(q.replace(/[^0-9]/g, "")) || 720;
  return [...list].sort((a, b) => Math.abs((a.height || 0) - wantH) - Math.abs((b.height || 0) - wantH))[0];
}

export function initVideoPlayer(el, companionAudioEl = null) {
  if (!el || videoEl === el) return;
  videoEl = el;
  audioEl = companionAudioEl || document.getElementById("sonoraVideoAudioEl");

  videoEl.addEventListener("play", () => {
    pauseMusicIfPlaying();
    if (dualMode && audioEl && audioEl.paused) {
      try { audioEl.currentTime = videoEl.currentTime || 0; } catch { /* noop */ }
      audioEl.playbackRate = videoEl.playbackRate || 1;
      audioEl.play().catch(() => {});
    }
    setKeepScreenOn(!videoState.audioOnly);
    emit("video:playstate", { playing: true });
    if (!applyingSync && syncController?.onLocalVideoEvent) {
      syncController.onLocalVideoEvent("play");
    }
  });

  videoEl.addEventListener("pause", () => {
    // Si el video se pausó solo para esperar buffer del audio, JAMÁS pausar audioEl (evita bloqueo mudo total)
    if (audioBufferingPausedVideo) return;
    if (dualMode && audioEl && !audioEl.paused) audioEl.pause();
    setKeepScreenOn(false);
    if (videoState.currentVideo && videoEl.currentTime > 2) {
      recordVideoProgress(videoState.currentVideo, videoEl.currentTime);
    }
    emit("video:playstate", { playing: false });
    if (!applyingSync && syncController?.onLocalVideoEvent) {
      syncController.onLocalVideoEvent("pause");
    }
  });

  videoEl.addEventListener("waiting", () => {
    if (dualMode && audioEl && !audioEl.paused) audioEl.pause();
    emit("video:buffering", { buffering: true });
    armStallWatchdog();
  });

  videoEl.addEventListener("stalled", () => {
    if (!videoEl.paused) armStallWatchdog();
  });

  videoEl.addEventListener("loadeddata", () => {
    emit("video:frameready");
  });

  videoEl.addEventListener("canplay", () => {
    emit("video:buffering", { buffering: false });
    emit("video:frameready");
  });

  videoEl.addEventListener("playing", () => {
    clearStallWatchdog();
    audioBufferingPausedVideo = false;
    if (dualMode && audioEl && audioEl.paused) {
      try { audioEl.currentTime = videoEl.currentTime || 0; } catch { /* noop */ }
      audioEl.playbackRate = Number(videoState.settings.speed || 1) || 1;
      audioEl.play().catch((err) => {
        if (err?.name === "NotAllowedError") {
          try { videoEl.pause(); } catch { /* noop */ }
          emit("video:autoplayblocked");
        }
      });
    }
    emit("video:buffering", { buffering: false });
    emit("video:frameready");
  });

  if (audioEl) {
    const resumeVideoIfAudioReady = () => {
      clearStallWatchdog();
      if (dualMode && audioBufferingPausedVideo && videoEl && videoEl.paused && !audioEl.paused) {
        audioBufferingPausedVideo = false;
        try { videoEl.currentTime = audioEl.currentTime || 0; } catch { /* noop */ }
        videoEl.play().catch(() => {});
        emit("video:buffering", { buffering: false });
      }
    };
    audioEl.addEventListener("waiting", () => {
      if (!dualMode || !videoEl || videoEl.paused) return;
      audioBufferingPausedVideo = true;
      videoEl.pause();
      emit("video:buffering", { buffering: true });
      armStallWatchdog();
    });
    audioEl.addEventListener("stalled", () => {
      if (dualMode && !audioEl.paused) armStallWatchdog();
    });
    audioEl.addEventListener("playing", resumeVideoIfAudioReady);
    audioEl.addEventListener("canplay", () => {
      if (audioEl.readyState >= 3) resumeVideoIfAudioReady();
    });
    audioEl.addEventListener("error", () => {
      if (!dualMode || !videoState.currentVideo) return;
      tryAutoQualityFallback("audio_error");
    });
  }

  videoEl.addEventListener("seeking", () => {
    if (dualMode && audioEl && Number.isFinite(videoEl.currentTime)) {
      try { audioEl.currentTime = videoEl.currentTime; } catch { /* noop */ }
    }
  });

  videoEl.addEventListener("seeked", () => {
    if (dualMode && audioEl && Number.isFinite(videoEl.currentTime)) {
      try { audioEl.currentTime = videoEl.currentTime; } catch { /* noop */ }
    }
    if (!applyingSync && syncController?.onLocalVideoEvent) {
      syncController.onLocalVideoEvent("seek");
    }
  });

  videoEl.addEventListener("ratechange", () => {
    if (dualMode && audioEl) {
      audioEl.playbackRate = videoEl.playbackRate || 1;
    }
  });

  videoEl.addEventListener("timeupdate", () => {
    let bufferedSec = 0;
    try {
      if (videoEl.buffered && videoEl.buffered.length > 0) {
        bufferedSec = videoEl.buffered.end(videoEl.buffered.length - 1);
      }
    } catch {
      bufferedSec = 0;
    }
    emit("video:timeupdate", {
      currentTime: videoEl.currentTime || 0,
      duration: videoEl.duration || videoState.currentVideo?.duration || 0,
      buffered: bufferedSec,
    });
  });

  videoEl.addEventListener("ended", () => {
    if (audioEl) audioEl.pause();
    setKeepScreenOn(false);
    if (videoState.currentVideo) {
      recordVideoProgress(videoState.currentVideo, videoState.currentVideo.duration || 0);
      recordVideoTasteSignal(videoState.currentVideo, "complete");
    }
    emit("video:ended");
    if (syncController?.isInRoom?.()) return;
    if (videoState.settings.autoplay && videoState.relatedItems.length > 0) {
      const next = videoState.relatedItems[0];
      if (next) {
        toast(`A continuación: ${next.title}`);
        playVideo(next);
      }
    }
  });

  videoEl.addEventListener("error", () => {
    clearStallWatchdog();
    if (tryAutoQualityFallback("video_error")) return;
    emit("video:error", { message: "No se pudo reproducir en esta calidad. Prueba cambiar a 720p o 360p." });
  });

  if (dualSyncTimer) clearInterval(dualSyncTimer);
  dualSyncTimer = setInterval(() => {
    // El AUDIO es el reloj maestro: jamás cortamos ni saltamos audioEl durante reproducción.
    // Solo ajustamos suavemente videoEl para mantener sincronía perfecta sin distorsión sonora.
    if (!dualMode || !videoEl || !audioEl || videoEl.paused || audioEl.paused || videoEl.readyState < 2 || audioEl.readyState < 2) {
      return;
    }
    const baseRate = Number(videoState.settings.speed || 1) || 1;
    const drift = (videoEl.currentTime || 0) - (audioEl.currentTime || 0);
    if (Math.abs(drift) > 0.45) {
      try {
        videoEl.playbackRate = baseRate;
        videoEl.currentTime = audioEl.currentTime;
      } catch {
        // noop
      }
    } else if (Math.abs(drift) > 0.12) {
      const nudge = drift > 0 ? 0.97 : 1.03;
      const targetRate = Number((baseRate * nudge).toFixed(3));
      if (Math.abs(videoEl.playbackRate - targetRate) > 0.004) {
        videoEl.playbackRate = targetRate;
      }
    } else if (Math.abs(videoEl.playbackRate - baseRate) > 0.004) {
      videoEl.playbackRate = baseRate;
    }
  }, 600);

  if (progressTimer) clearInterval(progressTimer);
  progressTimer = setInterval(() => {
    if (videoEl && !videoEl.paused && videoState.currentVideo && videoEl.currentTime > 3) {
      recordVideoProgress(videoState.currentVideo, videoEl.currentTime);
    }
  }, 5000);
}

let prevVideoReadyHandler = null;
let prevAudioReadyHandler = null;

function detachPendingReadyHandlers() {
  if (videoEl && prevVideoReadyHandler) {
    videoEl.removeEventListener("loadedmetadata", prevVideoReadyHandler);
    videoEl.removeEventListener("canplay", prevVideoReadyHandler);
    prevVideoReadyHandler = null;
  }
  if (audioEl && prevAudioReadyHandler) {
    audioEl.removeEventListener("loadedmetadata", prevAudioReadyHandler);
    audioEl.removeEventListener("canplay", prevAudioReadyHandler);
    prevAudioReadyHandler = null;
  }
}

function loadMediaSource({ videoId, qualityObj, resumeSec = 0, autoPlay = true, offlineUrl = "", offlineAudioUrl = "", keepPiP = false, seq }) {
  if (!videoEl) return;
  detachPendingReadyHandlers();
  const speed = Number(videoState.settings.speed || 1) || 1;
  activeQualityObj = qualityObj;

  if ("preservesPitch" in videoEl) videoEl.preservesPitch = true;
  if (audioEl && "preservesPitch" in audioEl) audioEl.preservesPitch = true;

  if (offlineUrl) {
    const isDualOff = Boolean(offlineAudioUrl && audioEl);
    dualMode = isDualOff;
    applyVolumeAndMute();
    videoEl.src = offlineUrl;
    videoEl.playbackRate = speed;
    videoEl.load();
    if (isDualOff && audioEl) {
      audioEl.src = offlineAudioUrl;
      audioEl.playbackRate = speed;
      audioEl.load();
    } else if (audioEl) {
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
    }
  } else {
    const isDual = Boolean(qualityObj?.videoOnly && audioEl);
    dualMode = isDual;
    applyVolumeAndMute();
    videoEl.src = videoStreamUrlFor(videoId, qualityObj?.quality || "recommended");
    videoEl.playbackRate = speed;
    videoEl.load();

    if (isDual && audioEl) {
      audioEl.src = streamUrlFor({ source: "youtube", id: videoId });
      audioEl.playbackRate = speed;
      audioEl.load();
    } else if (audioEl) {
      audioEl.pause();
      audioEl.removeAttribute("src");
      audioEl.load();
    }
  }

  let started = false;
  const startPlaybackNow = () => {
    if (started || seq !== loadSeq) return;
    started = true;
    detachPendingReadyHandlers();
    if (resumeSec > 2 && (!videoEl.duration || resumeSec < videoEl.duration - 8)) {
      try {
        videoEl.currentTime = resumeSec;
        if (dualMode && audioEl) audioEl.currentTime = resumeSec;
      } catch { /* noop */ }
    }
    videoEl.playbackRate = speed;
    if (dualMode && audioEl) audioEl.playbackRate = speed;
    if (autoPlay) playActiveMedia();
    if (keepPiP && document.pictureInPictureEnabled && document.pictureInPictureElement !== videoEl) {
      videoEl.requestPictureInPicture?.().catch(() => {});
    }
    setTimeout(() => {
      applyingSync = false;
    }, 250);
  };

  const onVideoReady = () => {
    startPlaybackNow();
  };
  prevVideoReadyHandler = onVideoReady;
  videoEl.addEventListener("loadedmetadata", onVideoReady, { once: true });
  videoEl.addEventListener("canplay", onVideoReady, { once: true });
  if (videoEl.readyState >= 1) {
    startPlaybackNow();
  }
}

export async function playVideo(rawVideo, { startSec = null, fromSync = false, autoPlay = true } = {}) {
  const clean = normalizeVideoMeta(rawVideo);
  if (!clean) return;
  const seq = ++loadSeq;
  clearStallWatchdog();
  audioBufferingPausedVideo = false;
  fallbackTriedQualities = new Set();
  const wasInPiP = Boolean(videoEl && document.pictureInPictureElement === videoEl);

  if (videoEl && videoState.currentVideo && videoState.currentVideo.id !== clean.id) {
    const prevDur = videoEl.duration || videoState.currentVideo.duration || 0;
    const prevPos = videoEl.currentTime || 0;
    if (prevPos > 2 && prevPos < 15 && prevDur > 60) {
      recordVideoTasteSignal(videoState.currentVideo, "skip");
    } else if (prevDur > 0 && prevPos / prevDur >= 0.4) {
      recordVideoTasteSignal(videoState.currentVideo, "complete");
    }
  }
  pauseMusicIfPlaying();
  detachPendingReadyHandlers();
  pauseActiveMedia();
  // Limpiar pistas anteriores al instante para que nunca queden dos videos activos a la vez
  if (audioEl) {
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.load();
  }
  if (videoEl && !wasInPiP) {
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.load();
  }
  // Siempre iniciar cada video nuevo a velocidad normal 1x (evita quedarse pegado en 0.75x)
  if (Number(videoState.settings.speed || 1) !== 1) {
    updateVideoSettings({ speed: 1 });
  }
  if (docPipWin && !docPipWin.closed) {
    docPipWin.document.title = `${clean.title} — Sonora`;
  }
  videoState.currentVideo = clean;
  videoState.isMini = false;
  videoState.availableQualities = [];
  activeQualityObj = null;
  emit("video:loading", { video: clean });

  if (!fromSync && syncController?.onLocalVideoLoad) {
    const handled = syncController.onLocalVideoLoad(clean);
    if (handled === false) return;
  }

  const resumeSec = startSec !== null ? Math.max(0, Number(startSec) || 0) : getVideoProgress(clean.id);

  if (currentOfflineObjectUrl) {
    try { URL.revokeObjectURL(currentOfflineObjectUrl); } catch { /* noop */ }
    currentOfflineObjectUrl = "";
  }
  if (currentOfflineAudioUrl) {
    try { URL.revokeObjectURL(currentOfflineAudioUrl); } catch { /* noop */ }
    currentOfflineAudioUrl = "";
  }

  applyingSync = Boolean(fromSync);
  recordVideoProgress(clean, resumeSec);
  updateMediaSession(clean);

  // Relacionados aplazados 1200 ms para que 100% de CPU/red vaya a arrancar el video al instante
  setTimeout(() => {
    if (seq !== loadSeq) return;
    fetchVideoRelated({ id: clean.id, title: clean.title, channel: clean.channel, limit: 12 })
      .then((res) => {
        if (seq !== loadSeq) return;
        videoState.relatedItems = Array.isArray(res.items) ? res.items : [];
        emit("video:related", { items: videoState.relatedItems });
        const upNext = videoState.relatedItems[0];
        if (upNext?.id) {
          setTimeout(() => {
            if (videoState.currentVideo?.id === clean.id) {
              fetchVideoInfo(upNext.id).catch(() => {});
            }
          }, 2500);
        }
      })
      .catch(() => {
        if (seq !== loadSeq) return;
        videoState.relatedItems = [];
        emit("video:related", { items: [] });
      });
  }, 1200);

  // 1) Si el video está guardado offline, reproducir directo desde almacenamiento local (0 ms)
  if (isVideoOfflineSaved(clean.id)) {
    const offlineMedia = await getOfflineVideoMedia(clean.id);
    if (seq !== loadSeq) {
      if (offlineMedia?.videoUrl) { try { URL.revokeObjectURL(offlineMedia.videoUrl); } catch { /* noop */ } }
      if (offlineMedia?.audioUrl) { try { URL.revokeObjectURL(offlineMedia.audioUrl); } catch { /* noop */ } }
      return;
    }
    if (offlineMedia?.videoUrl) {
      currentOfflineObjectUrl = offlineMedia.videoUrl;
      currentOfflineAudioUrl = offlineMedia.audioUrl || "";
      loadMediaSource({
        videoId: clean.id,
        qualityObj: { quality: offlineMedia.quality || "Offline", height: 720, videoOnly: Boolean(offlineMedia.audioUrl) },
        resumeSec,
        autoPlay,
        offlineUrl: offlineMedia.videoUrl,
        offlineAudioUrl: offlineMedia.audioUrl || "",
        keepPiP: wasInPiP,
        seq,
      });
      emit("video:info", { video: clean, qualities: [] });
      return;
    }
  }

  // 2) Streaming online INMEDIATO (sin esperar await fetchVideoInfo primero):
  //    Arranca video + audio dentro del mismo clic para no perder el permiso de reproducción automática.
  const wantedQ = String(videoState.settings.quality || "recommended").trim().toLowerCase();
  const initialVideoOnly = wantedQ !== "360p";
  loadMediaSource({
    videoId: clean.id,
    qualityObj: { quality: wantedQ, height: wantedQ === "360p" ? 360 : 1080, videoOnly: initialVideoOnly },
    resumeSec,
    autoPlay,
    keepPiP: wasInPiP,
    seq,
  });

  // 3) En paralelo (compartiendo el mismo single-flight en el servidor): traer descripción y calidades reales
  fetchVideoInfo(clean.id)
    .then((info) => {
      if (seq !== loadSeq) return;
      const merged = {
        ...clean,
        title: info.title || clean.title,
        channel: info.channel || clean.channel,
        channelId: info.channelId || clean.channelId,
        duration: info.duration || clean.duration,
        views: info.views || clean.views,
        description: info.description || "",
        thumbnail: info.thumbnail || clean.thumbnail,
        uploaded: info.uploaded || clean.uploaded,
      };
      videoState.currentVideo = merged;
      videoState.availableQualities = Array.isArray(info.qualities) ? info.qualities : [];
      const picked = pickQualityFromList(videoState.availableQualities, wantedQ);
      activeQualityObj = picked;
      // Si el formato elegido realmente ya traía audio integrado (ej. solo había 360p), desactivar modo dual
      if (dualMode && !picked.videoOnly) {
        dualMode = false;
        applyVolumeAndMute();
      }
      updateMediaSession(merged);
      emit("video:info", { video: merged, qualities: videoState.availableQualities });
    })
    .catch(() => {
      if (seq !== loadSeq) return;
      emit("video:info", { video: clean, qualities: [] });
    });
}

export function setVideoQuality(quality) {
  const q = String(quality || "recommended").trim().toLowerCase();
  updateVideoSettings({ quality: q });
  if (!videoEl || !videoState.currentVideo || currentOfflineObjectUrl) return;
  const wasPlaying = !videoEl.paused;
  const pos = videoEl.currentTime || 0;
  const picked = pickQualityFromList(videoState.availableQualities, q);
  const seq = ++loadSeq;
  loadMediaSource({
    videoId: videoState.currentVideo.id,
    qualityObj: picked,
    resumeSec: pos,
    autoPlay: wasPlaying,
    seq,
  });
  const label = q === "recommended" || q === "auto" ? `Recomendada (${picked.quality})` : picked.quality;
  toast(`Calidad: ${label}`);
  emit("video:info", { video: videoState.currentVideo, qualities: videoState.availableQualities });
}

export function setVideoSpeed(speed) {
  const rate = Math.max(0.5, Math.min(2, Number(speed) || 1));
  updateVideoSettings({ speed: rate });
  if (videoEl) videoEl.playbackRate = rate;
  if (dualMode && audioEl) audioEl.playbackRate = rate;
  toast(`Velocidad ${rate}x`);
}

export function seekVideoTo(sec) {
  if (!videoEl || !Number.isFinite(videoEl.duration)) return;
  const target = Math.max(0, Math.min(videoEl.duration, Number(sec) || 0));
  videoEl.currentTime = target;
  if (dualMode && audioEl) {
    try { audioEl.currentTime = target; } catch { /* noop */ }
  }
}

export function seekVideoBy(deltaSec) {
  if (!videoEl || !Number.isFinite(videoEl.duration)) return;
  seekVideoTo((videoEl.currentTime || 0) + deltaSec);
  emit("video:seekfeedback", { delta: deltaSec });
}

export function toggleVideoPlay() {
  if (!videoEl || !videoState.currentVideo) return;
  if (videoEl.paused) playActiveMedia();
  else pauseActiveMedia();
}

export function toggleVideoAudioOnly() {
  videoState.audioOnly = !videoState.audioOnly;
  setKeepScreenOn(!videoState.audioOnly && isVideoPlaying());
  emit("video:audioonly", { active: videoState.audioOnly });
  toast(
    videoState.audioOnly
      ? "Modo Solo audio activo: puedes apagar la pantalla o seguir trabajando."
      : "Volviendo a vista con video."
  );
}

export function closeVideoPlayer() {
  clearStallWatchdog();
  detachAudioRetry();
  audioBufferingPausedVideo = false;
  if (currentOfflineObjectUrl) {
    try { URL.revokeObjectURL(currentOfflineObjectUrl); } catch { /* noop */ }
    currentOfflineObjectUrl = "";
  }
  if (currentOfflineAudioUrl) {
    try { URL.revokeObjectURL(currentOfflineAudioUrl); } catch { /* noop */ }
    currentOfflineAudioUrl = "";
  }
  if (videoEl) {
    if (videoState.currentVideo && videoEl.currentTime > 2) {
      recordVideoProgress(videoState.currentVideo, videoEl.currentTime);
    }
    videoEl.pause();
    videoEl.removeAttribute("src");
    videoEl.load();
  }
  if (audioEl) {
    audioEl.pause();
    audioEl.removeAttribute("src");
    audioEl.load();
  }
  dualMode = false;
  activeQualityObj = null;
  setKeepScreenOn(false);
  videoState.currentVideo = null;
  videoState.isMini = false;
  videoState.audioOnly = false;
  emit("video:closed");
}

/* ------------------ Ventana flotante (Document PiP Pro, Web PiP, PC .exe y Android) ------------------ */

function restoreStageFromDocPiP() {
  const stage = document.getElementById("vwPlayerStage") || docPipWin?.document?.getElementById("vwPlayerStage");
  if (stage && stageHomeParent) {
    stage.classList.remove("is-doc-pip");
    if (stageHomeNextSibling && stageHomeNextSibling.parentNode === stageHomeParent) {
      stageHomeParent.insertBefore(stage, stageHomeNextSibling);
    } else {
      stageHomeParent.prepend(stage);
    }
  }
  const placeholder = document.getElementById("vwPipPlaceholder");
  if (placeholder) placeholder.hidden = true;
  stageHomeParent = null;
  stageHomeNextSibling = null;
  docPipWin = null;
}

export function closeDocumentPiP() {
  if (docPipWin && !docPipWin.closed) {
    try {
      docPipWin.close();
    } catch {
      restoreStageFromDocPiP();
    }
  } else if (stageHomeParent) {
    restoreStageFromDocPiP();
  }
}

export async function togglePictureInPicture() {
  // 1) Android nativo (Picture-in-Picture del sistema)
  if (window.SonoraAndroid && typeof window.SonoraAndroid.enterPictureInPicture === "function") {
    try {
      if (window.SonoraAndroid.enterPictureInPicture()) {
        toast("Ventana flotante activada.");
        return true;
      }
    } catch { /* noop */ }
  }

  // 2) Document Picture-in-Picture (Chrome/Edge/WebView2): flota el Reproductor Sonora Pro real
  //    con volumen/silencio real en 1080p/4K, calidad redondeada y título real del video.
  if ("documentPictureInPicture" in window && window.documentPictureInPicture?.requestWindow) {
    if (docPipWin && !docPipWin.closed) {
      closeDocumentPiP();
      toast("Video de vuelta en Sonora.");
      return true;
    }
    const stage = document.getElementById("vwPlayerStage");
    if (stage && videoState.currentVideo) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 520,
          height: 300,
          disallowReturnToOpener: true,
        });
        docPipWin = pipWin;
        pipWin.document.title = `${videoState.currentVideo.title || "Video"} — Sonora`;
        pipWin.document.documentElement.dataset.accent = document.documentElement.dataset.accent || "coral";
        // Copiar hojas de estilo para que los controles y menús redondeados luzcan idénticos
        for (const sheet of document.querySelectorAll('link[rel="stylesheet"]')) {
          const link = pipWin.document.createElement("link");
          link.rel = "stylesheet";
          link.href = sheet.href;
          pipWin.document.head.appendChild(link);
        }
        const style = pipWin.document.createElement("style");
        style.textContent = `
          html, body { margin:0; padding:0; width:100%; height:100%; background:#000; overflow:hidden; }
          #vwPlayerStage { width:100vw !important; height:100vh !important; aspect-ratio:auto !important; border-radius:0 !important; }
        `;
        pipWin.document.head.appendChild(style);

        stageHomeParent = stage.parentNode;
        stageHomeNextSibling = stage.nextSibling;
        stage.classList.add("is-doc-pip");
        pipWin.document.body.appendChild(stage);

        const placeholder = document.getElementById("vwPipPlaceholder");
        if (placeholder) placeholder.hidden = false;

        // Reenviar clics de controles dentro de la ventana flotante al documento principal
        pipWin.document.addEventListener("click", (ev) => {
          const target = ev.target;
          if (!target) return;
          if (target.closest("#vwCtrlPlay") || target.closest("#vwTapCenter")) toggleVideoPlay();
          else if (target.closest("#vwCtrlBack10")) seekVideoBy(-10);
          else if (target.closest("#vwCtrlFwd10")) seekVideoBy(10);
          else if (target.closest("#vwCtrlMute")) toggleVideoMute();
          else if (target.closest("#vwCtrlPip")) closeDocumentPiP();
          else if (target.closest("#vwFullscreenBtn")) toggleVideoFullscreen(stage);
          else if (target.closest("#vwOverlayQBtn")) {
            const m = pipWin.document.getElementById("vwOverlayQMenu");
            if (m) m.hidden = !m.hidden;
          } else if (target.closest("[data-video-q]")) {
            const q = target.closest("[data-video-q]").dataset.videoQ || "recommended";
            setVideoQuality(q);
            const m = pipWin.document.getElementById("vwOverlayQMenu");
            if (m) m.hidden = true;
          } else if (target.closest("[data-video-speed]")) {
            setVideoSpeed(Number(target.closest("[data-video-speed]").dataset.videoSpeed || 1));
          }
        });

        pipWin.addEventListener("pagehide", () => restoreStageFromDocPiP(), { once: true });
        toast("Reproductor Sonora Pro flotando encima de tus ventanas.");
        return true;
      } catch {
        // continuar al PiP estándar si falla
      }
    }
  }

  // 3) Respaldo: Picture-in-Picture estándar de <video>
  if (videoEl && document.pictureInPictureEnabled && typeof videoEl.requestPictureInPicture === "function") {
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        toast("Ventana flotante cerrada.");
      } else {
        if (videoEl.readyState < 1) {
          toast("Espera un segundo a que cargue el video.");
          return false;
        }
        await videoEl.requestPictureInPicture();
        toast("Video flotando encima de tus ventanas.");
      }
      return true;
    } catch { /* fallback to desktop pin */ }
  }

  if (hasDesktopPinSupport()) return toggleDesktopAlwaysOnTop();
  toast("Tu navegador no permite ventana flotante en este momento.");
  return false;
}

export function hasDesktopPinSupport() {
  return Boolean(window.pywebview?.api && typeof window.pywebview.api.set_always_on_top === "function");
}

export function isDesktopPinned() {
  return pinnedOnTop;
}

export async function toggleDesktopAlwaysOnTop() {
  if (!hasDesktopPinSupport()) {
    toast("Fijar encima está disponible en la app de Windows (.exe). Usa Ventana flotante en navegador.");
    return false;
  }
  try {
    pinnedOnTop = !pinnedOnTop;
    await window.pywebview.api.set_always_on_top(pinnedOnTop, pinnedOnTop);
    emit("video:pinchange", { pinned: pinnedOnTop });
    toast(
      pinnedOnTop
        ? "Mini-ventana fijada siempre encima mientras trabajas."
        : "Ventana restaurada a tamaño normal."
    );
    return pinnedOnTop;
  } catch {
    pinnedOnTop = false;
    toast("No se pudo fijar la ventana encima.");
    return false;
  }
}

export async function toggleVideoFullscreen(containerEl) {
  const target = containerEl || videoEl;
  if (!target) return;
  try {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
    } else if (target.classList?.contains("is-pseudo-fullscreen")) {
      target.classList.remove("is-pseudo-fullscreen");
      document.body.classList.remove("has-pseudo-fullscreen");
    } else if (target.requestFullscreen) {
      await target.requestFullscreen();
    } else if (dualMode && target.classList) {
      // En iOS/Safari, webkitEnterFullscreen abre solo <video> sin <audio> en modo dual:
      // usamos pantalla completa web para mantener audio + controles sincronizados.
      target.classList.add("is-pseudo-fullscreen");
      document.body.classList.add("has-pseudo-fullscreen");
    } else if (videoEl?.webkitEnterFullscreen) {
      videoEl.webkitEnterFullscreen();
    }
  } catch {
    if (target.classList) {
      const next = !target.classList.contains("is-pseudo-fullscreen");
      target.classList.toggle("is-pseudo-fullscreen", next);
      document.body.classList.toggle("has-pseudo-fullscreen", next);
    }
  }
}

/* ------------------ Sincronización para Sala Sonora (Ver juntos) ------------------ */

export function applyVideoSyncPlayback({ video, playing, positionSec, playbackRate = 1 }) {
  if (!videoEl || !video?.id) return;
  applyingSync = true;
  const same = videoState.currentVideo?.id === video.id;
  if (!same) {
    playVideo(video, { startSec: positionSec, fromSync: true, autoPlay: Boolean(playing) });
    return;
  }
  try {
    const cur = videoEl.currentTime || 0;
    if (Number.isFinite(positionSec) && Math.abs(cur - positionSec) > 0.55) {
      seekVideoTo(positionSec);
    }
    if (Number.isFinite(playbackRate) && Math.abs((videoEl.playbackRate || 1) - playbackRate) > 0.005) {
      videoEl.playbackRate = playbackRate;
      if (dualMode && audioEl) audioEl.playbackRate = playbackRate;
    }
    if (playing && videoEl.paused) playActiveMedia();
    else if (!playing && !videoEl.paused) pauseActiveMedia();
  } finally {
    setTimeout(() => {
      applyingSync = false;
    }, 200);
  }
}
