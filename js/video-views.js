// Sonora — vistas y navegación de la Zona Video (estilo YouTube, 100% sin cuenta + offline).

import { on } from "./bus.js";
import { debounce, escapeHtml, fmtCount, fmtTime } from "./utils.js";
import { hydrateIcons, icon } from "./icons.js";
import {
  fetchVideoChannel,
  fetchVideoChannelFeed,
  fetchVideoComments,
  fetchVideoDiscover,
  fetchVideoInfo,
  searchVideosApi,
  suggestSearch,
} from "./api.js";
import { sonoraConfirm, toast } from "./ui.js";
import { getStationVideoLockMessage, isStationVideoAllowed } from "./station.js";
import {
  addVideoNotifications,
  addVideoSearch,
  clearVideoHistory,
  createVideoPlaylist,
  deleteVideoPlaylist,
  getFollowedChannel,
  getRankedVideoSeeds,
  getUnreadVideoNotifCount,
  isChannelFollowed,
  isChannelNotifyEnabled,
  isWatchLater,
  markAllVideoNotificationsRead,
  markChannelSeen,
  markVideoNotificationRead,
  rankAndFilterHomeFeed,
  recordVideoTasteSignal,
  removeVideoSearch,
  toggleChannelNotify,
  toggleFollowChannel,
  toggleVideoInPlaylist,
  toggleWatchLater,
  updateFollowedChannelMeta,
  updateVideoSettings,
  videoState,
} from "./video-store.js";
import {
  cancelVideoDownload,
  downloadVideoOffline,
  formatVideoBytes,
  formatVideoSpeed,
  getActiveVideoDownloads,
  getVideoDownloadState,
  isVideoDownloading,
  isVideoOfflineSaved,
  removeOfflineVideo,
  totalOfflineVideoBytes,
} from "./video-offline.js";
import {
  closeDocumentPiP,
  closeVideoPlayer,
  getActiveVideoQuality,
  getPlayerDoc,
  getVideoVolume,
  hasDesktopPinSupport,
  initVideoPlayer,
  isDesktopPinned,
  isVideoMuted,
  isVideoPlaying,
  playVideo,
  seekVideoBy,
  seekVideoTo,
  setVideoQuality,
  setVideoSpeed,
  setVideoVolume,
  toggleDesktopAlwaysOnTop,
  togglePictureInPicture,
  toggleVideoAudioOnly,
  toggleVideoFullscreen,
  toggleVideoMute,
  toggleVideoPlay,
} from "./video-player.js";

const VIDEO_CATEGORIES = [
  { id: "all", label: "Todo" },
  { id: "podcasts", label: "Podcasts" },
  { id: "tech", label: "Tecnología" },
  { id: "gaming", label: "Gaming" },
  { id: "sports", label: "Deportes" },
  { id: "science", label: "Ciencia" },
  { id: "docs", label: "Documentales" },
  { id: "comedy", label: "Comedia" },
  { id: "education", label: "Educación" },
];

const DURATION_FILTERS = [
  { id: "all", label: "Todos" },
  { id: "short", label: "Cortos (<4m)" },
  { id: "medium", label: "Medianos (4–20m)" },
  { id: "long", label: "Largos (>20m)" },
];

const SORT_FILTERS = [
  { id: "relevance", label: "Relevancia" },
  { id: "views", label: "Más vistos" },
  { id: "longest", label: "Más largos" },
];

let searchSort = "relevance";

const LIB_PAGE_SIZE = 12;

let initialized = false;
let homeAbort = null;
let searchAbort = null;
let suggestAbort = null;
let commentsAbort = null;
let commentsVideoId = "";
let commentsItems = [];
let commentsPage = 1;
let commentsHasMore = false;
let subsItemsCache = [];
let subsVisibleCount = 12;
let subsChannelFilter = "";
let notifCheckTimer = null;
let channelAbort = null;
let activeChannelProfile = null;
let activeChannelTab = "videos";
let activeChannelSort = "recent";
let activeChannelPage = 1;
let activeChannelItems = [];
let activeChannelHasMore = false;
let pendingCommentsVideoId = "";
let pendingCommentsTimer = null;
let hoverPrefetchTimer = null;
const prefetchedVideoIds = new Set();
let libVisibleCount = LIB_PAGE_SIZE;
let selectedPlaylistId = "";
let playlistModalVideo = null;
let cardMenuVideoId = "";
let lastTapLeft = 0;
let lastTapRight = 0;
let videoLookup = new Map();

function rememberVideos(list) {
  for (const v of list || []) {
    if (v?.id) videoLookup.set(v.id, v);
  }
}

function findVideoById(id) {
  if (!id) return null;
  if (videoState.currentVideo?.id === id) return videoState.currentVideo;
  if (videoLookup.has(id)) return videoLookup.get(id);
  const pools = [
    videoState.homeItems,
    videoState.searchItems,
    videoState.relatedItems,
    videoState.history,
    videoState.watchLater,
    videoState.offlineVideos,
    videoState.notifications,
    subsItemsCache,
    activeChannelItems,
    ...videoState.playlists.map((p) => p.videos),
  ];
  for (const pool of pools) {
    const hit = pool.find((v) => v?.id === id);
    if (hit) return hit;
  }
  return null;
}

function channelInitials(name) {
  const clean = String(name || "Y").trim();
  return clean.slice(0, 1).toUpperCase();
}

function formatIsoRelative(isoText) {
  const clean = String(isoText || "").trim();
  if (!clean) return "";
  const hasIsoTime = /^\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}/.test(clean);
  const isDateOnly = /^\d{4}-\d{2}-\d{2}$/.test(clean);
  if (!hasIsoTime && !isDateOnly) return "";
  const dt = Date.parse(isDateOnly ? `${clean}T00:00:00` : clean);
  if (!Number.isFinite(dt)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - dt) / 60000));
  if (isDateOnly && diffMin < 24 * 60) return "hoy";
  if (diffMin < 60) return diffMin <= 1 ? "hace un momento" : `hace ${diffMin} min`;
  const diffHrs = Math.floor(diffMin / 60);
  if (diffHrs < 24) return diffHrs === 1 ? "hace 1 hora" : `hace ${diffHrs} horas`;
  const diffDays = Math.floor(diffHrs / 24);
  if (diffDays === 1) return "hace 1 día";
  if (diffDays < 30) return `hace ${diffDays} días`;
  if (diffDays < 365) {
    const m = Math.floor(diffDays / 30);
    return m === 1 ? "hace 1 mes" : `hace ${m} meses`;
  }
  const y = Math.floor(diffDays / 365);
  return y === 1 ? "hace 1 año" : `hace ${y} años`;
}

function translateEnglishRelative(text) {
  const s = String(text || "").trim();
  if (!s) return "";
  const lower = s.toLowerCase();
  if (lower === "just now") return "hace un momento";
  if (lower === "yesterday") return "ayer";
  const m = lower.match(/(?:streamed\s+)?(\d+)\s+(second|minute|hour|day|week|month|year)s?\s+ago/);
  if (!m) return s;
  const n = Number(m[1]);
  const unit = m[2];
  const map = {
    second: n === 1 ? "segundo" : "segundos",
    minute: "min",
    hour: n === 1 ? "hora" : "horas",
    day: n === 1 ? "día" : "días",
    week: n === 1 ? "semana" : "semanas",
    month: n === 1 ? "mes" : "meses",
    year: n === 1 ? "año" : "años",
  };
  return `hace ${n} ${map[unit] || unit}`;
}

function formatUploadedLabel(uploaded, publishedAt = "") {
  const fromPub = formatIsoRelative(publishedAt);
  if (fromPub) return fromPub;
  const fromUp = formatIsoRelative(uploaded);
  if (fromUp) return fromUp;
  return translateEnglishRelative(uploaded);
}

