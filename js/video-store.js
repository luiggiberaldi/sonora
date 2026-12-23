// Sonora — almacenamiento 100% local e independiente para la Zona Video.
// Vive en un prefijo separado ("sonora:video:v1:") para no mezclar ni alterar
// jamás favoritos, listas, historial ni algoritmo de la Zona Música ("sonora:v1:").

import { emit } from "./bus.js";

export const VIDEO_STORAGE_PREFIX = "sonora:video:v1:";

const KEYS = {
  history: `${VIDEO_STORAGE_PREFIX}history`,
  watchLater: `${VIDEO_STORAGE_PREFIX}watch_later`,
  channels: `${VIDEO_STORAGE_PREFIX}channels`,
  playlists: `${VIDEO_STORAGE_PREFIX}playlists`,
  searches: `${VIDEO_STORAGE_PREFIX}searches`,
  settings: `${VIDEO_STORAGE_PREFIX}settings`,
  offline: `${VIDEO_STORAGE_PREFIX}offline`,
  taste: `${VIDEO_STORAGE_PREFIX}taste`,
  notifications: `${VIDEO_STORAGE_PREFIX}notifications`,
  seenNotifs: `${VIDEO_STORAGE_PREFIX}seen_notifs`,
};

const DEFAULT_SETTINGS = {
  quality: "recommended", // recommended | 2160p | 1440p | 1080p | 720p | 480p | 360p
  speed: 1,
  autoplay: true,
  notifyEnabled: true,
};

