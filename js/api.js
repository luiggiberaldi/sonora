// Sonora — proveedores de musica: backend local (YouTube via yt-dlp) y letras (LRCLIB).

import {
  LRCLIB_BASE,
  LYRICS_FALLBACK_BASE,
  STATION_API_URL,
  STORAGE_PREFIX,
  defaultBackendBase,
  isLocalSource,
} from "./config.js";
import { state } from "./store.js";
import { emit } from "./bus.js";

export class ApiError extends Error {
  constructor(message, code = "api") {
    super(message);
    this.name = "ApiError";
    this.code = code;
  }
}

async function getJson(url, { signal } = {}) {
  let response;
  try {
    response = await fetch(url, { signal, headers: { Accept: "application/json" } });
  } catch (error) {
    if (error?.name === "AbortError") throw error;
    throw new ApiError("No hay conexión con el servicio.", "network");
  }
  if (!response.ok) {
    throw new ApiError(`El servicio respondió ${response.status}.`, "http");
  }
  try {
    return await response.json();
  } catch {
    throw new ApiError("La respuesta del servicio no es válida.", "parse");
  }
}

export function apiErrorMessage(error, sourceLabel = "el catálogo") {
  if (!error) return "";
  if (error.name === "AbortError") return "";
  switch (error.code) {
    case "network":
      return "No hay conexión o el servicio no responde. Inténtalo de nuevo.";
    case "backend_down":
      return error.message
        ? `${error.message} Arranca iniciar-sonora.bat o revisa su URL en Ajustes.`
        : "El backend local no está disponible. Arranca iniciar-sonora.bat o revisa su URL en Ajustes.";
    case "ytdlp":
      return error.message || "yt-dlp no pudo completar la operación en el backend local.";
    default:
      return `No se pudo cargar ${sourceLabel}. Inténtalo de nuevo.`;
  }
}

/* ------------------------------- Backend local ------------------------------ */

let backendCheckPromise = null;

export function getBackendBase() {
  const override = String(state.settings?.backendUrl || "").trim().replace(/\/+$/, "");
  return override || defaultBackendBase();
}

let _preferredFmt = null;

export function preferredAudioFormat() {
  if (_preferredFmt) return _preferredFmt;
  try {
    const probe = document.createElement("audio");
    const canOpus = probe.canPlayType('audio/webm; codecs="opus"');
    _preferredFmt = canOpus === "probably" || canOpus === "maybe" ? "opus" : "aac";
  } catch {
    _preferredFmt = "opus";
  }
  return _preferredFmt;
}

// URL de audio siempre actualizada (aunque cambie la URL del backend en Ajustes).
export function streamUrlFor(track) {
  if (track && isLocalSource(track.source)) {
    const base = `${getBackendBase()}/api/stream?source=${encodeURIComponent(track.source)}&id=${encodeURIComponent(track.id)}`;
    return track.source === "youtube" ? `${base}&prefer=${preferredAudioFormat()}` : base;
  }
  return track?.streamUrl || "";
}

function setBackend(status, info, error) {
  state.backend = { status, info: info ?? null, error: error ?? null, checkedAt: Date.now() };
  emit("backendchange", state.backend);
}

export function markBackendOnline() {
  if (state.backend.status === "online") return;
  setBackend("online", state.backend.info, null);
}

export function markBackendOffline(reason = "El backend local no responde.") {
  if (state.backend.status === "offline" && state.backend.error === reason) {
    state.backend.checkedAt = Date.now();
    return;
  }
  setBackend("offline", null, reason);
}

export async function checkBackend({ force = false, timeoutMs = 3500 } = {}) {
  const now = Date.now();
  if (!force && state.backend.status === "online" && now - (state.backend.checkedAt || 0) < 8000) {
    return state.backend;
  }
  if (backendCheckPromise) return backendCheckPromise;
  if (state.backend.status !== "offline" || force) setBackend("checking", state.backend.info, null);
  backendCheckPromise = (async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(`${getBackendBase()}/api/health`, {
        signal: controller.signal,
        headers: { Accept: "application/json" },
        cache: "no-store",
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const info = await response.json();
      if (!info || info.ok !== true) throw new Error("Respuesta no válida");
      setBackend(
        "online",
        {
          version: String(info.version || ""),
          yt_dlp: String(info.yt_dlp || ""),
          ffmpeg: info.ffmpeg !== false,
          cookies: Boolean(info.cookies),
          sources: Array.isArray(info.sources) ? info.sources : [],
        },
        null
      );
    } catch (error) {
      const reason = error?.name === "AbortError" ? "El backend local tardó demasiado en responder." : "El backend local no responde.";
      setBackend("offline", null, reason);
    } finally {
      clearTimeout(timer);
      backendCheckPromise = null;
    }
    return state.backend;
  })();
  return backendCheckPromise;
}

export function normalizeLocal(raw) {
  const source = "youtube";
  const id = String(raw?.id || "");
  const title = String(raw?.title || "Sin título").replace(/\s+/g, " ").trim() || "Sin título";
  const artist = String(raw?.artist || "YouTube").trim();
  const rawArt = typeof raw?.artwork === "string" ? raw.artwork.trim() : "";
  const artwork = rawArt || (id ? `https://i.ytimg.com/vi/${encodeURIComponent(id)}/hqdefault.jpg` : "");
  return {
    uid: `${source}:${id}`,
    source,
    id,
    title,
    artist,
    artistHandle: "",
    album: typeof raw?.album === "string" ? raw.album.trim() : "",
    albumId: typeof raw?.albumId === "string" ? raw.albumId.trim() : "",
    artwork,
    artworkLarge: artwork,
    duration: Math.max(0, Math.round(Number(raw?.duration) || 0)),
    genre: typeof raw?.genre === "string" ? raw.genre.trim() : "",
    mood: "",
    playCount: Math.max(0, Number(raw?.playCount) || 0),
    streamUrl: `${getBackendBase()}/api/stream?source=${source}&id=${encodeURIComponent(id)}`,
    pageUrl: typeof raw?.pageUrl === "string" ? raw.pageUrl : "",
    downloadUrl: "",
    licenseUrl: "",
  };
}

const searchInflight = new Map();

function makeAbortError() {
  const err = new Error("Operación cancelada.");
  err.name = "AbortError";
  return err;
}

function awaitWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.reject(makeAbortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => reject(makeAbortError());
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) reject(makeAbortError());
        else resolve(val);
      },
      (err) => {
        signal.removeEventListener("abort", onAbort);
        if (signal.aborted) reject(makeAbortError());
        else reject(err);
      }
    );
  });
}

export async function searchLocal(source, query, { limit = 15, signal } = {}) {
  if (!isLocalSource(source)) throw new ApiError("Fuente local no válida.", "http");
  const cleanQuery = String(query || "").trim().replace(/\s+/g, " ");
  const key = `${source}|${cleanQuery.toLowerCase()}|${limit}`;

  // Comparte búsquedas idénticas ya en curso sin mezclar resultados antiguos si el llamador aborta (P-005 #08).
  let task = searchInflight.get(key);
  if (!task) {
    const params = new URLSearchParams({ source, q: cleanQuery, limit: String(limit) });
    task = (async () => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 25000);

      let response;
      try {
        response = await fetch(`${getBackendBase()}/api/search?${params}`, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
      } catch {
        if (timedOut) {
          throw new ApiError("La búsqueda en YouTube tardó demasiado. Pulsa Reintentar.", "network");
        }
        const reason = "El backend local no responde.";
        markBackendOffline(reason);
        throw new ApiError(reason, "backend_down");
      } finally {
        clearTimeout(timer);
      }

      markBackendOnline();
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok) {
        const detail = typeof data?.detail === "string" ? data.detail : "";
        if (response.status === 400 || response.status === 422) throw new ApiError(detail || "Petición no válida.", "http");
        if (response.status >= 500) throw new ApiError(detail || `El backend local respondió ${response.status}.`, "ytdlp");
        throw new ApiError(detail || `El backend local respondió ${response.status}.`, "http");
      }
      const list = Array.isArray(data?.results) ? data.results : [];
      return list.map(normalizeLocal).filter((track) => track.id && track.streamUrl);
    })().finally(() => {
      if (searchInflight.get(key) === task) searchInflight.delete(key);
    });
    searchInflight.set(key, task);
  }

  return awaitWithAbort(task, signal);
}