function renderVideoCard(v, { layout = "grid", showProgress = false, showOfflineBadge = false } = {}) {
  const dur = v.duration ? fmtTime(v.duration) : "";
  const views = v.views ? `${fmtCount(v.views)} vistas` : "";
  const dateLbl = formatUploadedLabel(v.uploaded, v.publishedAt);
  const offline = isVideoOfflineSaved(v.id);
  const pct =
    showProgress && v.duration > 0 && v.progressSec > 0
      ? Math.min(100, Math.round((v.progressSec / v.duration) * 100))
      : 0;
  const subParts = [v.channel || "YouTube"];
  if (views) subParts.push(views);
  if (dateLbl) subParts.push(dateLbl);
  if (showOfflineBadge && v.bytes) subParts.push(formatVideoBytes(v.bytes));

  return `
    <article class="vcard ${layout === "row" ? "vcard--row" : ""}" data-video-card="${escapeHtml(v.id)}">
      <button class="vcard-thumb-btn" type="button" data-video-play="${escapeHtml(v.id)}" aria-label="Ver ${escapeHtml(v.title)}">
        <img class="vcard-thumb" src="${escapeHtml(v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`)}" alt="" loading="lazy">
        ${offline ? `<span class="vcard-dur" style="left:8px;right:auto;background:rgba(16,185,129,0.9)">Offline</span>` : ""}
        ${dur ? `<span class="vcard-dur">${escapeHtml(dur)}</span>` : ""}
        ${pct > 0 ? `<span class="vcard-progress"><span style="width:${pct}%"></span></span>` : ""}
      </button>
      <div class="vcard-body">
        <span class="vcard-avatar" aria-hidden="true">${escapeHtml(channelInitials(v.channel))}</span>
        <div class="vcard-meta">
          <button class="vcard-title" type="button" data-video-play="${escapeHtml(v.id)}">${escapeHtml(v.title)}</button>
          <p class="vcard-sub">${escapeHtml(subParts.join(" · "))}</p>
        </div>
        <div class="vcard-actions">
          <button class="icon-btn vcard-btn" type="button" data-video-card-menu="${escapeHtml(v.id)}" title="Más opciones" aria-label="Más opciones">
            ${icon("more")}
          </button>
        </div>
      </div>
    </article>
  `;
}

function renderSkeletonCards(count = 6) {
  return Array.from({ length: count })
    .map(
      () => `
      <div class="vcard vcard--skeleton" aria-hidden="true">
        <div class="vcard-thumb-btn skel"></div>
        <div class="vcard-body">
          <div class="vcard-avatar skel"></div>
          <div class="vcard-meta">
            <div class="skel-line"></div>
            <div class="skel-line skel-line--short"></div>
          </div>
        </div>
      </div>`
    )
    .join("");
}

/* ----------------------------- Barra lateral Canales seguidos ----------------------------- */

function cleanAvatarUrl(url) {
  return String(url || "").replace(/=s0$/, "=s176-c-k-c0x00ffffff-no-rj");
}

function renderSidebarChannels() {
  const wrap = document.getElementById("sidebarVideoChannels");
  if (!wrap) return;
  const channels = videoState.channels || [];
  if (!channels.length) {
    wrap.innerHTML = `<p class="v-side-channels-empty">Suscríbete a canales para verlos aquí.</p>`;
    return;
  }
  const visible = channels.slice(0, 6);
  const rows = visible
    .map((c) => {
      const av = cleanAvatarUrl(c.avatar);
      return `
      <button class="v-side-channel-btn" type="button" data-video-open-channel="${escapeHtml(c.channel)}" data-video-open-cid="${escapeHtml(c.channelId || "")}" title="${escapeHtml(c.channel)}">
        ${
          av
            ? `<img class="v-side-channel-img" src="${escapeHtml(av)}" referrerpolicy="no-referrer" alt="" loading="lazy" onerror="this.remove()">`
            : `<span class="v-side-channel-av">${escapeHtml(channelInitials(c.channel))}</span>`
        }
        <span class="v-side-channel-name">${escapeHtml(c.channel)}</span>
        ${c.hasNew ? `<span class="v-side-dot" title="Video nuevo"></span>` : ""}
      </button>`;
    })
    .join("");
  const moreBtn =
    channels.length > 6
      ? `<button class="v-side-channel-btn" type="button" data-video-nav="video-subs" style="opacity:0.8">
          <span class="v-side-channel-av">+</span>
          <span class="v-side-channel-name">Ver todos (${channels.length})</span>
        </button>`
      : "";
  wrap.innerHTML = `${rows}${moreBtn}`;
}

/* ----------------------------- Cambio de Zona ----------------------------- */

const LAST_ZONE_KEY = "sonora:video:v1:last_zone";
const LAST_VIEW_KEY = "sonora:video:v1:last_view";
const LAST_LIB_TAB_KEY = "sonora:video:v1:last_lib_tab";

function readStoredString(key, fallback = "") {
  try {
    return localStorage.getItem(key) || fallback;
  } catch {
    return fallback;
  }
}

function writeStoredString(key, val) {
  try {
    localStorage.setItem(key, String(val || ""));
  } catch {
    // noop
  }
}

export function setZone(zone, { view = null } = {}) {
  const nextZone = zone === "video" ? "video" : "music";
  videoState.zone = nextZone;
  document.body.dataset.zone = nextZone;
  writeStoredString(LAST_ZONE_KEY, nextZone);

  document.querySelectorAll("[data-zone-switch]").forEach((btn) => {
    const active = btn.dataset.zoneSwitch === nextZone;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });

  if (nextZone === "video") {
    renderSidebarChannels();
    showVideoView(view || videoState.view || "video-home");
  } else {
    closeCardMenu();
    hideSuggestions();
    updateMiniVideoPlayer();
  }
}

export function showVideoView(viewName) {
  const valid = ["video-home", "video-subs", "video-channel", "video-search", "video-watch", "video-library"].includes(viewName)
    ? viewName
    : "video-home";
  videoState.view = valid;
  document.body.dataset.videoView = valid;
  if (valid !== "video-watch" && valid !== "video-channel") {
    writeStoredString(LAST_VIEW_KEY, valid);
  }
  closeCardMenu();
  hideSuggestions();
  closeNotifMenu();

  document.querySelectorAll("[data-video-view]").forEach((sec) => {
    sec.hidden = sec.dataset.videoView !== valid;
  });

  document.querySelectorAll("[data-video-nav]").forEach((el) => {
    const target = el.dataset.videoNav;
    const isActive = target === valid || (valid === "video-watch" && target === "video-home");
    el.classList.toggle("is-active", isActive);
    el.setAttribute("aria-current", isActive ? "page" : "false");
  });

  document.querySelectorAll("[data-video-lib-jump]").forEach((el) => {
    const active = valid === "video-library" && el.dataset.videoLibJump === videoState.libraryTab;
    el.classList.toggle("is-active", active);
  });

  videoState.isMini = Boolean(videoState.currentVideo && valid !== "video-watch");
  updateMiniVideoPlayer();

  if (valid === "video-home") {
    renderVideoHomeCategories();
    renderContinueWatching();
    if (!videoState.homeItems.length) {
      loadVideoHome(videoState.category, 1);
    }
  } else if (valid === "video-subs") {
    loadSubscriptionsFeed({ channelFilter: subsChannelFilter });
  } else if (valid === "video-search") {
    renderVideoSearchFilters();
    renderVideoRecentSearches();
  } else if (valid === "video-library") {
    renderVideoLibrary();
  } else if (valid === "video-watch") {
    renderWatchDetails();
  }
}

/* ----------------------------- Buscador inteligente fijo arriba ----------------------------- */

function hideSuggestions() {
  const box = document.getElementById("videoSuggestDropdown");
  if (box) box.hidden = true;
}

function renderSuggestions(items, { query = "" } = {}) {
  const box = document.getElementById("videoSuggestDropdown");
  if (!box) return;
  if (!items.length) {
    box.hidden = true;
    return;
  }
  box.innerHTML = items
    .map(
      (it) => `
      <button class="v-suggest-item" type="button" role="option" data-video-pick-suggest="${escapeHtml(it.text)}">
        ${icon(it.kind === "recent" ? "history" : "search")}
        <span>${escapeHtml(it.text)}</span>
      </button>`
    )
    .join("");
  box.hidden = false;
}

const fetchLiveSuggestions = debounce(async (rawQuery) => {
  const q = String(rawQuery || "").trim();
  const recents = (videoState.recentSearches || [])
    .filter((r) => !q || r.toLowerCase().includes(q.toLowerCase()))
    .slice(0, 4)
    .map((text) => ({ kind: "recent", text }));

  if (q.length < 2) {
    renderSuggestions(recents, { query: q });
    return;
  }

  if (suggestAbort) suggestAbort.abort();
  suggestAbort = new AbortController();
  try {
    const live = await suggestSearch(q, { signal: suggestAbort.signal });
    const seen = new Set(recents.map((r) => r.text.toLowerCase()));
    const merged = [
      ...recents,
      ...live
        .filter((s) => !seen.has(s.toLowerCase()))
        .slice(0, 6)
        .map((text) => ({ kind: "live", text })),
    ];
    renderSuggestions(merged, { query: q });
  } catch {
    renderSuggestions(recents, { query: q });
  }
}, 180);

/* ----------------------------- Inicio de Video + Feed local inteligente ----------------------------- */

function renderVideoHomeCategories() {
  const el = document.getElementById("videoCategoriesBar");
  if (!el) return;
  const dynamicChips = (videoState.channels || []).slice(0, 3).map((c) => ({
    id: `seed:${c.channel}`,
    label: c.channel,
  }));
  const allChips = [VIDEO_CATEGORIES[0], ...dynamicChips, ...VIDEO_CATEGORIES.slice(1)];
  el.innerHTML = allChips
    .map(
      (c) =>
        `<button class="mood-chip" type="button" data-video-cat="${escapeHtml(c.id)}" aria-pressed="${videoState.category === c.id}">${escapeHtml(c.label)}</button>`
    )
    .join("");
}

function renderContinueWatching() {
  const sec = document.getElementById("videoContinueSection");
  const grid = document.getElementById("videoContinueGrid");
  if (!sec || !grid) return;
  const inProgress = videoState.history
    .filter((h) => h.progressSec > 10 && (!h.duration || h.progressSec < h.duration - 15))
    .slice(0, 3);
  if (!inProgress.length) {
    sec.hidden = true;
    return;
  }
  rememberVideos(inProgress);
  sec.hidden = false;
  grid.innerHTML = inProgress.map((v) => renderVideoCard(v, { showProgress: true })).join("");
}

function interleaveVideoLists(lists) {
  const out = [];
  const seen = new Set();
  const maxLen = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < maxLen; i += 1) {
    for (const lst of lists) {
      const item = lst[i];
      if (item?.id && !seen.has(item.id)) {
        seen.add(item.id);
        out.push(item);
      }
    }
  }
  return out;
}

async function loadVideoHome(category = "all", page = 1) {
  const grid = document.getElementById("videoHomeGrid");
  const moreWrap = document.getElementById("videoHomeMoreWrap");
  if (!grid) return;

  if (homeAbort) homeAbort.abort();
  homeAbort = new AbortController();

  videoState.category = category;
  renderVideoHomeCategories();

  if (page === 1) {
    grid.innerHTML = renderSkeletonCards(6);
    if (moreWrap) moreWrap.hidden = true;
  }

  try {
    let items = [];
    let hasMore = false;

    if (String(category).startsWith("seed:")) {
      const topic = String(category).slice(5);
      const data = await searchVideosApi({ query: topic, duration: "all", limit: 12, page, signal: homeAbort.signal });
      items = Array.isArray(data.items) ? data.items : [];
      hasMore = Boolean(data.hasMore);
    } else if (category === "all" && page === 1) {
      // Algoritmo Video v2: prioriza tus canales más vistos + suscripciones + gustos locales
      const chTaste = videoState.taste?.channels || {};
      const sortedSubs = [...(videoState.channels || [])].sort(
        (a, b) => (chTaste[b.channel] || 0) - (chTaste[a.channel] || 0)
      );
      const followed = sortedSubs.slice(0, 6);
      const seeds = getRankedVideoSeeds().slice(0, 3);
      const hasStrongAlgo = followed.length >= 2 || seeds.length >= 2;
      const discoverPromise = fetchVideoDiscover({ category: "all", limit: hasStrongAlgo ? 6 : 12, page: 1, signal: homeAbort.signal });
      const subsPromises = followed.map((ch) =>
        fetchVideoChannelFeed({ channelId: ch.channelId, channel: ch.channel, limit: 4, signal: homeAbort.signal })
          .then((res) => {
            if (res.channelId && !ch.channelId) updateFollowedChannelMeta(ch.channel, { channelId: res.channelId });
            return Array.isArray(res.items) ? res.items : [];
          })
          .catch(() => [])
      );
      const tastePromises = seeds.map((s) =>
        searchVideosApi({ query: s, duration: "all", limit: 6, page: 1, signal: homeAbort.signal })
          .then((r) => (Array.isArray(r?.items) ? r.items : []))
          .catch(() => [])
      );
      const [baseData, subsLists, tasteLists] = await Promise.all([
        discoverPromise,
        Promise.all(subsPromises),
        Promise.all(tastePromises),
      ]);
      hasMore = Boolean(baseData?.hasMore);
      const subsItems = subsLists
        .flat()
        .sort((a, b) => String(b.publishedAt || b.uploaded || "").localeCompare(String(a.publishedAt || a.uploaded || "")));
      const tasteItems = interleaveVideoLists(tasteLists);
      const discoverItems = Array.isArray(baseData?.items) ? baseData.items : [];
      items = rankAndFilterHomeFeed({ subsItems, tasteItems, discoverItems, limit: 24 });
    } else {
      const data = await fetchVideoDiscover({ category, limit: 12, page, signal: homeAbort.signal });
      items = Array.isArray(data.items) ? data.items : [];
      hasMore = Boolean(data.hasMore);
    }

    rememberVideos(items);
    if (page === 1) {
      videoState.homeItems = items;
    } else {
      const seen = new Set(videoState.homeItems.map((i) => i.id));
      videoState.homeItems = [...videoState.homeItems, ...items.filter((i) => !seen.has(i.id))];
    }
    videoState.homePage = page;
    videoState.homeHasMore = hasMore;

    if (!videoState.homeItems.length) {
      grid.innerHTML = `<div class="v-empty">No se encontraron videos aquí. Prueba otra categoría o usa el buscador arriba.</div>`;
    } else {
      grid.innerHTML = videoState.homeItems.map((v) => renderVideoCard(v)).join("");
    }
    if (moreWrap) moreWrap.hidden = !videoState.homeHasMore;
  } catch (err) {
    if (err?.name === "AbortError") return;
    grid.innerHTML = `<div class="v-empty">${escapeHtml(err?.message || "No se pudieron cargar videos. Verifica tu conexión o el servidor local.")}</div>`;
  }
}

async function fetchLatestFromFollowedChannels({ channelFilter = "", limitPerChannel = 6 } = {}) {
  const list = channelFilter
    ? (videoState.channels || []).filter((c) => c.channel.toLowerCase() === channelFilter.toLowerCase())
    : (videoState.channels || []).slice(0, 12);
  if (!list.length) return [];

  const responses = await Promise.all(
    list.map((ch) =>
      fetchVideoChannelFeed({ channelId: ch.channelId, channel: ch.channel, limit: limitPerChannel })
        .then((res) => ({ ch, res }))
        .catch(() => ({ ch, res: { items: [] } }))
    )
  );

  const all = [];
  const seen = new Set();
  const newlyDetected = [];

  for (const { ch, res } of responses) {
    const items = Array.isArray(res?.items) ? res.items : [];
    const patch = {};
    if (res?.channelId && !ch.channelId) patch.channelId = res.channelId;
    if (items.length) {
      const newest = items[0];
      if (!ch.latestVideoId) {
        patch.latestVideoId = newest.id;
      } else if (ch.latestVideoId !== newest.id) {
        patch.latestVideoId = newest.id;
        patch.hasNew = true;
        if (ch.notify !== false) newlyDetected.push(newest);
      }
    }
    if (Object.keys(patch).length) updateFollowedChannelMeta(ch.channel, patch);
    for (const it of items) {
      if (it?.id && !seen.has(it.id)) {
        seen.add(it.id);
        all.push(it);
      }
    }
  }

  if (newlyDetected.length) {
    const added = addVideoNotifications(newlyDetected);
    if (added.length) fireSystemVideoNotification(added[0], added.length);
  }

  all.sort((a, b) => String(b.publishedAt || b.uploaded || "").localeCompare(String(a.publishedAt || a.uploaded || "")));
  return all;
}

function fireSystemVideoNotification(video, count = 1) {
  if (!videoState.settings?.notifyEnabled || !video) return;
  const title = count > 1 ? `${count} videos nuevos de tus canales` : `Video nuevo de ${video.channel}`;
  const body = video.title || "Abre Sonora Video para verlo sin anuncios.";
  try {
    if (window.SonoraAndroid && typeof window.SonoraAndroid.notifyChatMessage === "function") {
      window.SonoraAndroid.notifyChatMessage(title, body, "text");
      return;
    }
    if (typeof Notification !== "undefined" && Notification.permission === "granted") {
      const n = new Notification(title, { body, icon: video.thumbnail || "./icons/icon-192.png" });
      n.onclick = () => {
        window.focus();
        openVideoWatch(video);
      };
    }
  } catch {
    // noop
  }
}

function renderSubsChannelStrip(filterQuery = "") {
  const strip = document.getElementById("videoSubsChannelStrip");
  const manage = document.getElementById("videoSubsManageBox");
  const q = String(filterQuery || "").trim().toLowerCase();
  const all = videoState.channels || [];
  const filtered = q ? all.filter((c) => c.channel.toLowerCase().includes(q)) : all;

  if (strip) {
    if (!all.length) {
      strip.innerHTML = "";
      strip.hidden = true;
    } else if (!filtered.length) {
      strip.hidden = false;
      strip.innerHTML = `<p class="v-side-channels-empty">Ningún canal coincide con «${escapeHtml(filterQuery)}».</p>`;
    } else {
      strip.hidden = false;
      strip.innerHTML = filtered
        .map((c) => {
          const av = cleanAvatarUrl(c.avatar);
          return `
          <button class="v-subs-pill" type="button" data-video-open-channel="${escapeHtml(c.channel)}" data-video-open-cid="${escapeHtml(c.channelId || "")}" title="Ir al canal ${escapeHtml(c.channel)}">
            <span class="v-subs-pill-av">
              ${av ? `<img src="${escapeHtml(av)}" referrerpolicy="no-referrer" alt="" loading="lazy" onerror="this.remove()">` : escapeHtml(channelInitials(c.channel))}
              ${c.hasNew ? `<span class="v-subs-pill-dot" aria-label="Video nuevo"></span>` : ""}
            </span>
            <span class="v-subs-pill-name">${escapeHtml(c.channel)}</span>
          </button>`;
        })
        .join("");
    }
  }

  if (manage && !manage.hidden) {
    if (!filtered.length) {
      manage.innerHTML = `<div class="v-empty v-empty--compact">No hay canales para gestionar.</div>`;
    } else {
      manage.innerHTML = `
        <div class="v-channels-grid">
          ${filtered
            .map((c) => {
              const av = cleanAvatarUrl(c.avatar);
              const notifyOn = c.notify !== false;
              return `
              <div class="v-channel-card">
                <span class="vcard-avatar vcard-avatar--lg" style="overflow:hidden">
                  ${av ? `<img src="${escapeHtml(av)}" referrerpolicy="no-referrer" alt="" style="width:100%;height:100%;object-fit:cover" onerror="this.remove()">` : escapeHtml(channelInitials(c.channel))}
                </span>
                <div class="v-channel-info">
                  <strong>${escapeHtml(c.channel)}</strong>
                  <small>${notifyOn ? "Avisos activos" : "Avisos silenciados"}</small>
                </div>
                <div class="v-channel-actions">
                  <button class="icon-btn vw-pill ${notifyOn ? "is-active" : ""}" type="button" data-subs-toggle-bell="${escapeHtml(c.channel)}" title="${notifyOn ? "Silenciar avisos" : "Activar avisos"}">${icon(notifyOn ? "bell" : "bellOff")}</button>
                  <button class="btn btn-ghost btn-sm" type="button" data-video-unfollow="${escapeHtml(c.channel)}">Dejar</button>
                </div>
              </div>`;
            })
            .join("")}
        </div>`;
    }
  }
}

async function loadSubscriptionsFeed({ channelFilter = "" } = {}) {
  const grid = document.getElementById("videoSubsGrid");
  const titleEl = document.getElementById("videoSubsTitle");
  const moreWrap = document.getElementById("videoSubsMoreWrap");
  if (!grid) return;

  subsChannelFilter = channelFilter || "";
  subsVisibleCount = 12;
  if (titleEl) {
    titleEl.textContent = "Suscripciones";
  }
  const filterVal = document.getElementById("videoSubsFilterInput")?.value || "";
  renderSubsChannelStrip(filterVal);

  if (!videoState.channels?.length) {
    grid.innerHTML = `<div class="v-empty">Todavía no te suscribiste a ningún canal. Toca <strong>Suscribirse</strong> en cualquier video para ver aquí tus canales y sus videos más nuevos sin cuenta de Google.</div>`;
    if (moreWrap) moreWrap.hidden = true;
    return;
  }

  grid.innerHTML = renderSkeletonCards(6);
  if (moreWrap) moreWrap.hidden = true;

  const items = await fetchLatestFromFollowedChannels({
    channelFilter: subsChannelFilter,
    limitPerChannel: 5,
  });
  subsItemsCache = items;
  rememberVideos(items);
  renderSubscriptionsGrid();
}

function renderSubscriptionsGrid() {
  const grid = document.getElementById("videoSubsGrid");
  const moreWrap = document.getElementById("videoSubsMoreWrap");
  if (!grid) return;
  if (!subsItemsCache.length) {
    grid.innerHTML = `<div class="v-empty">No se encontraron videos recientes para estos canales ahora. Pulsa Actualizar para reintentar.</div>`;
    if (moreWrap) moreWrap.hidden = true;
    return;
  }
  const slice = subsItemsCache.slice(0, subsVisibleCount);
  grid.innerHTML = slice.map((v) => renderVideoCard(v)).join("");
  if (moreWrap) moreWrap.hidden = subsItemsCache.length <= slice.length;
}

/* ----------------------------- Página de Canal estilo YouTube ----------------------------- */

export async function openChannelPage({ channel = "", channelId = "", sort = "recent", page = 1 } = {}) {
  const cname = String(channel || "").trim();
  const cid = String(channelId || getFollowedChannel(cname)?.channelId || "").trim();
  if (!cname && !cid) return;

  if (cname) markChannelSeen(cname);
  if (videoState.zone !== "video") {
    setZone("video", { view: "video-channel" });
  } else {
    showVideoView("video-channel");
  }

  const grid = document.getElementById("vcVideosGrid");
  const moreWrap = document.getElementById("vcMoreWrap");
  const nameEl = document.getElementById("vcName");
  const statsEl = document.getElementById("vcStats");
  const bioEl = document.getElementById("vcBio");
  const bannerEl = document.getElementById("vcBanner");
  const avatarEl = document.getElementById("vcAvatar");

  if (channelAbort) channelAbort.abort();
  channelAbort = new AbortController();

  activeChannelSort = sort;
  activeChannelPage = page;
  if (page === 1) {
    activeChannelTab = "videos";
    activeChannelProfile = { channel: cname || "Canal", channelId: cid, avatar: "", banner: "", subscribers: 0, description: "" };
    renderChannelHeader();
    renderChannelTabs();
    if (grid) grid.innerHTML = renderSkeletonCards(6);
    if (moreWrap) moreWrap.hidden = true;
  }

  try {
    const data = await fetchVideoChannel({
      channelId: cid,
      channel: cname,
      sort,
      limit: 18,
      page,
      signal: channelAbort.signal,
    });
    activeChannelProfile = {
      channel: data.channel || cname || "Canal",
      channelId: data.channelId || cid,
      avatar: data.avatar || "",
      banner: data.banner || "",
      subscribers: Number(data.subscribers || 0),
      description: data.description || "",
      total: Number(data.total || 0),
    };
    if (isChannelFollowed(activeChannelProfile.channel)) {
      const patch = {};
      if (activeChannelProfile.channelId) patch.channelId = activeChannelProfile.channelId;
      if (activeChannelProfile.avatar) patch.avatar = activeChannelProfile.avatar;
      if (Object.keys(patch).length) updateFollowedChannelMeta(activeChannelProfile.channel, patch);
    }

    const items = Array.isArray(data.items) ? data.items : [];
    rememberVideos(items);
    if (page === 1) {
      activeChannelItems = items;
    } else {
      const seen = new Set(activeChannelItems.map((i) => i.id));
      activeChannelItems = [...activeChannelItems, ...items.filter((i) => !seen.has(i.id))];
    }
    activeChannelHasMore = Boolean(data.hasMore);

    renderChannelHeader();
    renderChannelTabs();
    if (grid) {
      grid.innerHTML = activeChannelItems.length
        ? activeChannelItems.map((v) => renderVideoCard(v)).join("")
        : `<div class="v-empty">Este canal no tiene videos públicos disponibles ahora.</div>`;
    }
    if (moreWrap) moreWrap.hidden = !activeChannelHasMore;
  } catch (err) {
    if (err?.name === "AbortError") return;
    if (grid) grid.innerHTML = `<div class="v-empty">${escapeHtml(err?.message || "No se pudo cargar la página del canal.")}</div>`;
  }
}

function renderChannelHeader() {
  const p = activeChannelProfile;
  if (!p) return;
  const bannerEl = document.getElementById("vcBanner");
  const avatarEl = document.getElementById("vcAvatar");
  const nameEl = document.getElementById("vcName");
  const statsEl = document.getElementById("vcStats");
  const bioEl = document.getElementById("vcBio");
  const subBtn = document.getElementById("vcSubscribeBtn");
  const bellBtn = document.getElementById("vcBellBtn");
  const aboutStats = document.getElementById("vcAboutStats");
  const aboutText = document.getElementById("vcAboutText");

  if (bannerEl) {
    if (p.banner) {
      const cleanBanner = p.banner.replace(/=s0$/, "=w1280-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj");
      bannerEl.innerHTML = `<img src="${escapeHtml(cleanBanner)}" referrerpolicy="no-referrer" alt="" onerror="this.parentElement.hidden=true">`;
      bannerEl.hidden = false;
    } else {
      bannerEl.innerHTML = "";
      bannerEl.hidden = true;
    }
  }
  if (avatarEl) {
    const cleanAv = (p.avatar || "").replace(/=s0$/, "=s176-c-k-c0x00ffffff-no-rj");
    avatarEl.innerHTML = cleanAv
      ? `<img src="${escapeHtml(cleanAv)}" referrerpolicy="no-referrer" alt="" onerror="this.remove()">`
      : escapeHtml(channelInitials(p.channel));
  }
  if (nameEl) nameEl.textContent = p.channel;
  const bits = [];
  if (p.subscribers > 0) bits.push(`${fmtCount(p.subscribers)} suscriptores`);
  if (p.total > 0) bits.push(`${p.total} videos recientes`);
  const line = bits.join(" · ") || "Canal de YouTube (sin cuenta)";
  if (statsEl) statsEl.textContent = line;
  if (bioEl) bioEl.textContent = p.description || "";
  if (aboutStats) aboutStats.textContent = line;
  if (aboutText) aboutText.innerHTML = formatVideoDescriptionHtml(p.description || "Sin descripción del canal.");

  const followed = isChannelFollowed(p.channel);
  if (subBtn) {
    subBtn.textContent = followed ? "Suscrito" : "Suscribirse";
    subBtn.classList.toggle("btn-primary", !followed);
    subBtn.classList.toggle("btn-ghost", followed);
  }
  if (bellBtn) {
    bellBtn.hidden = !followed;
    if (followed) {
      const notifyOn = isChannelNotifyEnabled(p.channel);
      bellBtn.classList.toggle("is-active", notifyOn);
      bellBtn.innerHTML = icon(notifyOn ? "bell" : "bellOff");
      bellBtn.title = notifyOn ? "Avisos activos para este canal (clic para silenciar)" : "Avisos silenciados (clic para activar)";
    }
  }
}

function renderChannelTabs() {
  const vPanel = document.getElementById("vcVideosPanel");
  const aPanel = document.getElementById("vcAboutPanel");
  const sortBar = document.getElementById("vcSortBar");
  document.querySelectorAll("[data-vc-tab]").forEach((btn) => {
    const active = btn.dataset.vcTab === activeChannelTab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });
  document.querySelectorAll("[data-vc-sort]").forEach((btn) => {
    const active = btn.dataset.vcSort === activeChannelSort;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-pressed", String(active));
  });
  if (vPanel) vPanel.hidden = activeChannelTab !== "videos";
  if (aPanel) aPanel.hidden = activeChannelTab !== "about";
  if (sortBar) sortBar.hidden = activeChannelTab !== "videos";
}

/* ----------------------------- Campana 🔔 de notificaciones ----------------------------- */

function renderNotifBadge() {
  const badge = document.getElementById("videoNotifBadge");
  if (!badge) return;
  const count = getUnreadVideoNotifCount();
  badge.textContent = count > 9 ? "9+" : String(count);
  badge.hidden = count <= 0;
}

function closeNotifMenu() {
  const menu = document.getElementById("videoNotifMenu");
  if (menu) menu.hidden = true;
  document.getElementById("videoNotifBtn")?.setAttribute("aria-expanded", "false");
}

function renderNotifMenu() {
  const menu = document.getElementById("videoNotifMenu");
  if (!menu) return;
  const list = videoState.notifications || [];
  const enabled = videoState.settings?.notifyEnabled !== false;
  const itemsHtml = list.length
    ? list
        .slice(0, 15)
        .map(
          (n) => `
          <button class="v-notif-item ${n.unread ? "is-unread" : ""}" type="button" data-video-notif-open="${escapeHtml(n.id)}">
            <img class="v-notif-thumb" src="${escapeHtml(n.thumbnail || `https://i.ytimg.com/vi/${n.id}/hqdefault.jpg`)}" alt="">
            <div class="v-notif-meta">
              <strong>${escapeHtml(n.title)}</strong>
              <small>${escapeHtml(n.channel)} · ${escapeHtml(formatUploadedLabel(n.uploaded || n.publishedAt?.slice(0, 10) || "") || "Nuevo")}</small>
            </div>
          </button>`
        )
        .join("")
    : `<div class="v-empty v-empty--compact">Sin notificaciones nuevas. Sigue tus canales favoritos para recibir avisos aquí cuando suban video.</div>`;

  menu.innerHTML = `
    <div class="v-notif-head">
      <strong>Videos nuevos</strong>
      <div style="display:flex;gap:6px">
        <button class="btn btn-ghost btn-sm" type="button" id="vNotifToggleSys">${enabled ? "Avisos: Sí" : "Avisos: No"}</button>
        ${list.length ? `<button class="btn btn-ghost btn-sm" type="button" id="vNotifMarkAll">Marcar vistos</button>` : ""}
      </div>
    </div>
    ${itemsHtml}
  `;
}

function openNotifMenu() {
  const menu = document.getElementById("videoNotifMenu");
  if (!menu) return;
  if (!menu.hidden) {
    closeNotifMenu();
    return;
  }
  renderNotifMenu();
  menu.hidden = false;
  document.getElementById("videoNotifBtn")?.setAttribute("aria-expanded", "true");
}

/* ----------------------------- Buscador de Video ----------------------------- */

function renderVideoSearchFilters() {
  const wrap = document.getElementById("videoDurationFilters");
  if (wrap) {
    wrap.innerHTML = DURATION_FILTERS.map(
      (f) =>
        `<button class="mood-chip" type="button" data-video-dur="${f.id}" aria-pressed="${videoState.searchDuration === f.id}">${escapeHtml(f.label)}</button>`
    ).join("");
  }
  const sortWrap = document.getElementById("videoSortFilters");
  if (sortWrap) {
    sortWrap.innerHTML = SORT_FILTERS.map(
      (s) =>
        `<button class="mood-chip" type="button" data-video-sort="${s.id}" aria-pressed="${searchSort === s.id}">${escapeHtml(s.label)}</button>`
    ).join("");
  }
}

function renderVideoRecentSearches() {
  const wrap = document.getElementById("videoRecentSearches");
  if (!wrap) return;
  // Ocultar chips recientes cuando ya hay una búsqueda activa (están en el buscador superior)
  if (!videoState.recentSearches.length || videoState.searchQuery) {
    wrap.innerHTML = "";
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  wrap.innerHTML = videoState.recentSearches
    .map(
      (q) =>
        `<span class="v-recent-chip">
          <button type="button" data-video-run-search="${escapeHtml(q)}">${escapeHtml(q)}</button>
          <button type="button" class="v-recent-del" data-video-del-search="${escapeHtml(q)}" aria-label="Quitar búsqueda">×</button>
        </span>`
    )
    .join("");
}

function renderSearchItemsSorted() {
  const listEl = document.getElementById("videoSearchResults");
  if (!listEl) return;
  const items = [...(videoState.searchItems || [])];
  if (searchSort === "views") {
    items.sort((a, b) => (b.views || 0) - (a.views || 0));
  } else if (searchSort === "longest") {
    items.sort((a, b) => (b.duration || 0) - (a.duration || 0));
  }
  if (!items.length) {
    listEl.innerHTML = `<div class="v-empty">Sin resultados para «${escapeHtml(videoState.searchQuery)}» con ese filtro de duración.</div>`;
  } else {
    listEl.innerHTML = items.map((v) => renderVideoCard(v, { layout: "row" })).join("");
  }
}

export async function runVideoSearch(query, { duration = videoState.searchDuration, page = 1 } = {}) {
  const clean = String(query || "").trim();
  const listEl = document.getElementById("videoSearchResults");
  const moreWrap = document.getElementById("videoSearchMoreWrap");
  const globalInput = document.getElementById("videoGlobalSearchInput");
  const clearBtn = document.getElementById("videoGlobalSearchClear");
  const localInput = document.getElementById("videoSearchInput");
  if (globalInput && globalInput.value !== clean) globalInput.value = clean;
  if (localInput && localInput.value !== clean) localInput.value = clean;
  if (clearBtn) clearBtn.hidden = !clean;
  hideSuggestions();

  if (videoState.zone !== "video") {
    setZone("video", { view: "video-search" });
  } else if (videoState.view !== "video-search") {
    showVideoView("video-search");
  }

  if (!listEl) return;
  if (!clean) {
    listEl.innerHTML = `<div class="v-empty">Escribe cualquier tema, podcast, tutorial o canal en la barra superior para buscar videos sin anuncios.</div>`;
    if (moreWrap) moreWrap.hidden = true;
    return;
  }

  if (searchAbort) searchAbort.abort();
  searchAbort = new AbortController();

  videoState.searchQuery = clean;
  videoState.searchDuration = duration;
  addVideoSearch(clean);
  renderVideoSearchFilters();
  renderVideoRecentSearches();

  if (page === 1) {
    listEl.innerHTML = renderSkeletonCards(6);
    if (moreWrap) moreWrap.hidden = true;
  }

  try {
    const data = await searchVideosApi({ query: clean, duration, limit: 15, page, signal: searchAbort.signal });
    const items = Array.isArray(data.items) ? data.items : [];
    rememberVideos(items);
    if (page === 1) {
      videoState.searchItems = items;
    } else {
      const seen = new Set(videoState.searchItems.map((i) => i.id));
      videoState.searchItems = [...videoState.searchItems, ...items.filter((i) => !seen.has(i.id))];
    }
    videoState.searchPage = page;
    videoState.searchHasMore = Boolean(data.hasMore);
    renderSearchItemsSorted();
    if (moreWrap) moreWrap.hidden = !videoState.searchHasMore;
  } catch (err) {
    if (err?.name === "AbortError") return;
    listEl.innerHTML = `<div class="v-empty">${escapeHtml(err?.message || "Error al buscar videos.")}</div>`;
  }
}

/* ----------------------------- Menú contextual redondeado (⋮) ----------------------------- */

function closeCardMenu() {
  const menu = document.getElementById("videoCardMenu");
  if (menu) menu.hidden = true;
  cardMenuVideoId = "";
}

function openCardMenu(videoId, anchorBtn) {
  const menu = document.getElementById("videoCardMenu");
  const v = findVideoById(videoId);
  if (!menu || !v || !anchorBtn) return;

  if (!menu.hidden && cardMenuVideoId === videoId) {
    closeCardMenu();
    return;
  }
  cardMenuVideoId = videoId;

  const savedWL = isWatchLater(v.id);
  const savedOff = isVideoOfflineSaved(v.id);
  const busyOff = isVideoDownloading(v.id);
  const followed = isChannelFollowed(v.channel);

  menu.innerHTML = `
    <button class="v-card-menu-item" type="button" data-vmenu-action="watchlater">
      ${icon(savedWL ? "check" : "clock")}
      <span>${savedWL ? "Quitar de Ver más tarde" : "Ver más tarde"}</span>
    </button>
    <button class="v-card-menu-item" type="button" data-vmenu-action="offline">
      ${icon(savedOff ? "trash" : "download")}
      <span>${busyOff ? "Cancelar descarga" : savedOff ? "Quitar descarga offline" : "Descargar para ver offline"}</span>
    </button>
    <button class="v-card-menu-item" type="button" data-vmenu-action="playlist">
      ${icon("playlistAdd")}
      <span>Guardar en lista de video</span>
    </button>
    <button class="v-card-menu-item" type="button" data-vmenu-action="audioonly">
      ${icon("headphones")}
      <span>Escuchar solo audio</span>
    </button>
    <button class="v-card-menu-item" type="button" data-vmenu-action="follow">
      ${icon(followed ? "check" : "plus")}
      <span>${followed ? "Dejar de seguir canal" : `Seguir a ${escapeHtml(v.channel)}`}</span>
    </button>
  `;

  menu.hidden = false;
  const rect = anchorBtn.getBoundingClientRect();
  const menuW = 230;
  const menuH = 220;
  const left = Math.max(10, Math.min(window.innerWidth - menuW - 10, rect.right - menuW));
  const top = rect.bottom + menuH > window.innerHeight ? Math.max(10, rect.top - menuH) : rect.bottom + 6;
  menu.style.left = `${left}px`;
  menu.style.top = `${top}px`;
}

async function handleToggleVideoOffline(video, { quality = null, videoOnly = null } = {}) {
  if (!video?.id) return;
  if (isVideoDownloading(video.id)) {
    cancelVideoDownload(video.id);
    toast("Descarga de video cancelada.");
    return;
  }
  if (!quality && isVideoOfflineSaved(video.id)) {
    await removeOfflineVideo(video.id);
    toast("Video eliminado de tus descargas offline.");
    return;
  }
  const qLabel = quality || "720p";
  recordVideoTasteSignal(video, "download");
  toast(`Descargando video en ${qLabel} para ver sin conexión…`);
  try {
    const entry = await downloadVideoOffline(video, { quality: qLabel, videoOnly });
    toast(`Video guardado sin conexión en ${entry.quality} (${formatVideoBytes(entry.bytes)}).`, "success");
  } catch (err) {
    if (err?.name !== "AbortError") {
      toast(err?.message || "No se pudo descargar el video.", "error");
    }
  }
}

function closeDownloadMenu() {
  const menu = document.getElementById("vwDownloadMenu");
  if (menu) menu.hidden = true;
  document.getElementById("vwDownloadBtn")?.setAttribute("aria-expanded", "false");
}

function openDownloadQualityMenu() {
  const menu = document.getElementById("vwDownloadMenu");
  const v = videoState.currentVideo;
  if (!menu || !v) return;
  if (!menu.hidden) {
    closeDownloadMenu();
    return;
  }
  const avail = Array.isArray(videoState.availableQualities) && videoState.availableQualities.length
    ? videoState.availableQualities
    : [
        { quality: "1080p", videoOnly: true },
        { quality: "720p", videoOnly: false },
        { quality: "360p", videoOnly: false },
      ];
  const saved = isVideoOfflineSaved(v.id);
  const rows = avail.map((q) => {
    const hint = q.quality === "360p" ? "Ahorra espacio" : q.quality === "1080p" ? "Recomendada" : "";
    return `<button class="vw-qmenu-item" type="button" data-video-dl-q="${escapeHtml(q.quality)}" data-video-dl-vo="${q.videoOnly ? "1" : "0"}">
      <span>${escapeHtml(qualityFriendlyLabel(q.quality))}</span>
      <small style="opacity:0.65">${escapeHtml(hint)}</small>
    </button>`;
  });
  if (saved) {
    rows.push(
      `<button class="vw-qmenu-item" type="button" data-video-dl-remove style="color:#ff6b7a;margin-top:4px;border-top:1px solid rgba(255,255,255,0.08);padding-top:9px">
        <span>Eliminar descarga offline</span>
      </button>`
    );
  }
  menu.innerHTML = `<p class="vw-qmenu-title">Elegir calidad para descargar</p>${rows.join("")}`;
  menu.hidden = false;
  document.getElementById("vwDownloadBtn")?.setAttribute("aria-expanded", "true");
}

/* ----------------------------- Pantalla Watch (estilo YouTube) ----------------------------- */

export function openVideoWatch(video, opts = {}) {
  if (!video?.id) return;
  if (videoState.zone !== "video") {
    setZone("video", { view: "video-watch" });
  } else {
    showVideoView("video-watch");
  }
  const poster = document.getElementById("vwPosterBackdrop");
  if (poster) {
    const thumb = video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
    poster.style.backgroundImage = `url("${thumb.replace(/"/g, "")}")`;
  }
  try {
    window.scrollTo({ top: 0, behavior: "smooth" });
  } catch { /* noop */ }
  playVideo(video, opts);
  renderWatchDetails();
  // Aplazar comentarios hasta que aparezca el primer cuadro del video (o 3.5 s máx) para no frenar el arranque
  pendingCommentsVideoId = video.id;
  clearTimeout(pendingCommentsTimer);
  const cList = document.getElementById("vwCommentsList");
  if (cList) cList.innerHTML = `<div class="v-empty v-empty--compact">Los comentarios cargarán en un momento…</div>`;
  pendingCommentsTimer = setTimeout(() => {
    if (pendingCommentsVideoId === video.id) {
      pendingCommentsVideoId = "";
      loadVideoComments(video.id, 1);
    }
  }, 3500);
}

