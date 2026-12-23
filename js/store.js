// Sonora — estado global y persistencia local (ajustes, favoritos, listas e historial).

import { ACCENTS, EQ_BANDS, HISTORY_LIMIT, STORAGE_PREFIX } from "./config.js";
import { clamp, readJSON, removeKey, writeJSON } from "./utils.js";
import { emit } from "./bus.js";

const KEYS = {
  settings: "settings",
  favorites: "favorites",
  playlists: "playlists",
  history: "history",
  taste: "taste",
  tasteResetPending: "taste_reset_pending",
  offline: "offline",
  recentSearches: "recent_searches",
  cacheDiscover: "cache_discover",
  cacheForYou: "cache_foryou",
};

export const DEFAULT_SETTINGS = {
  backendUrl: "",
  accent: "coral",
  infiniteAutoplay: true,
  eqEnabled: false,
  eqPreset: "flat",
  eqBands: Array(EQ_BANDS.length).fill(0),
  eqPreamp: 0,
  normalizeVolume: true,
  limiterEnabled: true,
  pureMode: false,
  crossfadeSec: 0,
  volume: 0.85,
  muted: false,
  shuffle: false,
  repeat: "off",
  discoverMode: "personalized",
  discoverRegion: "latam_intl",
};

function isTrackLike(track) {
  return Boolean(
    track &&
      typeof track === "object" &&
      track.uid &&
      track.title &&
      track.streamUrl &&
      track.source === "youtube"
  );
}

function sanitizeSettings(raw) {
  const src = raw && typeof raw === "object" ? raw : {};
  const accentIds = ACCENTS.map((a) => a.id);
  const bandCount = EQ_BANDS.length;
  let bands = DEFAULT_SETTINGS.eqBands;
  if (Array.isArray(src.eqBands) && src.eqBands.length === bandCount) {
    bands = src.eqBands;
  } else if (Array.isArray(src.eqBands) && src.eqBands.length === 5 && bandCount === 10) {
    // Migracion suave de 5 bandas antiguas a 10 bandas.
    const b = src.eqBands.map((v) => clamp(Number(v) || 0, -12, 12));
    bands = [b[0], b[0], (b[0] + b[1]) / 2, b[1], (b[1] + b[2]) / 2, b[2], (b[2] + b[3]) / 2, b[3], (b[3] + b[4]) / 2, b[4]];
  }
  const rawBackend = typeof src.backendUrl === "string" ? src.backendUrl.trim() : "";
  return {
    backendUrl: /^https?:\/\/[^\s]+$/i.test(rawBackend) ? rawBackend.replace(/\/+$/, "") : "",
    accent: accentIds.includes(src.accent) ? src.accent : "coral",
    infiniteAutoplay: src.infiniteAutoplay !== false,
    eqEnabled: src.eqEnabled === true,
    eqPreset: typeof src.eqPreset === "string" ? src.eqPreset : "flat",
    eqBands: bands.map((v) => Math.round(clamp(Number(v) || 0, -12, 12) * 2) / 2),
    eqPreamp: Math.round(clamp(Number(src.eqPreamp ?? 0) || 0, -6, 6) * 2) / 2,
    normalizeVolume: src.normalizeVolume !== false,
    limiterEnabled: src.limiterEnabled !== false,
    pureMode: src.pureMode === true,
    crossfadeSec: Math.round(clamp(Number(src.crossfadeSec ?? 0) || 0, 0, 8)),
    volume: clamp(Number(src.volume ?? 0.85), 0, 1),
    muted: src.muted === true,
    shuffle: src.shuffle === true,
    repeat: ["off", "all", "one"].includes(src.repeat) ? src.repeat : "off",
    discoverMode: src.discoverMode === "global" ? "global" : "personalized",
    discoverRegion: ["latam_intl", "latam", "us", "world"].includes(src.discoverRegion) ? src.discoverRegion : "latam_intl",
  };
}

function loadFavorites() {
  const map = new Map();
  const raw = readJSON(KEYS.favorites, []);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isTrackLike(item)) map.set(item.uid, item);
    }
  }
  return map;
}