function normalizeCollection(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || raw.browseId || "").trim();
  if (!id) return null;
  return {
    id,
    browseId: String(raw.browseId || id).trim(),
    playlistId: String(raw.playlistId || "").trim(),
    kind: raw.kind === "album" ? "album" : "playlist",
    title: String(raw.title || "Colección").trim(),
    artist: String(raw.artist || "").trim(),
    year: String(raw.year || "").trim(),
    subtitle: String(raw.subtitle || "").trim(),
    artwork: String(raw.artwork || "").trim(),
  };
}

export async function searchYouTubeRich(query, { filter = "all", limit = 20, continuation = "", signal } = {}) {
  const cleanQuery = String(query || "").trim().replace(/\s+/g, " ");
  const cleanFilter = ["all", "songs", "videos", "albums", "playlists"].includes(filter) ? filter : "all";
  const cleanCont = String(continuation || "").trim();
  const key = `rich|${cleanQuery.toLowerCase()}|${cleanFilter}|${limit}|${cleanCont.slice(0, 48)}`;

  let task = searchInflight.get(key);
  if (!task) {
    const params = new URLSearchParams({
      source: "youtube",
      q: cleanQuery,
      filter: cleanFilter,
      limit: String(limit),
    });
    if (cleanCont) params.set("continuation", cleanCont);

    task = (async () => {
      const controller = new AbortController();
      let timedOut = false;
      const timer = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, 22000);

      let response;
      try {
        response = await fetch(`${getBackendBase()}/api/search?${params}`, {
          signal: controller.signal,
          headers: { Accept: "application/json" },
        });
      } catch {
        if (timedOut) {
          throw new ApiError("La búsqueda en YouTube tardó demasiado. Pulsa Reintentar.", "network");
        }
        const reason = "El backend local no responde.";
        markBackendOffline(reason);
        throw new ApiError(reason, "backend_down");
      } finally {
        clearTimeout(timer);
      }

      markBackendOnline();
      let data = null;
      try {
        data = await response.json();
      } catch {
        data = null;
      }
      if (!response.ok) {
        const detail = typeof data?.detail === "string" ? data.detail : "";
        if (response.status === 400 || response.status === 422) throw new ApiError(detail || "Petición no válida.", "http");
        if (response.status >= 500) throw new ApiError(detail || `El backend local respondió ${response.status}.`, "ytdlp");
        throw new ApiError(detail || `El backend local respondió ${response.status}.`, "http");
      }

      const rawResults = Array.isArray(data?.results) ? data.results : [];
      const results = rawResults.map(normalizeLocal).filter((track) => track.id && track.streamUrl);
      const rawCols = Array.isArray(data?.collections) ? data.collections : [];
      const collections = rawCols.map(normalizeCollection).filter(Boolean);

      let topResult = null;
      if (data?.topResult && typeof data.topResult === "object") {
        if (data.topResult._type === "collection" || (!data.topResult.streamUrl && (data.topResult.browseId || data.topResult.kind === "album" || data.topResult.kind === "playlist"))) {
          const col = normalizeCollection(data.topResult);
          if (col) topResult = { _type: "collection", ...col };
        } else {
          const tr = normalizeLocal(data.topResult);
          if (tr && tr.id && tr.streamUrl) topResult = { _type: "track", ...tr };
        }
      }

      return {
        results,
        collections,
        topResult,
        didYouMean: typeof data?.didYouMean === "string" ? data.didYouMean.trim() : "",
        continuation: typeof data?.continuation === "string" ? data.continuation.trim() : "",
        engine: typeof data?.engine === "string" ? data.engine : "ytmusic",
      };
    })().finally(() => {
      if (searchInflight.get(key) === task) searchInflight.delete(key);
    });
    searchInflight.set(key, task);
  }

  return awaitWithAbort(task, signal);
}

const suggestCacheClient = new Map();

export async function suggestSearch(query, { signal } = {}) {
  const clean = String(query || "").trim().replace(/\s+/g, " ");
  if (!clean) return [];
  const key = clean.toLowerCase();
  const cached = suggestCacheClient.get(key);
  if (cached && Date.now() - cached.at < 5 * 60 * 1000) return cached.items;

  const params = new URLSearchParams({ q: clean });
  const response = await fetch(`${getBackendBase()}/api/suggest?${params}`, {
    signal,
    headers: { Accept: "application/json" },
  });
  if (!response.ok) return [];
  const data = await response.json().catch(() => null);
  const items = Array.isArray(data?.suggestions)
    ? data.suggestions.map((s) => String(s || "").trim()).filter(Boolean).slice(0, 8)
    : [];
  if (items.length > 0) {
    if (suggestCacheClient.size > 120) {
      const firstKey = suggestCacheClient.keys().next().value;
      if (firstKey !== undefined) suggestCacheClient.delete(firstKey);
    }
    suggestCacheClient.set(key, { at: Date.now(), items });
  }
  return items;
}

const COLLECTION_MEM_TTL_MS = 15 * 60 * 1000;
const collectionMemCache = new Map();
const artistMemCache = new Map();

export async function fetchCollection(id, { signal } = {}) {
  const cid = String(id || "").trim();
  if (!cid) throw new ApiError("Falta el identificador de colección.", "http");
  const hit = collectionMemCache.get(cid);
  if (hit && Date.now() - hit.at < COLLECTION_MEM_TTL_MS) {
    return hit.data;
  }
  const params = new URLSearchParams({ id: cid });
  const response = await fetch(`${getBackendBase()}/api/collection?${params}`, {
    signal,
    headers: { Accept: "application/json" },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data?.detail || "No se pudo abrir este álbum o playlist.", "http");
  }
  const tracks = (Array.isArray(data?.tracks) ? data.tracks : [])
    .map(normalizeLocal)
    .filter((track) => track.id && track.streamUrl);
  const result = {
    id: String(data?.id || cid),
    kind: data?.kind === "album" ? "album" : "playlist",
    title: String(data?.title || "Colección"),
    artist: String(data?.artist || ""),
    year: String(data?.year || ""),
    subtitle: String(data?.subtitle || ""),
    artwork: String(data?.artwork || ""),
    tracks,
  };
  if (collectionMemCache.size >= 40) {
    const firstKey = collectionMemCache.keys().next().value;
    if (firstKey !== undefined) collectionMemCache.delete(firstKey);
  }
  collectionMemCache.set(cid, { at: Date.now(), data: result });
  return result;
}