async function loadVideoComments(videoId, page = 1) {
  const listEl = document.getElementById("vwCommentsList");
  const titleEl = document.getElementById("vwCommentsTitle");
  const moreWrap = document.getElementById("vwCommentsMoreWrap");
  if (!listEl || !videoId) return;

  if (commentsAbort) commentsAbort.abort();
  commentsAbort = new AbortController();

  if (page === 1) {
    commentsVideoId = videoId;
    commentsItems = [];
    commentsPage = 1;
    commentsHasMore = false;
    if (titleEl) titleEl.textContent = "Comentarios";
    listEl.innerHTML = `<div class="v-empty v-empty--compact">Cargando comentarios…</div>`;
    if (moreWrap) moreWrap.hidden = true;
  }

  try {
    const data = await fetchVideoComments({ id: videoId, limit: 15, page, signal: commentsAbort.signal });
    if (commentsVideoId !== videoId) return;
    const incoming = Array.isArray(data.items) ? data.items : [];
    commentsItems = page === 1 ? incoming : [...commentsItems, ...incoming];
    commentsPage = page;
    commentsHasMore = Boolean(data.hasMore);

    if (titleEl) {
      titleEl.textContent = data.total ? `Comentarios (${data.total})` : "Comentarios";
    }
    if (!commentsItems.length) {
      listEl.innerHTML = `<div class="v-empty v-empty--compact">No hay comentarios disponibles para este video.</div>`;
    } else {
      listEl.innerHTML = commentsItems
        .map(
          (c) => `
          <article class="vw-comment">
            <span class="vcard-avatar" aria-hidden="true">${escapeHtml(channelInitials(c.author))}</span>
            <div class="vw-comment-body">
              <div class="vw-comment-meta">
                <strong>${escapeHtml(c.author || "Usuario")}</strong>
                ${c.timeText ? `<span>${escapeHtml(c.timeText)}</span>` : ""}
              </div>
              <p class="vw-comment-text">${escapeHtml(c.text)}</p>
              ${c.likes > 0 ? `<span class="vw-comment-likes">👍 ${escapeHtml(fmtCount(c.likes))}</span>` : ""}
            </div>
          </article>`
        )
        .join("");
    }
    if (moreWrap) moreWrap.hidden = !commentsHasMore;
  } catch (err) {
    if (err?.name === "AbortError") return;
    listEl.innerHTML = `<div class="v-empty v-empty--compact">No se pudieron cargar los comentarios ahora.</div>`;
  }
}