function loadPlaylists() {
  const raw = readJSON(KEYS.playlists, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((p) => p && typeof p === "object" && p.id && typeof p.name === "string")
    .map((p) => ({
      id: String(p.id),
      name: p.name.slice(0, 60),
      createdAt: Number(p.createdAt) || Date.now(),
      tracks: Array.isArray(p.tracks) ? p.tracks.filter(isTrackLike) : [],
    }));
}

function loadHistory() {
  const raw = readJSON(KEYS.history, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((h) => h && isTrackLike(h.track))
    .slice(0, HISTORY_LIMIT)
    .map((h) => ({ track: h.track, at: Number(h.at) || Date.now() }));
}

export function normalizeArtistKey(artist) {
  return String(artist || "")
    .replace(/\s*[-–—]\s*topic$/i, "")
    .replace(/\s*[-–—]?\s*(?:official|oficial)\s*(?:music|audio|video|channel|canal)?$/i, "")
    .replace(/^(?:official|oficial)\s*/i, "")
    .replace(/\s*(?:vevo|music)$/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

export function cleanArtistName(artist) {
  const cleaned = String(artist || "")
    .replace(/\s*[-–—]\s*topic$/i, "")
    .replace(/\s*[-–—]?\s*(?:official|oficial)\s*(?:music|audio|video|channel|canal)?$/i, "")
    .replace(/^(?:official|oficial)\s*/i, "")
    .replace(/\s*(?:vevo)$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return cleaned || String(artist || "").trim();
}

export function currentTimeSlot(date = new Date()) {
  const h = date.getHours();
  if (h >= 6 && h < 12) return "morning";
  if (h >= 12 && h < 19) return "afternoon";
  return "night";
}

export function extractTitleTags(title) {
  const text = String(title || "");
  if (!text) return [];
  const tags = [];
  if (/\b(live|en vivo|ao vivo|concierto|concert)\b/i.test(text)) tags.push("live");
  if (/\b(acoustic|ac[uú]stic[oa]|unplugged)\b/i.test(text)) tags.push("acoustic");
  if (/\b(remix|bootleg|club mix|extended mix|mashup|edit)\b/i.test(text)) tags.push("remix");
  if (/\b(cover|versi[oó]n)\b/i.test(text)) tags.push("cover");
  if (/\b(instrumental|karaoke|beat)\b/i.test(text)) tags.push("instrumental");
  if (/\b(lo-?fi|chill|study|relax|ambient)\b/i.test(text)) tags.push("lofi");
  if (/\b(session|bzrp|tiny desk|colors show)\b/i.test(text)) tags.push("session");
  return tags;
}

function emptyTaste() {
  return {
    tracks: {},
    artists: {},
    genres: {},
    tags: {},
    timeSlots: { morning: {}, afternoon: {}, night: {} },
    dismissed: {},
  };
}

function loadTaste() {
  const raw = readJSON(KEYS.taste, null);
  const empty = emptyTaste();
  if (!raw || typeof raw !== "object") return empty;
  const tracks = {};
  if (raw.tracks && typeof raw.tracks === "object") {
    for (const [uid, entry] of Object.entries(raw.tracks)) {
      if (!entry || typeof entry !== "object") continue;
      tracks[uid] = {
        plays: Math.max(0, Number(entry.plays) || 0),
        skips: Math.max(0, Number(entry.skips) || 0),
        lastAt: Number(entry.lastAt) || 0,
        track: isTrackLike(entry.track) ? entry.track : null,
      };
    }
  }
  const artists = {};
  if (raw.artists && typeof raw.artists === "object") {
    for (const [key, entry] of Object.entries(raw.artists)) {
      if (!entry || typeof entry !== "object") continue;
      artists[key] = {
        name: String(entry.name || key),
        plays: Math.max(0, Number(entry.plays) || 0),
        skips: Math.max(0, Number(entry.skips) || 0),
        lastAt: Number(entry.lastAt) || 0,
      };
    }
  }
  const genres = {};
  if (raw.genres && typeof raw.genres === "object") {
    for (const [key, entry] of Object.entries(raw.genres)) {
      if (!entry || typeof entry !== "object") continue;
      genres[key] = {
        plays: Math.max(0, Number(entry.plays) || 0),
        lastAt: Number(entry.lastAt) || 0,
      };
    }
  }
  const tags = {};
  if (raw.tags && typeof raw.tags === "object") {
    for (const [key, entry] of Object.entries(raw.tags)) {
      if (!entry || typeof entry !== "object") continue;
      tags[key] = {
        plays: Math.max(0, Number(entry.plays) || 0),
        skips: Math.max(0, Number(entry.skips) || 0),
        lastAt: Number(entry.lastAt) || 0,
      };
    }
  }
  const timeSlots = { morning: {}, afternoon: {}, night: {} };
  if (raw.timeSlots && typeof raw.timeSlots === "object") {
    for (const slot of ["morning", "afternoon", "night"]) {
      const srcSlot = raw.timeSlots[slot];
      if (!srcSlot || typeof srcSlot !== "object") continue;
      for (const [artistKey, count] of Object.entries(srcSlot)) {
        const n = Math.max(0, Number(count) || 0);
        if (n > 0) timeSlots[slot][artistKey] = n;
      }
    }
  }
  const dismissed = {};
  if (raw.dismissed && typeof raw.dismissed === "object") {
    for (const [uid, at] of Object.entries(raw.dismissed)) {
      const ts = Number(at) || 0;
      if (ts > 0) dismissed[uid] = ts;
    }
  }
  return { tracks, artists, genres, tags, timeSlots, dismissed };
}

function pruneRecord(record, maxEntries) {
  const entries = Object.entries(record);
  if (entries.length <= maxEntries) return record;
  entries.sort((a, b) => (b[1].lastAt || 0) - (a[1].lastAt || 0));
  return Object.fromEntries(entries.slice(0, maxEntries));
}

function loadOffline() {
  const map = new Map();
  const raw = readJSON(KEYS.offline, []);
  if (Array.isArray(raw)) {
    for (const item of raw) {
      if (isTrackLike(item)) {
        map.set(item.uid, {
          ...item,
          savedAt: Number(item.savedAt) || Date.now(),
          sizeBytes: Math.max(0, Number(item.sizeBytes) || 0),
        });
      }
    }
  }
  return map;
}

function loadRecentSearches() {
  const raw = readJSON(KEYS.recentSearches, []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item) => typeof item === "string" && item.trim().length >= 2)
    .map((item) => item.trim().slice(0, 80))
    .slice(0, 8);
}

export const state = {
  view: "discover",
  settings: sanitizeSettings(readJSON(KEYS.settings, {})),
  favorites: loadFavorites(),
  playlists: loadPlaylists(),
  history: loadHistory(),
  taste: loadTaste(),
  offline: loadOffline(),
  offlineBusy: new Set(),
  recentSearches: loadRecentSearches(),
  home: { mood: "", moodTracks: [], moodLoading: false, moodError: null },
  discover: { genre: "", time: "week", tracks: [], loading: false, error: null },
  forYou: { tracks: [], pool: [], loading: false, error: null, basedOn: "", updatedAt: 0 },
  backend: { status: "unknown", info: null, error: null, checkedAt: 0 },
  network: { online: typeof navigator === "undefined" ? true : navigator.onLine !== false },
  search: {
    query: "",
    filter: "all",
    youtube: [],
    collections: [],
    topResult: null,
    didYouMean: "",
    continuation: "",
    loadingMore: false,
    localMatches: [],
    openCollection: null,
    collectionLoading: false,
    collectionError: null,
    loading: false,
    error: null,
    youtubeError: null,
    searchedQuery: "",
    ran: false,
  },
  playlistsUI: { openId: null, showForm: false },
  player: {
    queue: [],
    index: -1,
    playing: false,
    buffering: false,
    shuffle: Boolean(readJSON(KEYS.settings, {})?.shuffle),
    repeat: ["off", "all", "one"].includes(readJSON(KEYS.settings, {})?.repeat) ? readJSON(KEYS.settings, {}).repeat : "off",
    muted: false,
    volume: 0.85,
    currentTime: 0,
    duration: 0,
    extending: false,
    mixSeed: null,
    mixLoading: false,
    audioInfo: null,
  },
};

// Sincroniza valores del reproductor con los ajustes persistidos.
state.player.shuffle = state.settings.shuffle;
state.player.repeat = state.settings.repeat;
state.player.volume = state.settings.volume;
state.player.muted = state.settings.muted;

/* ---------------------------------- Ajustes --------------------------------- */

export function saveSettings(patch = {}) {
  const previousBackendUrl = state.settings.backendUrl;
  const previousDiscoverRegion = state.settings.discoverRegion;
  state.settings = sanitizeSettings({ ...state.settings, ...patch });
  if (previousDiscoverRegion !== state.settings.discoverRegion) {
    removeKey(KEYS.cacheDiscover);
  }
  writeJSON(KEYS.settings, state.settings);
  emit("settingschange", { settings: state.settings, previousBackendUrl, previousDiscoverRegion });
  return state.settings;
}

/* --------------------------------- Favoritos -------------------------------- */

export function isFavorite(uid) {
  return state.favorites.has(uid);
}

export function favoriteTracks() {
  return [...state.favorites.values()].sort((a, b) => (b.likedAt || 0) - (a.likedAt || 0));
}

export function toggleFavorite(track) {
  if (!track?.uid) return false;
  let liked;
  if (state.favorites.has(track.uid)) {
    state.favorites.delete(track.uid);
    liked = false;
  } else {
    state.favorites.set(track.uid, { ...track, likedAt: Date.now() });
    liked = true;
  }
  writeJSON(KEYS.favorites, [...state.favorites.values()]);
  emit("favoriteschange", { liked, track });
  return liked;
}

/* ---------------------------------- Listas ---------------------------------- */

function savePlaylists() {
  writeJSON(KEYS.playlists, state.playlists);
}

function newPlaylistId() {
  return `pl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getPlaylist(id) {
  return state.playlists.find((p) => p.id === id) || null;
}

export function createPlaylist(name) {
  const clean = String(name || "").trim().replace(/\s+/g, " ").slice(0, 50);
  if (!clean) return null;
  const playlist = { id: newPlaylistId(), name: clean, createdAt: Date.now(), tracks: [] };
  state.playlists.unshift(playlist);
  savePlaylists();
  emit("playlistschange", { reason: "create", playlist });
  return playlist;
}

export function deletePlaylist(id) {
  const before = state.playlists.length;
  state.playlists = state.playlists.filter((p) => p.id !== id);
  if (state.playlists.length === before) return false;
  if (state.playlistsUI.openId === id) state.playlistsUI.openId = null;
  savePlaylists();
  emit("playlistschange", { reason: "delete", id });
  return true;
}

export function addToPlaylist(id, track) {
  const playlist = getPlaylist(id);
  if (!playlist || !isTrackLike(track)) return "missing";
  if (playlist.tracks.some((t) => t.uid === track.uid)) return "exists";
  playlist.tracks.push({ ...track });
  savePlaylists();
  emit("playlistschange", { reason: "add", playlist, track });
  return "added";
}

export function removeFromPlaylist(id, uid) {
  const playlist = getPlaylist(id);
  if (!playlist) return false;
  const before = playlist.tracks.length;
  playlist.tracks = playlist.tracks.filter((t) => t.uid !== uid);
  if (playlist.tracks.length === before) return false;
  savePlaylists();
  emit("playlistschange", { reason: "remove", playlist, uid });
  return true;
}

/* --------------------------------- Historial -------------------------------- */

export function addHistory(track) {
  if (!isTrackLike(track)) return;
  state.history = state.history.filter((h) => h.track.uid !== track.uid);
  state.history.unshift({ track: { ...track }, at: Date.now() });
  if (state.history.length > HISTORY_LIMIT) state.history.length = HISTORY_LIMIT;
  writeJSON(KEYS.history, state.history);
  emit("historychange");
}

export function clearHistory() {
  state.history = [];
  writeJSON(KEYS.history, []);
  emit("historychange");
}

/* ----------------------------- Perfil de gustos ----------------------------- */

export function recordTasteSignal(track, { type = "play" } = {}) {
  if (!isTrackLike(track)) return;
  const now = Date.now();
  const taste = state.taste;
  const isSkip = type === "skip";

  const prevTrack = taste.tracks[track.uid] || { plays: 0, skips: 0, lastAt: 0, track: null };
  taste.tracks[track.uid] = {
    plays: prevTrack.plays + (isSkip ? 0 : 1),
    skips: prevTrack.skips + (isSkip ? 1 : 0),
    lastAt: now,
    track: { ...track },
  };
  taste.tracks = pruneRecord(taste.tracks, 500);

  const artistKey = normalizeArtistKey(track.artist);
  if (artistKey && artistKey !== "youtube" && artistKey !== "artista desconocido") {
    const prevArtist = taste.artists[artistKey] || { name: cleanArtistName(track.artist), plays: 0, skips: 0, lastAt: 0 };
    taste.artists[artistKey] = {
      name: prevArtist.name || cleanArtistName(track.artist),
      plays: prevArtist.plays + (isSkip ? 0 : 1),
      skips: prevArtist.skips + (isSkip ? 1 : 0),
      lastAt: now,
    };
    taste.artists = pruneRecord(taste.artists, 250);

    if (!isSkip) {
      const slot = currentTimeSlot();
      taste.timeSlots = taste.timeSlots || { morning: {}, afternoon: {}, night: {} };
      taste.timeSlots[slot] = taste.timeSlots[slot] || {};
      taste.timeSlots[slot][artistKey] = (taste.timeSlots[slot][artistKey] || 0) + 1;
      const slotEntries = Object.entries(taste.timeSlots[slot]);
      if (slotEntries.length > 80) {
        slotEntries.sort((a, b) => b[1] - a[1]);
        taste.timeSlots[slot] = Object.fromEntries(slotEntries.slice(0, 80));
      }
    }
  }

  const titleTags = extractTitleTags(track.title);
  if (titleTags.length) {
    taste.tags = taste.tags || {};
    for (const tag of titleTags) {
      const prevTag = taste.tags[tag] || { plays: 0, skips: 0, lastAt: 0 };
      taste.tags[tag] = {
        plays: prevTag.plays + (isSkip ? 0 : 1),
        skips: prevTag.skips + (isSkip ? 1 : 0),
        lastAt: now,
      };
    }
  }

  const genre = String(track.genre || "").trim();
  if (!isSkip && genre) {
    const prevGenre = taste.genres[genre] || { plays: 0, lastAt: 0 };
    taste.genres[genre] = {
      plays: prevGenre.plays + 1,
      lastAt: now,
    };
    taste.genres = pruneRecord(taste.genres, 40);
  }

  writeJSON(KEYS.taste, taste);
  removeKey(KEYS.tasteResetPending);
  emit("tastechange", { type, track });
}

export function hasStrongTaste() {
  if (state.favorites.size >= 2 || state.offline.size >= 2) return true;
  let totalPlays = 0;
  for (const entry of Object.values(state.taste.tracks || {})) {
    totalPlays += Number(entry?.plays) || 0;
    if (totalPlays >= 3) return true;
  }
  return false;
}

export function recordGenrePick(genre) {
  const clean = String(genre || "").trim();
  if (!clean) return;
  const taste = state.taste;
  taste.genres = taste.genres || {};
  const prev = taste.genres[clean] || { plays: 0, lastAt: 0 };
  taste.genres[clean] = { plays: prev.plays + 1, lastAt: Date.now() };
  taste.genres = pruneRecord(taste.genres, 40);
  writeJSON(KEYS.taste, taste);
}

export function dismissRecommendation(track) {
  if (!track?.uid) return false;
  const now = Date.now();
  const taste = state.taste;
  taste.dismissed = taste.dismissed || {};
  taste.dismissed[track.uid] = now;
  const dismissedEntries = Object.entries(taste.dismissed);
  if (dismissedEntries.length > 200) {
    dismissedEntries.sort((a, b) => b[1] - a[1]);
    taste.dismissed = Object.fromEntries(dismissedEntries.slice(0, 200));
  }

  const artistKey = normalizeArtistKey(track.artist);
  if (artistKey && artistKey !== "youtube") {
    const prevArtist = taste.artists[artistKey] || { name: cleanArtistName(track.artist), plays: 0, skips: 0, lastAt: 0 };
    taste.artists[artistKey] = {
      ...prevArtist,
      skips: prevArtist.skips + 1,
      lastAt: now,
    };
  }

  const titleTags = extractTitleTags(track.title);
  if (titleTags.length) {
    taste.tags = taste.tags || {};
    for (const tag of titleTags) {
      const prevTag = taste.tags[tag] || { plays: 0, skips: 0, lastAt: 0 };
      taste.tags[tag] = { ...prevTag, skips: prevTag.skips + 1, lastAt: now };
    }
  }

  writeJSON(KEYS.taste, taste);

  // Reemplazo instantaneo en memoria (0 ms, sin volver a consultar red).
  const fy = state.forYou;
  const idx = fy.tracks.findIndex((t) => t.uid === track.uid);
  if (idx >= 0) {
    const shownUids = new Set(fy.tracks.map((t) => t.uid));
    let replacement = null;
    while (fy.pool.length) {
      const nextCand = fy.pool.shift();
      if (nextCand && !shownUids.has(nextCand.uid) && !taste.dismissed[nextCand.uid]) {
        replacement = nextCand;
        break;
      }
    }
    if (replacement) fy.tracks.splice(idx, 1, replacement);
    else fy.tracks.splice(idx, 1);
  }

  emit("tastechange", { type: "dismiss", track });
  emit("foryouchange");
  return true;
}

export function getTrackPlays(uid) {
  if (!uid) return 0;
  return Number(state.taste?.tracks?.[uid]?.plays) || 0;
}

export function addRecentSearch(term) {
  const clean = String(term || "").trim().replace(/\s+/g, " ").slice(0, 80);
  if (clean.length < 2) return;
  const key = clean.toLowerCase();
  state.recentSearches = [
    clean,
    ...state.recentSearches.filter((item) => item.toLowerCase() !== key),
  ].slice(0, 8);
  writeJSON(KEYS.recentSearches, state.recentSearches);
}

export function removeRecentSearch(term) {
  const key = String(term || "").trim().toLowerCase();
  if (!key) return;
  state.recentSearches = state.recentSearches.filter((item) => item.toLowerCase() !== key);
  writeJSON(KEYS.recentSearches, state.recentSearches);
}

export function saveOfflineMeta() {
  writeJSON(KEYS.offline, [...state.offline.values()]);
}

export function offlineTracks() {
  return [...state.offline.values()].sort((a, b) => {
    const playsDiff = getTrackPlays(b.uid) - getTrackPlays(a.uid);
    if (playsDiff !== 0) return playsDiff;
    return (b.savedAt || 0) - (a.savedAt || 0);
  });
}

export function isOfflineSaved(uid) {
  return state.offline.has(uid);
}

export function isOfflineBusy(uid) {
  return state.offlineBusy.has(uid);
}

export function isAppOffline() {
  if (state.network?.online === false) return true;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return true;
  if (state.backend?.status === "offline") return true;
  return false;
}

export function setNetworkOnline(online) {
  const next = Boolean(online);
  const prev = state.network?.online !== false;
  state.network = { online: next };
  if (prev !== next) {
    emit("networkchange", { online: next, offline: isAppOffline() });
  }
  return next;
}

/**
 * Autocuración de duración: cuando el audio real revela su duración (al reproducir
 * o al analizar una descarga local), propaga el dato a Descargas, Favoritos,
 * Listas, Historial y Cola para eliminar los «0:00».
 */
export function updateTrackDuration(uid, durationSec) {
  if (!uid) return false;
  const dur = Math.round(Number(durationSec) || 0);
  if (!Number.isFinite(dur) || dur < 3 || dur > 43200) return false;

  let changed = false;
  let saveFav = false;
  let savePl = false;
  let saveHist = false;
  let saveOff = false;
  let saveTaste = false;

  const shouldUpdate = (item) => {
    if (!item || typeof item !== "object") return false;
    const prev = Math.round(Number(item.duration) || 0);
    return prev <= 0 || Math.abs(prev - dur) >= 3;
  };

  const offItem = state.offline.get(uid);
  if (shouldUpdate(offItem)) {
    offItem.duration = dur;
    saveOff = true;
    changed = true;
  }

  const favItem = state.favorites.get(uid);
  if (shouldUpdate(favItem)) {
    favItem.duration = dur;
    saveFav = true;
    changed = true;
  }

  for (const pl of state.playlists) {
    if (!Array.isArray(pl?.tracks)) continue;
    for (const tr of pl.tracks) {
      if (tr?.uid === uid && shouldUpdate(tr)) {
        tr.duration = dur;
        savePl = true;
        changed = true;
      }
    }
  }

  for (const entry of state.history) {
    if (entry?.track?.uid === uid && shouldUpdate(entry.track)) {
      entry.track.duration = dur;
      saveHist = true;
      changed = true;
    }
  }

  if (state.taste?.tracks?.[uid]?.track && shouldUpdate(state.taste.tracks[uid].track)) {
    state.taste.tracks[uid].track.duration = dur;
    saveTaste = true;
    changed = true;
  }

  for (const qItem of state.player.queue) {
    if (qItem?.uid === uid && shouldUpdate(qItem)) {
      qItem.duration = dur;
      changed = true;
    }
  }

  if (saveOff) saveOfflineMeta();
  if (saveFav) writeJSON(KEYS.favorites, [...state.favorites.values()]);
  if (savePl) writeJSON(KEYS.playlists, state.playlists);
  if (saveHist) writeJSON(KEYS.history, state.history);
  if (saveTaste) writeJSON(KEYS.taste, state.taste);

  if (changed) {
    emit("trackmeta", { uid, duration: dur });
  }
  return changed;
}

/* ------------------------ Caché rápida de vistas ---------------------------- */

const VIEW_CACHE_VERSION = 2;

export function readViewCache(kind, maxAgeMs = 6 * 3600 * 1000) {
  const key = kind === "foryou" ? KEYS.cacheForYou : KEYS.cacheDiscover;
  const raw = readJSON(key, null);
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.tracks)) return null;
  if (raw.v !== VIEW_CACHE_VERSION) return null;
  const savedAt = Number(raw.savedAt) || 0;
  if (!savedAt || Date.now() - savedAt > maxAgeMs) return null;
  const tracks = raw.tracks.filter(isTrackLike);
  if (!tracks.length) return null;
  return {
    tracks,
    pool: Array.isArray(raw.pool) ? raw.pool.filter(isTrackLike) : [],
    basedOn: typeof raw.basedOn === "string" ? raw.basedOn : "",
    region: typeof raw.region === "string" ? raw.region : "",
    savedAt,
  };
}

export function writeViewCache(kind, payload) {
  const key = kind === "foryou" ? KEYS.cacheForYou : KEYS.cacheDiscover;
  if (!payload || !Array.isArray(payload.tracks) || !payload.tracks.length) return;
  writeJSON(key, {
    v: VIEW_CACHE_VERSION,
    tracks: payload.tracks.slice(0, 26),
    pool: Array.isArray(payload.pool) ? payload.pool.slice(0, 16) : [],
    basedOn: typeof payload.basedOn === "string" ? payload.basedOn : "",
    region: typeof payload.region === "string" ? payload.region : "",
    savedAt: Date.now(),
  });
}

/* ------------------------ Exportar / Importar respaldo ---------------------- */

export function exportBackupPayload() {
  const { backendUrl: _omit, ...portableSettings } = state.settings;
  return {
    app: "Sonora",
    version: 1,
    exportedAt: Date.now(),
    settings: portableSettings,
    taste: state.taste,
    favorites: favoriteTracks(),
    playlists: state.playlists,
    history: state.history,
    offlineList: offlineTracks().map((t) => ({
      uid: t.uid,
      source: t.source,
      id: t.id,
      title: t.title,
      artist: t.artist,
      artistHandle: t.artistHandle || "",
      album: t.album || "",
      artwork: t.artwork || "",
      artworkLarge: t.artworkLarge || t.artwork || "",
      duration: Number(t.duration) || 0,
      genre: t.genre || "",
      mood: t.mood || "",
      playCount: Number(t.playCount) || 0,
      streamUrl: t.streamUrl,
      pageUrl: t.pageUrl || "",
      savedAt: t.savedAt || Date.now(),
    })),
  };
}

export function importBackupPayload(raw, { replaceTaste = false } = {}) {
  if (!raw || typeof raw !== "object") {
    return { ok: false, error: "El archivo no contiene un respaldo válido de Sonora." };
  }
  const hasAnySection =
    raw.taste ||
    Array.isArray(raw.favorites) ||
    Array.isArray(raw.playlists) ||
    Array.isArray(raw.history) ||
    Array.isArray(raw.offlineList);
  if (!hasAnySection) {
    return { ok: false, error: "El archivo no parece un respaldo de Sonora." };
  }

  // Snapshot previo para rollback atómico si el almacenamiento está lleno
  const prevSettings = { ...state.settings };
  const prevFavorites = [...state.favorites.values()];
  const prevPlaylists = state.playlists.map((p) => ({ ...p, tracks: [...(p.tracks || [])] }));
  const prevHistory = state.history.map((h) => ({ ...h }));
  const prevTaste = JSON.parse(JSON.stringify(state.taste));

  const rollback = () => {
    state.settings = prevSettings;
    state.favorites = new Map(prevFavorites.map((t) => [t.uid, t]));
    state.playlists = prevPlaylists;
    state.history = prevHistory;
    state.taste = prevTaste;
    writeJSON(KEYS.settings, prevSettings);
    writeJSON(KEYS.favorites, prevFavorites);
    writeJSON(KEYS.playlists, prevPlaylists);
    writeJSON(KEYS.history, prevHistory);
    writeJSON(KEYS.taste, prevTaste);
    return {
      ok: false,
      error: "No hay espacio suficiente en el navegador para guardar el respaldo. Se conservó tu biblioteca anterior.",
    };
  };

  // 1. Ajustes (conservando la URL de backend del dispositivo actual)
  if (raw.settings && typeof raw.settings === "object") {
    const keepBackend = state.settings.backendUrl;
    state.settings = sanitizeSettings({ ...state.settings, ...raw.settings, backendUrl: keepBackend });
    if (!writeJSON(KEYS.settings, state.settings)) return rollback();
  }

  // 2. Favoritos (combinar sin perder los existentes)
  if (Array.isArray(raw.favorites)) {
    for (const item of raw.favorites) {
      if (isTrackLike(item) && !state.favorites.has(item.uid)) {
        state.favorites.set(item.uid, { ...item, likedAt: Number(item.likedAt) || Date.now() });
      }
    }
    if (!writeJSON(KEYS.favorites, [...state.favorites.values()])) return rollback();
  }

  // 3. Listas (respetar ID único; solo emparejar por nombre si falta ID, y deduplicar pistas)
  if (Array.isArray(raw.playlists)) {
    for (const pl of raw.playlists) {
      if (!pl || typeof pl !== "object" || typeof pl.name !== "string") continue;
      const cleanName = pl.name.trim().slice(0, 60);
      if (!cleanName) continue;
      const incomingTracks = Array.isArray(pl.tracks) ? pl.tracks.filter(isTrackLike) : [];
      const incomingId = pl.id ? String(pl.id) : "";
      const existing = incomingId
        ? state.playlists.find((p) => p.id === incomingId)
        : state.playlists.find((p) => p.name.toLowerCase() === cleanName.toLowerCase());
      if (existing) {
        const have = new Set(existing.tracks.map((t) => t.uid));
        for (const t of incomingTracks) {
          if (!have.has(t.uid)) {
            existing.tracks.push({ ...t });
            have.add(t.uid);
          }
        }
      } else {
        const deduped = [];
        const seenUids = new Set();
        for (const t of incomingTracks) {
          if (!seenUids.has(t.uid)) {
            seenUids.add(t.uid);
            deduped.push({ ...t });
          }
        }
        state.playlists.push({
          id: incomingId || newPlaylistId(),
          name: cleanName,
          createdAt: Number(pl.createdAt) || Date.now(),
          tracks: deduped,
        });
      }
    }
    if (!writeJSON(KEYS.playlists, state.playlists)) return rollback();
  }

  // 4. Historial (combinar y deduplicar por más reciente)
  if (Array.isArray(raw.history)) {
    const map = new Map();
    for (const entry of [...raw.history, ...state.history]) {
      if (!entry || !isTrackLike(entry.track)) continue;
      const at = Number(entry.at) || Date.now();
      const prev = map.get(entry.track.uid);
      if (!prev || at > prev.at) {
        map.set(entry.track.uid, { track: { ...entry.track }, at });
      }
    }
    state.history = [...map.values()].sort((a, b) => b.at - a.at).slice(0, HISTORY_LIMIT);
    if (!writeJSON(KEYS.history, state.history)) return rollback();
  }

  // 5. Perfil del algoritmo (taste): combinar por defecto o reemplazar si el usuario lo eligió
  if (raw.taste && typeof raw.taste === "object") {
    if (replaceTaste) {
      state.taste = {
        tracks: {},
        artists: {},
        genres: {},
        tags: {},
        timeSlots: { morning: {}, afternoon: {}, night: {} },
        dismissed: {},
      };
    }
    const t = state.taste;
    if (raw.taste.tracks && typeof raw.taste.tracks === "object") {
      for (const [uid, entry] of Object.entries(raw.taste.tracks)) {
        if (!entry || typeof entry !== "object") continue;
        const prev = t.tracks[uid] || { plays: 0, skips: 0, lastAt: 0, track: null };
        t.tracks[uid] = {
          plays: Math.max(prev.plays, Number(entry.plays) || 0),
          skips: Math.max(prev.skips, Number(entry.skips) || 0),
          lastAt: Math.max(prev.lastAt, Number(entry.lastAt) || 0),
          track: isTrackLike(entry.track) ? entry.track : prev.track,
        };
      }
      t.tracks = pruneRecord(t.tracks, 500);
    }
    if (raw.taste.artists && typeof raw.taste.artists === "object") {
      for (const [key, entry] of Object.entries(raw.taste.artists)) {
        if (!entry || typeof entry !== "object") continue;
        const prev = t.artists[key] || { name: String(entry.name || key), plays: 0, skips: 0, lastAt: 0 };
        t.artists[key] = {
          name: prev.name || String(entry.name || key),
          plays: Math.max(prev.plays, Number(entry.plays) || 0),
          skips: Math.max(prev.skips, Number(entry.skips) || 0),
          lastAt: Math.max(prev.lastAt, Number(entry.lastAt) || 0),
        };
      }
      t.artists = pruneRecord(t.artists, 250);
    }
    if (raw.taste.genres && typeof raw.taste.genres === "object") {
      for (const [key, entry] of Object.entries(raw.taste.genres)) {
        if (!entry || typeof entry !== "object") continue;
        const prev = t.genres[key] || { plays: 0, lastAt: 0 };
        t.genres[key] = {
          plays: Math.max(prev.plays, Number(entry.plays) || 0),
          lastAt: Math.max(prev.lastAt, Number(entry.lastAt) || 0),
        };
      }
      t.genres = pruneRecord(t.genres, 40);
    }
    if (raw.taste.tags && typeof raw.taste.tags === "object") {
      t.tags = t.tags || {};
      for (const [key, entry] of Object.entries(raw.taste.tags)) {
        if (!entry || typeof entry !== "object") continue;
        const prev = t.tags[key] || { plays: 0, skips: 0, lastAt: 0 };
        t.tags[key] = {
          plays: Math.max(prev.plays, Number(entry.plays) || 0),
          skips: Math.max(prev.skips, Number(entry.skips) || 0),
          lastAt: Math.max(prev.lastAt, Number(entry.lastAt) || 0),
        };
      }
    }
    if (raw.taste.timeSlots && typeof raw.taste.timeSlots === "object") {
      t.timeSlots = t.timeSlots || { morning: {}, afternoon: {}, night: {} };
      for (const slot of ["morning", "afternoon", "night"]) {
        const srcSlot = raw.taste.timeSlots[slot];
        if (!srcSlot || typeof srcSlot !== "object") continue;
        t.timeSlots[slot] = t.timeSlots[slot] || {};
        for (const [artistKey, count] of Object.entries(srcSlot)) {
          const n = Math.max(0, Number(count) || 0);
          if (n > 0) t.timeSlots[slot][artistKey] = Math.max(t.timeSlots[slot][artistKey] || 0, n);
        }
      }
    }
    if (raw.taste.dismissed && typeof raw.taste.dismissed === "object") {
      t.dismissed = t.dismissed || {};
      for (const [uid, at] of Object.entries(raw.taste.dismissed)) {
        const ts = Number(at) || 0;
        if (ts > 0) t.dismissed[uid] = Math.max(t.dismissed[uid] || 0, ts);
      }
    }
    if (!writeJSON(KEYS.taste, t)) return rollback();
    removeKey(KEYS.tasteResetPending);
  }

  // 6. Lista de descargas sin conexión pendientes en este dispositivo
  const missingOfflineTracks = [];
  if (Array.isArray(raw.offlineList)) {
    const seen = new Set();
    for (const item of raw.offlineList) {
      if (!isTrackLike(item) || seen.has(item.uid)) continue;
      seen.add(item.uid);
      if (!state.offline.has(item.uid)) {
        missingOfflineTracks.push({ ...item });
      }
    }
  }

  removeKey(KEYS.cacheForYou);
  state.forYou = { tracks: [], pool: [], loading: false, error: null, basedOn: "", updatedAt: 0 };

  emit("favoriteschange", { liked: false, track: null });
  emit("playlistschange", { reason: "import" });
  emit("historychange");
  emit("tastechange");
  emit("settingschange", { settings: state.settings, previousBackendUrl: state.settings.backendUrl });

  return {
    ok: true,
    counts: {
      favorites: state.favorites.size,
      playlists: state.playlists.length,
      history: state.history.length,
      tasteArtists: Object.keys(state.taste.artists || {}).length,
      offlineMissing: missingOfflineTracks.length,
    },
    missingOfflineTracks,
  };
}

/* ---------------------------------- Reset ----------------------------------- */

export function hasStoredTasteProfile() {
  return (
    Object.keys(state.taste.artists || {}).length > 0 ||
    Object.keys(state.taste.tracks || {}).length > 0
  );
}

export function restoreTasteSnapshot(rawTaste) {
  if (!rawTaste || typeof rawTaste !== "object") return false;
  const incomingArtists = Object.keys(rawTaste.artists || {}).length;
  const incomingTracks = Object.keys(rawTaste.tracks || {}).length;
  if (incomingArtists === 0 && incomingTracks === 0) return false;

  const res = importBackupPayload({ taste: rawTaste });
  return Boolean(res?.ok);
}

export function isTasteResetPending() {
  return Boolean(readJSON(KEYS.tasteResetPending, false));
}

export function markTasteResetPending(pending) {
  if (pending) writeJSON(KEYS.tasteResetPending, Date.now());
  else removeKey(KEYS.tasteResetPending);
}

export function resetTasteOnly() {
  removeKey(KEYS.taste);
  removeKey(KEYS.cacheForYou);
  markTasteResetPending(true);
  state.taste = emptyTaste();
  state.forYou = { tracks: [], pool: [], loading: false, error: null, basedOn: "", updatedAt: 0 };
  emit("tastechange", { reason: "reset" });
}

export function resetAllData({ keepTaste = true, keepOffline = false } = {}) {
  const savedTaste = keepTaste ? state.taste : null;
  const savedOffline = keepOffline ? new Map(state.offline) : null;
  Object.values(KEYS).forEach((key) => {
    if (keepTaste && (key === KEYS.taste || key === KEYS.tasteResetPending)) return;
    if (keepOffline && key === KEYS.offline) return;
    removeKey(key);
  });
  state.favorites.clear();
  state.playlists = [];
  state.history = [];
  state.recentSearches = [];
  state.search = {
    query: "",
    searchedQuery: "",
    youtube: [],
    youtubeError: null,
    loading: false,
    ran: false,
  };
  state.taste = keepTaste && savedTaste ? savedTaste : emptyTaste();
  if (keepTaste) writeJSON(KEYS.taste, state.taste);
  if (keepOffline && savedOffline) {
    state.offline = savedOffline;
    saveOfflineMeta();
  } else {
    state.offline.clear();
    state.offlineBusy.clear();
    if (typeof caches !== "undefined") {
      caches.delete("sonora-offline-audio-v1").catch(() => {});
    }
  }
  state.forYou = { tracks: [], pool: [], loading: false, error: null, basedOn: "", updatedAt: 0 };
  state.settings = sanitizeSettings({});
  state.playlistsUI = { openId: null, showForm: false };
  emit("favoriteschange", { liked: false, track: null });
  emit("playlistschange", { reason: "reset" });
  emit("historychange");
  emit("tastechange", { reason: keepTaste ? "keep" : "reset" });
  emit("offlinechange");
  emit("settingschange", { settings: state.settings, previousBackendUrl: "" });
  return state.settings;
}

export { STORAGE_PREFIX };