export async function fetchArtistProfile(name, { signal } = {}) {
  const clean = String(name || "").replace(/\s*-\s*Topic$/i, "").trim();
  if (!clean) throw new ApiError("Falta el nombre del artista.", "http");
  const cacheKey = clean.toLowerCase();
  const hit = artistMemCache.get(cacheKey);
  if (hit && Date.now() - hit.at < COLLECTION_MEM_TTL_MS) {
    return hit.data;
  }
  const params = new URLSearchParams({ name: clean });
  const response = await fetch(`${getBackendBase()}/api/artist?${params}`, {
    signal,
    headers: { Accept: "application/json" },
  });
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(data?.detail || "No se pudo abrir la página del artista.", "http");
  }
  const songs = (Array.isArray(data?.songs) ? data.songs : [])
    .map(normalizeLocal)
    .filter((track) => track.id && track.streamUrl);
  const albums = (Array.isArray(data?.albums) ? data.albums : []).map(normalizeCollection).filter(Boolean);
  const singles = (Array.isArray(data?.singles) ? data.singles : []).map(normalizeCollection).filter(Boolean);
  const result = {
    name: String(data?.name || clean),
    artwork: String(data?.artwork || albums[0]?.artwork || songs[0]?.artwork || ""),
    songs,
    albums,
    singles,
  };
  if (artistMemCache.size >= 40) {
    const firstKey = artistMemCache.keys().next().value;
    if (firstKey !== undefined) artistMemCache.delete(firstKey);
  }
  artistMemCache.set(cacheKey, { at: Date.now(), data: result });
  return result;
}

/* ------------------- Caché local de catálogo y backoff 429 ------------------ */

const DISCOVER_CLIENT_TTL_MS = 4 * 60 * 60 * 1000; // 4 h para reducir llamadas repetidas en Wi-Fi compartido
const RELATED_CLIENT_TTL_MS = 2 * 60 * 60 * 1000; // 2 h
const DISCOVER_STORE_PREFIX = `${STORAGE_PREFIX}cache:discover:`;
const RELATED_MEM_MAX = 80;
const relatedMemCache = new Map(); // key -> { savedAt, results }
let ytRateLimitUntil = 0;

export function isYouTubeRateLimited(now = Date.now()) {
  return ytRateLimitUntil > now;
}

export function noteYouTubeRateLimit(retryAfterSec = 45) {
  const sec = Math.max(15, Math.min(Number(retryAfterSec) || 45, 300));
  const until = Date.now() + sec * 1000;
  if (until > ytRateLimitUntil) ytRateLimitUntil = until;
}

export function clearYouTubeRateLimit() {
  ytRateLimitUntil = 0;
}

function readDiscoverCache(cacheKey) {
  try {
    const raw = localStorage.getItem(DISCOVER_STORE_PREFIX + cacheKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || !Array.isArray(parsed.results) || !parsed.results.length) return null;
    return { savedAt: Number(parsed.savedAt) || 0, results: parsed.results };
  } catch {
    return null;
  }
}

function writeDiscoverCache(cacheKey, results) {
  if (!Array.isArray(results) || !results.length) return;
  try {
    localStorage.setItem(
      DISCOVER_STORE_PREFIX + cacheKey,
      JSON.stringify({ savedAt: Date.now(), results: results.slice(0, 30) })
    );
  } catch {
    // Si localStorage está lleno, no bloquear la reproducción ni la carga.
  }
}

function parseRetryAfterHeader(response) {
  const raw = response?.headers?.get?.("retry-after");
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : 45;
}

export async function fetchLocalRelated(source, id, { limit = 20, signal } = {}) {
  if (!isLocalSource(source) || !id) throw new ApiError("Pista local no válida.", "http");
  const cacheKey = `${source}:${id}:${limit}`;
  const now = Date.now();
  const cached = relatedMemCache.get(cacheKey);
  if (cached && now - cached.savedAt < RELATED_CLIENT_TTL_MS) {
    return cached.results;
  }

  const params = new URLSearchParams({ source, id: String(id), limit: String(limit) });

  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 25000);

  let response;
  try {
    response = await fetch(`${getBackendBase()}/api/related?${params}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (cached?.results?.length) return cached.results;
    if (timedOut) {
      throw new ApiError("La búsqueda en YouTube tardó demasiado. Pulsa Reintentar.", "network");
    }
    const reason = "El backend local no responde.";
    markBackendOffline(reason);
    throw new ApiError(reason, "backend_down");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }

  markBackendOnline();
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    if (response.status === 429) {
      noteYouTubeRateLimit(parseRetryAfterHeader(response));
      if (cached?.results?.length) return cached.results;
    }
    const detail = typeof data?.detail === "string" ? data.detail : "";
    if (response.status === 400 || response.status === 422) throw new ApiError(detail || "Petición no válida.", "http");
    if (response.status >= 500) {
      if (cached?.results?.length) return cached.results;
      throw new ApiError(detail || `El backend local respondió ${response.status}.`, "ytdlp");
    }
    throw new ApiError(detail || `El backend local respondió ${response.status}.`, "http");
  }
  const list = Array.isArray(data?.results) ? data.results : [];
  const normalized = list.map(normalizeLocal).filter((track) => track.id && track.streamUrl);
  if (normalized.length) {
    relatedMemCache.delete(cacheKey);
    relatedMemCache.set(cacheKey, { savedAt: Date.now(), results: normalized });
    while (relatedMemCache.size > RELATED_MEM_MAX) {
      const oldest = relatedMemCache.keys().next().value;
      if (oldest === undefined) break;
      relatedMemCache.delete(oldest);
    }
  }
  return normalized;
}

export async function fetchYouTubeDiscover({ genre = "", time = "week", region = "latam_intl", limit = 26, signal, force = false } = {}) {
  const cleanGenre = String(genre || "").trim();
  const cleanTime = String(time || "week");
  const cleanRegion = String(region || "latam_intl");
  const cacheKey = `${cleanRegion}|${cleanGenre.toLowerCase()}|${cleanTime}|${limit}`;
  const cached = readDiscoverCache(cacheKey);
  if (!force && cached && Date.now() - cached.savedAt < DISCOVER_CLIENT_TTL_MS) {
    return cached.results.map(normalizeLocal).filter((track) => track.id && track.streamUrl);
  }

  const params = new URLSearchParams({
    time: cleanTime,
    region: cleanRegion,
    limit: String(limit),
  });
  if (cleanGenre) params.set("genre", cleanGenre);

  const controller = new AbortController();
  let timedOut = false;
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 35000);

  let response;
  try {
    response = await fetch(`${getBackendBase()}/api/discover?${params}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    if (cached?.results?.length) {
      return cached.results.map(normalizeLocal).filter((track) => track.id && track.streamUrl);
    }
    if (timedOut) {
      throw new ApiError("La búsqueda en YouTube tardó demasiado. Pulsa Reintentar.", "network");
    }
    const reason = "El backend local no responde.";
    markBackendOffline(reason);
    throw new ApiError(reason, "backend_down");
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }

  markBackendOnline();
  let data = null;
  try {
    data = await response.json();
  } catch {
    data = null;
  }
  if (!response.ok) {
    if (response.status === 429) {
      noteYouTubeRateLimit(parseRetryAfterHeader(response));
    }
    if (cached?.results?.length) {
      return cached.results.map(normalizeLocal).filter((track) => track.id && track.streamUrl);
    }
    const detail = typeof data?.detail === "string" ? data.detail : "";
    if (response.status >= 500) throw new ApiError(detail || `El backend local respondió ${response.status}.`, "ytdlp");
    throw new ApiError(detail || `El backend local respondió ${response.status}.`, "http");
  }
  const list = Array.isArray(data?.results) ? data.results : [];
  const normalized = list.map(normalizeLocal).filter((track) => track.id && track.streamUrl);
  if (normalized.length) writeDiscoverCache(cacheKey, list);
  return normalized;
}

const PREFETCH_TTL_MS = 2 * 60 * 60 * 1000;
const PREFETCH_MAX = 120;
const AUDIO_INFO_TTL_MS = 2 * 60 * 60 * 1000;
const AUDIO_INFO_MAX = 160;