function sanitizeVideoDescriptionText(rawText) {
  let text = String(rawText || "");
  if (!text) return "";
  // NewPipe en Android entrega descripciones como HTML (&apos;, <a href="...">, <br>, etc.).
  if (/<\/?[a-z][^>]*>|&(?:#\d+|#x[\da-f]+|[a-z]+);/i.test(text)) {
    text = text
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n")
      .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_m, href, label) => {
        const cleanHref = String(href || "").trim();
        const plainLabel = String(label || "").replace(/<[^>]+>/g, "").trim();
        if (cleanHref && (!plainLabel || plainLabel.includes("…") || plainLabel.includes("...") || /^https?:\/\//i.test(plainLabel))) {
          return cleanHref;
        }
        return plainLabel || cleanHref;
      })
      .replace(/<[^>]+>/g, "");
    if (typeof document !== "undefined") {
      const ta = document.createElement("textarea");
      ta.innerHTML = text;
      text = ta.value;
    } else {
      text = text
        .replace(/&apos;|&#0*39;/gi, "'")
        .replace(/&quot;|&#0*34;/gi, '"')
        .replace(/&amp;/gi, "&")
        .replace(/&lt;/gi, "<")
        .replace(/&gt;/gi, ">")
        .replace(/&nbsp;/gi, " ");
    }
  }
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

function formatVideoDescriptionHtml(rawText) {
  const clean = sanitizeVideoDescriptionText(rawText);
  if (!clean) return `<span style="opacity:0.65">Sin descripción disponible.</span>`;
  let html = escapeHtml(clean);

  // 1) Enlaces clicables (con texto acortado limpio para no desbordar)
  html = html.replace(/(https?:\/\/[^\s<]+)/gi, (match) => {
    const cleanUrl = match.replace(/[.,;!?)]+$/, "");
    const tail = match.slice(cleanUrl.length);
    let label = cleanUrl.replace(/^https?:\/\/(www\.)?/i, "");
    if (label.length > 44) label = `${label.slice(0, 41)}…`;
    return `<a class="vw-link" href="${cleanUrl}" target="_blank" rel="noopener noreferrer">${label}</a>${tail}`;
  });

  // 2) Marcas de tiempo clicables (ej. 05:32 o 1:14:20) para saltar directo a capítulos
  html = html.replace(/(^|[\s([\-–])(\d{1,2}:\d{2}(?::\d{2})?)(?=$|[\s)\],.;!\-–])/g, (_m, pre, ts) => {
    const parts = ts.split(":").map(Number);
    const sec = parts.length === 3 ? parts[0] * 3600 + parts[1] * 60 + parts[2] : parts[0] * 60 + parts[1];
    if (!Number.isFinite(sec)) return `${pre}${ts}`;
    return `${pre}<button class="vw-ts" type="button" data-video-ts="${sec}">${ts}</button>`;
  });

  // 3) Hashtags clicables (#tema)
  html = html.replace(/(^|\s)(#[A-Za-z0-9_ÁÉÍÓÚáéíóúÑñ]{2,40})/g, (_m, pre, tag) => {
    return `${pre}<button class="vw-tag" type="button" data-video-tag="${tag}">${tag}</button>`;
  });

  return html;
}

function renderWatchDetails() {
  const v = videoState.currentVideo;
  const titleEl = document.getElementById("vwTitle");
  const channelEl = document.getElementById("vwChannel");
  const avatarEl = document.getElementById("vwAvatar");
  const statsEl = document.getElementById("vwStats");
  const descStatsEl = document.getElementById("vwDescStats");
  const descEl = document.getElementById("vwDescription");
  const descBox = document.getElementById("vwDescBox");
  const descToggle = document.getElementById("vwDescToggle");
  const followBtn = document.getElementById("vwFollowBtn");
  const wlBtn = document.getElementById("vwWatchLaterBtn");
  const dlBtn = document.getElementById("vwDownloadBtn");
  const audioOnlyBtn = document.getElementById("vwAudioOnlyBtn");
  const pinBtn = document.getElementById("vwPinBtn");
  const autoToggle = document.getElementById("vwAutoplayToggle");

  if (!v) return;
  if (titleEl) titleEl.textContent = v.title || "Video";
  if (channelEl) channelEl.textContent = v.channel || "YouTube";
  if (avatarEl) avatarEl.textContent = channelInitials(v.channel);
  const bits = [];
  if (v.views) bits.push(`${fmtCount(v.views)} vistas`);
  const dateLbl = formatUploadedLabel(v.uploaded);
  if (dateLbl) bits.push(dateLbl);
  if (isVideoOfflineSaved(v.id)) bits.push("Disponible sin conexión");
  const statsLine = bits.join(" · ");
  if (statsEl) statsEl.textContent = statsLine;
  if (descStatsEl) descStatsEl.textContent = statsLine || "Detalles del video";
  if (descEl) {
    descEl.innerHTML = formatVideoDescriptionHtml(v.description);
  }
  if (descBox && descToggle) {
    const expanded = descBox.classList.contains("is-expanded");
    descToggle.textContent = expanded ? "Mostrar menos" : "...más";
    descToggle.hidden = !v.description || v.description.length < 140;
  }
  if (followBtn) {
    const followed = isChannelFollowed(v.channel);
    followBtn.textContent = followed ? "Suscrito" : "Suscribirse";
    followBtn.classList.toggle("is-active", followed);
  }
  if (wlBtn) {
    const saved = isWatchLater(v.id);
    wlBtn.classList.toggle("is-active", saved);
    wlBtn.innerHTML = `${icon(saved ? "check" : "clock")}<span>${saved ? "Guardado" : "Ver más tarde"}</span>`;
  }
  if (dlBtn) {
    const dlState = getVideoDownloadState(v.id);
    const savedOff = isVideoOfflineSaved(v.id);
    dlBtn.classList.toggle("is-active", savedOff || Boolean(dlState));
    if (dlState) {
      dlBtn.innerHTML = `${icon("download")}<span>${dlState.percent > 0 ? `${dlState.percent}%` : "Bajando…"}</span>`;
    } else if (savedOff) {
      dlBtn.innerHTML = `${icon("check")}<span>Offline</span>`;
    } else {
      dlBtn.innerHTML = `${icon("download")}<span>Descargar</span>`;
    }
  }
  if (audioOnlyBtn) {
    audioOnlyBtn.classList.toggle("is-active", videoState.audioOnly);
  }
  if (pinBtn) {
    pinBtn.hidden = !hasDesktopPinSupport();
    pinBtn.classList.toggle("is-active", isDesktopPinned());
  }
  if (autoToggle) autoToggle.checked = Boolean(videoState.settings.autoplay);
  renderOverlayQualityMenu();
}

function qualityFriendlyLabel(q) {
  switch (q) {
    case "4320p": return "4320p 8K Ultra HD";
    case "2160p": return "2160p 4K Ultra HD";
    case "1440p": return "1440p 2K QHD";
    case "1080p": return "1080p Full HD";
    case "720p": return "720p HD";
    case "480p": return "480p Estándar";
    case "360p": return "360p Rápido";
    default: return q;
  }
}

function playerEl(id) {
  return getPlayerDoc()?.getElementById(id) || document.getElementById(id);
}

function renderOverlayQualityMenu() {
  const label = playerEl("vwOverlayQLabel");
  const list = playerEl("vwOverlayQOptions");
  const speedWrap = playerEl("vwOverlaySpeedOptions");
  const curQ = videoState.settings.quality || "recommended";
  const curSpeed = Number(videoState.settings.speed || 1) || 1;
  const avail = Array.isArray(videoState.availableQualities) ? videoState.availableQualities : [];
  const activeQ = getActiveVideoQuality() || avail.find((a) => a.quality === "1080p")?.quality || avail[0]?.quality || "720p";

  const shortText =
    curQ === "recommended" || curQ === "auto"
      ? `Recomendada (${activeQ})`
      : curQ;
  if (label) label.textContent = shortText;

  if (list) {
    const dynQualities = avail.length
      ? avail.map((a) => ({ id: a.quality, text: qualityFriendlyLabel(a.quality) }))
      : [
          { id: "1080p", text: "1080p Full HD" },
          { id: "720p", text: "720p HD" },
          { id: "360p", text: "360p Rápido" },
        ];
    const opts = [
      { id: "recommended", text: `Recomendada (${activeQ})` },
      ...dynQualities,
    ];
    list.innerHTML = opts
      .map((o) => {
        const active = curQ === o.id || (curQ === "auto" && o.id === "recommended");
        return `<button class="vw-qmenu-item ${active ? "is-active" : ""}" type="button" role="menuitemradio" data-video-q="${escapeHtml(o.id)}">
          <span>${escapeHtml(o.text)}</span>
          <span>${active ? "✓" : ""}</span>
        </button>`;
      })
      .join("");
  }

  if (speedWrap) {
    const speeds = [0.75, 1, 1.25, 1.5, 1.75, 2];
    speedWrap.innerHTML = speeds
      .map(
        (sp) =>
          `<button class="vw-speed-chip ${Math.abs(curSpeed - sp) < 0.01 ? "is-active" : ""}" type="button" data-video-speed="${sp}">${sp === 1 ? "Normal" : `${sp}x`}</button>`
      )
      .join("");
  }
}

function renderRelatedList() {
  const wrap = document.getElementById("vwRelatedList");
  if (!wrap) return;
  const items = videoState.relatedItems || [];
  rememberVideos(items);
  if (!items.length) {
    wrap.innerHTML = `<div class="v-empty v-empty--compact">Buscando videos relacionados…</div>`;
    return;
  }
  wrap.innerHTML = items.map((v) => renderVideoCard(v, { layout: "row" })).join("");
}

function updateMiniVideoPlayer() {
  const bar = document.getElementById("videoMiniBar");
  if (!bar) return;
  const v = videoState.currentVideo;
  const inMusicZone = videoState.zone !== "video";
  const show = Boolean(
    v &&
      ((inMusicZone && isVideoPlaying()) || (!inMusicZone && videoState.view !== "video-watch"))
  );
  bar.hidden = !show;
  if (!show) return;
  const thumb = document.getElementById("vMiniThumb");
  const title = document.getElementById("vMiniTitle");
  const channel = document.getElementById("vMiniChannel");
  const playBtn = document.getElementById("vMiniPlay");
  if (thumb) thumb.src = v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`;
  if (title) title.textContent = v.title || "Video";
  if (channel) channel.textContent = v.channel || "Sonora Video";
  if (playBtn) playBtn.innerHTML = icon(isVideoPlaying() ? "pause" : "play");
}

/* ----------------------------- Biblioteca de Video (100% local + Offline) ----------------------------- */

function renderVideoLibrary() {
  const body = document.getElementById("videoLibraryBody");
  if (!body) return;
  const tab = videoState.libraryTab || "downloads";

  document.querySelectorAll("[data-video-lib-tab]").forEach((btn) => {
    const active = btn.dataset.videoLibTab === tab;
    btn.classList.toggle("is-active", active);
    btn.setAttribute("aria-selected", String(active));
  });

  document.querySelectorAll("[data-video-lib-jump]").forEach((el) => {
    el.classList.toggle("is-active", videoState.view === "video-library" && el.dataset.videoLibJump === tab);
  });

  if (tab === "downloads") {
    const active = getActiveVideoDownloads();
    const items = videoState.offlineVideos || [];
    rememberVideos(items);
    if (!active.length && !items.length) {
      body.innerHTML = `<div class="v-empty">No tienes videos descargados sin conexión todavía. Toca <strong>Descargar</strong> en cualquier video (o en el menú ⋮ de su tarjeta) para verlo sin internet.</div>`;
      return;
    }
    const activeHtml = active.length
      ? `
        <div class="v-dl-active-list">
          <div class="v-lib-bar"><strong>Descargas en curso (${active.length})</strong></div>
          ${active
            .map((d) => {
              const spd = formatVideoSpeed(d.speedBps);
              const sizeTxt = d.totalBytes
                ? `${formatVideoBytes(d.loadedBytes)} / ${formatVideoBytes(d.totalBytes)}`
                : formatVideoBytes(d.loadedBytes);
              return `
                <div class="v-dl-active-card">
                  <img class="v-dl-active-thumb" src="${escapeHtml(d.video.thumbnail)}" alt="">
                  <div class="v-dl-active-meta">
                    <strong>${escapeHtml(d.video.title)}</strong>
                    <small>${escapeHtml(d.quality.toUpperCase())} · ${d.percent}% · ${escapeHtml(sizeTxt)}${spd ? ` · ${escapeHtml(spd)}` : ""}</small>
                    <div class="v-dl-bar"><span style="width:${d.percent}%"></span></div>
                  </div>
                  <button class="btn btn-ghost btn-sm" type="button" data-video-cancel-dl="${escapeHtml(d.id)}">Cancelar</button>
                </div>`;
            })
            .join("")}
        </div>`
      : "";
    const visible = items.slice(0, libVisibleCount);
    const totalStr = formatVideoBytes(totalOfflineVideoBytes());
    const savedHtml = items.length
      ? `
        <div class="v-lib-bar" style="margin-top:${active.length ? "16px" : "0"}">
          <span>${items.length} video(s) sin conexión · ${escapeHtml(totalStr)}</span>
        </div>
        <div class="v-grid">${visible.map((v) => renderVideoCard(v, { showOfflineBadge: true })).join("")}</div>
        ${items.length > visible.length ? `<div class="v-more-wrap"><button class="btn btn-ghost" type="button" data-video-lib-more>Cargar más</button></div>` : ""}`
      : "";
    body.innerHTML = `${activeHtml}${savedHtml}`;
    return;
  }

  if (tab === "history") {
    const items = videoState.history;
    rememberVideos(items);
    if (!items.length) {
      body.innerHTML = `<div class="v-empty">Tu historial de video está vacío. Todo lo que veas aquí se guarda solo en tu dispositivo, aparte de tu música.</div>`;
      return;
    }
    const visible = items.slice(0, libVisibleCount);
    body.innerHTML = `
      <div class="v-lib-bar">
        <span>${items.length} video(s) vistos</span>
        <button class="btn btn-ghost btn-sm" type="button" id="vClearHistoryBtn">${icon("trash")} Borrar historial</button>
      </div>
      <div class="v-grid">${visible.map((v) => renderVideoCard(v, { showProgress: true })).join("")}</div>
      ${items.length > visible.length ? `<div class="v-more-wrap"><button class="btn btn-ghost" type="button" data-video-lib-more>Cargar más</button></div>` : ""}
    `;
    return;
  }

  if (tab === "watchlater") {
    const items = videoState.watchLater;
    rememberVideos(items);
    if (!items.length) {
      body.innerHTML = `<div class="v-empty">Aún no guardaste videos en Ver más tarde. Toca ⋮ en cualquier tarjeta para añadirlo.</div>`;
      return;
    }
    const visible = items.slice(0, libVisibleCount);
    body.innerHTML = `
      <div class="v-grid">${visible.map((v) => renderVideoCard(v)).join("")}</div>
      ${items.length > visible.length ? `<div class="v-more-wrap"><button class="btn btn-ghost" type="button" data-video-lib-more>Cargar más</button></div>` : ""}
    `;
    return;
  }

  if (tab === "channels") {
    const channels = videoState.channels;
    if (!channels.length) {
      body.innerHTML = `<div class="v-empty">No sigues ningún canal todavía. Pulsa «Seguir canal» en cualquier video para tenerlo aquí y en tu barra izquierda sin cuenta de Google.</div>`;
      return;
    }
    body.innerHTML = `
      <div class="v-channels-grid">
        ${channels
          .map(
            (c) => `
          <div class="v-channel-card">
            <span class="vcard-avatar vcard-avatar--lg">${escapeHtml(channelInitials(c.channel))}</span>
            <div class="v-channel-info">
              <strong>${escapeHtml(c.channel)}</strong>
              <small>Canal guardado localmente</small>
            </div>
            <div class="v-channel-actions">
              <button class="btn btn-primary btn-sm" type="button" data-video-open-channel="${escapeHtml(c.channel)}">Ver videos</button>
              <button class="btn btn-ghost btn-sm" type="button" data-video-unfollow="${escapeHtml(c.channel)}">Dejar</button>
            </div>
          </div>`
          )
          .join("")}
      </div>
    `;
    return;
  }

  if (tab === "playlists") {
    const playlists = videoState.playlists;
    const activePl = playlists.find((p) => p.id === selectedPlaylistId) || null;
    if (activePl) {
      rememberVideos(activePl.videos);
      body.innerHTML = `
        <div class="v-lib-bar">
          <button class="btn btn-ghost btn-sm" type="button" id="vBackPlaylistsBtn">${icon("chevronLeft")} Volver a listas</button>
          <strong>${escapeHtml(activePl.name)} (${activePl.videos.length})</strong>
          <button class="btn btn-ghost btn-sm" type="button" data-video-del-playlist="${escapeHtml(activePl.id)}">${icon("trash")} Eliminar</button>
        </div>
        ${
          activePl.videos.length
            ? `<div class="v-grid">${activePl.videos.map((v) => renderVideoCard(v)).join("")}</div>`
            : `<div class="v-empty">Esta lista de video está vacía.</div>`
        }
      `;
      return;
    }
    body.innerHTML = `
      <form class="v-new-playlist-form" id="vNewPlaylistForm" autocomplete="off">
        <input type="text" id="vNewPlaylistInput" maxlength="60" placeholder="Nueva lista de video…" required>
        <button class="btn btn-primary btn-sm" type="submit">${icon("plus")} Crear lista</button>
      </form>
      ${
        playlists.length
          ? `<div class="v-channels-grid">${playlists
              .map(
                (p) => `
              <div class="v-channel-card">
                <span class="vcard-avatar vcard-avatar--lg">${icon("video")}</span>
                <div class="v-channel-info">
                  <strong>${escapeHtml(p.name)}</strong>
                  <small>${p.videos.length} video(s)</small>
                </div>
                <div class="v-channel-actions">
                  <button class="btn btn-primary btn-sm" type="button" data-video-open-pl="${escapeHtml(p.id)}">Abrir</button>
                </div>
              </div>`
              )
              .join("")}</div>`
          : `<div class="v-empty">Crea tus propias listas de video (tutoriales, podcasts, charlas…) separadas de tu música.</div>`
      }
    `;
  }
}

/* ----------------------------- Modal guardar en lista ----------------------------- */

function openVideoPlaylistDialog(video) {
  const dlg = document.getElementById("videoPlaylistDialog");
  const list = document.getElementById("videoPlaylistChoices");
  const label = document.getElementById("videoPlaylistTargetTitle");
  if (!dlg || !list || !video) return;
  playlistModalVideo = video;
  if (label) label.textContent = video.title || "Video";
  renderVideoPlaylistDialogChoices();
  if (!dlg.open) dlg.showModal();
}

function renderVideoPlaylistDialogChoices() {
  const list = document.getElementById("videoPlaylistChoices");
  if (!list || !playlistModalVideo) return;
  const pls = videoState.playlists;
  if (!pls.length) {
    list.innerHTML = `<p class="v-empty v-empty--compact">Aún no tienes listas de video. Crea una abajo.</p>`;
    return;
  }
  list.innerHTML = pls
    .map((p) => {
      const has = p.videos.some((v) => v.id === playlistModalVideo.id);
      return `<button class="btn btn-ghost v-pl-choice ${has ? "is-active" : ""}" type="button" data-video-toggle-pl="${escapeHtml(p.id)}">
        <span>${escapeHtml(p.name)} (${p.videos.length})</span>
        <span>${has ? "✓ Guardado" : "+ Añadir"}</span>
      </button>`;
    })
    .join("");
}

/* ----------------------------- Inicialización ----------------------------- */

export function initVideoZone() {
  if (initialized) return;
  initialized = true;

  videoState.libraryTab = readStoredString(LAST_LIB_TAB_KEY, "downloads") || "downloads";
  const videoEl = document.getElementById("sonoraVideoEl");
  const audioEl = document.getElementById("sonoraVideoAudioEl");
  initVideoPlayer(videoEl, audioEl);
  hydrateIcons(document.getElementById("videoZoneRoot") || document);
  renderSidebarChannels();
  renderNotifBadge();

  // Revisión liviana en segundo plano de videos nuevos de canales seguidos (al abrir + cada 30 min)
  if (videoState.channels?.length) {
    setTimeout(() => {
      fetchLatestFromFollowedChannels({ limitPerChannel: 3 }).catch(() => {});
    }, 4500);
  }
  if (notifCheckTimer) clearInterval(notifCheckTimer);
  notifCheckTimer = setInterval(() => {
    if (videoState.channels?.length) {
      fetchLatestFromFollowedChannels({ limitPerChannel: 3 }).catch(() => {});
    }
  }, 30 * 60 * 1000);

  // Restaurar la última zona usada (Música o Video) al recargar
  const hash = String(window.location.hash || "").toLowerCase();
  const savedZone = hash.startsWith("#video-") ? "video" : readStoredString(LAST_ZONE_KEY, "music");
  if (savedZone === "video") {
    const savedView = readStoredString(LAST_VIEW_KEY, "video-home");
    setZone("video", { view: savedView });
  } else {
    document.body.dataset.zone = "music";
  }

  // Auto-ocultar controles cuando el ratón queda quieto mientras reproduce
  let idleTimer = null;
  const stageEl = document.getElementById("vwPlayerStage");
  const wakeControls = () => {
    if (!stageEl) return;
    stageEl.classList.remove("is-idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      if (isVideoPlaying()) stageEl.classList.add("is-idle");
    }, 2800);
  };
  stageEl?.addEventListener("mousemove", wakeControls);
  stageEl?.addEventListener("touchstart", wakeControls, { passive: true });

  // Mini-video flotante automático al bajar del 50% en PC/Tablet (Dock-on-Scroll)
  let dockDismissed = false;
  const stageSlot = document.getElementById("vwStageSlot");
  if (stageSlot && stageEl && "IntersectionObserver" in window) {
    const dockObserver = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry) return;
        const canDock =
          window.innerWidth > 760 &&
          videoState.zone === "video" &&
          videoState.view === "video-watch" &&
          Boolean(videoState.currentVideo) &&
          !document.fullscreenElement &&
          !stageEl.classList.contains("is-doc-pip");
        if (!canDock) {
          stageEl.classList.remove("is-docked");
          return;
        }
        if (entry.intersectionRatio < 0.5) {
          if (!dockDismissed) stageEl.classList.add("is-docked");
        } else {
          dockDismissed = false;
          stageEl.classList.remove("is-docked");
        }
      },
      { threshold: [0, 0.5, 1] }
    );
    dockObserver.observe(stageSlot);
  }

  // Controles de barra inferior (seek con vista previa + volumen)
  const seekRange = document.getElementById("vwSeekRange");
  const seekTooltip = document.getElementById("vwSeekTooltip");
  let draggingSeek = false;
  const updateSeekTooltip = () => {
    if (!seekRange || !seekTooltip) return;
    const dur = videoEl?.duration || videoState.currentVideo?.duration || 0;
    if (dur <= 0) return;
    const pct = Math.max(0, Math.min(100, Number(seekRange.value) || 0));
    const target = (pct / 100) * dur;
    seekTooltip.textContent = fmtTime(target);
    seekTooltip.style.left = `${Math.max(8, Math.min(92, pct))}%`;
    seekTooltip.classList.add("is-visible");
  };
  const hideSeekTooltip = () => {
    seekTooltip?.classList.remove("is-visible");
  };
  seekRange?.addEventListener("input", () => {
    draggingSeek = true;
    const dur = videoEl?.duration || videoState.currentVideo?.duration || 0;
    if (dur > 0) {
      const target = (Number(seekRange.value) / 100) * dur;
      const timeEl = document.getElementById("vwCtrlTime");
      if (timeEl) timeEl.textContent = `${fmtTime(target)} / ${fmtTime(dur)}`;
      updateSeekTooltip();
    }
  });
  seekRange?.addEventListener("change", () => {
    const dur = videoEl?.duration || videoState.currentVideo?.duration || 0;
    if (dur > 0) seekVideoTo((Number(seekRange.value) / 100) * dur);
    draggingSeek = false;
    hideSeekTooltip();
  });
  seekRange?.addEventListener("pointerup", hideSeekTooltip);
  seekRange?.addEventListener("touchend", hideSeekTooltip, { passive: true });
  seekRange?.addEventListener("pointercancel", hideSeekTooltip);

  // Candado anti-toques (bloqueo de pantalla durante videos largos)
  let lockQuietTimer = null;
  const lockOverlayEl = document.getElementById("vwLockOverlay");
  const setStageLocked = (locked) => {
    if (!stageEl) return;
    stageEl.classList.toggle("is-locked", locked);
    stageEl.classList.remove("is-lock-quiet");
    if (lockOverlayEl) lockOverlayEl.hidden = !locked;
    clearTimeout(lockQuietTimer);
    if (locked) {
      lockQuietTimer = setTimeout(() => {
        stageEl.classList.add("is-lock-quiet");
      }, 2200);
    } else {
      wakeControls();
    }
  };
  lockOverlayEl?.addEventListener("click", (ev) => {
    if (ev.target.closest("#vwUnlockBtn")) {
      setStageLocked(false);
      toast("Pantalla desbloqueada.");
      return;
    }
    stageEl?.classList.remove("is-lock-quiet");
    clearTimeout(lockQuietTimer);
    lockQuietTimer = setTimeout(() => {
      stageEl?.classList.add("is-lock-quiet");
    }, 2400);
  });

  document.getElementById("vwCtrlVolume")?.addEventListener("input", (ev) => {
    setVideoVolume(Number(ev.target.value));
  });

  // Atajos de teclado estilo YouTube en Pantalla Watch
  document.addEventListener("keydown", (ev) => {
    if (videoState.zone !== "video" || videoState.view !== "video-watch") return;
    const tag = (ev.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || ev.target?.isContentEditable) return;
    const k = ev.key.toLowerCase();
    if (k === "k" || ev.code === "Space") {
      ev.preventDefault();
      toggleVideoPlay();
      wakeControls();
    } else if (k === "j" || ev.key === "ArrowLeft") {
      ev.preventDefault();
      seekVideoBy(-10);
      wakeControls();
    } else if (k === "l" || ev.key === "ArrowRight") {
      ev.preventDefault();
      seekVideoBy(10);
      wakeControls();
    } else if (k === "m") {
      ev.preventDefault();
      toggleVideoMute();
      wakeControls();
    } else if (k === "f") {
      ev.preventDefault();
      toggleVideoFullscreen(stageEl);
    } else if (k === "t") {
      ev.preventDefault();
      document.querySelector("#view-video-watch .vw-layout")?.classList.toggle("is-theater");
    }
  });

  // Buscador inteligente superior (autocompletado en vivo)
  const globalForm = document.getElementById("videoGlobalSearchForm");
  const globalInput = document.getElementById("videoGlobalSearchInput");
  const globalClear = document.getElementById("videoGlobalSearchClear");

  globalForm?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    runVideoSearch(globalInput?.value || "", { duration: videoState.searchDuration, page: 1 });
  });

  globalInput?.addEventListener("input", () => {
    const val = globalInput.value || "";
    if (globalClear) globalClear.hidden = !val;
    fetchLiveSuggestions(val);
  });

  globalInput?.addEventListener("focus", () => {
    fetchLiveSuggestions(globalInput.value || "");
  });

  globalClear?.addEventListener("click", () => {
    if (globalInput) {
      globalInput.value = "";
      globalInput.focus();
    }
    globalClear.hidden = true;
    fetchLiveSuggestions("");
  });

  document.getElementById("videoSubsFilterInput")?.addEventListener("input", (ev) => {
    renderSubsChannelStrip(ev.target.value || "");
  });

  // Hover-prefetch ligero en tarjetas de video (PC): pre-resuelve la URL al pasar el ratón 240 ms
  document.addEventListener("mouseover", (ev) => {
    if (videoState.zone !== "video" || window.innerWidth <= 760) return;
    const thumbBtn = ev.target.closest?.("[data-video-play]");
    const vid = thumbBtn?.dataset?.videoPlay;
    if (!vid || prefetchedVideoIds.has(vid)) return;
    clearTimeout(hoverPrefetchTimer);
    hoverPrefetchTimer = setTimeout(() => {
      if (prefetchedVideoIds.size > 40) prefetchedVideoIds.clear();
      prefetchedVideoIds.add(vid);
      fetchVideoInfo(vid).catch(() => prefetchedVideoIds.delete(vid));
    }, 240);
  });

  // Clics globales de la Zona Video
  document.addEventListener("click", (ev) => {
    const zoneBtn = ev.target.closest("[data-zone-switch]");
    if (zoneBtn) {
      if (zoneBtn.dataset.zoneSwitch === "video" && !isStationVideoAllowed()) {
        toast(getStationVideoLockMessage(), "info", 3800);
        return;
      }
      setZone(zoneBtn.dataset.zoneSwitch);
      return;
    }

    const pickSuggest = ev.target.closest("[data-video-pick-suggest]");
    if (pickSuggest) {
      runVideoSearch(pickSuggest.dataset.videoPickSuggest, { duration: videoState.searchDuration, page: 1 });
      return;
    }

    if (!ev.target.closest("#videoGlobalSearchForm")) {
      hideSuggestions();
    }

    const libJump = ev.target.closest("[data-video-lib-jump]");
    if (libJump) {
      ev.preventDefault();
      videoState.libraryTab = libJump.dataset.videoLibJump || "downloads";
      writeStoredString(LAST_LIB_TAB_KEY, videoState.libraryTab);
      selectedPlaylistId = "";
      libVisibleCount = LIB_PAGE_SIZE;
      if (videoState.zone !== "video") setZone("video", { view: "video-library" });
      else showVideoView("video-library");
      return;
    }

    if (ev.target.closest("#videoNotifBtn")) {
      openNotifMenu();
      return;
    }

    const notifOpen = ev.target.closest("[data-video-notif-open]");
    if (notifOpen) {
      const id = notifOpen.dataset.videoNotifOpen;
      const v = findVideoById(id);
      markVideoNotificationRead(id);
      closeNotifMenu();
      if (v) openVideoWatch(v);
      return;
    }

    if (ev.target.closest("#vNotifMarkAll")) {
      markAllVideoNotificationsRead();
      renderNotifMenu();
      return;
    }

    if (ev.target.closest("#vNotifToggleSys")) {
      const next = !(videoState.settings?.notifyEnabled !== false);
      updateVideoSettings({ notifyEnabled: next });
      if (next && typeof Notification !== "undefined" && Notification.permission === "default") {
        Notification.requestPermission().catch(() => {});
      }
      renderNotifMenu();
      toast(next ? "Avisos de videos nuevos activados." : "Avisos silenciados.");
      return;
    }

    if (!ev.target.closest(".v-notif-wrap")) {
      closeNotifMenu();
    }

    if (ev.target.closest("#videoSubsManageBtn")) {
      const box = document.getElementById("videoSubsManageBox");
      if (box) {
        box.hidden = !box.hidden;
        renderSubsChannelStrip(document.getElementById("videoSubsFilterInput")?.value || "");
      }
      return;
    }

    const subsBell = ev.target.closest("[data-subs-toggle-bell]");
    if (subsBell) {
      const ch = subsBell.dataset.subsToggleBell;
      const onNow = toggleChannelNotify(ch);
      toast(onNow ? `Avisos activados para ${ch}` : `Avisos silenciados para ${ch}`);
      renderSubsChannelStrip(document.getElementById("videoSubsFilterInput")?.value || "");
      return;
    }

    if (ev.target.closest("#videoSubsRefreshBtn")) {
      loadSubscriptionsFeed({ channelFilter: subsChannelFilter });
      return;
    }

    if (ev.target.closest("#videoSubsMoreBtn")) {
      subsVisibleCount += 12;
      renderSubscriptionsGrid();
      return;
    }

    const navBtn = ev.target.closest("[data-video-nav]");
    if (navBtn) {
      ev.preventDefault();
      if (navBtn.dataset.videoNav === "video-subs") subsChannelFilter = "";
      if (videoState.zone !== "video") setZone("video", { view: navBtn.dataset.videoNav });
      else showVideoView(navBtn.dataset.videoNav);
      return;
    }

    const cardMenuBtn = ev.target.closest("[data-video-card-menu]");
    if (cardMenuBtn) {
      ev.stopPropagation();
      openCardMenu(cardMenuBtn.dataset.videoCardMenu, cardMenuBtn);
      return;
    }

    const menuAction = ev.target.closest("[data-vmenu-action]");
    if (menuAction && cardMenuVideoId) {
      const v = findVideoById(cardMenuVideoId);
      const act = menuAction.dataset.vmenuAction;
      closeCardMenu();
      if (!v) return;
      if (act === "watchlater") {
        const added = toggleWatchLater(v);
        toast(added ? "Añadido a Ver más tarde" : "Quitado de Ver más tarde");
      } else if (act === "offline") {
        handleToggleVideoOffline(v);
      } else if (act === "playlist") {
        openVideoPlaylistDialog(v);
      } else if (act === "audioonly") {
        videoState.audioOnly = true;
        openVideoWatch(v);
        document.getElementById("vwPlayerStage")?.classList.add("is-audio-only");
        toast("Reproduciendo en modo Solo audio.");
      } else if (act === "follow") {
        const followed = toggleFollowChannel({ channel: v.channel, channelId: v.channelId, thumbnail: v.thumbnail });
        toast(followed ? `Siguiendo a ${v.channel}` : `Dejaste de seguir a ${v.channel}`);
      }
      return;
    }

    if (!ev.target.closest("#videoCardMenu")) {
      closeCardMenu();
    }

    const catBtn = ev.target.closest("[data-video-cat]");
    if (catBtn) {
      loadVideoHome(catBtn.dataset.videoCat, 1);
      return;
    }

    const durBtn = ev.target.closest("[data-video-dur]");
    if (durBtn) {
      videoState.searchDuration = durBtn.dataset.videoDur;
      renderVideoSearchFilters();
      if (videoState.searchQuery) runVideoSearch(videoState.searchQuery, { duration: videoState.searchDuration, page: 1 });
      return;
    }

    const sortBtn = ev.target.closest("[data-video-sort]");
    if (sortBtn) {
      searchSort = sortBtn.dataset.videoSort || "relevance";
      renderVideoSearchFilters();
      if (videoState.searchItems.length) renderSearchItemsSorted();
      return;
    }

    const runSearchBtn = ev.target.closest("[data-video-run-search]");
    if (runSearchBtn) {
      runVideoSearch(runSearchBtn.dataset.videoRunSearch, { page: 1 });
      return;
    }

    const delSearchBtn = ev.target.closest("[data-video-del-search]");
    if (delSearchBtn) {
      removeVideoSearch(delSearchBtn.dataset.videoDelSearch);
      renderVideoRecentSearches();
      return;
    }

    const playBtn = ev.target.closest("[data-video-play]");
    if (playBtn) {
      const v = findVideoById(playBtn.dataset.videoPlay);
      if (v) openVideoWatch(v);
      return;
    }

    const libTab = ev.target.closest("[data-video-lib-tab]");
    if (libTab) {
      videoState.libraryTab = libTab.dataset.videoLibTab;
      writeStoredString(LAST_LIB_TAB_KEY, videoState.libraryTab);
      selectedPlaylistId = "";
      libVisibleCount = LIB_PAGE_SIZE;
      renderVideoLibrary();
      return;
    }

    if (ev.target.closest("[data-video-lib-more]")) {
      libVisibleCount += LIB_PAGE_SIZE;
      renderVideoLibrary();
      return;
    }

    const cancelDl = ev.target.closest("[data-video-cancel-dl]");
    if (cancelDl) {
      cancelVideoDownload(cancelDl.dataset.videoCancelDl);
      toast("Descarga de video cancelada.");
      renderVideoLibrary();
      return;
    }

    if (ev.target.closest("#vClearHistoryBtn")) {
      sonoraConfirm({
        eyebrow: "Zona Video",
        title: "¿Borrar todo tu historial de video?",
        message: "Tu música, favoritos y listas de música no se verán afectados.",
        confirmText: "Borrar historial",
        cancelText: "Cancelar",
        danger: true,
      }).then((ok) => {
        if (!ok) return;
        clearVideoHistory();
        renderVideoLibrary();
        renderContinueWatching();
      });
      return;
    }

    const openChannel = ev.target.closest("[data-video-open-channel]");
    if (openChannel) {
      openChannelPage({
        channel: openChannel.dataset.videoOpenChannel,
        channelId: openChannel.dataset.videoOpenCid || "",
      });
      return;
    }

    if (ev.target.closest("#vwOpenChannelBtn") && videoState.currentVideo) {
      openChannelPage({
        channel: videoState.currentVideo.channel,
        channelId: videoState.currentVideo.channelId || "",
      });
      return;
    }

    if (ev.target.closest("#vcSubscribeBtn") && activeChannelProfile) {
      const p = activeChannelProfile;
      const followed = toggleFollowChannel({ channel: p.channel, channelId: p.channelId, thumbnail: p.avatar });
      if (followed && p.avatar) updateFollowedChannelMeta(p.channel, { avatar: p.avatar, channelId: p.channelId });
      toast(followed ? `Suscrito a ${p.channel}` : `Cancelaste tu suscripción a ${p.channel}`);
      renderChannelHeader();
      return;
    }

    if (ev.target.closest("#vcBellBtn") && activeChannelProfile) {
      const onNow = toggleChannelNotify(activeChannelProfile.channel);
      toast(onNow ? `Avisos activados para ${activeChannelProfile.channel}` : `Avisos silenciados para ${activeChannelProfile.channel}`);
      renderChannelHeader();
      return;
    }

    const vcTab = ev.target.closest("[data-vc-tab]");
    if (vcTab) {
      activeChannelTab = vcTab.dataset.vcTab || "videos";
      renderChannelTabs();
      return;
    }

    const vcSort = ev.target.closest("[data-vc-sort]");
    if (vcSort && activeChannelProfile) {
      const nextSort = vcSort.dataset.vcSort || "recent";
      if (nextSort !== activeChannelSort) {
        openChannelPage({ channel: activeChannelProfile.channel, channelId: activeChannelProfile.channelId, sort: nextSort, page: 1 });
      }
      return;
    }

    if (ev.target.closest("#vcMoreBtn") && activeChannelProfile) {
      openChannelPage({
        channel: activeChannelProfile.channel,
        channelId: activeChannelProfile.channelId,
        sort: activeChannelSort,
        page: activeChannelPage + 1,
      });
      return;
    }

    const unfollow = ev.target.closest("[data-video-unfollow]");
    if (unfollow) {
      toggleFollowChannel({ channel: unfollow.dataset.videoUnfollow });
      renderVideoLibrary();
      return;
    }

    const openPl = ev.target.closest("[data-video-open-pl]");
    if (openPl) {
      selectedPlaylistId = openPl.dataset.videoOpenPl;
      renderVideoLibrary();
      return;
    }

    if (ev.target.closest("#vBackPlaylistsBtn")) {
      selectedPlaylistId = "";
      renderVideoLibrary();
      return;
    }

    const delPl = ev.target.closest("[data-video-del-playlist]");
    if (delPl) {
      const plId = delPl.dataset.videoDelPlaylist;
      sonoraConfirm({
        eyebrow: "Zona Video",
        title: "¿Eliminar esta lista de video?",
        message: "Esta acción no se puede deshacer.",
        confirmText: "Eliminar",
        cancelText: "Cancelar",
        danger: true,
      }).then((ok) => {
        if (!ok) return;
        deleteVideoPlaylist(plId);
        selectedPlaylistId = "";
        renderVideoLibrary();
      });
      return;
    }

    const togglePl = ev.target.closest("[data-video-toggle-pl]");
    if (togglePl && playlistModalVideo) {
      const added = toggleVideoInPlaylist(togglePl.dataset.videoTogglePl, playlistModalVideo);
      toast(added ? "Guardado en la lista de video" : "Quitado de la lista de video");
      renderVideoPlaylistDialogChoices();
      return;
    }

    if (ev.target.closest("#videoHomeMoreBtn")) {
      loadVideoHome(videoState.category, videoState.homePage + 1);
      return;
    }

    if (ev.target.closest("#videoSearchMoreBtn")) {
      runVideoSearch(videoState.searchQuery, { duration: videoState.searchDuration, page: videoState.searchPage + 1 });
      return;
    }

    // Acciones de Watch
    if (ev.target.closest("#vwFollowBtn") && videoState.currentVideo) {
      const v = videoState.currentVideo;
      const followed = toggleFollowChannel({ channel: v.channel, channelId: v.channelId, thumbnail: v.thumbnail });
      toast(followed ? `Siguiendo a ${v.channel}` : `Dejaste de seguir a ${v.channel}`);
      renderWatchDetails();
      return;
    }

    if (ev.target.closest("#vwWatchLaterBtn") && videoState.currentVideo) {
      const added = toggleWatchLater(videoState.currentVideo);
      toast(added ? "Añadido a Ver más tarde" : "Quitado de Ver más tarde");
      renderWatchDetails();
      return;
    }

    if (ev.target.closest("#vwDownloadBtn") && videoState.currentVideo) {
      if (isVideoDownloading(videoState.currentVideo.id)) {
        cancelVideoDownload(videoState.currentVideo.id);
        toast("Descarga cancelada.");
      } else {
        openDownloadQualityMenu();
      }
      return;
    }

    const dlQBtn = ev.target.closest("[data-video-dl-q]");
    if (dlQBtn && videoState.currentVideo) {
      const q = dlQBtn.dataset.videoDlQ || "720p";
      const vo = dlQBtn.dataset.videoDlVo === "1";
      closeDownloadMenu();
      handleToggleVideoOffline(videoState.currentVideo, { quality: q, videoOnly: vo });
      return;
    }

    if (ev.target.closest("[data-video-dl-remove]") && videoState.currentVideo) {
      closeDownloadMenu();
      handleToggleVideoOffline(videoState.currentVideo);
      return;
    }

    if (!ev.target.closest(".vw-dl-wrap")) {
      closeDownloadMenu();
    }

    if (ev.target.closest("#vwSaveListBtn") && videoState.currentVideo) {
      openVideoPlaylistDialog(videoState.currentVideo);
      return;
    }

    if (ev.target.closest("#vwAudioOnlyBtn")) {
      toggleVideoAudioOnly();
      return;
    }

    if (ev.target.closest("#vwCtrlPlay") || ev.target.closest("#vwCenterPlay")) {
      toggleVideoPlay();
      wakeControls();
      return;
    }

    if (ev.target.closest("#vwTapCenter")) {
      if (window.innerWidth <= 760) {
        // En móvil, 1 toque en el video solo muestra u oculta controles (como YouTube móvil)
        if (stageEl?.classList.contains("is-idle")) {
          wakeControls();
        } else if (isVideoPlaying()) {
          clearTimeout(idleTimer);
          stageEl?.classList.add("is-idle");
        } else {
          wakeControls();
        }
      } else {
        toggleVideoPlay();
        wakeControls();
      }
      return;
    }

    if (ev.target.closest("#vwCtrlBack10") || ev.target.closest("#vwCenterBack10")) {
      seekVideoBy(-10);
      wakeControls();
      return;
    }

    if (ev.target.closest("#vwCtrlFwd10") || ev.target.closest("#vwCenterFwd10")) {
      seekVideoBy(10);
      wakeControls();
      return;
    }

    if (ev.target.closest("#vwLockBtn")) {
      setStageLocked(true);
      toast("Pantalla bloqueada. Toca para desbloquear.");
      return;
    }

    if (ev.target.closest("#vwCtrlMute")) {
      toggleVideoMute();
      wakeControls();
      return;
    }

    if (ev.target.closest("#vwReturnFromPipBtn")) {
      closeDocumentPiP();
      return;
    }

    if (ev.target.closest("#vwDockTopBtn")) {
      dockDismissed = false;
      stageEl?.classList.remove("is-docked");
      try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* noop */ }
      return;
    }

    if (ev.target.closest("#vwDockCloseBtn")) {
      dockDismissed = true;
      stageEl?.classList.remove("is-docked");
      return;
    }

    if (ev.target.closest("#vwCtrlPip") || ev.target.closest("#vwPipBtn")) {
      togglePictureInPicture();
      return;
    }

    if (ev.target.closest("#vwTheaterBtn")) {
      document.querySelector("#view-video-watch .vw-layout")?.classList.toggle("is-theater");
      return;
    }

    if (ev.target.closest("#vwErrorRetryBtn") && videoState.currentVideo) {
      playVideo(videoState.currentVideo);
      return;
    }

    if (ev.target.closest("#vwResumeCta")) {
      const cta = playerEl("vwResumeCta");
      if (cta) cta.hidden = true;
      toggleVideoPlay();
      return;
    }

    if (ev.target.closest("#vwFullscreenBtn")) {
      toggleVideoFullscreen(document.getElementById("vwPlayerStage"));
      return;
    }

    const closeQMenu = () => {
      const menu = document.getElementById("vwOverlayQMenu");
      const backdrop = document.getElementById("vwQMenuBackdrop");
      if (menu) menu.hidden = true;
      if (backdrop) backdrop.hidden = true;
      stageEl?.classList.remove("is-menu-open");
      document.getElementById("vwOverlayQBtn")?.setAttribute("aria-expanded", "false");
    };

    if (ev.target.closest("#vwQMenuBackdrop") || ev.target.closest("#vwQMenuCloseBtn")) {
      closeQMenu();
      return;
    }

    const qBtn = ev.target.closest("#vwOverlayQBtn") || ev.target.closest("#vwActionQualityBtn");
    if (qBtn) {
      const menu = document.getElementById("vwOverlayQMenu");
      const backdrop = document.getElementById("vwQMenuBackdrop");
      if (menu) {
        const nextOpen = menu.hidden;
        menu.hidden = !nextOpen;
        if (backdrop) backdrop.hidden = !nextOpen;
        stageEl?.classList.toggle("is-menu-open", nextOpen);
        document.getElementById("vwOverlayQBtn")?.setAttribute("aria-expanded", String(nextOpen));
      }
      wakeControls();
      return;
    }

    const qItem = ev.target.closest("[data-video-q]");
    if (qItem) {
      const q = qItem.dataset.videoQ || "recommended";
      setVideoQuality(q);
      closeQMenu();
      renderWatchDetails();
      return;
    }

    const spItem = ev.target.closest("[data-video-speed]");
    if (spItem) {
      setVideoSpeed(Number(spItem.dataset.videoSpeed || 1));
      renderOverlayQualityMenu();
      return;
    }

    const openQMenu = document.getElementById("vwOverlayQMenu");
    if (openQMenu && !openQMenu.hidden && !ev.target.closest(".vw-qmenu-wrap") && !ev.target.closest("#vwActionQualityBtn")) {
      openQMenu.hidden = true;
      stageEl?.classList.remove("is-menu-open");
      document.getElementById("vwOverlayQBtn")?.setAttribute("aria-expanded", "false");
    }

    if (ev.target.closest("#vwPinBtn")) {
      toggleDesktopAlwaysOnTop();
      return;
    }

    const tsBtn = ev.target.closest("[data-video-ts]");
    if (tsBtn) {
      ev.stopPropagation();
      const sec = Number(tsBtn.dataset.videoTs);
      if (Number.isFinite(sec)) {
        seekVideoTo(sec);
        try { window.scrollTo({ top: 0, behavior: "smooth" }); } catch { /* noop */ }
      }
      return;
    }

    const tagBtn = ev.target.closest("[data-video-tag]");
    if (tagBtn) {
      ev.stopPropagation();
      runVideoSearch(tagBtn.dataset.videoTag, { duration: "all", page: 1 });
      return;
    }

    if (ev.target.closest("#vwDescToggle")) {
      const box = document.getElementById("vwDescBox");
      const btn = document.getElementById("vwDescToggle");
      if (box) {
        const exp = box.classList.toggle("is-expanded");
        if (btn) btn.textContent = exp ? "Mostrar menos" : "...más";
      }
      return;
    }

    const clickedDescBox = ev.target.closest("#vwDescBox");
    if (clickedDescBox && !clickedDescBox.classList.contains("is-expanded") && !ev.target.closest("a, button")) {
      clickedDescBox.classList.add("is-expanded");
      const btn = document.getElementById("vwDescToggle");
      if (btn) btn.textContent = "Mostrar menos";
      return;
    }

    if (ev.target.closest("#vwCommentsMoreBtn") && commentsVideoId) {
      loadVideoComments(commentsVideoId, commentsPage + 1);
      return;
    }

    // Mini reproductor de video
    if (ev.target.closest("#vMiniOpen") || ev.target.closest("#vMiniThumb")) {
      setZone("video", { view: "video-watch" });
      return;
    }
    if (ev.target.closest("#vMiniPlay")) {
      toggleVideoPlay();
      return;
    }
    if (ev.target.closest("#vMiniPip")) {
      togglePictureInPicture();
      return;
    }
    if (ev.target.closest("#vMiniClose")) {
      closeVideoPlayer();
      return;
    }
  });

  // Formulario de búsqueda interno (respaldo)
  document.getElementById("videoSearchForm")?.addEventListener("submit", (ev) => {
    ev.preventDefault();
    const val = document.getElementById("videoSearchInput")?.value || "";
    runVideoSearch(val, { duration: videoState.searchDuration, page: 1 });
  });

  // Formularios de crear lista de video
  document.addEventListener("submit", (ev) => {
    if (ev.target?.id === "vNewPlaylistForm") {
      ev.preventDefault();
      const input = document.getElementById("vNewPlaylistInput");
      if (input?.value.trim()) {
        createVideoPlaylist(input.value.trim());
        input.value = "";
        renderVideoLibrary();
      }
    } else if (ev.target?.id === "videoPlaylistNewForm") {
      ev.preventDefault();
      const input = document.getElementById("videoPlaylistNewInput");
      if (input?.value.trim()) {
        const pl = createVideoPlaylist(input.value.trim());
        if (pl && playlistModalVideo) toggleVideoInPlaylist(pl.id, playlistModalVideo);
        input.value = "";
        renderVideoPlaylistDialogChoices();
        toast("Lista creada y video guardado");
      }
    }
  });

  // Controles de calidad, velocidad y reproducción automática
  document.getElementById("vwQualitySelect")?.addEventListener("change", (ev) => {
    setVideoQuality(ev.target.value);
    renderOverlayQualityMenu();
  });
  document.getElementById("vwSpeedSelect")?.addEventListener("change", (ev) => {
    setVideoSpeed(Number(ev.target.value));
  });
  document.getElementById("vwAutoplayToggle")?.addEventListener("change", (ev) => {
    updateVideoSettings({ autoplay: Boolean(ev.target.checked) });
  });

  // Doble toque ±10s
  document.getElementById("vwTapLeft")?.addEventListener("click", () => {
    const now = Date.now();
    if (now - lastTapLeft < 320) {
      seekVideoBy(-10);
      lastTapLeft = 0;
    } else {
      lastTapLeft = now;
    }
  });
  document.getElementById("vwTapRight")?.addEventListener("click", () => {
    const now = Date.now();
    if (now - lastTapRight < 320) {
      seekVideoBy(10);
      lastTapRight = 0;
    } else {
      lastTapRight = now;
    }
  });

  // Eventos del bus de video
  on("video:loading", ({ video }) => {
    const stage = playerEl("vwPlayerStage");
    stage?.classList.add("is-loading");
    stage?.classList.remove("is-error", "is-paused", "is-buffering");
    const errBox = playerEl("vwErrorOverlay");
    if (errBox) errBox.hidden = true;
    const cta = playerEl("vwResumeCta");
    if (cta) cta.hidden = true;
    const loadTxt = playerEl("vwLoadingText");
    if (loadTxt) loadTxt.textContent = "Cargando video…";
    const poster = playerEl("vwPosterBackdrop");
    if (poster && video?.id) {
      const thumb = video.thumbnail || `https://i.ytimg.com/vi/${video.id}/hqdefault.jpg`;
      poster.style.backgroundImage = `url("${thumb.replace(/"/g, "")}")`;
    }
    renderWatchDetails();
    updateMiniVideoPlayer();
  });
  on("video:info", () => {
    renderWatchDetails();
  });
  on("video:frameready", () => {
    const st = playerEl("vwPlayerStage");
    st?.classList.remove("is-loading", "is-error");
    const errBox = playerEl("vwErrorOverlay");
    if (errBox) errBox.hidden = true;
    if (pendingCommentsVideoId) {
      const idToLoad = pendingCommentsVideoId;
      pendingCommentsVideoId = "";
      clearTimeout(pendingCommentsTimer);
      loadVideoComments(idToLoad, 1);
    }
  });
  on("video:related", () => renderRelatedList());
  on("video:playstate", ({ playing }) => {
    const st = playerEl("vwPlayerStage");
    if (playing) {
      st?.classList.remove("is-loading", "is-buffering", "is-error", "is-paused");
      const errBox = playerEl("vwErrorOverlay");
      if (errBox) errBox.hidden = true;
      const cta = playerEl("vwResumeCta");
      if (cta) cta.hidden = true;
    } else if (st && !st.classList.contains("is-loading") && !st.classList.contains("is-error")) {
      st.classList.add("is-paused");
      st.classList.remove("is-idle");
    }
    const playBtn = playerEl("vwCtrlPlay");
    if (playBtn) playBtn.innerHTML = icon(playing ? "pause" : "play");
    const centerPlayBtn = playerEl("vwCenterPlay");
    if (centerPlayBtn) centerPlayBtn.innerHTML = icon(playing ? "pause" : "play");
    updateMiniVideoPlayer();
  });
  on("video:autoplayblocked", () => {
    const st = playerEl("vwPlayerStage");
    st?.classList.remove("is-loading", "is-buffering");
    st?.classList.add("is-paused");
    const cta = playerEl("vwResumeCta");
    if (cta) cta.hidden = false;
  });
  on("video:buffering", ({ buffering }) => {
    const st = playerEl("vwPlayerStage");
    st?.classList.toggle("is-buffering", Boolean(buffering));
    const loadTxt = playerEl("vwLoadingText");
    if (loadTxt && buffering && !st?.classList.contains("is-loading")) {
      loadTxt.textContent = "Almacenando en búfer…";
    }
  });
  on("video:timeupdate", ({ currentTime, duration, buffered }) => {
    const timeEl = playerEl("vwCtrlTime");
    const bufEl = playerEl("vwBufferedBar");
    const sr = playerEl("vwSeekRange");
    if (timeEl && !draggingSeek) {
      timeEl.textContent = `${fmtTime(currentTime)} / ${fmtTime(duration)}`;
    }
    if (sr && !draggingSeek && duration > 0) {
      sr.value = String(Math.min(100, (currentTime / duration) * 100));
    }
    if (bufEl && duration > 0) {
      bufEl.style.width = `${Math.min(100, (buffered / duration) * 100)}%`;
    }
  });
  on("video:volumechange", ({ volume, muted }) => {
    const muteBtn = playerEl("vwCtrlMute");
    const volSlider = playerEl("vwCtrlVolume");
    if (muteBtn) muteBtn.innerHTML = icon(muted || volume <= 0 ? "volumeOff" : "volume");
    if (volSlider) volSlider.value = String(muted ? 0 : volume);
  });
  on("video:audioonly", ({ active }) => {
    document.getElementById("vwPlayerStage")?.classList.toggle("is-audio-only", Boolean(active));
    renderWatchDetails();
  });
  on("video:pinchange", () => renderWatchDetails());
  on("video:closed", () => updateMiniVideoPlayer());
  on("video:channelschange", () => {
    renderSidebarChannels();
    if (videoState.zone === "video" && videoState.view === "video-home") renderVideoHomeCategories();
    if (videoState.zone === "video" && videoState.view === "video-subs") {
      renderSubsChannelStrip(document.getElementById("videoSubsFilterInput")?.value || "");
    }
  });
  on("video:notifchange", () => {
    renderNotifBadge();
    const menu = document.getElementById("videoNotifMenu");
    if (menu && !menu.hidden) renderNotifMenu();
  });
  on("video:offlinechange", () => {
    if (videoState.zone === "video" && videoState.view === "video-watch") renderWatchDetails();
    if (videoState.zone === "video" && videoState.view === "video-library") renderVideoLibrary();
  });
  on("video:seekfeedback", ({ delta }) => {
    const badge = document.getElementById("vwSeekBadge");
    if (!badge) return;
    badge.textContent = delta > 0 ? `+${delta} s` : `${delta} s`;
    badge.classList.add("is-visible");
    clearTimeout(badge._t);
    badge._t = setTimeout(() => badge.classList.remove("is-visible"), 650);
  });
  on("video:error", ({ message }) => {
    const msg = message || "No se pudo reproducir el video. Comprueba tu conexión o prueba otra calidad.";
    const st = playerEl("vwPlayerStage");
    st?.classList.remove("is-loading", "is-buffering");
    st?.classList.add("is-error");
    const errBox = playerEl("vwErrorOverlay");
    const errMsg = playerEl("vwErrorMsg");
    if (errMsg) errMsg.textContent = msg;
    if (errBox) errBox.hidden = false;
    toast(msg, "error");
  });
  on("video:historychange", () => {
    if (videoState.zone === "video" && videoState.view === "video-home") renderContinueWatching();
  });
  on("video:backupimported", () => {
    videoState.homeItems = [];
    renderSidebarChannels();
    renderVideoHomeCategories();
    renderContinueWatching();
    if (videoState.zone === "video" && videoState.view === "video-home") {
      loadVideoHome("all", 1);
    } else if (videoState.zone === "video" && videoState.view === "video-subs") {
      loadSubscriptionsFeed({ channelFilter: subsChannelFilter });
    }
  });
}