function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed ?? fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function normalizeVideoMeta(raw) {
  if (!raw || !raw.id) return null;
  const id = String(raw.id).trim();
  if (id.length < 6) return null;
  return {
    id,
    source: "youtube",
    title: String(raw.title || "Video").trim().slice(0, 200),
    channel: String(raw.channel || raw.artist || "YouTube").trim().slice(0, 120),
    channelId: String(raw.channelId || "").trim().slice(0, 80),
    duration: Math.max(0, Number(raw.duration || 0) || 0),
    views: Math.max(0, Number(raw.views || raw.playCount || 0) || 0),
    thumbnail: String(raw.thumbnail || raw.artwork || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`).trim(),
    uploaded: String(raw.uploaded || "").trim(),
    pageUrl: String(raw.pageUrl || `https://www.youtube.com/watch?v=${id}`).trim(),
  };
}

export const videoState = {
  zone: "music", // "music" | "video"
  view: "video-home", // "video-home" | "video-search" | "video-watch" | "video-library"
  category: "all",
  homeItems: [],
  homePage: 1,
  homeHasMore: false,
  searchQuery: "",
  searchDuration: "all",
  searchItems: [],
  searchPage: 1,
  searchHasMore: false,
  libraryTab: "history", // "history" | "watchlater" | "channels" | "playlists"
  currentVideo: null,
  relatedItems: [],
  availableQualities: [],
  audioOnly: false,
  isMini: false,
  history: readJSON(KEYS.history, []),
  watchLater: readJSON(KEYS.watchLater, []),
  channels: readJSON(KEYS.channels, []),
  playlists: readJSON(KEYS.playlists, []),
  offlineVideos: readJSON(KEYS.offline, []),
  recentSearches: readJSON(KEYS.searches, []),
  taste: readJSON(KEYS.taste, { channels: {}, topics: {} }),
  notifications: readJSON(KEYS.notifications, []),
  seenNotifIds: readJSON(KEYS.seenNotifs, []),
  settings: { ...DEFAULT_SETTINGS, ...readJSON(KEYS.settings, {}) },
};

/* ----------------------------- Historial + progreso ----------------------------- */

export function recordVideoProgress(video, progressSec = 0) {
  const clean = normalizeVideoMeta(video);
  if (!clean) return;
  const sec = Math.max(0, Math.floor(Number(progressSec) || 0));
  const dur = clean.duration || 0;
  const existing = videoState.history.find((h) => h.id === clean.id);
  const entry = {
    ...clean,
    progressSec: dur > 0 && sec >= dur - 8 ? 0 : sec,
    watchedAt: Date.now(),
    watchCount: (existing?.watchCount || 0) + (existing ? 0 : 1),
  };
  videoState.history = [entry, ...videoState.history.filter((h) => h.id !== clean.id)].slice(0, 100);
  writeJSON(KEYS.history, videoState.history);
  emit("video:historychange");
}

export function getVideoProgress(id) {
  const found = videoState.history.find((h) => h.id === id);
  return found ? Math.max(0, Number(found.progressSec) || 0) : 0;
}

export function removeVideoHistory(id) {
  videoState.history = videoState.history.filter((h) => h.id !== id);
  writeJSON(KEYS.history, videoState.history);
  emit("video:historychange");
}

export function clearVideoHistory() {
  videoState.history = [];
  writeJSON(KEYS.history, []);
  emit("video:historychange");
}

/* ----------------------------- Ver más tarde ----------------------------- */

export function isWatchLater(id) {
  return videoState.watchLater.some((v) => v.id === id);
}

export function toggleWatchLater(video) {
  const clean = normalizeVideoMeta(video);
  if (!clean) return false;
  const exists = isWatchLater(clean.id);
  if (exists) {
    videoState.watchLater = videoState.watchLater.filter((v) => v.id !== clean.id);
  } else {
    videoState.watchLater = [{ ...clean, savedAt: Date.now() }, ...videoState.watchLater].slice(0, 200);
    recordVideoTasteSignal(clean, "watchlater");
  }
  writeJSON(KEYS.watchLater, videoState.watchLater);
  emit("video:watchlaterchange", { id: clean.id, saved: !exists });
  return !exists;
}

/* ----------------------------- Canales seguidos ----------------------------- */

export function isChannelFollowed(channelName) {
  const key = String(channelName || "").trim().toLowerCase();
  if (!key) return false;
  return videoState.channels.some((c) => c.channel.toLowerCase() === key);
}

export function toggleFollowChannel({ channel, channelId = "", thumbnail = "" }) {
  const name = String(channel || "").trim();
  if (!name) return false;
  const key = name.toLowerCase();
  const exists = videoState.channels.some((c) => c.channel.toLowerCase() === key);
  if (exists) {
    videoState.channels = videoState.channels.filter((c) => c.channel.toLowerCase() !== key);
  } else {
    videoState.channels = [
      {
        channel: name.slice(0, 120),
        channelId: String(channelId || "").slice(0, 80),
        thumbnail,
        avatar: "",
        followedAt: Date.now(),
        latestVideoId: "",
        hasNew: false,
        notify: true,
      },
      ...videoState.channels,
    ].slice(0, 100);
    recordVideoTasteSignal({ channel: name, title: "" }, "follow");
  }
  writeJSON(KEYS.channels, videoState.channels);
  emit("video:channelschange", { channel: name, followed: !exists });
  return !exists;
}

export function getFollowedChannel(channelName) {
  const key = String(channelName || "").trim().toLowerCase();
  if (!key) return null;
  return (videoState.channels || []).find((c) => c.channel.toLowerCase() === key) || null;
}

export function isChannelNotifyEnabled(channelName) {
  const ch = getFollowedChannel(channelName);
  return ch ? ch.notify !== false : false;
}

export function toggleChannelNotify(channelName) {
  const ch = getFollowedChannel(channelName);
  if (!ch) return false;
  const next = ch.notify === false;
  updateFollowedChannelMeta(ch.channel, { notify: next });
  return next;
}

export function updateFollowedChannelMeta(channelName, patch) {
  const key = String(channelName || "").trim().toLowerCase();
  if (!key) return;
  let changed = false;
  videoState.channels = videoState.channels.map((c) => {
    if (c.channel.toLowerCase() !== key) return c;
    changed = true;
    return { ...c, ...patch };
  });
  if (changed) {
    writeJSON(KEYS.channels, videoState.channels);
    emit("video:channelschange", { channel: channelName });
  }
}

export function markChannelSeen(channelName) {
  updateFollowedChannelMeta(channelName, { hasNew: false });
}

/* ----------------------------- Algoritmo Video v2 (100% local) ----------------------------- */

const STOP_WORDS = new Set([
  "para", "como", "esta", "este", "esto", "unos", "unas", "todo", "toda", "todos", "todas",
  "pero", "porque", "cuando", "donde", "desde", "hasta", "sobre", "entre", "video", "oficial",
  "completo", "capitulo", "episodio", "parte", "with", "from", "that", "this", "have", "what",
]);

function extractTopicWords(title) {
  return String(title || "")
    .toLowerCase()
    .replace(/[^a-z0-9áéíóúñü\s]/gi, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 4 && !STOP_WORDS.has(w))
    .slice(0, 5);
}

export function recordVideoTasteSignal(video, kind = "complete") {
  if (!video) return;
  const taste = videoState.taste || { channels: {}, topics: {} };
  if (!taste.channels) taste.channels = {};
  if (!taste.topics) taste.topics = {};

  const weights = {
    follow: [6, 0],
    watchlater: [4, 2],
    download: [4, 2],
    complete: [3.5, 1.5],
    skip: [-2, -1],
  };
  const [chDelta, topicDelta] = weights[kind] || [1, 0.5];

  const chKey = String(video.channel || "").trim();
  if (chKey && chKey.toLowerCase() !== "youtube") {
    const prev = Number(taste.channels[chKey] || 0);
    taste.channels[chKey] = Math.max(-10, Math.min(60, Number((prev + chDelta).toFixed(2))));
  }
  if (topicDelta !== 0 && video.title) {
    for (const w of extractTopicWords(video.title)) {
      const prev = Number(taste.topics[w] || 0);
      taste.topics[w] = Math.max(-6, Math.min(40, Number((prev + topicDelta).toFixed(2))));
    }
  }
  // Podar si crece mucho
  const chEntries = Object.entries(taste.channels).sort((a, b) => b[1] - a[1]).slice(0, 60);
  const topEntries = Object.entries(taste.topics).sort((a, b) => b[1] - a[1]).slice(0, 80);
  videoState.taste = {
    channels: Object.fromEntries(chEntries),
    topics: Object.fromEntries(topEntries),
  };
  writeJSON(KEYS.taste, videoState.taste);
}

export function getRankedVideoSeeds() {
  const taste = videoState.taste || { channels: {}, topics: {} };
  const seeds = [];
  const seen = new Set();
  const push = (raw) => {
    const clean = String(raw || "").trim();
    if (!clean || clean.length < 3) return;
    const k = clean.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    seeds.push(clean);
  };
  // 1) Canales con mayor puntaje en Algoritmo Video v2
  Object.entries(taste.channels || {})
    .filter(([, score]) => score > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .forEach(([ch]) => push(ch));
  // 2) Combinación de 2 temas fuertes
  const topWords = Object.entries(taste.topics || {})
    .filter(([, score]) => score > 1)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 2)
    .map(([w]) => w);
  if (topWords.length) push(topWords.join(" "));
  // 3) Respaldo con historial / búsquedas recientes
  for (const h of videoState.history.slice(0, 3)) push(h.channel);
  for (const q of videoState.recentSearches.slice(0, 2)) push(q);
  return seeds.slice(0, 5);
}

export function rankAndFilterHomeFeed({ subsItems = [], tasteItems = [], discoverItems = [], limit = 18 } = {}) {
  const finishedIds = new Set(
    videoState.history
      .filter((h) => h.duration > 30 && h.progressSec === 0 && (h.watchCount || 0) >= 1)
      .map((h) => h.id)
  );
  const seen = new Set();
  const perChannel = new Map();
  const out = [];

  const tryAdd = (v) => {
    if (!v?.id || seen.has(v.id) || finishedIds.has(v.id)) return false;
    const chKey = String(v.channel || "yt").toLowerCase();
    const chCount = perChannel.get(chKey) || 0;
    if (chCount >= 2) return false;
    seen.add(v.id);
    perChannel.set(chKey, chCount + 1);
    out.push(v);
    return true;
  };

  // Mezcla equilibrada: 45% suscripciones + 35% gustos + 20% descubrimiento
  const buckets = [
    { list: subsItems, quota: Math.ceil(limit * 0.45), idx: 0, added: 0 },
    { list: tasteItems, quota: Math.ceil(limit * 0.35), idx: 0, added: 0 },
    { list: discoverItems, quota: limit, idx: 0, added: 0 },
  ];

  let progress = true;
  while (out.length < limit && progress) {
    progress = false;
    for (const b of buckets) {
      if (out.length >= limit || b.added >= b.quota) continue;
      while (b.idx < b.list.length) {
        const cand = b.list[b.idx++];
        if (tryAdd(cand)) {
          b.added += 1;
          progress = true;
          break;
        }
      }
    }
  }
  // Relleno si faltó completar límite
  for (const pool of [subsItems, tasteItems, discoverItems]) {
    for (const v of pool) {
      if (out.length >= limit) break;
      tryAdd(v);
    }
  }
  return out;
}

/* ----------------------------- Notificaciones de videos nuevos ----------------------------- */

export function addVideoNotifications(items) {
  if (!Array.isArray(items) || !items.length) return [];
  const seenSet = new Set(videoState.seenNotifIds || []);
  const existingIds = new Set((videoState.notifications || []).map((n) => n.id));
  const added = [];
  for (const raw of items) {
    const clean = normalizeVideoMeta(raw);
    if (!clean || seenSet.has(clean.id) || existingIds.has(clean.id)) continue;
    const entry = {
      ...clean,
      publishedAt: raw.publishedAt || raw.uploaded || "",
      unread: true,
      detectedAt: Date.now(),
    };
    added.push(entry);
    existingIds.add(clean.id);
  }
  if (!added.length) return [];
  videoState.notifications = [...added, ...(videoState.notifications || [])].slice(0, 30);
  writeJSON(KEYS.notifications, videoState.notifications);
  emit("video:notifchange", { added });
  return added;
}

export function getUnreadVideoNotifCount() {
  return (videoState.notifications || []).filter((n) => n.unread).length;
}

export function markVideoNotificationRead(id) {
  if (!id) return;
  const seenSet = new Set(videoState.seenNotifIds || []);
  seenSet.add(id);
  videoState.seenNotifIds = [...seenSet].slice(-200);
  videoState.notifications = (videoState.notifications || []).map((n) =>
    n.id === id ? { ...n, unread: false } : n
  );
  writeJSON(KEYS.seenNotifs, videoState.seenNotifIds);
  writeJSON(KEYS.notifications, videoState.notifications);
  emit("video:notifchange");
}

export function markAllVideoNotificationsRead() {
  const seenSet = new Set(videoState.seenNotifIds || []);
  for (const n of videoState.notifications || []) seenSet.add(n.id);
  videoState.seenNotifIds = [...seenSet].slice(-200);
  videoState.notifications = (videoState.notifications || []).map((n) => ({ ...n, unread: false }));
  writeJSON(KEYS.seenNotifs, videoState.seenNotifIds);
  writeJSON(KEYS.notifications, videoState.notifications);
  emit("video:notifchange");
}

/* ----------------------------- Listas de video ----------------------------- */

export function createVideoPlaylist(name) {
  const clean = String(name || "").trim().slice(0, 60);
  if (!clean) return null;
  const pl = {
    id: `vpl_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    name: clean,
    createdAt: Date.now(),
    videos: [],
  };
  videoState.playlists = [pl, ...videoState.playlists].slice(0, 50);
  writeJSON(KEYS.playlists, videoState.playlists);
  emit("video:playlistschange");
  return pl;
}

export function deleteVideoPlaylist(playlistId) {
  videoState.playlists = videoState.playlists.filter((p) => p.id !== playlistId);
  writeJSON(KEYS.playlists, videoState.playlists);
  emit("video:playlistschange");
}

export function toggleVideoInPlaylist(playlistId, video) {
  const clean = normalizeVideoMeta(video);
  const pl = videoState.playlists.find((p) => p.id === playlistId);
  if (!clean || !pl) return false;
  const exists = pl.videos.some((v) => v.id === clean.id);
  if (exists) {
    pl.videos = pl.videos.filter((v) => v.id !== clean.id);
  } else {
    pl.videos = [{ ...clean, addedAt: Date.now() }, ...pl.videos].slice(0, 200);
  }
  writeJSON(KEYS.playlists, videoState.playlists);
  emit("video:playlistschange");
  return !exists;
}

/* ----------------------------- Búsquedas y ajustes ----------------------------- */

export function addVideoSearch(query) {
  const clean = String(query || "").trim().slice(0, 120);
  if (!clean) return;
  videoState.recentSearches = [
    clean,
    ...videoState.recentSearches.filter((q) => q.toLowerCase() !== clean.toLowerCase()),
  ].slice(0, 12);
  writeJSON(KEYS.searches, videoState.recentSearches);
}

export function removeVideoSearch(query) {
  videoState.recentSearches = videoState.recentSearches.filter((q) => q !== query);
  writeJSON(KEYS.searches, videoState.recentSearches);
}

export function updateVideoSettings(patch) {
  videoState.settings = { ...videoState.settings, ...patch };
  writeJSON(KEYS.settings, videoState.settings);
  emit("video:settingschange", videoState.settings);
}

export function saveOfflineVideosList(list) {
  videoState.offlineVideos = Array.isArray(list) ? list : [];
  writeJSON(KEYS.offline, videoState.offlineVideos);
  emit("video:offlinechange");
}

export function getLocalVideoSeeds() {
  const seeds = [];
  const seen = new Set();
  const push = (raw) => {
    const clean = String(raw || "").trim();
    if (!clean || clean.length < 3) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    seeds.push(clean);
  };
  for (const ch of videoState.channels.slice(0, 3)) push(ch.channel);
  for (const h of videoState.history.slice(0, 4)) push(h.channel);
  for (const q of videoState.recentSearches.slice(0, 2)) push(q);
  return seeds.slice(0, 3);
}

export function exportVideoBackupSlice() {
  return {
    history: videoState.history,
    watchLater: videoState.watchLater,
    channels: videoState.channels,
    playlists: videoState.playlists,
    recentSearches: videoState.recentSearches,
    taste: videoState.taste,
    settings: videoState.settings,
  };
}

export function importVideoBackupSlice(slice, { replaceTaste = false } = {}) {
  if (!slice || typeof slice !== "object") return { channels: 0, history: 0, watchLater: 0, playlists: 0 };
  if (Array.isArray(slice.history)) {
    const merged = replaceTaste
      ? slice.history
      : [...slice.history, ...(videoState.history || [])];
    const seen = new Set();
    videoState.history = merged
      .filter((h) => h?.id && !seen.has(h.id) && seen.add(h.id))
      .slice(0, 100);
    writeJSON(KEYS.history, videoState.history);
  }
  if (Array.isArray(slice.watchLater)) {
    const merged = [...slice.watchLater, ...(videoState.watchLater || [])];
    const seen = new Set();
    videoState.watchLater = merged
      .filter((v) => v?.id && !seen.has(v.id) && seen.add(v.id))
      .slice(0, 200);
    writeJSON(KEYS.watchLater, videoState.watchLater);
  }
  if (Array.isArray(slice.channels)) {
    const merged = replaceTaste
      ? slice.channels
      : [...(videoState.channels || []), ...slice.channels];
    const byKey = new Map();
    for (const c of merged) {
      const k = String(c?.channel || "").trim().toLowerCase();
      if (!k) continue;
      const prev = byKey.get(k);
      byKey.set(k, prev ? { ...c, ...prev, channelId: prev.channelId || c.channelId || "" } : c);
    }
    videoState.channels = [...byKey.values()].slice(0, 600);
    writeJSON(KEYS.channels, videoState.channels);
  }
  if (Array.isArray(slice.playlists)) {
    const byId = new Map();
    for (const p of [...(videoState.playlists || []), ...slice.playlists]) {
      if (p?.id && p?.name) byId.set(p.id, p);
    }
    videoState.playlists = [...byId.values()].slice(0, 50);
    writeJSON(KEYS.playlists, videoState.playlists);
  }
  if (Array.isArray(slice.recentSearches)) {
    const seen = new Set();
    videoState.recentSearches = [...slice.recentSearches, ...(videoState.recentSearches || [])]
      .filter((q) => typeof q === "string" && q.trim() && !seen.has(q.toLowerCase()) && seen.add(q.toLowerCase()))
      .slice(0, 12);
    writeJSON(KEYS.searches, videoState.recentSearches);
  }
  if (slice.taste && typeof slice.taste === "object") {
    if (replaceTaste) {
      videoState.taste = {
        channels: { ...(slice.taste.channels || {}) },
        topics: { ...(slice.taste.topics || {}) },
      };
    } else {
      const cur = videoState.taste || { channels: {}, topics: {} };
      const ch = { ...(cur.channels || {}) };
      for (const [k, v] of Object.entries(slice.taste.channels || {})) {
        ch[k] = Math.min(60, Number(((ch[k] || 0) + Number(v || 0)).toFixed(2)));
      }
      const tp = { ...(cur.topics || {}) };
      for (const [k, v] of Object.entries(slice.taste.topics || {})) {
        tp[k] = Math.min(40, Number(((tp[k] || 0) + Number(v || 0)).toFixed(2)));
      }
      videoState.taste = { channels: ch, topics: tp };
    }
    writeJSON(KEYS.taste, videoState.taste);
  }
  emit("video:historychange");
  emit("video:watchlaterchange");
  emit("video:channelschange");
  emit("video:playlistschange");
  emit("video:backupimported");
  return {
    channels: Array.isArray(slice.channels) ? slice.channels.length : 0,
    history: Array.isArray(slice.history) ? slice.history.length : 0,
    watchLater: Array.isArray(slice.watchLater) ? slice.watchLater.length : 0,
    playlists: Array.isArray(slice.playlists) ? slice.playlists.length : 0,
  };
}