const prefetchedYouTubeIds = new Map(); // key -> expiresAt
const audioInfoCache = new Map(); // key -> { audio, expiresAt, cacheState, resolveMs, verificationRetry }
const audioInfoInflight = new Map(); // key -> Promise<entry|null>

function audioCacheKey(source, id) {
  const pref = source === "youtube" ? preferredAudioFormat() : "default";
  return `${source}:${id}:${pref}`;
}

function pruneTimedMap(map, maxSize, now = Date.now()) {
  for (const [k, val] of map.entries()) {
    const exp = typeof val === "number" ? val : Number(val?.expiresAt) || 0;
    if (exp <= now) map.delete(k);
  }
  while (map.size > maxSize) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

function getFreshAudioCache(key, now = Date.now()) {
  const entry = audioInfoCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= now) {
    audioInfoCache.delete(key);
    return null;
  }
  // LRU touch
  audioInfoCache.delete(key);
  audioInfoCache.set(key, entry);
  return entry;
}

function setAudioCache(key, audio, meta = {}) {
  const now = Date.now();
  const entry = {
    audio,
    expiresAt: now + AUDIO_INFO_TTL_MS,
    cacheState: String(meta.cacheState || (meta.cached ? "hit" : "miss")),
    resolveMs: Math.max(0, Number(meta.resolveMs) || 0),
    verificationRetry: Boolean(meta.verificationRetry),
  };
  audioInfoCache.delete(key);
  audioInfoCache.set(key, entry);
  if (audioInfoCache.size > AUDIO_INFO_MAX) pruneTimedMap(audioInfoCache, AUDIO_INFO_MAX, now);
  return entry;
}

export function getLastAudioMeta(source, id) {
  if (!isLocalSource(source) || !id) return null;
  const entry = getFreshAudioCache(audioCacheKey(source, id));
  if (!entry) return null;
  return {
    cacheState: entry.cacheState,
    resolveMs: entry.resolveMs,
    verificationRetry: entry.verificationRetry,
  };
}

function raceWithAbort(promise, signal) {
  if (!signal) return promise;
  if (signal.aborted) return Promise.resolve(null);
  return new Promise((resolve) => {
    const onAbort = () => resolve(null);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener("abort", onAbort);
        resolve(signal.aborted ? null : val);
      },
      () => {
        signal.removeEventListener("abort", onAbort);
        resolve(null);
      }
    );
  });
}

function sharedFetchAudioEntry(source, id, endpoint = "/api/audio-info", { priority } = {}) {
  const key = audioCacheKey(source, id);
  const cached = getFreshAudioCache(key);
  if (cached) return Promise.resolve(cached);
  const existing = audioInfoInflight.get(key);
  if (existing) return existing;

  const params = new URLSearchParams({ source, id: String(id) });
  if (source === "youtube") params.set("prefer", preferredAudioFormat());
  const opts = { headers: { Accept: "application/json" } };
  if (priority) opts.priority = priority;

  const task = fetch(`${getBackendBase()}${endpoint}?${params}`, opts)
    .then(async (r) => {
      if (r.status === 429) {
        noteYouTubeRateLimit(parseRetryAfterHeader(r));
        return null;
      }
      if (!r.ok) return null;
      const data = await r.json().catch(() => null);
      if (data?.rateLimited) {
        noteYouTubeRateLimit(data.retryAfterSec || 45);
        return null;
      }
      return data;
    })
    .then((data) => {
      if (data?.ok && data.audio) {
        return setAudioCache(key, data.audio, data);
      }
      return null;
    })
    .catch(() => null)
    .finally(() => {
      if (audioInfoInflight.get(key) === task) audioInfoInflight.delete(key);
    });

  audioInfoInflight.set(key, task);
  return task;
}

export function prefetchLocalTrack(source, id, { signal } = {}) {
  if (source !== "youtube" || !id) return Promise.resolve(null);
  if (signal?.aborted) return Promise.resolve(null);
  if (state.backend.status === "offline") return Promise.resolve(null);
  if (isYouTubeRateLimited()) return Promise.resolve(null);
  const now = Date.now();
  const key = audioCacheKey(source, id);
  const cached = getFreshAudioCache(key, now);
  if (cached) return Promise.resolve(cached.audio);

  const prevExp = prefetchedYouTubeIds.get(key) || 0;
  if (prevExp > now && audioInfoInflight.has(key)) {
    return raceWithAbort(audioInfoInflight.get(key), signal).then((entry) => entry?.audio || null);
  }
  prefetchedYouTubeIds.delete(key);
  prefetchedYouTubeIds.set(key, now + PREFETCH_TTL_MS);
  if (prefetchedYouTubeIds.size > PREFETCH_MAX) pruneTimedMap(prefetchedYouTubeIds, PREFETCH_MAX, now);

  return raceWithAbort(sharedFetchAudioEntry(source, id, "/api/prefetch", { priority: "low" }), signal).then((entry) => {
    if (!entry && !signal?.aborted) prefetchedYouTubeIds.delete(key);
    return entry?.audio || null;
  });
}

export async function fetchAudioInfo(source, id, { signal } = {}) {
  if (!isLocalSource(source) || !id) return null;
  if (state.backend.status === "offline") return null;
  const entry = await raceWithAbort(sharedFetchAudioEntry(source, id, "/api/audio-info"), signal);
  return entry?.audio || null;
}

/* ---------------------------------- Letras ---------------------------------- */

export function parseLrc(lrc) {
  if (!lrc || typeof lrc !== "string") return [];
  let offsetMs = 0;
  const lines = [];
  for (const rawLine of lrc.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const offsetMatch = line.match(/^\[offset:([+-]?\d+)\]$/i);
    if (offsetMatch) {
      offsetMs = Number(offsetMatch[1]) || 0;
      continue;
    }
    const times = [];
    const timeRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    let match;
    while ((match = timeRe.exec(line))) {
      const min = Number(match[1]);
      const sec = Number(match[2]);
      let frac = match[3] ? Number(match[3]) : 0;
      if (match[3]) {
        if (match[3].length === 2) frac *= 10;
        else if (match[3].length === 1) frac *= 100;
      }
      times.push(min * 60 + sec + frac / 1000);
    }
    if (!times.length) continue;
    const text = line
      .replace(/\[[^\]]*\]/g, "")
      .replace(/<[^>]*>/g, "")
      .trim();
    if (!text) continue;
    for (const time of times) {
      lines.push({ time: Math.max(0, time - offsetMs / 1000), text });
    }
  }
  lines.sort((a, b) => a.time - b.time);
  return lines;
}

function cleanArtistForLyrics(artist) {
  return String(artist || "")
    .replace(/\s*[-–—]\s*topic$/i, "")
    .replace(/\s*(?:official\s*(?:music|audio|video|channel)?|vevo|oficial)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function stripYouTubeNoise(title) {
  let s = String(title || "");
  // Quita sufijos tras barra vertical: "| Un Verano Sin Ti", "| Official Video"
  s = s.replace(/\s*\|\s*[^|]+$/g, "");
  // Quita bloques entre () o [] con etiquetas de YouTube (Official Video, 4K, HD, Lyrics, Remastered, Audio...)
  const noiseTagRe =
    /\s*[\(\[][^\)\]]*(?:official|oficial|video|audio|lyric|lyrics|letra|visualizer|hd|4k|8k|uhd|hq|upgrade|remaster(?:ed)?|explicit|clean|version|versi[oó]n|full|album|live|en\s+vivo|mv|m\/v|clip|prod\.?|topic|color\s*coded|sub\s*espa[nñ]ol)[^\)\]]*[\)\]]/gi;
  s = s.replace(noiseTagRe, "");
  // Quita colaboraciones entre paréntesis o sueltas: (ft. X), feat. X
  s = s.replace(/\s*[\(\[]\s*(?:ft\.?|feat\.?|featuring|with|con)\s+[^\)\]]+[\)\]]/gi, "");
  s = s.replace(/\s+(?:ft\.?|feat\.?|featuring)\s+[^-–—]+$/gi, "");
  // Quita etiquetas sueltas al final tipo "4K", "HD", "Official Audio"
  s = s.replace(/\s+(?:official\s+(?:music\s+)?(?:video|audio)|video\s+oficial|4k|hd|hq)\s*$/gi, "");
  return s.replace(/\s+/g, " ").trim();
}

function normCompare(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

const LYRICS_VARIANT_RE = /\b(live|en\s+vivo|remix|acoustic|acustico|acústico|sped\s*up|slowed|reverb|karaoke|instrumental|cover|nightcore|mashup|8d|demo|radio\s*edit)\b/gi;

function extractVariantTags(str) {
  const set = new Set();
  const s = String(str || "").toLowerCase();
  let m;
  LYRICS_VARIANT_RE.lastIndex = 0;
  while ((m = LYRICS_VARIANT_RE.exec(s))) {
    const tag = m[1].replace(/\s+/g, " ").trim();
    set.add(tag === "en vivo" ? "live" : tag === "acústico" ? "acustico" : tag);
  }
  return set;
}

function tokenOverlapScore(a, b) {
  const na = normCompare(a);
  const nb = normCompare(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) return 0.85;
  const ta = new Set(na.split(" ").filter((t) => t.length > 1));
  const tb = new Set(nb.split(" ").filter((t) => t.length > 1));
  if (!ta.size || !tb.size) return 0;
  let common = 0;
  for (const t of ta) {
    if (tb.has(t)) common += 1;
  }
  if (!common) return 0;
  return common / Math.max(ta.size, tb.size);
}

function extractLyricsMeta(track) {
  const rawTitle = String(track?.title || "").trim();
  const baseArtist = cleanArtistForLyrics(track?.artist || "");
  let cleanTitle = stripYouTubeNoise(rawTitle);
  let extractedArtist = "";

  const splitMatch = cleanTitle.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (splitMatch) {
    const left = splitMatch[1].trim();
    const right = splitMatch[2].trim();
    const nArtist = normCompare(baseArtist);
    const nLeft = normCompare(left);
    const nRight = normCompare(right);

    if (nArtist && (nLeft === nArtist || nLeft.includes(nArtist) || nArtist.includes(nLeft))) {
      cleanTitle = right;
    } else if (nArtist && (nRight === nArtist || nRight.includes(nArtist) || nArtist.includes(nRight))) {
      cleanTitle = left;
    } else {
      // Canal recopilatorio o resubido: "Artista - Canción"
      extractedArtist = left;
      cleanTitle = right;
    }
  }

  cleanTitle = cleanTitle.replace(/^["'«“]|["'»”]$/g, "").trim() || rawTitle;
  const primaryArtist = extractedArtist || baseArtist;
  const duration = Number(track?.duration) > 0 ? Number(track.duration) : 0;
  return { rawTitle, cleanTitle, primaryArtist, baseArtist, duration };
}

function buildLyricsQueries(track) {
  const { cleanTitle, primaryArtist, baseArtist } = extractLyricsMeta(track);

  const queries = [];
  const seen = new Set();
  const add = (paramsObj, strictArtist = false) => {
    const p = new URLSearchParams(paramsObj);
    const key = p.toString();
    if (!key || seen.has(key)) return;
    seen.add(key);
    queries.push({ params: p, strictArtist });
  };

  if (cleanTitle && primaryArtist) add({ track_name: cleanTitle, artist_name: primaryArtist }, false);
  if (cleanTitle && baseArtist && baseArtist !== primaryArtist) add({ track_name: cleanTitle, artist_name: baseArtist }, false);
  if (cleanTitle && primaryArtist) add({ q: `${primaryArtist} ${cleanTitle}` }, true);
  if (cleanTitle) add({ q: cleanTitle }, Boolean(primaryArtist));
  return queries;
}

export function pickBestLyricsCandidate(data, metaOrDuration = 0) {
  const meta =
    typeof metaOrDuration === "number"
      ? { duration: metaOrDuration, cleanTitle: "", primaryArtist: "", baseArtist: "", rawTitle: "", strictArtist: false }
      : metaOrDuration || {};
  const trackDuration = Number(meta.duration) || 0;
  const wantTitle = String(meta.cleanTitle || "").trim();
  const wantArtists = [meta.primaryArtist, meta.baseArtist].map((a) => String(a || "").trim()).filter(Boolean);
  const wantVariants = extractVariantTags(meta.rawTitle || wantTitle);

  const candidates = (Array.isArray(data) ? data : [])
    .filter((item) => item && typeof item === "object")
    .map((item) => {
      const syncedLines = parseLrc(item.syncedLyrics || "");
      const rawPlain = typeof item.plainLyrics === "string" ? item.plainLyrics.trim() : "";
      const itemTitle = String(item.trackName || item.name || "").trim();
      const itemArtist = String(item.artistName || "").trim();
      const duration = Number(item.duration) || 0;
      const instrumental = item.instrumental === true;
      const hasAnyLyrics = syncedLines.length > 0 || rawPlain.length > 0;

      // 1) Coincidencia de título (evita letras de canciones completamente distintas)
      let titleScore = 1;
      if (wantTitle && itemTitle) {
        const cleanItemTitle = stripYouTubeNoise(itemTitle) || itemTitle;
        titleScore = Math.max(tokenOverlapScore(wantTitle, itemTitle), tokenOverlapScore(wantTitle, cleanItemTitle));
        if (titleScore < 0.45) return null;
      }

      // 2) Coincidencia de artista
      let artistScore = 0.5;
      if (wantArtists.length && itemArtist) {
        const itemArtists = itemArtist.split(/\s*(?:,|&|feat\.?|ft\.?|x|\/)\s*/i).filter(Boolean);
        let bestArtist = 0;
        for (const wa of wantArtists) {
          bestArtist = Math.max(bestArtist, tokenOverlapScore(wa, itemArtist));
          for (const ia of itemArtists) {
            bestArtist = Math.max(bestArtist, tokenOverlapScore(wa, ia));
          }
        }
        artistScore = bestArtist;
        if (meta.strictArtist && artistScore < 0.25) return null;
        if (!meta.strictArtist && artistScore < 0.15 && titleScore < 0.8) return null;
      }

      // 3) Coincidencia de variante (evita asignar versión Live/Remix/Sped Up a pista de estudio)
      const candVariants = extractVariantTags(`${itemTitle} ${item.albumName || ""}`);
      let variantScore = 0;
      for (const tag of candVariants) {
        if (wantVariants.has(tag)) variantScore += 12;
        else variantScore -= 30;
      }

      // 4) Diferencia de duración (protege contra desfase fuerte por intros de videoclips)
      let durationScore = 0;
      let durationDiff = null;
      let effectiveSynced = syncedLines;
      let effectivePlain = rawPlain;
      if (trackDuration > 0 && duration > 0) {
        durationDiff = Math.abs(duration - trackDuration);
        if (durationDiff <= 2.5) durationScore = 45;
        else if (durationDiff <= 5) durationScore = 32;
        else if (durationDiff <= 10) durationScore = 16;
        else if (durationDiff <= 16) durationScore = 4;
        else durationScore = -25 - Math.min(40, durationDiff - 16);

        // Si la diferencia supera 18 s (ej. videoclip con intro larga vs versión álbum),
        // degradar a letra plana en vez de mostrar karaoke desfasado por 20-50 s.
        if (durationDiff > 18 && effectiveSynced.length > 0) {
          if (!effectivePlain) {
            effectivePlain = effectiveSynced.map((l) => l.text).join("\n");
          }
          effectiveSynced = [];
        }
      }

      const syncedBonus = effectiveSynced.length > 0 ? 22 : 0;
      const score = titleScore * 55 + artistScore * 45 + variantScore + durationScore + syncedBonus;

      return {
        id: item.id,
        duration,
        durationDiff,
        instrumental,
        syncedLines: effectiveSynced,
        plain: effectivePlain,
        hasAnyLyrics,
        score,
      };
    })
    .filter(Boolean);

  const valid = candidates.filter((c) => c.hasAnyLyrics && c.score >= 30);
  if (valid.length) {
    valid.sort((a, b) => b.score - a.score);
    const best = valid[0];
    return {
      instrumental: false,
      syncedLines: best.syncedLines,
      plain: best.plain,
      score: best.score,
      durationDiff: best.durationDiff,
    };
  }

  const inst = candidates.find((c) => c.instrumental && c.score >= 30);
  if (inst) {
    return { instrumental: true, syncedLines: [], plain: "", score: inst.score, durationDiff: inst.durationDiff };
  }
  return null;
}

export const LYRICS_CACHE_NAME = "sonora-lyrics-cache-v2";
const LEGACY_LYRICS_CACHE_NAME = "sonora-lyrics-cache-v1";
const LYRICS_TTL_MS = 45 * 24 * 60 * 60 * 1000; // 45 días para letras encontradas
const LYRICS_INSTRUMENTAL_TTL_MS = 24 * 60 * 60 * 1000; // 24 h para pistas instrumentales
const LYRICS_MEM_MAX = 120;
const lyricsMemCache = new Map();
let legacyLyricsPurged = false;

function purgeLegacyLyricsCacheOnce() {
  if (legacyLyricsPurged || typeof caches === "undefined") return;
  legacyLyricsPurged = true;
  caches.delete(LEGACY_LYRICS_CACHE_NAME).catch(() => {});
}

function lyricsTrackKey(track) {
  if (track?.uid) return String(track.uid);
  if (track?.source && track?.id) return `${track.source}:${track.id}`;
  const title = normCompare(stripYouTubeNoise(track?.title || ""));
  const artist = normCompare(cleanArtistForLyrics(track?.artist || ""));
  return title ? `meta:${artist}|${title}` : "";
}

function lyricsCacheUrlFor(key) {
  const base = typeof window !== "undefined" && window.location?.href ? window.location.href : "http://127.0.0.1:8787/";
  return new URL(`./offline-lyrics/${encodeURIComponent(key)}`, base).href;
}

function isFreshLyricsEntry(entry, now = Date.now()) {
  if (!entry || typeof entry !== "object") return false;
  const ttl = entry.instrumental ? LYRICS_INSTRUMENTAL_TTL_MS : LYRICS_TTL_MS;
  return Number(entry.savedAt) > 0 && now - Number(entry.savedAt) < ttl;
}

export async function getCachedLyrics(track) {
  const key = lyricsTrackKey(track);
  if (!key) return null;
  const now = Date.now();
  const mem = lyricsMemCache.get(key);
  if (isFreshLyricsEntry(mem, now)) return mem.data;
  if (mem) lyricsMemCache.delete(key);

  if (typeof caches === "undefined") return null;
  try {
    const cache = await caches.open(LYRICS_CACHE_NAME);
    const match = await cache.match(lyricsCacheUrlFor(key));
    if (!match) return null;
    const parsed = await match.json().catch(() => null);
    if (!isFreshLyricsEntry(parsed, now) || !parsed.data) return null;
    lyricsMemCache.set(key, parsed);
    return parsed.data;
  } catch {
    return null;
  }
}

export async function saveCachedLyrics(track, data) {
  const key = lyricsTrackKey(track);
  if (!key || !data) return false;
  const entry = {
    savedAt: Date.now(),
    instrumental: Boolean(data.instrumental),
    data,
  };
  lyricsMemCache.delete(key);
  lyricsMemCache.set(key, entry);
  while (lyricsMemCache.size > LYRICS_MEM_MAX) {
    const oldest = lyricsMemCache.keys().next().value;
    if (oldest === undefined) break;
    lyricsMemCache.delete(oldest);
  }
  if (typeof caches === "undefined") return true;
  try {
    const cache = await caches.open(LYRICS_CACHE_NAME);
    const resp = new Response(JSON.stringify(entry), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
    await cache.put(lyricsCacheUrlFor(key), resp);
    return true;
  } catch {
    return false;
  }
}

async function fetchLyricsFallbackOvh(track, { signal } = {}) {
  const { cleanTitle, primaryArtist } = extractLyricsMeta(track);
  if (!cleanTitle || !primaryArtist) return null;
  const artist = primaryArtist;
  const title = cleanTitle;

  const controller = new AbortController();
  const onOuterAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) return null;
    signal.addEventListener("abort", onOuterAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const url = `${LYRICS_FALLBACK_BASE}/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`;
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/json" } });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    const plain = typeof data?.lyrics === "string" ? data.lyrics.trim() : "";
    if (!plain) return null;
    return {
      instrumental: false,
      syncedLines: [],
      plain,
      provider: "lyrics.ovh",
    };
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onOuterAbort);
  }
}

export async function fetchLyrics(track, { signal, bypassCache = false } = {}) {
  if (!track?.title) return null;
  purgeLegacyLyricsCacheOnce();
  if (!bypassCache) {
    const cached = await getCachedLyrics(track);
    if (cached) return cached;
  }

  const meta = extractLyricsMeta(track);
  const queries = buildLyricsQueries(track);
  let bestMatch = null;
  let instrumentalFallback = null;
  let lastError = null;
  let lrclibUnavailable = false;

  // 1) Intento exacto en LRCLIB /get (incluye duración para máxima precisión de sincronización)
  if (meta.cleanTitle && meta.primaryArtist && meta.duration > 0) {
    try {
      const getParams = new URLSearchParams({
        track_name: meta.cleanTitle,
        artist_name: meta.primaryArtist,
        duration: String(Math.round(meta.duration)),
      });
      const res = await fetch(`${LRCLIB_BASE}/get?${getParams}`, {
        signal,
        headers: { Accept: "application/json" },
      });
      if (res.ok) {
        const item = await res.json().catch(() => null);
        const exact = pickBestLyricsCandidate(item ? [item] : [], meta);
        if (exact && !exact.instrumental) {
          const result = {
            instrumental: false,
            syncedLines: exact.syncedLines,
            plain: exact.plain,
            provider: "lrclib",
          };
          await saveCachedLyrics(track, result);
          return result;
        }
        if (exact?.instrumental) {
          instrumentalFallback = { instrumental: true, syncedLines: [], plain: "", provider: "lrclib" };
        }
      } else if (res.status >= 500 || res.status === 429) {
        lrclibUnavailable = true;
      }
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
      lastError = err;
      lrclibUnavailable = true;
    }
  }

  // 2) Búsqueda puntuada en LRCLIB /search
  if (!lrclibUnavailable) {
    for (const { params, strictArtist } of queries) {
      try {
        const data = await getJson(`${LRCLIB_BASE}/search?${params}`, { signal });
        const match = pickBestLyricsCandidate(data, { ...meta, strictArtist });
        if (match && !match.instrumental) {
          if (!bestMatch || (match.score || 0) > (bestMatch.score || 0)) {
            bestMatch = match;
          }
          // Corte rápido si encontramos una letra sincronizada de altísima confianza y duración casi exacta
          if (bestMatch.syncedLines.length > 0 && (bestMatch.score || 0) >= 120) {
            break;
          }
        } else if (match?.instrumental && !instrumentalFallback) {
          instrumentalFallback = { instrumental: true, syncedLines: [], plain: "", provider: "lrclib" };
        }
      } catch (err) {
        if (err?.name === "AbortError" || signal?.aborted) throw err;
        lastError = err;
        // Si LRCLIB está caído o limita peticiones, pasar directo al respaldo en vez de repetir 4 veces.
        break;
      }
    }
  }

  if (bestMatch) {
    const result = {
      instrumental: false,
      syncedLines: bestMatch.syncedLines,
      plain: bestMatch.plain,
      provider: "lrclib",
    };
    await saveCachedLyrics(track, result);
    return result;
  }

  // Respaldo gratuito (lyrics.ovh) si LRCLIB falló o no devolvió letra.
  const fallback = await fetchLyricsFallbackOvh(track, { signal });
  if (fallback) {
    await saveCachedLyrics(track, fallback);
    return fallback;
  }

  if (instrumentalFallback) {
    await saveCachedLyrics(track, instrumentalFallback);
    return instrumentalFallback;
  }

  if (lastError) throw lastError;
  return null;
}

/* -------------------------- Traducción de letras ---------------------------- */

export const LYRICS_TRANSLATION_CACHE_NAME = "sonora-lyrics-translations-v3";
const LYRICS_TRANSLATION_TTL_MS = 45 * 24 * 60 * 60 * 1000;

export const LYRICS_TRANSLATION_LANGUAGES = [
  { code: "es", label: "Español", short: "ES" },
  { code: "en", label: "Inglés", short: "EN" },
  { code: "pt", label: "Portugués", short: "PT" },
  { code: "fr", label: "Francés", short: "FR" },
  { code: "it", label: "Italiano", short: "IT" },
  { code: "de", label: "Alemán", short: "DE" },
  { code: "ja", label: "Japonés", short: "JA" },
  { code: "ko", label: "Coreano", short: "KO" },
  { code: "zh-CN", label: "Chino", short: "ZH" },
  { code: "ru", label: "Ruso", short: "RU" },
];

function lyricsTranslationHash(lines) {
  let hash = 2166136261;
  const joined = lines.join("\n");
  for (let i = 0; i < joined.length; i += 1) {
    hash ^= joined.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

function lyricsTranslationCacheUrl(track, targetLang, lines) {
  const idPart = encodeURIComponent(track?.uid || track?.id || "track");
  const langPart = encodeURIComponent(targetLang || "es");
  const sig = lyricsTranslationHash(lines);
  return `https://sonora.local/__lyrics_tr__/${idPart}/${langPart}/${sig}`;
}

async function getCachedLyricsTranslation(track, targetLang, lines) {
  if (!("caches" in window)) return null;
  try {
    const cache = await caches.open(LYRICS_TRANSLATION_CACHE_NAME);
    const res = await cache.match(lyricsTranslationCacheUrl(track, targetLang, lines));
    if (!res) return null;
    const saved = await res.json().catch(() => null);
    if (!saved || !Array.isArray(saved.translations) || saved.translations.length !== lines.length) {
      return null;
    }
    if (saved.savedAt && Date.now() - saved.savedAt > LYRICS_TRANSLATION_TTL_MS) {
      return null;
    }
    return saved;
  } catch {
    return null;
  }
}

async function saveCachedLyricsTranslation(track, targetLang, lines, result) {
  if (!("caches" in window) || !result?.translations?.length) return;
  try {
    const cache = await caches.open(LYRICS_TRANSLATION_CACHE_NAME);
    const payload = {
      target: targetLang,
      detectedLang: result.detectedLang || "",
      sameLanguage: Boolean(result.sameLanguage),
      provider: result.provider || "google",
      translations: result.translations,
      savedAt: Date.now(),
    };
    const res = new Response(JSON.stringify(payload), {
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
    await cache.put(lyricsTranslationCacheUrl(track, targetLang, lines), res);
  } catch {
    /* noop */
  }
}

async function translateLyricsDirectBrowser(lines, targetLang, signal) {
  const translatableRe = /[\p{L}\p{N}]/u;
  const workIndices = [];
  for (let i = 0; i < lines.length; i += 1) {
    const t = String(lines[i] || "").trim();
    if (t && translatableRe.test(t)) workIndices.push(i);
  }
  const translations = Array(lines.length).fill("");
  if (!workIndices.length) {
    return { target: targetLang, detectedLang: "", sameLanguage: false, provider: "none", translations };
  }

  const chunks = [];
  let cur = [];
  let curLen = 0;
  for (const idx of workIndices) {
    const len = lines[idx].length + 1;
    if (cur.length && (curLen + len > 900 || cur.length >= 24)) {
      chunks.push(cur);
      cur = [];
      curLen = 0;
    }
    cur.push(idx);
    curLen += len;
  }
  if (cur.length) chunks.push(cur);

  const detectedCounts = {};
  const translateChunk = async (chunkTexts) => {
    const q = encodeURIComponent(chunkTexts.join("\n"));
    const tl = encodeURIComponent(targetLang);
    let joined = "";
    let detected = "";
    try {
      const fastRes = await fetch(`https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=auto&tl=${tl}&q=${q}`, { signal });
      if (fastRes.ok) {
        const fastData = await fastRes.json();
        if (Array.isArray(fastData) && fastData.length) {
          if (Array.isArray(fastData[0])) {
            joined = String(fastData[0][0] || "");
            detected = typeof fastData[0][1] === "string" ? fastData[0][1].trim() : "";
          } else if (typeof fastData[0] === "string") {
            joined = fastData[0];
          }
        }
      }
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
    }
    if (!joined) {
      const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${tl}&dt=t&q=${q}`;
      const res = await fetch(url, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      joined = Array.isArray(data?.[0])
        ? data[0].map((seg) => (Array.isArray(seg) && seg[0] ? String(seg[0]) : "")).join("")
        : "";
      detected = typeof data?.[2] === "string" ? data[2].trim() : "";
    }
    if (detected) detectedCounts[detected] = (detectedCounts[detected] || 0) + chunkTexts.length;
    const parts = joined.replace(/\r\n/g, "\n").split("\n").map((s) => s.trim());
    if (parts.length === chunkTexts.length) return parts;
    if (chunkTexts.length === 1) return [parts.filter(Boolean).join(" ").trim()];
    const mid = Math.floor(chunkTexts.length / 2);
    const left = await translateChunk(chunkTexts.slice(0, mid));
    const right = await translateChunk(chunkTexts.slice(mid));
    return [...left, ...right];
  };

  for (const chunkIndices of chunks) {
    const chunkOut = await translateChunk(chunkIndices.map((i) => lines[i]));
    chunkIndices.forEach((idx, pos) => {
      translations[idx] = chunkOut[pos] || "";
    });
  }

  let detectedLang = "";
  let bestCount = 0;
  for (const [lang, count] of Object.entries(detectedCounts)) {
    if (count > bestCount) {
      bestCount = count;
      detectedLang = lang;
    }
  }
  const base = (c) => String(c || "").trim().toLowerCase().split("-")[0];
  return {
    target: targetLang,
    detectedLang,
    sameLanguage: Boolean(detectedLang && base(detectedLang) === base(targetLang)),
    provider: "google-direct",
    translations,
  };
}

export async function translateLyrics(track, lines, targetLang = "es", { signal } = {}) {
  const cleanLines = (Array.isArray(lines) ? lines : []).map((l) =>
    String(l || "").replace(/\r?\n/g, " ").trim().slice(0, 500)
  );
  if (!cleanLines.length) {
    return { target: targetLang, detectedLang: "", sameLanguage: false, provider: "none", translations: [] };
  }

  const cached = await getCachedLyricsTranslation(track, targetLang, cleanLines);
  if (cached && (cached.provider === "workers-ai" || (typeof navigator !== "undefined" && navigator.onLine === false))) {
    return { ...cached, fromCache: true };
  }

  // 1) Estación Sonora IA (Cloudflare Workers AI): traducción natural e idiomática (no literal)
  if (STATION_API_URL) {
    try {
      const titleHint = track?.title
        ? `${track.title}${track.artist ? ` - ${track.artist}` : ""}`.slice(0, 120)
        : "";
      const aiRes = await fetch(`${STATION_API_URL.replace(/\/+$/, "")}/api/station/translate-lyrics`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify({ lines: cleanLines, target: targetLang, title: titleHint }),
        signal,
      });
      if (aiRes.ok) {
        const aiData = await aiRes.json();
        if (aiData?.ok && Array.isArray(aiData.translations) && aiData.translations.length === cleanLines.length) {
          await saveCachedLyricsTranslation(track, targetLang, cleanLines, aiData);
          return aiData;
        }
      }
    } catch (err) {
      if (err?.name === "AbortError" || signal?.aborted) throw err;
    }
  }

  // 2) Respaldo backend local (PC/Web o Android): Google Translate -> MyMemory
  try {
    const res = await fetch(`${getBackendBase()}/api/translate-lyrics`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ lines: cleanLines, target: targetLang }),
      signal,
    });
    if (res.ok) {
      const data = await res.json();
      if (data && Array.isArray(data.translations) && data.translations.length === cleanLines.length) {
        await saveCachedLyricsTranslation(track, targetLang, cleanLines, data);
        return data;
      }
    }
  } catch (err) {
    if (err?.name === "AbortError" || signal?.aborted) throw err;
  }

  // 3) Respaldo directo en navegador si el backend no tiene el endpoint aún
  const direct = await translateLyricsDirectBrowser(cleanLines, targetLang, signal);
  await saveCachedLyricsTranslation(track, targetLang, cleanLines, direct);
  return direct;
}

/* ----------------------------- Respaldo y QR -------------------------------- */

export async function createBackupShare(payload) {
  let response;
  try {
    response = await fetch(`${getBackendBase()}/api/backup`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(payload),
    });
  } catch {
    throw new ApiError("El backend local no responde para generar el QR.", "backend_down");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok) {
    throw new ApiError(data?.detail || "No se pudo generar el código QR.", "http");
  }
  return data;
}

const BACKUP_TOKEN_RE = /^[A-Za-z0-9_-]{4,24}$/;

export function parseBackupImportInput(rawInput) {
  const clean = String(rawInput || "").trim();
  if (!clean) return null;

  if (BACKUP_TOKEN_RE.test(clean)) {
    return { origin: getBackendBase(), token: clean, isRemote: false };
  }

  let candidate = clean;
  if (!/^https?:\/\//i.test(candidate) && /^(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\//.test(candidate)) {
    candidate = `http://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    let token = (parsed.searchParams.get("import") || "").trim();
    if (!token) {
      const m = parsed.pathname.match(/\/api\/backup\/([A-Za-z0-9_-]{4,24})\/?$/);
      if (m) token = m[1];
    }
    if (!BACKUP_TOKEN_RE.test(token)) return null;
    const origin = parsed.origin.replace(/\/+$/, "");
    const localOrigin = getBackendBase().replace(/\/+$/, "");
    return { origin, token, isRemote: origin !== localOrigin };
  } catch {
    return null;
  }
}

export async function fetchBackupShare(tokenOrUrl) {
  const parsed = parseBackupImportInput(tokenOrUrl);
  if (!parsed) {
    throw new ApiError("Enlace o código de respaldo no válido. Pega el enlace completo o escanea el QR.", "validation");
  }
  const { origin, token, isRemote } = parsed;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  let response;
  try {
    response = await fetch(`${origin}/api/backup/${encodeURIComponent(token)}`, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: controller.signal,
    });
  } catch {
    throw new ApiError(
      isRemote
        ? `No se pudo conectar con ${origin}. Comprueba que ambos dispositivos estén en la misma Wi-Fi y que el Firewall de Windows permita Sonora (o usa Exportar/Importar .json).`
        : "No se pudo conectar con el servidor local para importar el respaldo.",
      "backend_down"
    );
  } finally {
    clearTimeout(timer);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.ok || !data.backup) {
    throw new ApiError(data?.detail || "El enlace de respaldo expiró o no es válido.", "http");
  }
  return data.backup;
}

/* ------------------------------- Zona Video (/api/video/*) ------------------------------- */

export function videoStreamUrlFor(id, quality = "auto") {
  const cleanId = encodeURIComponent(String(id || "").trim());
  const q = encodeURIComponent(String(quality || "auto").trim().toLowerCase());
  return `${getBackendBase()}/api/video/stream?id=${cleanId}&quality=${q}`;
}

export async function fetchVideoDiscover({ category = "all", limit = 12, page = 1, signal } = {}) {
  const url = `${getBackendBase()}/api/video/discover?category=${encodeURIComponent(category)}&limit=${limit}&page=${page}`;
  const data = await getJson(url, { signal });
  if (!data?.ok) throw new ApiError(data?.detail || "No se pudieron cargar los videos.", "http");
  return data;
}

export async function searchVideosApi({ query = "", duration = "all", limit = 15, page = 1, signal } = {}) {
  const url = `${getBackendBase()}/api/video/search?q=${encodeURIComponent(query)}&duration=${encodeURIComponent(duration)}&limit=${limit}&page=${page}`;
  const data = await getJson(url, { signal });
  if (!data?.ok) throw new ApiError(data?.detail || "No se pudieron buscar videos.", "http");
  return data;
}

export async function fetchVideoRelated({ id, title = "", channel = "", limit = 12, signal } = {}) {
  const url = `${getBackendBase()}/api/video/related?id=${encodeURIComponent(id)}&title=${encodeURIComponent(title)}&channel=${encodeURIComponent(channel)}&limit=${limit}`;
  const data = await getJson(url, { signal });
  if (!data?.ok) return { ok: true, items: [] };
  return data;
}

export async function fetchVideoInfo(id, { signal } = {}) {
  const url = `${getBackendBase()}/api/video/info?id=${encodeURIComponent(id)}`;
  const data = await getJson(url, { signal });
  if (!data?.ok) throw new ApiError(data?.detail || "No se pudo cargar la información del video.", "http");
  return data;
}

export async function fetchVideoComments({ id, limit = 15, page = 1, signal } = {}) {
  const url = `${getBackendBase()}/api/video/comments?id=${encodeURIComponent(id)}&limit=${limit}&page=${page}`;
  const data = await getJson(url, { signal });
  if (!data?.ok) return { ok: true, items: [], total: 0, hasMore: false };
  return data;
}

export async function fetchVideoChannelFeed({ channelId = "", channel = "", limit = 12, signal } = {}) {
  const url = `${getBackendBase()}/api/video/channel-feed?channelId=${encodeURIComponent(channelId)}&channel=${encodeURIComponent(channel)}&limit=${limit}`;
  const data = await getJson(url, { signal });
  if (!data?.ok) return { ok: true, channelId, channel, items: [] };
  return data;
}

export async function fetchVideoChannel({ channelId = "", channel = "", sort = "recent", limit = 18, page = 1, signal } = {}) {
  const url = `${getBackendBase()}/api/video/channel?channelId=${encodeURIComponent(channelId)}&channel=${encodeURIComponent(channel)}&sort=${encodeURIComponent(sort)}&limit=${limit}&page=${page}`;
  const data = await getJson(url, { signal });
  if (!data?.ok) throw new ApiError(data?.detail || "No se pudo cargar el canal.", "http");
  return data;
}
