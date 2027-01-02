// Sonora — vistas: Principal (estilo YouTube Music), Buscar, Biblioteca, Favoritos y Mis listas.

import {
  HOME_MOODS,
  SEARCH_SUGGESTIONS,
  VIEWS,
  VIEW_TITLES,
} from "./config.js";
import { debounce, escapeHtml, fmtCount, fmtTime, timeAgo } from "./utils.js";
import { icon } from "./icons.js";
import {
  state,
  addRecentSearch,
  addToPlaylist,
  clearHistory,
  createPlaylist,
  deletePlaylist,
  extractArtistsFromTrack,
  favoriteTracks,
  getPlaylist,
  getTrackPlays,
  hasStrongTaste,
  isAppOffline,
  isNonMusicNoiseTitle,
  isOfflineSaved,
  movePlaylistTrack,
  normalizeArtistKey,
  offlineTracks,
  readViewCache,
  recordImpressions,
  recordSearchIntent,
  removeFromPlaylist,
  removeRecentSearch,
  renamePlaylist,
  toggleFavorite,
  writeViewCache,
} from "./store.js";
import {
  cancelOfflineDownload,
  clearAllOffline,
  downloadTracksBatch,
  formatBytes,
  formatSpeed,
  getActiveDownloads,
  importLocalAudioFiles,
  totalOfflineBytes,
} from "./offline.js";
import {
  apiErrorMessage,
  fetchArtistProfile,
  fetchCollection,
  fetchYouTubeDiscover,
  searchYouTubeRich,
  suggestSearch,
} from "./api.js";
import { receiveP2PBackup, startP2PBackupShare } from "./transfer.js";
import {
  SOURCE_LABEL,
  artBox,
  emptyState,
  errorState,
  likeButton,
  notice,
  offlineButton,
  playStateIcons,
  skeletonRows,
  sonoraConfirm,
  sonoraPrompt,
  toast,
  trackCard,
  trackList,
  trackRow,
  resolveArtworkUrl,
} from "./ui.js";
import { emit, on } from "./bus.js";
import { playList, playShuffled, playTrackAsMix } from "./audio.js";
import {
  buildDiverseListenAgain,
  buildForYou,
  buildMoodMix,
  buildPersonalizedClusters,
  buildPersonalizedMixShelf,
  buildSessionVibeShelf,
  hasTasteData,
  rankDiscoverShelf,
} from "./recommender.js";

const dom = {};

/* --------------------------- Principal (estilo YouTube Music) --------------------------- */

let discoverAbort = null;
let discoverDeferTimer = null;
let moodAbort = null;
let renderedClusters = [];

function renderHomeMoods() {
  if (!dom.homeMoods) return;
  const active = state.home.mood || "";
  dom.homeMoods.innerHTML = HOME_MOODS.map(
    (m) =>
      `<button class="mood-chip" type="button" data-home-mood="${escapeHtml(m.id)}" aria-pressed="${active === m.id}">${escapeHtml(m.label)}</button>`
  ).join("");
}

function ytmPickRow(track, { dismissible = false } = {}) {
  const uid = escapeHtml(track.uid);
  const title = escapeHtml(track.title);
  const cleanArtist = extractArtistsFromTrack(track).primaryName || track.artist;
  const metaParts = [cleanArtist];
  if (track.playCount > 0) metaParts.push(`${fmtCount(track.playCount)} vistas`);
  else if (track.duration > 0) metaParts.push(fmtTime(track.duration));
  const exploreBadge = track._exploration ? `<span class="pick-tag">Nuevo para ti</span>` : "";
  const dismissBtn = dismissible
    ? `<button class="icon-btn ytm-pick-dismiss" type="button" data-action="dismiss-rec" data-uid="${uid}" aria-label="No me interesa ${title}" title="No me interesa">${icon("close")}</button>`
    : "";
  const artUrl = resolveArtworkUrl(track.artwork, track.uid);
  return `
  <div class="ytm-pick-row" data-row-uid="${uid}">
    <button class="row-art ytm-pick-art art-box${artUrl ? "" : " no-art"}" type="button" data-action="play" data-uid="${uid}" aria-label="Reproducir ${title}" aria-pressed="false">
      ${artUrl ? `<img src="${escapeHtml(artUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" data-offline-art-uid="${uid}">` : ""}
      <span class="row-art-overlay">${playStateIcons()}</span>
    </button>
    <button class="ytm-pick-text" type="button" data-action="play" data-uid="${uid}">
      <span class="ytm-pick-title" title="${title}">${title}</span>
      <span class="ytm-pick-sub">${escapeHtml(metaParts.join(" · "))}${exploreBadge}</span>
    </button>
    <div class="ytm-pick-actions">
      ${dismissBtn}
      ${likeButton(track)}
      <button class="icon-btn" type="button" data-action="track-menu" data-uid="${uid}" aria-label="Más opciones para ${title}" title="Más opciones">${icon("more")}</button>
    </div>
  </div>`;
}

function mixClusterCard(cluster) {
  const arts = (cluster.artworks || []).slice(0, 4);
  const isMosaic = arts.length >= 4;
  const artHtml = isMosaic
    ? `<div class="mix-card-mosaic">${arts.map((u) => `<img src="${escapeHtml(u)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`).join("")}</div>`
    : `<div class="mix-card-single">${arts[0] ? `<img src="${escapeHtml(arts[0])}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}</div>`;
  return `
  <button class="mix-card" type="button" data-action="play-cluster-mix" data-cluster-id="${escapeHtml(cluster.id)}">
    <div class="mix-card-art">
      ${artHtml}
      <span class="mix-card-play" aria-hidden="true">${icon("play")}</span>
      <span class="mix-card-count">${cluster.tracks.length} temas</span>
    </div>
    <div class="mix-card-meta">
      <span class="mix-card-eyebrow">${escapeHtml(cluster.eyebrow)}</span>
      <strong class="mix-card-title">${escapeHtml(cluster.title)}</strong>
      <span class="mix-card-sub">${escapeHtml(cluster.subtitle)}</span>
    </div>
  </button>`;
}

function shelfSkeleton(count = 8) {
  return Array.from({ length: count }, () => `
    <div class="ytm-pick-row ytm-pick-row--skeleton" aria-hidden="true">
      <div class="skeleton ytm-pick-art"></div>
      <div class="skeleton-row-text">
        <div class="skeleton skeleton-line skeleton-line--title"></div>
        <div class="skeleton skeleton-line skeleton-line--sub"></div>
      </div>
    </div>`).join("");
}

function getQuickPicksList() {
  const dismissed = state.taste.dismissed || {};
  const filter = (list) => (list || []).filter((t) => t && !dismissed[t.uid] && !isNonMusicNoiseTitle(t.title, t.artist));
  if (state.home.mood) return filter(state.home.moodTracks);
  const personal = filter(state.forYou.tracks);
  if (personal.length >= 4) return personal;
  const seen = new Set(personal.map((t) => t.uid));
  const trends = rankDiscoverShelf(filter(state.discover.tracks), { excludeUids: seen, limit: 16 });
  return [...personal, ...trends].slice(0, 16);
}

function getListenAgainList() {
  return buildDiverseListenAgain({ limit: 16, maxPerArtist: 2 });
}

function getMixesList(quickPicks) {
  const dismissed = state.taste.dismissed || {};
  const quickUids = new Set((quickPicks || []).map((t) => t.uid));

  // Si hay perfil de gustos real, construir Mixes personalizados desde el Algoritmo v2 (sin tendencias ajenas)
  if (hasStrongTaste()) {
    const personal = buildPersonalizedMixShelf({ excludeUids: quickUids, limit: 12 });
    if (personal.length >= 4) {
      state.home.mixShelfTracks = personal;
      return personal;
    }
  }

  const trends = (state.discover.tracks || []).filter((t) => t && !dismissed[t.uid] && !isNonMusicNoiseTitle(t.title, t.artist));
  const ranked = rankDiscoverShelf(trends, { excludeUids: quickUids, limit: 12 });
  const out = ranked.length >= 4 ? ranked : rankDiscoverShelf(trends, { limit: 12 });
  state.home.mixShelfTracks = out;
  return out;
}

function renderHomeQuickGrid() {
  const section = document.getElementById("homeQuickGridSection");
  const grid = document.getElementById("homeQuickGrid");
  if (!section || !grid) return;
  if (state.home.mood) {
    section.hidden = true;
    grid.innerHTML = "";
    return;
  }

  const cards = [];
  const favs = favoriteTracks();
  if (favs.length) {
    const art = resolveArtworkUrl(favs[0]);
    cards.push({
      title: "Tus favoritos",
      sub: `${favs.length} ${favs.length === 1 ? "canción" : "canciones"}`,
      art,
      fallbackIcon: "heart",
      openAction: "quick-open-favs",
      playAction: "play-favorites",
      extraAttr: "",
    });
  }

  const off = offlineTracks();
  if (off.length) {
    const art = resolveArtworkUrl(off[0]);
    cards.push({
      title: "Descargas",
      sub: `${off.length} sin internet`,
      art,
      fallbackIcon: "download",
      openAction: "quick-open-offline",
      playAction: "play-offline",
      extraAttr: "",
    });
  }

  const playlists = (state.playlists || []).filter((p) => p?.tracks?.length > 0).slice(0, Math.max(0, 6 - cards.length));
  for (const pl of playlists) {
    const art = resolveArtworkUrl(pl.tracks[0]);
    cards.push({
      title: pl.name,
      sub: `${pl.tracks.length} ${pl.tracks.length === 1 ? "canción" : "canciones"}`,
      art,
      fallbackIcon: "list",
      openAction: "open-playlist-from-lib",
      playAction: "play-playlist",
      extraAttr: ` data-playlist-id="${escapeHtml(pl.id)}"`,
    });
  }

  if (cards.length < 2) {
    section.hidden = true;
    grid.innerHTML = "";
    return;
  }

  section.hidden = false;
  grid.innerHTML = cards
    .slice(0, 6)
    .map(
      (c) => `
      <div class="home-quick-card">
        <button class="home-quick-main" type="button" data-action="${c.openAction}"${c.extraAttr}>
          <span class="home-quick-art art-box${c.art ? "" : " no-art"}">
            ${c.art ? `<img src="${escapeHtml(c.art)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : `<span class="home-quick-fallback">${icon(c.fallbackIcon)}</span>`}
          </span>
          <span class="home-quick-text">
            <strong class="home-quick-title">${escapeHtml(c.title)}</strong>
            <span class="home-quick-sub">${escapeHtml(c.sub)}</span>
          </span>
        </button>
        <button class="home-quick-play" type="button" data-action="${c.playAction}"${c.extraAttr} aria-label="Reproducir ${escapeHtml(c.title)}" title="Reproducir">
          ${icon("play")}
        </button>
      </div>`
    )
    .join("");
}

function renderHome() {
  if (!dom.quickPicksGrid) return;
  renderHomeMoods();
  renderHomeQuickGrid();

  const activeMood = HOME_MOODS.find((m) => m.id === state.home.mood) || null;
  const quickPicks = getQuickPicksList();
  const isQuickLoading = activeMood
    ? state.home.moodLoading
    : (state.forYou.loading && !quickPicks.length) || (state.discover.loading && !quickPicks.length);
  const quickError = activeMood ? state.home.moodError : !quickPicks.length ? state.discover.error : null;

  if (dom.quickPicksTitle) {
    dom.quickPicksTitle.textContent = activeMood ? `${activeMood.label} para ti` : "Canciones del momento para ti";
  }
  if (dom.quickPicksEyebrow) {
    dom.quickPicksEyebrow.textContent = activeMood
      ? "Ambiente seleccionado"
      : state.forYou.basedOn || "Para tu momento";
  }

  if (isQuickLoading) {
    dom.quickPicksGrid.innerHTML = shelfSkeleton(8);
  } else if (quickError) {
    dom.quickPicksGrid.innerHTML = errorState(quickError, { retryAction: "retry-discover" });
  } else if (!quickPicks.length) {
    dom.quickPicksGrid.innerHTML = emptyState({
      iconName: "music",
      title: "Sin canciones por ahora",
      text: "Pulsa reintentar o busca cualquier canción para empezar a entrenar tu inicio.",
      actionHtml: `<button class="btn btn-ghost btn-sm" type="button" data-action="retry-discover">${icon("radio")} Reintentar</button>`,
      extraClass: "empty-state--compact",
    });
  } else {
    dom.quickPicksGrid.innerHTML = quickPicks.map((t) => ytmPickRow(t, { dismissible: !activeMood })).join("");
  }

  if (dom.playQuickPicksBtn) {
    dom.playQuickPicksBtn.disabled = isQuickLoading || !quickPicks.length;
  }
  if (dom.refreshForYouBtn) {
    dom.refreshForYouBtn.hidden = Boolean(activeMood) || !hasTasteData();
    dom.refreshForYouBtn.disabled = state.forYou.loading;
  }

  // Estantería viva: «Tu vibra de ahora» / «Porque escuchaste [Artista]»
  if (dom.sessionVibeSection && dom.sessionVibeGrid) {
    const quickUids = new Set(quickPicks.map((t) => t.uid));
    const vibe = !activeMood && hasStrongTaste() ? buildSessionVibeShelf({ excludeUids: quickUids, limit: 12 }) : null;
    if (vibe && vibe.tracks.length >= 3) {
      state.home.sessionVibeTracks = vibe.tracks;
      dom.sessionVibeSection.hidden = false;
      if (dom.sessionVibeEyebrow) dom.sessionVibeEyebrow.textContent = vibe.eyebrow;
      if (dom.sessionVibeTitle) dom.sessionVibeTitle.textContent = vibe.title;
      dom.sessionVibeGrid.innerHTML = vibe.tracks.map((t) => ytmPickRow(t, { dismissible: true })).join("");
    } else {
      state.home.sessionVibeTracks = [];
      dom.sessionVibeSection.hidden = true;
      dom.sessionVibeGrid.innerHTML = "";
    }
  }

  // Volver a escuchar (diversificado: máx 2 canciones por artista)
  if (dom.listenAgainSection && dom.listenAgainGrid) {
    const listenAgain = getListenAgainList();
    if (listenAgain.length >= 2) {
      dom.listenAgainSection.hidden = false;
      dom.listenAgainGrid.innerHTML = listenAgain.map((t) => trackCard(t)).join("");
    } else {
      dom.listenAgainSection.hidden = true;
      dom.listenAgainGrid.innerHTML = "";
    }
  }

  // Mixes personalizados (tarjetas por clúster de co-escucha + filas personalizadas)
  if (dom.clusterMixesGrid) {
    renderedClusters = hasStrongTaste() ? buildPersonalizedClusters({ maxClusters: 4 }) : [];
    if (renderedClusters.length) {
      dom.clusterMixesGrid.hidden = false;
      dom.clusterMixesGrid.innerHTML = renderedClusters.map(mixClusterCard).join("");
    } else {
      dom.clusterMixesGrid.hidden = true;
      dom.clusterMixesGrid.innerHTML = "";
    }
  }

  if (dom.mixesGrid) {
    const mixes = getMixesList(quickPicks);
    const isPersonalizedMixes = hasStrongTaste();
    if (dom.mixesEyebrow) {
      dom.mixesEyebrow.textContent = isPersonalizedMixes ? "Mixes personalizados" : "Explorar";
    }
    if (dom.mixesTitle) {
      dom.mixesTitle.textContent = isPersonalizedMixes ? "Hechos para ti" : "Mixes de canciones";
    }
    if (state.discover.loading && !mixes.length && !isPersonalizedMixes) {
      dom.mixesGrid.innerHTML = shelfSkeleton(8);
    } else if (state.discover.error && !mixes.length && !isPersonalizedMixes) {
      dom.mixesGrid.innerHTML = errorState(state.discover.error, { retryAction: "retry-discover" });
    } else if (!mixes.length) {
      dom.mixesGrid.innerHTML = "";
    } else {
      dom.mixesGrid.innerHTML = mixes.map((t) => ytmPickRow(t, { dismissible: isPersonalizedMixes })).join("");
    }
    if (dom.playMixesBtn) {
      dom.playMixesBtn.disabled = !mixes.length;
    }
  }

  // Tendencias en tu región (separadas limpiamente al final cuando ya tienes perfil, ordenadas según tu gusto)
  if (dom.regionalTrendsSection && dom.regionalTrendsGrid) {
    const dismissed = state.taste.dismissed || {};
    const rawTrends = (state.discover.tracks || []).filter((t) => t && !dismissed[t.uid]);
    const trends = rankDiscoverShelf(rawTrends, { limit: 12 });
    if (hasStrongTaste() && trends.length >= 4) {
      dom.regionalTrendsSection.hidden = false;
      dom.regionalTrendsGrid.innerHTML = trends.map((t) => ytmPickRow(t)).join("");
    } else {
      dom.regionalTrendsSection.hidden = true;
      dom.regionalTrendsGrid.innerHTML = "";
    }
  }

  emit("views:rendered", { view: "discover" });
}

function renderDiscover() {
  renderHome();
}

function renderForYou() {
  renderHome();
}

async function loadHomeMood(moodId) {
  moodAbort?.abort();
  if (!moodId) {
    state.home = { mood: "", moodTracks: [], moodLoading: false, moodError: null };
    renderHome();
    return;
  }
  const mood = HOME_MOODS.find((m) => m.id === moodId);
  if (!mood) return;

  const controller = new AbortController();
  moodAbort = controller;
  state.home = { mood: mood.id, moodTracks: [], moodLoading: true, moodError: null };
  renderHome();

  try {
    const tracks = await buildMoodMix(mood, { limit: 16, signal: controller.signal });
    if (controller.signal.aborted) return;
    state.home = { mood: mood.id, moodTracks: tracks, moodLoading: false, moodError: null };
    renderHome();
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    state.home = {
      mood: mood.id,
      moodTracks: [],
      moodLoading: false,
      moodError: apiErrorMessage(error, `el ambiente ${mood.label}`),
    };
    renderHome();
  } finally {
    if (moodAbort === controller) moodAbort = null;
  }
}

async function loadDiscover({ immediate = false } = {}) {
  discoverAbort?.abort();
  clearTimeout(discoverDeferTimer);
  const controller = new AbortController();
  discoverAbort = controller;
  const d = state.discover;
  const region = state.settings.discoverRegion || "latam_intl";
  const isDefaultFeed = !d.genre && d.time === "week";

  // Stale-while-revalidate: muestra la última portada en < 50 ms si existe en caché local para esta región.
  let showedCached = false;
  if (isDefaultFeed && !d.tracks.length) {
    const cached = readViewCache("discover", 6 * 3600 * 1000);
    if (cached?.tracks?.length && cached.region === region) {
      d.tracks = cached.tracks;
      d.loading = false;
      d.error = null;
      showedCached = true;
      renderDiscover();
      // Si la caché tiene menos de 15 minutos, no golpeamos al backend innecesariamente.
      if (Date.now() - cached.savedAt < 15 * 60 * 1000) {
        if (discoverAbort === controller) discoverAbort = null;
        return;
      }
    }
  }

  // Si el usuario ya tiene perfil fuerte, diferimos 1.2 s las tendencias regionales para dar prioridad total a «Para ti».
  if (!immediate && isDefaultFeed && hasStrongTaste() && !showedCached) {
    discoverDeferTimer = setTimeout(() => {
      if (discoverAbort === controller && !controller.signal.aborted) {
        loadDiscover({ immediate: true });
      }
    }, 1200);
    return;
  }

  if (!showedCached) {
    d.loading = true;
    d.error = null;
    renderDiscover();
  }
  try {
    const tracks = await fetchYouTubeDiscover({ genre: d.genre, time: d.time, region, limit: 26, signal: controller.signal });
    if (controller.signal.aborted) return;
    d.tracks = tracks;
    d.loading = false;
    d.error = null;
    if (isDefaultFeed && tracks.length) writeViewCache("discover", { tracks, region });
    renderDiscover();
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    if (!showedCached) {
      d.tracks = [];
      d.error = apiErrorMessage(error, "las tendencias de YouTube");
    }
    d.loading = false;
    renderDiscover();
  } finally {
    if (discoverAbort === controller) discoverAbort = null;
  }
}

/* ---------------------------------- Para ti ----------------------------------- */

let forYouAbort = null;

async function loadForYou({ force = false } = {}) {
  if (!hasTasteData()) {
    state.forYou = { tracks: [], pool: [], loading: false, error: null, basedOn: "", updatedAt: 0 };
    renderForYou();
    return;
  }
  forYouAbort?.abort();
  const controller = new AbortController();
  forYouAbort = controller;
  const fy = state.forYou;

  // Stale-while-revalidate: muestra «Para ti» al instante al abrir la app.
  let showedCached = false;
  if (!force && !fy.tracks.length) {
    const cached = readViewCache("foryou", 6 * 3600 * 1000);
    if (cached?.tracks?.length) {
      fy.tracks = cached.tracks;
      fy.pool = cached.pool || [];
      fy.basedOn = cached.basedOn || "";
      fy.updatedAt = cached.savedAt;
      fy.loading = false;
      fy.error = null;
      showedCached = true;
      renderForYou();
      renderDiscover();
      if (Date.now() - cached.savedAt < 15 * 60 * 1000) {
        if (forYouAbort === controller) forYouAbort = null;
        return;
      }
    }
  }

  const hadTracks = fy.tracks.length > 0;
  if (force || (!hadTracks && !showedCached)) {
    fy.loading = true;
    fy.error = null;
    renderForYou();
  }
  try {
    const result = await buildForYou({ limit: 12, force, signal: controller.signal });
    if (controller.signal.aborted) return;
    fy.tracks = result.tracks;
    fy.pool = result.pool || [];
    fy.basedOn = result.basedOn;
    fy.updatedAt = result.cached ? fy.updatedAt : Date.now();
    fy.loading = false;
    fy.error = null;
    if (result.tracks.length) {
      recordImpressions(result.tracks);
      writeViewCache("foryou", { tracks: fy.tracks, pool: fy.pool, basedOn: fy.basedOn });
    }
    renderForYou();
    renderDiscover();
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    fy.loading = false;
    fy.error = apiErrorMessage(error, "las recomendaciones");
    renderForYou();
  } finally {
    if (forYouAbort === controller) forYouAbort = null;
  }
}

/* ----------------------------------- Buscar ----------------------------------- */

let searchAbort = null;
let suggestAbort = null;
let collectionAbort = null;
let searchDebounce = null;
let suggestDebounce = null;
let suggestPending = false;
let suggestState = { open: false, items: [], activeIndex: -1, query: "" };

export function getVisibleSearchResults() {
  const s = state.search;
  if (s.openCollection && Array.isArray(s.openCollection.tracks)) {
    return s.openCollection.tracks;
  }
  if (!s.ran || s.loading) return [];
  const combined = [];
  const seen = new Set();
  for (const t of s.localMatches || []) {
    if (t?.uid && !seen.has(t.uid)) {
      seen.add(t.uid);
      combined.push(t);
    }
  }
  if (s.topResult && s.topResult._type === "track" && s.topResult.uid && !seen.has(s.topResult.uid)) {
    seen.add(s.topResult.uid);
    combined.push(s.topResult);
  }
  for (const t of s.youtube || []) {
    if (t?.uid && !seen.has(t.uid)) {
      seen.add(t.uid);
      combined.push(t);
    }
  }
  return combined;
}

function findLocalLibraryMatches(query, limit = 4) {
  const needle = normalizeSearchText(query);
  if (needle.length < 2) return [];
  const tokens = needle.split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];

  const pool = new Map();
  for (const t of offlineTracks()) if (t?.uid) pool.set(t.uid, { track: t, bonus: 3 });
  for (const t of favoriteTracks()) {
    if (!t?.uid) continue;
    const prev = pool.get(t.uid);
    pool.set(t.uid, { track: t, bonus: (prev?.bonus || 0) + 4 });
  }
  for (const h of state.history || []) {
    const t = h?.track;
    if (t?.uid && !pool.has(t.uid)) pool.set(t.uid, { track: t, bonus: 1 });
  }

  const scored = [];
  for (const { track, bonus } of pool.values()) {
    const titleNorm = normalizeSearchText(track.title);
    const artistNorm = normalizeSearchText(track.artist);
    const albumNorm = normalizeSearchText(track.album);
    const hay = `${titleNorm} ${artistNorm} ${albumNorm}`;
    if (!tokens.every((tok) => hay.includes(tok))) continue;
    let score = bonus;
    if (titleNorm.startsWith(needle)) score += 10;
    else if (titleNorm.includes(needle)) score += 6;
    if (artistNorm.startsWith(needle)) score += 7;
    else if (artistNorm.includes(needle)) score += 4;
    scored.push({ track, score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((x) => x.track);
}

function personalizeSearchResults(tracks, query) {
  if (!Array.isArray(tracks) || tracks.length <= 2) return tracks || [];
  const needle = normalizeSearchText(query);
  const tasteArtists = state.taste?.artists || {};
  const tasteTracks = state.taste?.tracks || {};

  // Mantenemos el primer resultado si coincide bien con la consulta para no alterar búsquedas exactas.
  const scored = tracks.map((track, idx) => {
    let boost = 0;
    if (state.favorites.has(track.uid)) boost += 3.2;
    if (state.offline.has(track.uid)) boost += 1.6;
    const aKey = normalizeArtistKey(track.artist);
    const aEntry = aKey ? tasteArtists[aKey] : null;
    if (aEntry && Number(aEntry.score) > 0) {
      boost += Math.min(3.5, Math.log1p(Number(aEntry.score)) * 1.1);
    }
    const tEntry = tasteTracks[track.uid];
    if (tEntry && Number(tEntry.score) > 0) {
      boost += Math.min(2.5, Math.log1p(Number(tEntry.score)) * 0.9);
    }
    if (track.kind === "song") boost += 0.4;
    const titleNorm = normalizeSearchText(track.title);
    if (idx === 0 && needle && titleNorm.includes(needle)) boost += 12;
    // Posición base de YouTube pesa mucho para preservar relevancia
    const rankScore = (tracks.length - idx) * 1.15 + boost;
    return { track, rankScore, idx };
  });

  scored.sort((a, b) => b.rankScore - a.rankScore || a.idx - b.idx);
  return scored.map((x) => x.track);
}

function highlightMatch(text, query) {
  const str = String(text || "");
  const q = String(query || "").trim();
  if (!q) return escapeHtml(str);
  const strip = (s) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const qNorm = strip(q);
  if (!qNorm) return escapeHtml(str);
  const chars = Array.from(str);
  let normStr = "";
  const map = [];
  for (let i = 0; i < chars.length; i++) {
    const piece = strip(chars[i]);
    for (let j = 0; j < piece.length; j++) {
      normStr += piece[j];
      map.push(i);
    }
  }
  const idx = normStr.indexOf(qNorm);
  if (idx < 0) return escapeHtml(str);
  const startChar = map[idx];
  const endChar = map[idx + qNorm.length - 1] + 1;
  const before = escapeHtml(chars.slice(0, startChar).join(""));
  const match = escapeHtml(chars.slice(startChar, endChar).join(""));
  const after = escapeHtml(chars.slice(endChar).join(""));
  return `${before}<strong class="suggest-hl">${match}</strong>${after}`;
}

function closeSuggestDropdown() {
  suggestState.open = false;
  suggestState.activeIndex = -1;
  if (dom.searchSuggestDropdown) {
    dom.searchSuggestDropdown.hidden = true;
    dom.searchSuggestDropdown.innerHTML = "";
  }
  dom.searchInput?.setAttribute("aria-expanded", "false");
}

function renderSuggestDropdown() {
  const box = dom.searchSuggestDropdown;
  if (!box) return;
  if (!suggestState.open || !suggestState.items.length) {
    closeSuggestDropdown();
    return;
  }
  const q = suggestState.query;
  let localHeaderShown = false;
  const html = suggestState.items
    .map((item, idx) => {
      const active = idx === suggestState.activeIndex ? " is-active" : "";
      if (item.type === "local") {
        const t = item.track;
        const header = !localHeaderShown
          ? `<div class="suggest-section-label" aria-hidden="true">En tu biblioteca</div>`
          : "";
        localHeaderShown = true;
        return `${header}
        <div class="suggest-row suggest-row--local${active}" role="option" aria-selected="${idx === suggestState.activeIndex}" data-suggest-idx="${idx}">
          <button class="suggest-main" type="button" data-suggest-play-uid="${escapeHtml(t.uid)}">
            <span class="suggest-thumb${t.artwork ? "" : " no-art"}">
              ${t.artwork ? `<img src="${escapeHtml(t.artwork)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : icon("music")}
            </span>
            <span class="suggest-local-text">
              <span class="suggest-text">${highlightMatch(t.title, q)}</span>
              <span class="suggest-sub">${escapeHtml(t.artist)} · En tu biblioteca</span>
            </span>
          </button>
        </div>`;
      }
      const ic = item.type === "recent" ? icon("history") : icon("search");
      const removeBtn =
        item.type === "recent"
          ? `<button class="suggest-action suggest-remove" type="button" data-suggest-remove-recent="${escapeHtml(item.text)}" aria-label="Quitar ${escapeHtml(item.text)} de recientes" title="Quitar de recientes">${icon("close")}</button>`
          : "";
      return `
      <div class="suggest-row${active}" role="option" aria-selected="${idx === suggestState.activeIndex}" data-suggest-idx="${idx}">
        <button class="suggest-main" type="button" data-suggestion="${escapeHtml(item.text)}">
          <span class="suggest-ic" aria-hidden="true">${ic}</span>
          <span class="suggest-text">${highlightMatch(item.text, q)}</span>
        </button>
        <div class="suggest-actions">
          ${removeBtn}
          <button class="suggest-action suggest-fill" type="button" data-suggest-fill="${escapeHtml(item.text)}" aria-label="Completar ${escapeHtml(item.text)}" title="Completar">${icon("arrowUpLeft")}</button>
        </div>
      </div>`;
    })
    .join("");
  box.innerHTML = html;
  box.hidden = false;
  dom.searchInput?.setAttribute("aria-expanded", "true");
}

async function loadSuggestions(rawQuery) {
  const q = String(rawQuery || "").trim();
  suggestAbort?.abort();
  suggestPending = false;
  if (!q || document.activeElement !== dom.searchInput) {
    closeSuggestDropdown();
    return;
  }

  const offline = isAppOffline();
  const qNorm = normalizeSearchText(q);
  const buildCombined = (ytList) => {
    const items = [];
    const seen = new Set();
    for (const term of state.recentSearches || []) {
      if (normalizeSearchText(term).includes(qNorm) && !seen.has(term.toLowerCase())) {
        seen.add(term.toLowerCase());
        items.push({ type: "recent", text: term });
        if (items.length >= 2) break;
      }
    }
    for (const term of ytList || []) {
      if (!seen.has(term.toLowerCase())) {
        seen.add(term.toLowerCase());
        items.push({ type: "yt", text: term });
        if (items.length >= 6) break;
      }
    }
    const localLimit = offline ? 6 : 2;
    const localTracks = findLocalLibraryMatches(q, localLimit);
    for (const track of localTracks) {
      items.push({ type: "local", track, text: `${track.title} ${track.artist}` });
    }
    return items;
  };

  // Muestra coincidencias locales y recientes de inmediato sin esperar red
  const immediate = buildCombined([]);
  suggestState = { open: immediate.length > 0, items: immediate, activeIndex: -1, query: q };
  if (immediate.length) renderSuggestDropdown();

  if (offline) return;

  const controller = new AbortController();
  suggestAbort = controller;
  suggestPending = true;
  try {
    const ytSuggestions = await suggestSearch(q, { signal: controller.signal });
    if (controller.signal.aborted || document.activeElement !== dom.searchInput) return;
    const merged = buildCombined(ytSuggestions);
    suggestState = { open: merged.length > 0, items: merged, activeIndex: -1, query: q };
    renderSuggestDropdown();
  } catch {
    // Silencioso: si falla suggest, mantenemos locales/recientes o cerramos
  } finally {
    if (suggestAbort === controller) suggestPending = false;
  }
}

function searchIntroHtml() {
  const recent = state.recentSearches || [];
  const recentHtml = recent.length
    ? `<div class="recent-searches">
        <p class="intro-label">Búsquedas recientes</p>
        <ul class="recent-search-list" role="list">
          ${recent
            .map(
              (term) => `
            <li class="recent-search-row">
              <button class="recent-search-btn" type="button" data-suggestion="${escapeHtml(term)}">
                <span class="recent-search-ic">${icon("history")}</span>
                <span class="recent-search-text">${escapeHtml(term)}</span>
              </button>
              <button class="icon-btn recent-search-remove" type="button" data-remove-recent="${escapeHtml(term)}" aria-label="Quitar ${escapeHtml(term)}">${icon("close")}</button>
            </li>`
            )
            .join("")}
        </ul>
      </div>`
    : "";

  const suggestions = SEARCH_SUGGESTIONS.map(
    (term) => `<button class="chip chip--suggestion" type="button" data-suggestion="${escapeHtml(term)}">${icon("search")} ${escapeHtml(term)}</button>`
  ).join("");

  return `
  <div class="search-intro">
    ${recentHtml}
    <p class="intro-label">Explorar</p>
    <div class="chip-row">${suggestions}</div>
  </div>`;
}

function topResultCard(item) {
  if (!item) return "";
  if (item._type === "collection") {
    const cid = escapeHtml(item.id);
    const title = escapeHtml(item.title);
    const kindLabel = item.kind === "album" ? "Álbum" : "Playlist";
    const sub = escapeHtml(item.subtitle || [kindLabel, item.artist, item.year].filter(Boolean).join(" · "));
    return `
    <div class="ytm-search-block">
      <h2 class="ytm-search-heading">Resultado principal</h2>
      <article class="ytm-top-result ytm-top-result--collection">
        <div class="ytm-top-result-main">
          <button class="ytm-top-art art-box${item.artwork ? "" : " no-art"}" type="button" data-open-collection="${cid}" aria-label="Abrir ${title}">
            ${item.artwork ? `<img src="${escapeHtml(item.artwork)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
          </button>
          <div class="ytm-top-text">
            <span class="ytm-kind-pill">${kindLabel}</span>
            <h3 class="ytm-top-title" title="${title}">${title}</h3>
            <p class="ytm-top-sub">${sub}</p>
          </div>
        </div>
        <div class="ytm-top-actions">
          <button class="btn btn-primary btn-sm ytm-top-play-btn" type="button" data-open-collection="${cid}">
            ${icon("play")} <span>Ver ${item.kind === "album" ? "álbum" : "playlist"}</span>
          </button>
        </div>
      </article>
    </div>`;
  }

  const track = item;
  const uid = escapeHtml(track.uid);
  const title = escapeHtml(track.title);
  const artist = escapeHtml(track.artist);
  const metaParts = [];
  if (track.kind === "song") metaParts.push("Canción");
  else if (track.kind === "video") metaParts.push("Video");
  metaParts.push(artist);
  if (track.duration > 0) metaParts.push(fmtTime(track.duration));
  if (track.playCount > 0) metaParts.push(`${fmtCount(track.playCount)} repr.`);
  return `
  <div class="ytm-search-block">
    <h2 class="ytm-search-heading">Resultado principal</h2>
    <article class="ytm-top-result" data-row-uid="${uid}">
      <div class="ytm-top-result-main">
        <button class="ytm-top-art art-box${track.artwork ? "" : " no-art"}" type="button" data-action="play" data-uid="${uid}" aria-label="Reproducir ${title}" aria-pressed="false">
          ${track.artwork ? `<img src="${escapeHtml(track.artwork)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
          <span class="row-art-overlay">${playStateIcons()}</span>
        </button>
        <div class="ytm-top-text">
          <h3 class="ytm-top-title" title="${title}">${title}</h3>
          <p class="ytm-top-sub">${escapeHtml(metaParts.join(" · "))}</p>
        </div>
      </div>
      <div class="ytm-top-actions">
        <button class="btn btn-primary btn-sm ytm-top-play-btn" type="button" data-action="play" data-uid="${uid}">
          <span class="ic-play">${icon("play")} <span>Reproducir</span></span><span class="ic-pause">${icon("pause")} <span>Pausar</span></span>
        </button>
        ${likeButton(track)}
        <button class="icon-btn" type="button" data-action="add-to-playlist" data-uid="${uid}" aria-label="Añadir a una lista" title="Añadir a una lista">${icon("playlistAdd")}</button>
        ${offlineButton(track)}
        <button class="icon-btn" type="button" data-action="track-menu" data-uid="${uid}" aria-label="Más opciones para ${title}" title="Más opciones">${icon("more")}</button>
      </div>
    </article>
  </div>`;
}

function collectionCardsHtml(collections, { grid = false, heading = "Álbumes y playlists" } = {}) {
  if (!Array.isArray(collections) || !collections.length) return "";
  const cards = collections
    .map((c) => {
      const cid = escapeHtml(c.id);
      const title = escapeHtml(c.title);
      const kindLabel = c.kind === "album" ? "Álbum" : "Playlist";
      const sub = escapeHtml(c.subtitle || [kindLabel, c.artist, c.year].filter(Boolean).join(" · "));
      return `
      <button class="collection-card" type="button" data-open-collection="${cid}">
        <span class="collection-art art-box${c.artwork ? "" : " no-art"}">
          ${c.artwork ? `<img src="${escapeHtml(c.artwork)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
          <span class="collection-kind-badge">${kindLabel}</span>
        </span>
        <span class="collection-title" title="${title}">${title}</span>
        <span class="collection-sub" title="${sub}">${sub}</span>
      </button>`;
    })
    .join("");
  return `
  <div class="ytm-search-block">
    <h2 class="ytm-search-heading">${escapeHtml(heading)}</h2>
    <div class="${grid ? "collection-grid" : "collection-carousel"}">${cards}</div>
  </div>`;
}

function renderOpenCollectionHtml() {
  const s = state.search;
  if (s.collectionLoading) {
    return `
    <div class="collection-detail">
      <button class="btn btn-ghost btn-sm collection-back-btn" type="button" data-action="close-collection">← Volver a resultados</button>
      <p class="searching-label" style="margin:12px 0"><span class="spinner spinner--sm" aria-hidden="true"></span> Cargando colección…</p>
      ${skeletonRows(6)}
    </div>`;
  }
  if (s.collectionError) {
    return `
    <div class="collection-detail">
      <button class="btn btn-ghost btn-sm collection-back-btn" type="button" data-action="close-collection">← Volver a resultados</button>
      ${errorState(s.collectionError)}
    </div>`;
  }
  const col = s.openCollection;
  if (!col) return "";
  const kindLabel = col.kind === "album" ? "Álbum" : "Playlist";
  const backLabel = s.openArtist?.name
    ? `← Volver a ${escapeHtml(s.openArtist.name)}`
    : s.collectionReturnView
      ? "← Volver"
      : "← Volver a resultados";
  const artistLink = col.artist
    ? `<button class="link-btn artist-inline-link" type="button" data-action="open-artist" data-artist="${escapeHtml(col.artist)}">${escapeHtml(col.artist)}</button>`
    : "";
  const metaTail = [col.year, col.tracks?.length ? `${col.tracks.length} canciones` : ""].filter(Boolean).join(" · ");
  const tracks = col.tracks || [];
  const pendingCount = tracks.filter((t) => t?.uid && !isOfflineSaved(t.uid)).length;
  const dlLabel = !tracks.length
    ? "Descargar"
    : pendingCount === 0
      ? "Descargado"
      : col.kind === "album"
        ? "Descargar álbum"
        : "Descargar lista";
  return `
  <div class="collection-detail" data-context="collection">
    <button class="btn btn-ghost btn-sm collection-back-btn" type="button" data-action="close-collection">${backLabel}</button>
    <header class="collection-hero">
      <div class="collection-hero-art art-box${col.artwork ? "" : " no-art"}">
        ${col.artwork ? `<img src="${escapeHtml(col.artwork)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
      </div>
      <div class="collection-hero-info">
        <span class="ytm-kind-pill">${kindLabel}</span>
        <h2 class="collection-hero-title">${escapeHtml(col.title)}</h2>
        <p class="collection-hero-sub">${kindLabel}${artistLink ? ` · ${artistLink}` : ""}${metaTail ? ` · ${escapeHtml(metaTail)}` : ""}</p>
        <div class="collection-hero-actions">
          <button class="btn btn-primary btn-sm" type="button" data-action="play-collection" ${tracks.length ? "" : "disabled"}>
            ${icon("play")} Reproducir ${col.kind === "album" ? "álbum" : "lista"}
          </button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-collection" ${tracks.length ? "" : "disabled"}>
            ${icon("shuffle")} Aleatorio
          </button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="download-collection" ${pendingCount > 0 ? "" : "disabled"}>
            ${pendingCount === 0 && tracks.length ? icon("check") : icon("download")} ${dlLabel}
          </button>
        </div>
      </div>
    </header>
    ${tracks.length ? trackList(tracks) : emptyState({ iconName: "music", title: "Sin canciones disponibles", text: "Esta colección no devolvió pistas reproducibles." })}
  </div>`;
}

function renderOpenArtistHtml() {
  const s = state.search;
  if (s.artistLoading) {
    return `
    <div class="collection-detail artist-detail">
      <button class="btn btn-ghost btn-sm collection-back-btn" type="button" data-action="close-artist">← Volver</button>
      <p class="searching-label"><span class="spinner spinner--sm" aria-hidden="true"></span> Cargando perfil de ${escapeHtml(s.artistPendingName || "artista")}…</p>
      ${skeletonRows(6)}
    </div>`;
  }
  if (s.artistError) {
    return `
    <div class="collection-detail artist-detail">
      <button class="btn btn-ghost btn-sm collection-back-btn" type="button" data-action="close-artist">← Volver</button>
      ${errorState(s.artistError)}
    </div>`;
  }
  const artist = s.openArtist;
  if (!artist) return "";
  const artUrl = resolveArtworkUrl(artist.artwork, artist.songs?.[0]?.uid || "");
  const statsParts = [];
  if (artist.songs?.length) statsParts.push(`${artist.songs.length} canciones`);
  if (artist.albums?.length) statsParts.push(`${artist.albums.length} ${artist.albums.length === 1 ? "álbum" : "álbumes"}`);
  if (artist.singles?.length) statsParts.push(`${artist.singles.length} sencillos/EP`);
  if (artist.offline) statsParts.push("Sin conexión");

  const songsSection = artist.songs?.length
    ? `<section class="search-section" data-context="artist">
         <h3 class="search-section-title">Canciones populares</h3>
         ${trackList(artist.songs)}
       </section>`
    : "";
  const albumsSection = artist.albums?.length ? collectionCardsHtml(artist.albums, { grid: false, heading: "Álbumes" }) : "";
  const singlesSection = artist.singles?.length ? collectionCardsHtml(artist.singles, { grid: false, heading: "Sencillos y EP" }) : "";
  const bodyHtml =
    songsSection || albumsSection || singlesSection
      ? `${songsSection}${albumsSection}${singlesSection}`
      : emptyState({
          iconName: "music",
          title: "Sin discografía disponible",
          text: "No se encontraron canciones ni álbumes para este artista ahora mismo.",
        });

  return `
  <div class="collection-detail artist-detail" data-context="artist">
    <button class="btn btn-ghost btn-sm collection-back-btn" type="button" data-action="close-artist">← Volver</button>
    <header class="collection-hero artist-hero">
      <div class="collection-hero-art artist-hero-art art-box${artUrl ? "" : " no-art"}">
        ${artUrl ? `<img src="${escapeHtml(artUrl)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
      </div>
      <div class="collection-hero-info">
        <span class="ytm-kind-pill">Artista</span>
        <h2 class="collection-hero-title">${escapeHtml(artist.name)}</h2>
        ${statsParts.length ? `<p class="collection-hero-sub">${escapeHtml(statsParts.join(" · "))}</p>` : ""}
        <div class="collection-hero-actions">
          <button class="btn btn-primary btn-sm" type="button" data-action="play-artist" ${artist.songs?.length ? "" : "disabled"}>
            ${icon("play")} Reproducir todo
          </button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-artist" ${artist.songs?.length ? "" : "disabled"}>
            ${icon("shuffle")} Aleatorio
          </button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="radio-artist" ${artist.songs?.length ? "" : "disabled"}>
            ${icon("radio")} Radio
          </button>
        </div>
      </div>
    </header>
    ${bodyHtml}
  </div>`;
}

function resetSearchResults() {
  const s = state.search;
  s.loading = false;
  s.loadingMore = false;
  s.ran = false;
  s.youtube = [];
  s.collections = [];
  s.topResult = null;
  s.didYouMean = "";
  s.continuation = "";
  s.localMatches = [];
  s.openCollection = null;
  s.collectionLoading = false;
  s.collectionError = null;
  s.openArtist = null;
  s.artistLoading = false;
  s.artistError = null;
  s.youtubeError = null;
  s.searchedQuery = "";
}

function updateSearchFilterChips() {
  if (!dom.searchFilters) return;
  const s = state.search;
  const showFilters =
    s.query.trim().length >= 2 &&
    !s.openCollection &&
    !s.collectionLoading &&
    !s.openArtist &&
    !s.artistLoading &&
    !isAppOffline();
  dom.searchFilters.hidden = !showFilters;
  for (const btn of dom.searchFilters.querySelectorAll("[data-search-filter]")) {
    btn.setAttribute("aria-pressed", String(btn.dataset.searchFilter === s.filter));
  }
}

function renderSearch() {
  if (!dom.searchResults) return;
  const s = state.search;
  const query = s.query.trim();
  if (dom.searchInput && dom.searchInput.value !== s.query) dom.searchInput.value = s.query;
  if (dom.searchClear) dom.searchClear.hidden = !s.query;
  updateSearchFilterChips();

  if (s.openCollection || s.collectionLoading || s.collectionError) {
    dom.searchIntro.hidden = true;
    dom.searchIntro.innerHTML = "";
    dom.searchMeta.innerHTML = "";
    dom.searchNotice.innerHTML = "";
    dom.searchResults.innerHTML = renderOpenCollectionHtml();
    emit("views:rendered", { view: "search" });
    return;
  }

  if (s.openArtist || s.artistLoading || s.artistError) {
    dom.searchIntro.hidden = true;
    dom.searchIntro.innerHTML = "";
    dom.searchMeta.innerHTML = "";
    dom.searchNotice.innerHTML = "";
    dom.searchResults.innerHTML = renderOpenArtistHtml();
    emit("views:rendered", { view: "search" });
    return;
  }

  if (query.length < 2) {
    dom.searchIntro.innerHTML = searchIntroHtml();
    dom.searchIntro.hidden = false;
    dom.searchMeta.textContent = "";
    if (query.length === 1) {
      clearTimeout(renderSearch._shortHintTimer);
      renderSearch._shortHintTimer = setTimeout(() => {
        if (state.search.query.trim().length === 1 && dom.searchMeta) {
          dom.searchMeta.textContent = "Escribe al menos 2 caracteres para buscar.";
        }
      }, 500);
    } else {
      clearTimeout(renderSearch._shortHintTimer);
    }
    dom.searchNotice.innerHTML = "";
    dom.searchResults.innerHTML = "";
    emit("views:rendered", { view: "search" });
    return;
  }
  clearTimeout(renderSearch._shortHintTimer);

  dom.searchIntro.hidden = true;
  dom.searchIntro.innerHTML = "";

  if (s.loading || !s.ran) {
    dom.searchNotice.innerHTML = "";
    const label = s.loading ? `Buscando «${escapeHtml(query)}»…` : "Preparando búsqueda…";
    dom.searchMeta.innerHTML = `<span class="searching-label"><span class="spinner spinner--sm" aria-hidden="true"></span> ${label}</span>`;
    dom.searchResults.innerHTML = s.loading ? skeletonRows(6) : "";
    emit("views:rendered", { view: "search" });
    return;
  }

  const backendBtn = `<button class="btn btn-ghost btn-sm" type="button" data-open-settings>${icon("settings")} Ajustes del backend</button>`;
  const isBackendDown = (message) => /backend local/i.test(message || "");
  dom.searchNotice.innerHTML = s.youtubeError
    ? notice(s.youtubeError, "error", isBackendDown(s.youtubeError) ? backendBtn : "")
    : "";

  const tracks = s.youtube || [];
  const collections = s.collections || [];
  const localMatches = s.localMatches || [];
  const queried = s.searchedQuery || query;
  const hasAnything = tracks.length || collections.length || localMatches.length || s.topResult;

  if (hasAnything) {
    dom.searchMeta.innerHTML = "";
    const parts = [];

    if (s.didYouMean) {
      parts.push(`
      <div class="did-you-mean">
        <span>¿Quizás quisiste decir</span>
        <button class="did-you-mean-btn" type="button" data-suggestion="${escapeHtml(s.didYouMean)}">${escapeHtml(s.didYouMean)}</button><span>?</span>
      </div>`);
    }

    if (localMatches.length && (s.filter === "all" || s.filter === "songs")) {
      parts.push(`
      <div class="ytm-search-block ytm-search-block--local">
        <h2 class="ytm-search-heading">En tu biblioteca</h2>
        ${trackList(localMatches)}
      </div>`);
    }

    if (s.filter === "albums" || s.filter === "playlists") {
      const heading = s.filter === "albums" ? "Álbumes" : "Playlists";
      parts.push(collectionCardsHtml(collections, { grid: true, heading }));
    } else {
      const topItem = s.topResult || (tracks.length ? { _type: "track", ...tracks[0] } : null);
      if (topItem && s.filter === "all") {
        parts.push(topResultCard(topItem));
      }
      const topUid = topItem && topItem._type === "track" && s.filter === "all" ? topItem.uid : "";
      const listTracks = topUid ? tracks.filter((t) => t.uid !== topUid) : tracks;

      if (listTracks.length) {
        const heading = s.filter === "videos" ? "Videos" : "Canciones";
        parts.push(`
        <div class="ytm-search-block">
          <h2 class="ytm-search-heading">${heading}</h2>
          ${trackList(listTracks)}
        </div>`);
      }

      if (collections.length && s.filter === "all") {
        parts.push(collectionCardsHtml(collections.slice(0, 10), { grid: false, heading: "Álbumes y playlists" }));
      }
    }

    if (s.continuation) {
      parts.push(`
      <div class="search-load-more">
        <button class="btn btn-ghost search-more-btn" type="button" data-action="search-load-more" ${s.loadingMore ? "disabled" : ""}>
          ${s.loadingMore ? `<span class="spinner spinner--sm" aria-hidden="true"></span> Cargando más…` : "Cargar más resultados"}
        </button>
      </div>`);
    }

    dom.searchResults.innerHTML = parts.join("");
  } else {
    dom.searchMeta.innerHTML = "";
    if (s.youtubeError) {
      dom.searchResults.innerHTML = errorState("No se pudo completar la búsqueda en YouTube.", {
        retryAction: "retry-search",
      });
    } else {
      const suggestions = SEARCH_SUGGESTIONS.slice(0, 4)
        .map((term) => `<button class="chip" type="button" data-suggestion="${escapeHtml(term)}">${escapeHtml(term)}</button>`)
        .join("");
      const didHtml = s.didYouMean
        ? `<div class="did-you-mean" style="justify-content:center;margin-bottom:12px"><span>¿Quizás quisiste decir</span> <button class="did-you-mean-btn" type="button" data-suggestion="${escapeHtml(s.didYouMean)}">${escapeHtml(s.didYouMean)}</button><span>?</span></div>`
        : "";
      dom.searchResults.innerHTML = `${didHtml}${emptyState({
        iconName: "search",
        title: `Sin resultados para «${queried}»`,
        text: "Prueba con otra ortografía, otro filtro o el nombre del artista.",
        actionHtml: `<div class="chip-row chip-row--center">${suggestions}</div>`,
      })}`;
    }
  }
  emit("views:rendered", { view: "search" });
}

async function runSearch() {
  const query = state.search.query.trim();
  if (query.length < 2) {
    searchAbort?.abort();
    resetSearchResults();
    renderSearch();
    return;
  }
  searchAbort?.abort();
  collectionAbort?.abort();
  const controller = new AbortController();
  searchAbort = controller;
  const s = state.search;
  s.loading = true;
  s.loadingMore = false;
  s.ran = true;
  s.youtubeError = null;
  s.youtube = [];
  s.collections = [];
  s.topResult = null;
  s.didYouMean = "";
  s.continuation = "";
  s.openCollection = null;
  s.collectionLoading = false;
  s.collectionError = null;
  s.searchedQuery = query;
  s.localMatches = findLocalLibraryMatches(query, 3);
  listPages.set("search", 1);
  renderSearch();

  try {
    if (isAppOffline()) {
      const needle = normalizeSearchText(query);
      const localMatches = offlineTracks().filter((t) => {
        const hay = normalizeSearchText(`${t.title || ""} ${t.artist || ""} ${t.album || ""}`);
        return hay.includes(needle);
      });
      s.localMatches = [];
      s.youtube = localMatches;
      if (localMatches.length) addRecentSearch(query);
    } else {
      const data = await searchYouTubeRich(query, {
        filter: s.filter || "all",
        limit: 24,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      s.youtube = s.filter === "all" || s.filter === "songs"
        ? personalizeSearchResults(data.results, query)
        : data.results;
      s.collections = data.collections || [];
      s.topResult = data.topResult || null;
      s.didYouMean = data.didYouMean || "";
      s.continuation = data.continuation || "";
      if (s.youtube.length || s.collections.length) {
        addRecentSearch(query);
        recordSearchIntent(query);
      }
    }
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    s.youtubeError = apiErrorMessage(error, "la búsqueda en YouTube");
  } finally {
    if (!controller.signal.aborted) {
      s.loading = false;
      renderSearch();
    }
  }
}

async function loadMoreSearchResults() {
  const s = state.search;
  if (!s.continuation || s.loadingMore || s.loading) return;
  const controller = new AbortController();
  searchAbort = controller;
  s.loadingMore = true;
  renderSearch();
  try {
    const data = await searchYouTubeRich(s.searchedQuery || s.query, {
      filter: s.filter || "all",
      limit: 20,
      continuation: s.continuation,
      signal: controller.signal,
    });
    if (controller.signal.aborted) return;
    const seenTracks = new Set((s.youtube || []).map((t) => t.uid));
    for (const t of data.results || []) {
      if (t?.uid && !seenTracks.has(t.uid)) {
        seenTracks.add(t.uid);
        s.youtube.push(t);
      }
    }
    const seenCols = new Set((s.collections || []).map((c) => c.id));
    for (const c of data.collections || []) {
      if (c?.id && !seenCols.has(c.id)) {
        seenCols.add(c.id);
        s.collections.push(c);
      }
    }
    s.continuation = data.continuation || "";
  } catch (error) {
    if (!controller.signal.aborted && error?.name !== "AbortError") {
      toast(apiErrorMessage(error, "cargar más resultados"), "error");
    }
  } finally {
    if (!controller.signal.aborted) {
      s.loadingMore = false;
      renderSearch();
    }
  }
}

async function openSearchCollection(collectionId) {
  const cid = String(collectionId || "").trim();
  if (!cid) return;
  closeSuggestDropdown();
  collectionAbort?.abort();
  const controller = new AbortController();
  collectionAbort = controller;
  const s = state.search;
  s.openCollection = null;
  s.collectionLoading = true;
  s.collectionError = null;
  renderSearch();
  window.scrollTo({ top: 0, behavior: "smooth" });
  try {
    const col = await fetchCollection(cid, { signal: controller.signal });
    if (controller.signal.aborted) return;
    s.openCollection = col;
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    s.collectionError = apiErrorMessage(error, "abrir esta colección");
  } finally {
    if (!controller.signal.aborted) {
      s.collectionLoading = false;
      renderSearch();
    }
  }
}

const trackAlbumIdCache = new Map();

function cleanTrackTitleForAlbum(title, artist) {
  let clean = String(title || "").trim();
  const cleanArtist = String(artist || "").replace(/\s*-\s*Topic$/i, "").replace(/\s*VEVO$/i, "").trim();
  if (cleanArtist) {
    const escaped = cleanArtist.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    clean = clean.replace(new RegExp(`^${escaped}\\s*[-–—:|]\\s*`, "i"), "");
  }
  clean = clean
    .replace(/\s*[\(\[](?:official\s*(?:music\s*)?video|official\s*audio|lyric(?:s)?\s*video|lyrics?|audio|visualizer|hd|4k|hq|remaster(?:ed)?(?:\s*\d{4})?|video\s*oficial|audio\s*oficial|letra|en\s*vivo|live(?:\s+[^)\]]*)?)[\)\]]/gi, "")
    .replace(/\s*[\(\[]\s*[\)\]]/g, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  return clean || String(title || "").trim();
}

export async function openTrackAlbum(track) {
  if (!track || track.source === "local" || track.artist === "Archivo local") return;
  const cleanArtist = String(track.artist || "")
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/\s*VEVO$/i, "")
    .trim();

  if (isAppOffline()) {
    if (cleanArtist && cleanArtist.toLowerCase() !== "youtube") {
      toast("Sin conexión: abriendo tus canciones guardadas del artista.", "info", 2600);
      openArtistPage(cleanArtist);
    } else {
      toast("Necesitas conexión a internet para abrir el álbum.", "info", 2600);
    }
    return;
  }

  const s = state.search;
  if (state.view && state.view !== "search") {
    s.collectionReturnView = state.view;
  }

  const cachedId = String(track.albumId || trackAlbumIdCache.get(track.uid || "") || "").trim();
  if (cachedId) {
    s.openArtist = null;
    navigateTo("search");
    openSearchCollection(cachedId);
    return;
  }

  closeSuggestDropdown();
  collectionAbort?.abort();
  artistAbort?.abort();
  const controller = new AbortController();
  collectionAbort = controller;

  s.openArtist = null;
  s.artistLoading = false;
  s.artistError = null;
  s.openCollection = null;
  s.collectionError = null;
  s.collectionLoading = true;
  navigateTo("search");
  renderSearch();
  window.scrollTo({ top: 0, behavior: "smooth" });

  try {
    const cleanTitle = cleanTrackTitleForAlbum(track.title, cleanArtist);
    const artistNorm = normalizeSearchText(cleanArtist);
    const titleNorm = normalizeSearchText(cleanTitle);
    let resolvedId = "";

    const pickMatchingAlbum = (collections, targetAlbumName = "") => {
      const targetNorm = normalizeSearchText(targetAlbumName);
      const albums = (collections || []).filter((c) => c?.id && c.kind === "album");
      if (!albums.length) return "";
      if (targetNorm) {
        const exact = albums.find((c) => normalizeSearchText(c.title).includes(targetNorm) || targetNorm.includes(normalizeSearchText(c.title)));
        if (exact) return exact.id;
      }
      if (artistNorm) {
        const byArtist = albums.find((c) => normalizeSearchText(c.artist || c.subtitle).includes(artistNorm));
        if (byArtist) return byArtist.id;
      }
      return targetNorm ? albums[0].id : "";
    };

    // 1. Si la canción ya trae nombre de álbum, buscar directamente ese álbum.
    if (track.album) {
      const res = await searchYouTubeRich(`${cleanArtist} ${track.album}`.trim(), {
        filter: "albums",
        limit: 8,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      resolvedId = pickMatchingAlbum(res?.collections, track.album);
    }

    // 2. Buscar la canción oficial en YouTube Music para obtener su albumId o nombre de álbum.
    if (!resolvedId) {
      const q = cleanArtist && !titleNorm.includes(artistNorm)
        ? `${cleanArtist} ${cleanTitle}`.trim()
        : cleanTitle;
      const songRes = await searchYouTubeRich(q, {
        filter: "songs",
        limit: 8,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;

      const songs = Array.isArray(songRes?.results) ? songRes.results : [];
      const bestSong =
        songs.find((it) => it.id === track.id && (it.albumId || it.album)) ||
        songs.find((it) => {
          const tOk = titleNorm && normalizeSearchText(it.title).includes(titleNorm);
          const aOk = !artistNorm || normalizeSearchText(it.artist).includes(artistNorm);
          return tOk && aOk && (it.albumId || it.album);
        }) ||
        songs.find((it) => (!artistNorm || normalizeSearchText(it.artist).includes(artistNorm)) && (it.albumId || it.album));

      if (bestSong?.albumId) {
        resolvedId = bestSong.albumId;
      } else if (bestSong?.album) {
        const albRes = await searchYouTubeRich(`${cleanArtist || bestSong.artist} ${bestSong.album}`.trim(), {
          filter: "albums",
          limit: 6,
          signal: controller.signal,
        });
        if (controller.signal.aborted) return;
        resolvedId = pickMatchingAlbum(albRes?.collections, bestSong.album);
      }
    }

    if (controller.signal.aborted) return;

    if (resolvedId) {
      if (track.uid) trackAlbumIdCache.set(track.uid, resolvedId);
      track.albumId = resolvedId;
      const col = await fetchCollection(resolvedId, { signal: controller.signal });
      if (controller.signal.aborted) return;
      s.openCollection = col;
      s.collectionLoading = false;
      renderSearch();
      return;
    }

    // 3. Si es un tema suelto/remix sin álbum oficial, abrir el artista automáticamente.
    s.collectionLoading = false;
    s.collectionReturnView = "";
    if (cleanArtist && cleanArtist.toLowerCase() !== "youtube") {
      toast("No se encontró un álbum oficial; abriendo el artista…", "info", 2600);
      openArtistPage(cleanArtist);
    } else {
      toast("Esta canción no tiene un álbum oficial asociado.", "info", 2600);
      renderSearch();
    }
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    s.collectionLoading = false;
    if (cleanArtist && cleanArtist.toLowerCase() !== "youtube") {
      toast("No se pudo abrir el álbum; abriendo el artista…", "info", 2600);
      openArtistPage(cleanArtist);
    } else {
      s.collectionError = apiErrorMessage(error, "abrir este álbum");
      renderSearch();
    }
  }
}

let artistAbort = null;

export async function openArtistPage(artistName) {
  const clean = String(artistName || "").replace(/\s*-\s*Topic$/i, "").trim();
  if (!clean) return;
  closeSuggestDropdown();
  artistAbort?.abort();
  collectionAbort?.abort();

  const s = state.search;
  s.openCollection = null;
  s.collectionLoading = false;
  s.collectionError = null;
  if (state.view && state.view !== "search") {
    s.artistReturnView = state.view;
  }
  s.artistPendingName = clean;
  s.openArtist = null;
  s.artistError = null;

  if (isAppOffline()) {
    const needle = normalizeSearchText(clean);
    const localPool = [...offlineTracks(), ...favoriteTracks()];
    const seen = new Set();
    const localSongs = [];
    for (const tr of localPool) {
      if (!tr?.uid || seen.has(tr.uid)) continue;
      if (isAppOffline() && !isOfflineSaved(tr.uid)) continue;
      if (normalizeSearchText(tr.artist || "").includes(needle)) {
        seen.add(tr.uid);
        localSongs.push(tr);
      }
    }
    s.artistLoading = false;
    s.openArtist = {
      name: clean,
      artwork: localSongs[0]?.artwork || "",
      songs: localSongs,
      albums: [],
      singles: [],
      offline: true,
    };
    navigateTo("search");
    renderSearch();
    window.scrollTo({ top: 0, behavior: "smooth" });
    return;
  }

  const controller = new AbortController();
  artistAbort = controller;
  s.artistLoading = true;
  navigateTo("search");
  renderSearch();
  window.scrollTo({ top: 0, behavior: "smooth" });

  try {
    const profile = await fetchArtistProfile(clean, { signal: controller.signal });
    if (controller.signal.aborted) return;
    s.openArtist = profile;
  } catch (error) {
    if (controller.signal.aborted || error?.name === "AbortError") return;
    s.artistError = apiErrorMessage(error, "abrir la página del artista");
  } finally {
    if (!controller.signal.aborted) {
      s.artistLoading = false;
      renderSearch();
    }
  }
}

function applySuggestion(term) {
  const value = String(term || "");
  closeSuggestDropdown();
  state.search.query = value;
  if (dom.searchInput) {
    dom.searchInput.value = value;
    dom.searchInput.blur();
  }
  searchDebounce?.cancel();
  suggestDebounce?.cancel();
  resetSearchResults();
  runSearch();
}

/* --------------------------------- Paginación --------------------------------- */

const LIST_PAGE_SIZE = 25;
const SEARCH_PAGE_SIZE = 10;
const listPages = new Map();

function paginateItems(items, key, pageSize = LIST_PAGE_SIZE) {
  const total = Array.isArray(items) ? items.length : 0;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const raw = Math.trunc(Number(listPages.get(key)) || 1);
  const page = Math.min(totalPages, Math.max(1, raw));
  if (page !== raw) listPages.set(key, page);
  const startIdx = (page - 1) * pageSize;
  const endIdx = Math.min(total, startIdx + pageSize);
  return {
    page,
    totalPages,
    total,
    start: total ? startIdx + 1 : 0,
    end: endIdx,
    slice: items.slice(startIdx, endIdx),
  };
}

function paginationBarHtml(key, pg, viewName) {
  if (!pg || pg.totalPages <= 1) return "";
  return `
    <nav class="pagination-bar" aria-label="Paginación de lista">
      <button class="btn btn-ghost btn-sm pagination-btn" type="button" data-action="page-prev" data-page-key="${escapeHtml(key)}" data-page-view="${escapeHtml(viewName)}" ${pg.page <= 1 ? "disabled" : ""}>
        ${icon("chevronLeft")} Anterior
      </button>
      <span class="pagination-info">Página <strong>${pg.page}</strong> de ${pg.totalPages} <span class="pagination-range">(${pg.start}–${pg.end} de ${pg.total})</span></span>
      <button class="btn btn-ghost btn-sm pagination-btn" type="button" data-action="page-next" data-page-key="${escapeHtml(key)}" data-page-view="${escapeHtml(viewName)}" ${pg.page >= pg.totalPages ? "disabled" : ""}>
        Siguiente ${icon("chevronRight")}
      </button>
    </nav>`;
}

/* --------------------------------- Favoritos ---------------------------------- */

let favSelectMode = false;
const favSelectedUids = new Set();

function favSelectableRow(track) {
  const uid = escapeHtml(track.uid);
  const title = escapeHtml(track.title);
  const cleanArtist = extractArtistsFromTrack(track).primaryName || track.artist;
  const sub = escapeHtml([cleanArtist, track.album].filter(Boolean).join(" · "));
  const saved = isOfflineSaved(track.uid);
  const checked = favSelectedUids.has(track.uid);
  return `
  <div class="fav-select-row${checked ? " is-selected" : ""}" data-action="fav-toggle-item" data-uid="${uid}" role="checkbox" aria-checked="${checked}" tabindex="0">
    <span class="fav-select-check" aria-hidden="true">${checked ? icon("check") : ""}</span>
    <span class="row-art ytm-pick-art art-box${track.artwork ? "" : " no-art"}">
      ${track.artwork ? `<img src="${escapeHtml(track.artwork)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
    </span>
    <div class="fav-select-text">
      <span class="fav-select-title" title="${title}">${title}</span>
      <span class="fav-select-sub">${sub}</span>
    </div>
    <span class="fav-select-status">${saved ? `<span class="fav-saved-pill">${icon("check")} Guardada</span>` : "Sin descargar"}</span>
  </div>`;
}

async function runFavoritesBatchDownload(tracksToDownload) {
  const pending = (tracksToDownload || []).filter((t) => t?.uid && !isOfflineSaved(t.uid));
  if (!pending.length) {
    toast("Esas canciones ya están descargadas sin conexión.", "info", 2400);
    return;
  }
  if (isAppOffline()) {
    toast("Necesitas conexión a internet para descargar canciones.", "error", 3000);
    return;
  }
  const approxMb = Math.max(4, Math.round(pending.length * 3.8));
  if (pending.length > 10) {
    const ok = await sonoraConfirm({
      eyebrow: "Descarga sin conexión",
      title: `¿Descargar ${pending.length} canciones favoritas?`,
      message: `Ocuparán aproximadamente ${approxMb} MB en este dispositivo para escucharlas sin internet.`,
      confirmText: "Descargar",
      cancelText: "Ahora no",
    });
    if (!ok) return;
  }
  favSelectMode = false;
  favSelectedUids.clear();
  renderFavorites();
  toast(
    `Descargando ${pending.length} ${pending.length === 1 ? "canción" : "canciones"} en segundo plano…`,
    "info",
    3200
  );
  const summary = await downloadTracksBatch(pending, { concurrency: 1, delayMs: 1200 });
  if (summary.downloaded > 0) {
    const extra = [];
    if (summary.failed > 0) extra.push(`${summary.failed} fallaron`);
    if (summary.cancelled > 0) extra.push(`${summary.cancelled} canceladas`);
    toast(
      `Listo: ${summary.downloaded} ${summary.downloaded === 1 ? "favorito guardado" : "favoritos guardados"} sin conexión${extra.length ? ` (${extra.join(", ")})` : ""}`,
      "success",
      4200
    );
  } else if (summary.failed > 0) {
    toast("No se pudieron descargar los favoritos. Comprueba tu conexión.", "error", 3800);
  }
  if (state.view === "favorites") renderFavorites();
}

function renderFavorites() {
  if (!dom.favoritesBody) return;
  const tracks = favoriteTracks();
  if (!tracks.length) {
    favSelectMode = false;
    favSelectedUids.clear();
    dom.favoritesBody.innerHTML = emptyState({
      iconName: "heart",
      title: "Aún no tienes favoritos",
      text: "Pulsa el corazón en cualquier canción para guardarla aquí y escucharla cuando quieras.",
      actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-nav="discover">${icon("compass")} Descubrir música</button>
        <button class="btn btn-ghost btn-sm" type="button" data-nav="search">${icon("search")} Buscar</button>`,
    });
  } else {
    const pg = paginateItems(tracks, "favorites");
    const pendingTracks = tracks.filter((t) => !isOfflineSaved(t.uid));
    // Limpiar UIDs seleccionados que ya no estén en favoritos
    const favUidSet = new Set(tracks.map((t) => t.uid));
    for (const uid of [...favSelectedUids]) {
      if (!favUidSet.has(uid)) favSelectedUids.delete(uid);
    }

    const downloadControls = favSelectMode
      ? `<button class="btn btn-ghost btn-sm" type="button" data-action="fav-toggle-select">Cancelar</button>`
      : pendingTracks.length > 0
        ? `<button class="btn btn-ghost btn-sm" type="button" data-action="fav-download-all" title="Descargar todos los favoritos pendientes">${icon("download")} Descargar todos (${pendingTracks.length})</button>
           <button class="btn btn-ghost btn-sm" type="button" data-action="fav-toggle-select" title="Elegir qué favoritos descargar">${icon("check")} Seleccionar</button>`
        : `<span class="fav-all-saved">${icon("check")} Todos descargados</span>`;

    const selectionBar = favSelectMode
      ? `<div class="fav-select-bar" role="region" aria-label="Descarga por selección">
          <span class="fav-select-count"><strong>${favSelectedUids.size}</strong> ${favSelectedUids.size === 1 ? "seleccionada" : "seleccionadas"}</span>
          <div class="fav-select-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-action="fav-select-page">Esta página</button>
            ${pendingTracks.length ? `<button class="btn btn-ghost btn-sm" type="button" data-action="fav-select-pending">Pendientes (${pendingTracks.length})</button>` : ""}
            ${favSelectedUids.size ? `<button class="btn btn-ghost btn-sm" type="button" data-action="fav-select-clear">Limpiar</button>` : ""}
            <button class="btn btn-primary btn-sm" type="button" data-action="fav-download-selected"${favSelectedUids.size ? "" : " disabled"}>
              ${icon("download")} Descargar (${favSelectedUids.size})
            </button>
          </div>
        </div>`
      : "";

    const bodyHtml = favSelectMode
      ? `<div class="fav-select-list">${pg.slice.map(favSelectableRow).join("")}</div>`
      : `<div data-context="favorites">${trackList(pg.slice)}</div>`;

    dom.favoritesBody.innerHTML = `
      <div class="collection-toolbar">
        <p class="collection-count">${icon("heart")} <strong>${tracks.length}</strong> ${tracks.length === 1 ? "canción guardada" : "canciones guardadas"}</p>
        <div class="toolbar-actions">
          <button class="btn btn-primary btn-sm" type="button" data-action="play-favorites">${icon("play")} Reproducir todo</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-favorites">${icon("shuffle")} Aleatorio</button>
          ${downloadControls}
        </div>
      </div>
      ${selectionBar}
      ${bodyHtml}
      ${paginationBarHtml("favorites", pg, "favorites")}`;
  }
  emit("views:rendered", { view: "favorites" });
}

/* --------------------------------- Biblioteca --------------------------------- */

let libraryQuery = "";
let libraryTab = "downloads"; // downloads | favorites | playlists | artists | history
let librarySort = "plays"; // plays | recent | az

const LIBRARY_SORT_LABELS = {
  plays: "Más reproducidas",
  recent: "Recientes",
  az: "A–Z",
};

function sortLibraryTracks(list) {
  const copy = [...list];
  if (librarySort === "recent") {
    return copy.sort((a, b) => (b.savedAt || b.likedAt || 0) - (a.savedAt || a.likedAt || 0));
  }
  if (librarySort === "az") {
    return copy.sort((a, b) => String(a.title || "").localeCompare(String(b.title || ""), "es"));
  }
  return copy.sort((a, b) => {
    const diff = getTrackPlays(b.uid) - getTrackPlays(a.uid);
    if (diff !== 0) return diff;
    return (b.savedAt || b.likedAt || 0) - (a.savedAt || a.likedAt || 0);
  });
}

function getLibraryArtists(query = "") {
  const map = new Map();
  const add = (track) => {
    if (!track?.artist) return;
    const name = String(track.artist).trim();
    if (!name) return;
    const key = name.toLowerCase();
    if (!map.has(key)) map.set(key, { name, artwork: track.artwork || "", tracks: [], seen: new Set() });
    const entry = map.get(key);
    if (!entry.artwork && track.artwork) entry.artwork = track.artwork;
    if (track.uid && !entry.seen.has(track.uid)) {
      entry.seen.add(track.uid);
      entry.tracks.push(track);
    }
  };
  offlineTracks().forEach(add);
  favoriteTracks().forEach(add);
  const q = normalizeSearchText(query).trim();
  return [...map.values()]
    .filter((a) => !q || normalizeSearchText(a.name).includes(q))
    .sort((a, b) => b.tracks.length - a.tracks.length || a.name.localeCompare(b.name, "es"));
}

function librarySortControlHtml() {
  return `
    <div class="library-sort-row">
      <button class="library-sort-btn" type="button" data-action="cycle-library-sort" aria-label="Cambiar orden">
        <span>${escapeHtml(LIBRARY_SORT_LABELS[librarySort] || "Más reproducidas")}</span>
        ${icon("chevronDown")}
      </button>
    </div>`;
}

function normalizeSearchText(text) {
  return String(text || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

function matchesLibraryQuery(track, rawQuery) {
  const q = normalizeSearchText(rawQuery).trim();
  if (!q) return true;
  const hay = normalizeSearchText(
    `${track?.title || ""} ${track?.artist || ""} ${track?.album || ""} ${SOURCE_LABEL[track?.source] || track?.source || ""}`
  );
  return q.split(/\s+/).every((part) => hay.includes(part));
}

function filteredOfflineTracks() {
  const all = offlineTracks();
  if (!libraryQuery.trim()) return all;
  return all.filter((track) => matchesLibraryQuery(track, libraryQuery));
}

function renderLibraryDownloads() {
  if (!dom.libraryDownloads) return;
  const jobs = getActiveDownloads().filter((job) => matchesLibraryQuery(job.track, libraryQuery));
  if (!jobs.length) {
    dom.libraryDownloads.hidden = true;
    dom.libraryDownloads.innerHTML = "";
    return;
  }

  const totalSpeed = jobs.reduce((sum, job) => sum + (Number(job.speedBps) || 0), 0);
  const headSpeed = totalSpeed > 0 ? ` · ${formatSpeed(totalSpeed)}` : "";
  const itemsHtml = jobs
    .map((job) => {
      const t = job.track || {};
      const uid = escapeHtml(job.uid);
      const title = escapeHtml(t.title || "Descargando…");
      const artist = escapeHtml(t.artist || "");
      const hasTotal = job.totalBytes > 0;
      const pct = hasTotal ? Math.min(100, Math.max(0, Number(job.percent) || 0)) : null;
      const sizeText = hasTotal
        ? `${formatBytes(job.loadedBytes)} / ${formatBytes(job.totalBytes)}`
        : job.loadedBytes > 0
          ? `${formatBytes(job.loadedBytes)} descargados`
          : "Calculando peso…";
      const speedText =
        job.phase === "saving"
          ? "Guardando…"
          : job.phase === "connecting" && job.loadedBytes === 0
            ? "Conectando…"
            : job.speedBps > 0
              ? formatSpeed(job.speedBps)
              : "Iniciando…";
      const pctText = pct !== null ? `${pct}%` : "";

      return `
      <li class="dl-item" data-dl-uid="${uid}">
        <span class="dl-art art-box${t.artwork ? "" : " no-art"}">
          ${t.artwork ? `<img src="${escapeHtml(t.artwork)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
        </span>
        <div class="dl-main">
          <div class="dl-top">
            <span class="dl-title" title="${title}">${title}</span>
            <span class="dl-speed">${escapeHtml(speedText)}</span>
          </div>
          <div class="dl-sub">
            <span class="dl-artist">${artist}</span>
            <span class="dl-size">${escapeHtml(sizeText)}${pctText ? ` · <strong>${pctText}</strong>` : ""}</span>
          </div>
          <div class="dl-bar${pct === null ? " is-indeterminate" : ""}" role="progressbar" aria-valuemin="0" aria-valuemax="100"${pct !== null ? ` aria-valuenow="${pct}"` : ""}>
            <span class="dl-bar-fill" style="width:${pct !== null ? pct : 35}%"></span>
          </div>
        </div>
        <button class="icon-btn dl-cancel" type="button" data-action="cancel-offline" data-uid="${uid}" aria-label="Cancelar descarga de ${title}" title="Cancelar descarga">
          ${icon("close")}
        </button>
      </li>`;
    })
    .join("");

  dom.libraryDownloads.hidden = false;
  dom.libraryDownloads.innerHTML = `
    <div class="dl-card">
      <div class="dl-head">
        <p class="dl-head-title"><span class="spinner spinner--sm" aria-hidden="true"></span> Descargando <strong>${jobs.length}</strong> ${jobs.length === 1 ? "canción" : "canciones"}${escapeHtml(headSpeed)}</p>
      </div>
      <ul class="dl-list" role="list">${itemsHtml}</ul>
    </div>`;
}

function renderLibrary() {
  if (!dom.libraryBody) return;

  dom.libraryTabs?.querySelectorAll("[data-library-tab]").forEach((btn) => {
    const active = btn.dataset.libraryTab === libraryTab;
    btn.setAttribute("aria-pressed", String(active));
    if (active && typeof btn.scrollIntoView === "function") {
      try {
        btn.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" });
      } catch {
        /* noop */
      }
    }
  });

  const query = libraryQuery.trim();
  if (dom.librarySearchInput && dom.librarySearchInput.value !== libraryQuery) {
    dom.librarySearchInput.value = libraryQuery;
  }
  if (dom.librarySearchClear) dom.librarySearchClear.hidden = !libraryQuery;

  const activeCount = getActiveDownloads().length;
  renderLibraryDownloads();

  // Pestaña: Favoritos
  if (libraryTab === "favorites") {
    const allFavs = favoriteTracks();
    const filtered = sortLibraryTracks(query ? allFavs.filter((t) => matchesLibraryQuery(t, query)) : allFavs);
    if (dom.librarySearchForm) dom.librarySearchForm.hidden = allFavs.length === 0 && !query;
    if (!allFavs.length) {
      dom.libraryBody.innerHTML = emptyState({
        iconName: "heart",
        title: "Aún no tienes favoritos",
        text: "Pulsa el corazón en cualquier canción para guardarla aquí.",
        actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-nav="discover">${icon("home")} Ir a Principal</button>
          <button class="btn btn-ghost btn-sm" type="button" data-nav="search">${icon("search")} Buscar</button>`,
      });
    } else if (!filtered.length) {
      dom.libraryBody.innerHTML = emptyState({
        iconName: "search",
        title: `Sin coincidencias para «${query}»`,
        text: "No hay favoritos que coincidan con esa búsqueda.",
        actionHtml: `<button class="btn btn-ghost btn-sm" type="button" data-action="clear-library-search">${icon("close")} Limpiar búsqueda</button>`,
        extraClass: "empty-state--compact",
      });
    } else {
      const pg = paginateItems(filtered, "lib:favorites");
      dom.libraryBody.innerHTML = `
        <div class="collection-toolbar">
          <div class="library-toolbar-left">
            ${librarySortControlHtml()}
            <p class="collection-count"><strong>${filtered.length}</strong> ${filtered.length === 1 ? "canción" : "canciones"}</p>
          </div>
          <div class="toolbar-actions">
            <button class="btn btn-primary btn-sm" type="button" data-action="play-favorites">${icon("play")} Reproducir</button>
            <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-favorites">${icon("shuffle")} Aleatorio</button>
          </div>
        </div>
        <div data-context="favorites">${trackList(pg.slice)}</div>
        ${paginationBarHtml("lib:favorites", pg, "library")}`;
    }
    emit("views:rendered", { view: "library" });
    return;
  }

  // Pestaña: Listas
  if (libraryTab === "playlists") {
    const q = normalizeSearchText(query);
    const lists = state.playlists.filter((p) => !q || normalizeSearchText(p.name).includes(q));
    if (dom.librarySearchForm) dom.librarySearchForm.hidden = state.playlists.length === 0 && !query;
    if (!lists.length) {
      dom.libraryBody.innerHTML = emptyState({
        iconName: "list",
        title: query ? `Sin listas para «${query}»` : "Aún no tienes listas",
        text: query ? "Prueba con otro nombre." : "Crea listas para agrupar tus canciones favoritas o importa una compartida.",
        actionHtml: query
          ? `<button class="btn btn-ghost btn-sm" type="button" data-action="clear-library-search">${icon("close")} Limpiar búsqueda</button>`
          : `<button class="btn btn-primary btn-sm" type="button" data-nav="playlists">${icon("plus")} Ir a Mis listas</button>
             <button class="btn btn-ghost btn-sm" type="button" data-action="import-shared-playlist">${icon("qr")} Importar por código</button>`,
        extraClass: "empty-state--compact",
      });
    } else {
      const cards = lists
        .map((playlist) => {
          const count = playlist.tracks.length;
          const dur = totalDuration(playlist.tracks);
          return `
          <article class="playlist-card" data-playlist-card="${escapeHtml(playlist.id)}">
            <button class="playlist-cover" type="button" data-action="open-playlist-from-lib" data-playlist-id="${escapeHtml(playlist.id)}" aria-label="Abrir ${escapeHtml(playlist.name)}">
              ${playlistMosaic(playlist)}
            </button>
            <div class="playlist-card-body">
              <button class="playlist-card-name" type="button" data-action="open-playlist-from-lib" data-playlist-id="${escapeHtml(playlist.id)}">${escapeHtml(playlist.name)}</button>
              <p class="playlist-card-meta">${count === 0 ? "Lista vacía" : `${count} ${count === 1 ? "canción" : "canciones"}${dur > 0 ? ` · ${fmtTotal(dur)}` : ""}`}</p>
            </div>
            <button class="icon-btn icon-btn--play playlist-card-play" type="button" data-action="play-playlist" data-playlist-id="${escapeHtml(playlist.id)}" aria-label="Reproducir ${escapeHtml(playlist.name)}" ${count ? "" : "disabled"}>${icon("play")}</button>
          </article>`;
        })
        .join("");
      dom.libraryBody.innerHTML = `
        <div class="collection-toolbar">
          <p class="collection-count">${icon("list")} <strong>${lists.length}</strong> ${lists.length === 1 ? "lista" : "listas"}</p>
          <div class="toolbar-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-action="import-shared-playlist">${icon("qr")} Importar código</button>
            <button class="btn btn-primary btn-sm" type="button" data-action="new-playlist-from-lib">${icon("plus")} Nueva lista</button>
          </div>
        </div>
        <div class="playlist-grid">${cards}</div>`;
    }
    emit("views:rendered", { view: "library" });
    return;
  }

  // Pestaña: Artistas
  if (libraryTab === "artists") {
    const artists = getLibraryArtists(query);
    if (dom.librarySearchForm) dom.librarySearchForm.hidden = artists.length === 0 && !query;
    if (!artists.length) {
      dom.libraryBody.innerHTML = emptyState({
        iconName: "music",
        title: query ? `Sin artistas para «${query}»` : "Aún no hay artistas",
        text: "Descarga o marca como favoritas algunas canciones y tus artistas aparecerán agrupados aquí.",
        extraClass: "empty-state--compact",
      });
    } else {
      const pg = paginateItems(artists, "lib:artists");
      const rows = pg.slice
        .map(
          (a) => `
        <li class="library-artist-row">
          <span class="library-artist-art art-box${a.artwork ? "" : " no-art"}">
            ${a.artwork ? `<img src="${escapeHtml(a.artwork)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
          </span>
          <div class="library-artist-info">
            <span class="library-artist-name">${escapeHtml(a.name)}</span>
            <span class="library-artist-meta">${a.tracks.length} ${a.tracks.length === 1 ? "canción" : "canciones"}</span>
          </div>
          <button class="icon-btn" type="button" data-action="play-library-artist" data-artist-key="${escapeHtml(a.name.toLowerCase())}" aria-label="Reproducir ${escapeHtml(a.name)}" title="Reproducir todo">${icon("play")}</button>
        </li>`
        )
        .join("");
      dom.libraryBody.innerHTML = `<ul class="library-artist-list" role="list">${rows}</ul>${paginationBarHtml("lib:artists", pg, "library")}`;
    }
    emit("views:rendered", { view: "library" });
    return;
  }

  // Pestaña: Historial
  if (libraryTab === "history") {
    const histTracks = state.history.map((e) => e.track).filter(Boolean);
    const filtered = query ? histTracks.filter((t) => matchesLibraryQuery(t, query)) : histTracks;
    if (dom.librarySearchForm) dom.librarySearchForm.hidden = histTracks.length === 0 && !query;
    if (!filtered.length) {
      dom.libraryBody.innerHTML = emptyState({
        iconName: "history",
        title: query ? `Sin coincidencias para «${query}»` : "Todavía no hay historial",
        text: "Las canciones que escuches aparecerán aquí.",
        extraClass: "empty-state--compact",
      });
    } else {
      const pg = paginateItems(filtered, "lib:history");
      dom.libraryBody.innerHTML = `
        <div class="collection-toolbar">
          <p class="collection-count">${icon("history")} <strong>${filtered.length}</strong> ${filtered.length === 1 ? "canción reciente" : "canciones recientes"}</p>
          <button class="btn btn-ghost btn-sm" type="button" data-action="clear-history">${icon("trash")} Vaciar</button>
        </div>
        <div data-context="history">${trackList(pg.slice)}</div>
        ${paginationBarHtml("lib:history", pg, "library")}`;
    }
    emit("views:rendered", { view: "library" });
    return;
  }

  // Pestaña por defecto: Descargas (ordenadas según librarySort: Más reproducidas primero)
  const allTracks = offlineTracks();
  if (dom.librarySearchForm) {
    dom.librarySearchForm.hidden = allTracks.length === 0 && activeCount === 0 && !query;
  }

  if (!allTracks.length) {
    if (activeCount > 0) {
      dom.libraryBody.innerHTML = "";
    } else {
      dom.libraryBody.innerHTML = emptyState({
        iconName: "download",
        title: "Aún no tienes descargas",
        text: "Descarga canciones para escucharlas sin internet o importa archivos MP3/FLAC guardados en tu dispositivo.",
        actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-action="import-local-audio">${icon("plus")} Importar MP3/FLAC</button>
          <button class="btn btn-ghost btn-sm" type="button" data-nav="discover">${icon("home")} Ir a Principal</button>
          <button class="btn btn-ghost btn-sm" type="button" data-nav="search">${icon("search")} Buscar</button>`,
      });
    }
    emit("views:rendered", { view: "library" });
    return;
  }

  const tracks = sortLibraryTracks(filteredOfflineTracks());
  const size = formatBytes(tracks.reduce((sum, t) => sum + (Number(t.sizeBytes) || 0), 0));
  const dur = fmtTotal(totalDuration(tracks));
  const countText = query
    ? `<strong>${tracks.length}</strong> de ${allTracks.length}`
    : `<strong>${allTracks.length}</strong> ${allTracks.length === 1 ? "canción" : "canciones"}`;

  if (!tracks.length) {
    dom.libraryBody.innerHTML = emptyState({
      iconName: "search",
      title: `Sin coincidencias para «${query}»`,
      text: "No hay canciones descargadas que coincidan con esa búsqueda.",
      actionHtml: `<button class="btn btn-ghost btn-sm" type="button" data-action="clear-library-search">${icon("close")} Limpiar búsqueda</button>`,
      extraClass: "empty-state--compact",
    });
    emit("views:rendered", { view: "library" });
    return;
  }

  const displayTracks = tracks.map((track) => {
    const plays = getTrackPlays(track.uid);
    const playsLabel = `${plays} ${plays === 1 ? "reproducción" : "reproducciones"}`;
    const fileWeight = track.sizeBytes ? formatBytes(track.sizeBytes) : "";
    return {
      ...track,
      genre: playsLabel,
      _weight: fileWeight,
    };
  });

  const pg = paginateItems(displayTracks, "lib:downloads");
  const rowsHtml = `<ul class="track-list" role="list">${pg.slice
    .map((t) => trackRow(t, { subSuffix: t._weight, offlineBadge: true }))
    .join("")}</ul>`;

  dom.libraryBody.innerHTML = `
    <div class="collection-toolbar">
      <div class="library-toolbar-left">
        ${librarySortControlHtml()}
        <p class="collection-count">${countText} · ${dur} · ${size}</p>
      </div>
      <div class="toolbar-actions">
        <button class="btn btn-primary btn-sm" type="button" data-action="play-offline">${icon("play")} Reproducir</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-offline">${icon("shuffle")} Aleatorio</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="import-local-audio">${icon("plus")} Importar MP3/FLAC</button>
        <button class="btn btn-ghost btn-sm toolbar-action-danger" type="button" data-action="clear-offline">${icon("trash")} Vaciar</button>
      </div>
    </div>
    <div data-context="offline">${rowsHtml}</div>
    ${paginationBarHtml("lib:downloads", pg, "library")}`;
  emit("views:rendered", { view: "library" });
}

/* ----------------------------------- Listas ----------------------------------- */

function totalDuration(tracks) {
  return tracks.reduce((sum, track) => sum + (Number(track.duration) || 0), 0);
}

function fmtTotal(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.round((total % 3600) / 60);
  if (h > 0) return `${h} h ${m} min`;
  if (m > 0) return `${m} min`;
  return `${total} s`;
}

function playlistMosaic(playlist, className = "") {
  const arts = [];
  for (const track of playlist.tracks) {
    if (track.artwork && !arts.includes(track.artwork)) arts.push(track.artwork);
  }
  if (!arts.length) {
    return `<div class="mosaic mosaic--empty${className ? " " + className : ""}"><span class="mosaic-empty-icon">${icon("music")}</span></div>`;
  }
  const cells = Array.from({ length: 4 }, (_, i) => {
    if (arts[i]) return `<span class="mosaic-cell"><img src="${escapeHtml(arts[i])}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer"></span>`;
    return `<span class="mosaic-cell mosaic-cell--blank">${i === 0 ? icon("music") : ""}</span>`;
  }).join("");
  return `<div class="mosaic${className ? " " + className : ""}">${cells}</div>`;
}

function playlistsOverviewHtml() {
  const { showForm } = state.playlistsUI;
  const playlists = state.playlists;
  const history = state.history;
  const downloads = offlineTracks();
  const downloadsSize = formatBytes(totalOfflineBytes());
  const dlPg = paginateItems(downloads, "playlists:downloads");
  const downloadsHtml = downloads.length
    ? `<div data-context="offline">${trackList(dlPg.slice)}</div>${paginationBarHtml("playlists:downloads", dlPg, "playlists")}`
    : emptyState({
        iconName: "download",
        title: "Aún no tienes descargas",
        text: "Pulsa el icono de descarga en cualquier canción para guardarla en este dispositivo y escucharla sin internet.",
        extraClass: "empty-state--compact",
      });
  const formHtml = showForm
    ? `<form class="playlist-form" id="playlistForm" autocomplete="off" novalidate>
        <label class="sr-only" for="playlistNameInput">Nombre de la nueva lista</label>
        <input id="playlistNameInput" name="name" type="text" maxlength="50" placeholder="Nombre de la lista (p. ej. Sesión de estudio)" required>
        <button class="btn btn-primary btn-sm" type="submit">${icon("check")} Crear</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="cancel-new-playlist">Cancelar</button>
      </form>`
    : "";

  const cards = playlists
    .map((playlist) => {
      const count = playlist.tracks.length;
      const dur = totalDuration(playlist.tracks);
      return `
      <article class="playlist-card" data-playlist-card="${escapeHtml(playlist.id)}">
        <button class="playlist-cover" type="button" data-action="open-playlist" data-playlist-id="${escapeHtml(playlist.id)}" aria-label="Abrir la lista ${escapeHtml(playlist.name)}">
          ${playlistMosaic(playlist)}
        </button>
        <div class="playlist-card-body">
          <button class="playlist-card-name" type="button" data-action="open-playlist" data-playlist-id="${escapeHtml(playlist.id)}">${escapeHtml(playlist.name)}</button>
          <p class="playlist-card-meta">${count === 0 ? "Lista vacía" : `${count} ${count === 1 ? "canción" : "canciones"}${dur > 0 ? ` · ${fmtTotal(dur)}` : ""}`}</p>
        </div>
        <button class="icon-btn icon-btn--play playlist-card-play" type="button" data-action="play-playlist" data-playlist-id="${escapeHtml(playlist.id)}" aria-label="Reproducir ${escapeHtml(playlist.name)}" title="Reproducir" ${count ? "" : "disabled"}>${icon("play")}</button>
      </article>`;
    })
    .join("");

  const playlistsHtml = playlists.length
    ? `<div class="playlist-grid">${cards}</div>`
    : emptyState({
        iconName: "list",
        title: "Crea tu primera lista",
        text: "Agrupa tus canciones favoritas por mood, género o momento. Se guardan en este dispositivo.",
        actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-action="toggle-new-playlist">${icon("plus")} Nueva lista</button>`,
        extraClass: "empty-state--compact",
      });

  const histPg = paginateItems(
    history.map((entry) => entry.track),
    "playlists:history"
  );
  const historyHtml = history.length
    ? `<div data-context="history">${trackList(histPg.slice, { subSuffix: "" })}</div>${paginationBarHtml("playlists:history", histPg, "playlists")}`
    : emptyState({
        iconName: "history",
        title: "Todavía no hay historial",
        text: "Las canciones que escuches aparecerán aquí para que puedas volver a ellas.",
        extraClass: "empty-state--compact",
      });

  return `
    <div class="lists-layout">
      <section class="lists-section" aria-labelledby="playlistsHeading">
        <div class="section-head">
          <div>
            <p class="eyebrow">Colecciones</p>
            <h2 id="playlistsHeading">Tus listas</h2>
          </div>
          <div class="toolbar-actions">
            <button class="btn btn-ghost btn-sm" type="button" data-action="import-shared-playlist">${icon("qr")} Importar código</button>
            ${
              playlists.length
                ? `<button class="btn btn-primary btn-sm" type="button" data-action="toggle-new-playlist">${icon("plus")} Nueva lista</button>`
                : ""
            }
          </div>
        </div>
        ${formHtml}
        ${playlistsHtml}
      </section>
      <section class="lists-section" aria-labelledby="downloadsHeading">
        <div class="section-head">
          <div>
            <p class="eyebrow">Escucha sin internet${downloads.length ? ` · ${downloads.length} ${downloads.length === 1 ? "canción" : "canciones"} · ${downloadsSize}` : ""}</p>
            <h2 id="downloadsHeading">Descargas offline</h2>
          </div>
          ${
            downloads.length
              ? `<div class="toolbar-actions">
                  <button class="btn btn-primary btn-sm" type="button" data-action="play-offline">${icon("play")} Reproducir</button>
                  <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-offline">${icon("shuffle")} Aleatorio</button>
                  <button class="btn btn-ghost btn-sm" type="button" data-action="clear-offline">${icon("trash")} Vaciar</button>
                </div>`
              : ""
          }
        </div>
        ${downloadsHtml}
      </section>
      </section>
      <section class="lists-section" aria-labelledby="historyHeading">
        <div class="section-head">
          <div>
            <p class="eyebrow">Escuchado hace poco</p>
            <h2 id="historyHeading">Historial</h2>
          </div>
          ${
            history.length
              ? `<button class="btn btn-ghost btn-sm" type="button" data-action="clear-history">${icon("trash")} Vaciar</button>`
              : ""
          }
        </div>
        ${historyHtml}
      </section>
    </div>`;
}

let playlistFilterQuery = "";
let playlistFilterId = "";

function playlistDetailHtml(playlist) {
  if (playlistFilterId !== playlist.id) {
    playlistFilterId = playlist.id;
    playlistFilterQuery = "";
  }
  const count = playlist.tracks.length;
  const dur = totalDuration(playlist.tracks);
  const hasTracks = count > 0;
  const pendingDl = playlist.tracks.filter((t) => t?.uid && !isOfflineSaved(t.uid)).length;
  const q = playlistFilterQuery.trim();
  const visibleTracks = q ? playlist.tracks.filter((t) => matchesLibraryQuery(t, q)) : playlist.tracks;
  const plKey = `playlist:${playlist.id}`;
  const plPg = paginateItems(visibleTracks, plKey);
  const offset = (plPg.page - 1) * LIST_PAGE_SIZE;
  const listHtml = !hasTracks
    ? emptyState({
        iconName: "music",
        title: "Esta lista está vacía",
        text: "Busca canciones y pulsa el icono de lista para añadirlas aquí.",
        actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-nav="discover">${icon("compass")} Descubrir música</button>
          <button class="btn btn-ghost btn-sm" type="button" data-nav="search">${icon("search")} Buscar</button>`,
        extraClass: "empty-state--compact",
      })
    : !visibleTracks.length
      ? emptyState({
          iconName: "search",
          title: `Sin coincidencias para «${q}»`,
          text: "No hay canciones en esta lista que coincidan con esa búsqueda.",
          actionHtml: `<button class="btn btn-ghost btn-sm" type="button" data-action="clear-playlist-filter">${icon("close")} Limpiar filtro</button>`,
          extraClass: "empty-state--compact",
        })
      : `${trackList(plPg.slice, {
          removePlaylistId: playlist.id,
          reorderPlaylistId: q ? "" : playlist.id,
          indexOffset: offset,
          totalCount: visibleTracks.length,
        })}${paginationBarHtml(plKey, plPg, "playlists")}`;

  const filterHtml =
    count > 8
      ? `<div class="playlist-filter-bar">
          <span class="playlist-filter-icon" aria-hidden="true">${icon("search")}</span>
          <input id="playlistFilterInput" class="playlist-filter-input" type="search" value="${escapeHtml(playlistFilterQuery)}" placeholder="Buscar dentro de «${escapeHtml(playlist.name)}»…" aria-label="Buscar dentro de la lista" autocomplete="off">
          ${q ? `<button class="icon-btn" type="button" data-action="clear-playlist-filter" aria-label="Limpiar filtro">${icon("close")}</button>` : ""}
        </div>`
      : "";

  return `
    <button class="back-link" type="button" data-action="close-playlist">${icon("chevronLeft")} Todas las listas</button>
    <div class="playlist-hero">
      ${playlistMosaic(playlist, "playlist-hero-cover")}
      <div class="playlist-hero-info">
        <p class="eyebrow">Lista personal</p>
        <h2 class="playlist-hero-title">${escapeHtml(playlist.name)}</h2>
        <p class="playlist-hero-meta">${count} ${count === 1 ? "canción" : "canciones"}${hasTracks && dur > 0 ? ` · ${fmtTotal(dur)}` : ""} · Creada ${escapeHtml(timeAgo(playlist.createdAt))}</p>
        <div class="playlist-hero-actions">
          <button class="btn btn-primary" type="button" data-action="play-playlist" data-playlist-id="${escapeHtml(playlist.id)}" ${hasTracks ? "" : "disabled"}>${icon("play")} Reproducir</button>
          <button class="btn btn-ghost" type="button" data-action="shuffle-playlist" data-playlist-id="${escapeHtml(playlist.id)}" ${hasTracks ? "" : "disabled"}>${icon("shuffle")} Aleatorio</button>
          <button class="btn btn-ghost" type="button" data-action="download-playlist" data-playlist-id="${escapeHtml(playlist.id)}" ${pendingDl > 0 ? "" : "disabled"}>${pendingDl === 0 && hasTracks ? icon("check") : icon("download")} ${pendingDl === 0 && hasTracks ? "Descargada" : "Descargar lista"}</button>
          <button class="btn btn-ghost" type="button" data-action="share-playlist" data-playlist-id="${escapeHtml(playlist.id)}" ${hasTracks ? "" : "disabled"}>${icon("sparkle")} Compartir</button>
          <button class="btn btn-ghost" type="button" data-action="rename-playlist" data-playlist-id="${escapeHtml(playlist.id)}">${icon("settings")} Renombrar</button>
          <button class="btn btn-ghost btn-danger" type="button" data-action="delete-playlist" data-playlist-id="${escapeHtml(playlist.id)}">${icon("trash")} Eliminar</button>
        </div>
      </div>
    </div>
    ${filterHtml}
    <div class="playlist-tracks" data-context="playlist:${escapeHtml(playlist.id)}">
      ${listHtml}
    </div>`;
}

function renderPlaylists() {
  if (!dom.playlistsBody) return;
  const openId = state.playlistsUI.openId;
  const playlist = openId ? getPlaylist(openId) : null;
  if (openId && !playlist) {
    state.playlistsUI.openId = null;
  }
  const activeEl = document.activeElement;
  const restoreFilterFocus = activeEl?.id === "playlistFilterInput";
  const caretPos = restoreFilterFocus ? activeEl.selectionStart : null;
  dom.playlistsBody.innerHTML = playlist ? playlistDetailHtml(playlist) : playlistsOverviewHtml();
  emit("views:rendered", { view: "playlists" });

  if (restoreFilterFocus) {
    const inp = dom.playlistsBody?.querySelector("#playlistFilterInput");
    if (inp instanceof HTMLInputElement) {
      inp.focus();
      if (typeof caretPos === "number") inp.setSelectionRange(caretPos, caretPos);
    }
  } else if (!playlist && state.playlistsUI.showForm) {
    requestAnimationFrame(() => {
      dom.playlistsBody?.querySelector("#playlistNameInput")?.focus();
    });
  }
}

function focusNewPlaylistInput() {
  requestAnimationFrame(() => {
    dom.playlistsBody?.querySelector("#playlistNameInput")?.focus();
  });
}

function openPlaylist(id) {
  if (!getPlaylist(id)) return;
  state.playlistsUI.openId = id;
  state.playlistsUI.showForm = false;
  renderPlaylists();
  window.scrollTo({ top: 0, behavior: "auto" });
}

/* ------------------------------ Navegacion y eventos ---------------------------- */

export function navigateTo(view) {
  const target = VIEWS.includes(view) ? view : "discover";
  if (target === "playlists" && state.view === "playlists" && state.playlistsUI.openId) {
    state.playlistsUI.openId = null;
    state.playlistsUI.showForm = false;
    renderPlaylists();
    window.scrollTo({ top: 0, behavior: "auto" });
    return;
  }
  if (location.hash === `#${target}`) {
    showView(target);
  } else {
    location.hash = target;
  }
}

export function showView(requested) {
  const view = VIEWS.includes(requested) ? requested : "discover";
  const previous = state.view;
  const changed = previous !== view;
  if (changed && previous === "playlists") {
    state.playlistsUI.openId = null;
    state.playlistsUI.showForm = false;
  }
  state.view = view;

  document.querySelectorAll(".view[data-view]").forEach((section) => {
    const active = section.dataset.view === view;
    section.hidden = !active;
    section.classList.toggle("is-active", active);
  });

  document.querySelectorAll("[data-nav]").forEach((btn) => {
    const active = btn.dataset.nav === view;
    btn.classList.toggle("is-active", active);
    if (active) btn.setAttribute("aria-current", "page");
    else btn.removeAttribute("aria-current");
  });

  document.title = `${VIEW_TITLES[view] || "Descubrir"} · Sonora`;

  if (changed) window.scrollTo({ top: 0, behavior: "auto" });

  if (view === "discover") {
    if (!state.discover.tracks.length && !state.discover.loading && !state.discover.error) loadDiscover();
    loadForYou();
  } else if (view === "search") {
    const pendingRun = state.search.query.trim().length >= 2 && !state.search.ran && !state.search.loading;
    if (pendingRun) runSearch();
    else renderSearch();
    if (changed && window.matchMedia("(min-width: 900px)").matches) {
      requestAnimationFrame(() => dom.searchInput?.focus({ preventScroll: true }));
    }
  } else if (view === "library") {
    renderLibrary();
  } else if (view === "favorites") {
    renderFavorites();
  } else if (view === "playlists") {
    renderPlaylists();
  }

  emit("viewchange", { view, previous });
}

function onSearchValueChanged(rawValue) {
  const value = String(rawValue ?? "");
  state.search.query = value;
  if (dom.searchClear) dom.searchClear.hidden = !value;
  searchDebounce?.cancel();
  suggestDebounce?.cancel();
  searchAbort?.abort();
  searchAbort = null;
  if (value.trim().length < 2) {
    resetSearchResults();
    if (value.trim().length === 1) suggestDebounce?.();
    else closeSuggestDropdown();
    renderSearch();
    return;
  }
  suggestDebounce?.();
  // Si el usuario no navega sugerencias, lanzamos búsqueda automática tras una pausa breve.
  searchDebounce?.();
}

function clearSearch({ focus = true } = {}) {
  searchDebounce?.cancel();
  suggestDebounce?.cancel();
  searchAbort?.abort();
  suggestAbort?.abort();
  collectionAbort?.abort();
  searchAbort = null;
  closeSuggestDropdown();
  state.search.query = "";
  state.search.filter = "all";
  if (dom.searchInput) dom.searchInput.value = "";
  if (dom.searchClear) dom.searchClear.hidden = true;
  resetSearchResults();
  renderSearch();
  if (focus) dom.searchInput?.focus({ preventScroll: true });
}

function handleClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  if (suggestState.open && dom.searchBoxWrap && !dom.searchBoxWrap.contains(target)) {
    closeSuggestDropdown();
  }

  const removeSuggestRecentBtn = target.closest("[data-suggest-remove-recent]");
  if (removeSuggestRecentBtn) {
    event.preventDefault();
    const term = removeSuggestRecentBtn.dataset.suggestRemoveRecent || "";
    if (term) {
      removeRecentSearch(term);
      dom.searchInput?.focus({ preventScroll: true });
      loadSuggestions(state.search.query);
    }
    return;
  }

  const fillBtn = target.closest("[data-suggest-fill]");
  if (fillBtn) {
    event.preventDefault();
    const term = fillBtn.dataset.suggestFill || "";
    if (term && dom.searchInput) {
      state.search.query = term;
      dom.searchInput.value = term;
      if (dom.searchClear) dom.searchClear.hidden = false;
      dom.searchInput.focus({ preventScroll: true });
      loadSuggestions(term);
    }
    return;
  }

  const suggestPlayBtn = target.closest("[data-suggest-play-uid]");
  if (suggestPlayBtn) {
    event.preventDefault();
    const uid = suggestPlayBtn.dataset.suggestPlayUid || "";
    const found = suggestState.items.find((it) => it.type === "local" && it.track?.uid === uid);
    closeSuggestDropdown();
    if (found?.track) {
      playList([found.track], 0);
      dom.searchInput?.blur();
    }
    return;
  }

  const filterBtn = target.closest("[data-search-filter]");
  if (filterBtn) {
    const nextFilter = filterBtn.dataset.searchFilter || "all";
    if (state.search.filter !== nextFilter) {
      state.search.filter = nextFilter;
      updateSearchFilterChips();
      if (state.search.query.trim().length >= 2) {
        runSearch();
      }
    }
    return;
  }

  const openColBtn = target.closest("[data-open-collection]");
  if (openColBtn) {
    const cid = openColBtn.dataset.openCollection || "";
    if (cid) openSearchCollection(cid);
    return;
  }

  const navEl = target.closest("[data-nav]");
  if (navEl) {
    event.preventDefault();
    navigateTo(navEl.dataset.nav || "discover");
    return;
  }

  const libTabBtn = target.closest("[data-library-tab]");
  if (libTabBtn) {
    const nextTab = libTabBtn.dataset.libraryTab || "downloads";
    if (libraryTab !== nextTab) {
      libraryTab = nextTab;
      renderLibrary();
    }
    return;
  }

  const moodBtn = target.closest("[data-home-mood]");
  if (moodBtn) {
    const moodId = moodBtn.dataset.homeMood || "";
    const nextMood = state.home.mood === moodId ? "" : moodId;
    loadHomeMood(nextMood);
    return;
  }

  const removeRecentBtn = target.closest("[data-remove-recent]");
  if (removeRecentBtn) {
    removeRecentSearch(removeRecentBtn.dataset.removeRecent || "");
    renderSearch();
    return;
  }

  const suggestionBtn = target.closest("[data-suggestion]");
  if (suggestionBtn) {
    applySuggestion(suggestionBtn.dataset.suggestion || "");
    return;
  }

  const actionEl = target.closest("[data-action]");
  if (!actionEl) return;
  const action = actionEl.dataset.action;
  switch (action) {
    case "retry-discover":
      if (state.home.mood) loadHomeMood(state.home.mood);
      else {
        loadDiscover();
        loadForYou({ force: true });
      }
      break;
    case "refresh-foryou":
      loadForYou({ force: true });
      break;
    case "play-quick-picks": {
      const list = getQuickPicksList();
      if (list.length) playList(list, 0);
      break;
    }
    case "play-session-vibe": {
      const list = state.home.sessionVibeTracks || [];
      if (list.length) playList(list, 0);
      break;
    }
    case "play-listen-again": {
      const list = getListenAgainList();
      if (list.length) playList(list, 0);
      break;
    }
    case "play-cluster-mix": {
      const cid = actionEl.dataset.clusterId || "";
      const cluster = renderedClusters.find((c) => c.id === cid);
      if (cluster?.tracks?.length) {
        if (cluster.tracks.length >= 6) playList(cluster.tracks, 0);
        else playTrackAsMix(cluster.seedTrack || cluster.tracks[0]);
      }
      break;
    }
    case "play-mixes": {
      const list = getMixesList(getQuickPicksList());
      if (list.length) playList(list, 0);
      break;
    }
    case "play-regional-trends": {
      const dismissed = state.taste.dismissed || {};
      const list = (state.discover.tracks || []).filter((t) => t && !dismissed[t.uid]);
      if (list.length) playList(list, 0);
      break;
    }
    case "cycle-library-sort": {
      const order = ["plays", "recent", "az"];
      librarySort = order[(order.indexOf(librarySort) + 1) % order.length];
      renderLibrary();
      break;
    }
    case "new-playlist-from-lib": {
      state.playlistsUI.openId = null;
      state.playlistsUI.showForm = true;
      navigateTo("playlists");
      requestAnimationFrame(() => focusNewPlaylistInput());
      break;
    }
    case "open-playlist-from-lib": {
      const id = actionEl.dataset.playlistId || "";
      if (id) {
        state.playlistsUI.openId = id;
        state.playlistsUI.showForm = false;
        navigateTo("playlists");
      }
      break;
    }
    case "play-library-artist": {
      const key = actionEl.dataset.artistKey || "";
      const artist = getLibraryArtists().find((a) => a.name.toLowerCase() === key);
      if (artist?.tracks.length) playList(artist.tracks, 0);
      break;
    }
    case "retry-search":
      runSearch();
      break;
    case "clear-search":
      clearSearch();
      break;
    case "play-favorites": {
      const tracks = favoriteTracks();
      if (tracks.length) playList(tracks, 0);
      break;
    }
    case "shuffle-favorites": {
      const tracks = favoriteTracks();
      if (tracks.length) playShuffled(tracks);
      break;
    }
    case "fav-download-all": {
      runFavoritesBatchDownload(favoriteTracks());
      break;
    }
    case "fav-toggle-select": {
      favSelectMode = !favSelectMode;
      if (!favSelectMode) favSelectedUids.clear();
      renderFavorites();
      break;
    }
    case "fav-toggle-item": {
      const uid = actionEl.dataset.uid || "";
      if (uid) {
        if (favSelectedUids.has(uid)) favSelectedUids.delete(uid);
        else favSelectedUids.add(uid);
        renderFavorites();
      }
      break;
    }
    case "fav-select-page": {
      const pg = paginateItems(favoriteTracks(), "favorites");
      for (const t of pg.slice) {
        if (t?.uid && !isOfflineSaved(t.uid)) favSelectedUids.add(t.uid);
      }
      renderFavorites();
      break;
    }
    case "fav-select-pending": {
      for (const t of favoriteTracks()) {
        if (t?.uid && !isOfflineSaved(t.uid)) favSelectedUids.add(t.uid);
      }
      renderFavorites();
      break;
    }
    case "fav-select-clear": {
      favSelectedUids.clear();
      renderFavorites();
      break;
    }
    case "fav-download-selected": {
      const selected = favoriteTracks().filter((t) => favSelectedUids.has(t.uid));
      runFavoritesBatchDownload(selected);
      break;
    }
    case "toggle-new-playlist":
      state.playlistsUI.openId = null;
      state.playlistsUI.showForm = true;
      renderPlaylists();
      focusNewPlaylistInput();
      break;
    case "cancel-new-playlist":
      state.playlistsUI.showForm = false;
      renderPlaylists();
      break;
    case "open-playlist":
      openPlaylist(actionEl.dataset.playlistId || "");
      break;
    case "close-playlist":
      state.playlistsUI.openId = null;
      state.playlistsUI.showForm = false;
      renderPlaylists();
      window.scrollTo({ top: 0, behavior: "auto" });
      break;
    case "play-playlist": {
      const playlist = getPlaylist(actionEl.dataset.playlistId || "");
      if (playlist?.tracks.length) playList(playlist.tracks, 0);
      break;
    }
    case "shuffle-playlist": {
      const playlist = getPlaylist(actionEl.dataset.playlistId || "");
      if (playlist?.tracks.length) playShuffled(playlist.tracks);
      break;
    }
    case "rename-playlist": {
      const playlist = getPlaylist(actionEl.dataset.playlistId || "");
      if (!playlist) break;
      sonoraPrompt({
        eyebrow: "Editar lista",
        title: "Renombrar lista",
        message: "Escribe el nuevo nombre para esta lista:",
        defaultValue: playlist.name,
        placeholder: "Nombre de la lista",
        confirmText: "Guardar nombre",
        cancelText: "Cancelar",
        maxLength: 60,
      }).then((nextName) => {
        if (nextName && renamePlaylist(playlist.id, nextName)) {
          toast(`Lista renombrada a «${nextName.trim()}»`, "success", 2400);
        }
      });
      break;
    }
    case "playlist-move-up": {
      const playlistId = actionEl.dataset.playlistId || "";
      const idx = Number(actionEl.dataset.playlistIndex);
      if (playlistId && Number.isInteger(idx) && idx > 0) {
        movePlaylistTrack(playlistId, idx, idx - 1);
      }
      break;
    }
    case "playlist-move-down": {
      const playlistId = actionEl.dataset.playlistId || "";
      const idx = Number(actionEl.dataset.playlistIndex);
      const pl = getPlaylist(playlistId);
      if (pl && Number.isInteger(idx) && idx < pl.tracks.length - 1) {
        movePlaylistTrack(playlistId, idx, idx + 1);
      }
      break;
    }
    case "clear-playlist-filter": {
      playlistFilterQuery = "";
      renderPlaylists();
      break;
    }
    case "quick-open-favs": {
      libraryTab = "favorites";
      navigateTo("library");
      break;
    }
    case "quick-open-offline": {
      const np = document.getElementById("nowPlaying");
      if (np && np.open) np.close();
      libraryTab = "downloads";
      navigateTo("library");
      break;
    }
    case "delete-playlist": {
      const playlist = getPlaylist(actionEl.dataset.playlistId || "");
      if (!playlist) break;
      sonoraConfirm({
        eyebrow: "Mis listas",
        title: `¿Eliminar la lista «${playlist.name}»?`,
        message: "Esta acción no se puede deshacer. Tus canciones descargadas y favoritos se conservan.",
        confirmText: "Eliminar lista",
        cancelText: "Cancelar",
        danger: true,
      }).then((ok) => {
        if (!ok) return;
        state.playlistsUI.openId = null;
        deletePlaylist(playlist.id);
        toast("Lista eliminada", "info");
      });
      break;
    }
    case "remove-from-playlist": {
      const playlistId = actionEl.dataset.playlistId || "";
      const uid = actionEl.dataset.uid || "";
      if (removeFromPlaylist(playlistId, uid)) toast("Canción quitada de la lista", "info", 2200);
      break;
    }
    case "clear-history": {
      if (!state.history.length) break;
      sonoraConfirm({
        eyebrow: "Historial",
        title: "¿Vaciar todo el historial de escucha?",
        message: "Se borrarán las canciones recientes del historial. Tus favoritos y listas no cambian.",
        confirmText: "Vaciar historial",
        cancelText: "Cancelar",
        danger: true,
      }).then((ok) => {
        if (!ok) return;
        clearHistory();
        toast("Historial vaciado", "info");
      });
      break;
    }
    case "play-offline": {
      const tracks = sortLibraryTracks(filteredOfflineTracks());
      if (tracks.length) playList(tracks, 0);
      break;
    }
    case "shuffle-offline": {
      const tracks = sortLibraryTracks(filteredOfflineTracks());
      if (tracks.length) playShuffled(tracks);
      break;
    }
    case "clear-library-search": {
      libraryQuery = "";
      if (dom.librarySearchInput) {
        dom.librarySearchInput.value = "";
        dom.librarySearchInput.focus({ preventScroll: true });
      }
      renderLibrary();
      break;
    }
    case "cancel-offline": {
      const uid = actionEl.dataset.uid || "";
      if (uid && cancelOfflineDownload(uid)) {
        renderLibraryDownloads();
      }
      break;
    }
    case "clear-offline": {
      const tracks = offlineTracks();
      if (!tracks.length) break;
      sonoraConfirm({
        eyebrow: "Descargas sin conexión",
        title: "¿Borrar todas las canciones descargadas?",
        message: `Se liberará el espacio de ${tracks.length} ${tracks.length === 1 ? "canción" : "canciones"} guardadas sin internet.`,
        confirmText: "Vaciar descargas",
        cancelText: "Cancelar",
        danger: true,
      }).then((ok) => {
        if (!ok) return;
        clearAllOffline().then(() => toast("Descargas eliminadas", "info"));
      });
      break;
    }
    case "search-load-more": {
      loadMoreSearchResults();
      break;
    }
    case "close-collection": {
      collectionAbort?.abort();
      const returnView = !state.search.openArtist ? state.search.collectionReturnView : "";
      state.search.openCollection = null;
      state.search.collectionLoading = false;
      state.search.collectionError = null;
      state.search.collectionReturnView = "";
      if (returnView && returnView !== "search") {
        navigateTo(returnView);
      } else {
        renderSearch();
      }
      break;
    }
    case "play-collection": {
      const col = state.search.openCollection;
      const tracks = col?.tracks || [];
      if (tracks.length) {
        playList(tracks, 0);
        toast(`Reproduciendo ${col?.kind === "album" ? "álbum" : "lista"} (${tracks.length} canciones en cola)`, "info", 2400);
      }
      break;
    }
    case "shuffle-collection": {
      const tracks = state.search.openCollection?.tracks || [];
      if (tracks.length) playShuffled(tracks);
      break;
    }
    case "download-collection": {
      const col = state.search.openCollection;
      const tracks = col?.tracks || [];
      runCollectionBatchDownload(tracks, col?.title || (col?.kind === "album" ? "este álbum" : "esta lista"));
      break;
    }
    case "download-playlist": {
      const playlist = getPlaylist(actionEl.dataset.playlistId || "");
      if (playlist?.tracks?.length) {
        runCollectionBatchDownload(playlist.tracks, playlist.name);
      }
      break;
    }
    case "share-playlist": {
      const playlist = getPlaylist(actionEl.dataset.playlistId || "");
      if (playlist) sharePlaylistWithCode(playlist);
      break;
    }
    case "import-shared-playlist": {
      importSharedPlaylistByCode();
      break;
    }
    case "import-local-audio": {
      document.getElementById("importLocalAudioInput")?.click();
      break;
    }
    case "close-artist": {
      artistAbort?.abort();
      const returnView = state.search.artistReturnView;
      state.search.openArtist = null;
      state.search.artistLoading = false;
      state.search.artistError = null;
      state.search.artistReturnView = "";
      if (returnView && returnView !== "search" && !state.search.ran) {
        navigateTo(returnView);
      } else {
        renderSearch();
      }
      break;
    }
    case "play-artist": {
      const songs = state.search.openArtist?.songs || [];
      if (songs.length) playList(songs, 0);
      break;
    }
    case "shuffle-artist": {
      const songs = state.search.openArtist?.songs || [];
      if (songs.length) playShuffled(songs);
      break;
    }
    case "radio-artist": {
      const songs = state.search.openArtist?.songs || [];
      if (songs.length) {
        playTrackAsMix(songs[0]);
        toast(`Creando radio de ${state.search.openArtist?.name || "artista"}…`, "info", 2400);
      }
      break;
    }
    case "page-prev":
    case "page-next": {
      event.preventDefault();
      event.stopPropagation();
      const key = actionEl.dataset.pageKey || "";
      const viewName = actionEl.dataset.pageView || "";
      if (!key) break;
      const cur = Math.trunc(Number(listPages.get(key)) || 1);
      const next = action === "page-next" ? cur + 1 : Math.max(1, cur - 1);
      listPages.set(key, next);
      if (viewName === "favorites") renderFavorites();
      else if (viewName === "library") renderLibrary();
      else if (viewName === "playlists") renderPlaylists();
      else if (viewName === "search") renderSearch();
      window.scrollTo({ top: 0, behavior: "smooth" });
      break;
    }
    default:
      break;
  }
}

function handleSubmit(event) {
  const form = event.target;
  if (!(form instanceof HTMLFormElement)) return;

  if (form.id === "searchForm") {
    event.preventDefault();
    searchDebounce?.cancel();
    suggestDebounce?.cancel();
    closeSuggestDropdown();
    state.search.query = dom.searchInput?.value || "";
    resetSearchResults();
    runSearch();
    dom.searchInput?.blur();
    return;
  }

  if (form.id === "librarySearchForm") {
    event.preventDefault();
    dom.librarySearchInput?.blur();
    return;
  }

  if (form.id === "playlistForm") {
    event.preventDefault();
    const input = form.querySelector("#playlistNameInput");
    if (!(input instanceof HTMLInputElement)) return;
    const name = input.value.trim();
    if (!name) {
      input.setCustomValidity("Escribe un nombre para la lista.");
      input.reportValidity();
      return;
    }
    input.setCustomValidity("");
    state.playlistsUI.showForm = false;
    const created = createPlaylist(name);
    if (created) {
      toast(`Lista «${created.name}» creada`, "success");
      openPlaylist(created.id);
    }
  }
}

function handleInput(event) {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;

  if (target.id === "searchInput") {
    onSearchValueChanged(target.value);
    return;
  }

  if (target.id === "librarySearchInput" && target instanceof HTMLInputElement) {
    libraryQuery = target.value;
    renderLibrary();
    return;
  }

  if (target.id === "playlistNameInput" && target instanceof HTMLInputElement) {
    target.setCustomValidity("");
  }
}

function handleNativeSearch(event) {
  const target = event.target;
  if (target instanceof HTMLInputElement && target.id === "searchInput") {
    onSearchValueChanged(target.value);
  } else if (target instanceof HTMLInputElement && target.id === "librarySearchInput") {
    libraryQuery = target.value;
    renderLibrary();
  }
}

export function initViews() {
  Object.assign(dom, {
    homeMoods: document.getElementById("homeMoods"),
    quickPicksTitle: document.getElementById("quickPicksTitle"),
    quickPicksEyebrow: document.getElementById("quickPicksEyebrow"),
    quickPicksGrid: document.getElementById("quickPicksGrid"),
    refreshForYouBtn: document.getElementById("refreshForYouBtn"),
    playQuickPicksBtn: document.getElementById("playQuickPicksBtn"),
    sessionVibeSection: document.getElementById("sessionVibeSection"),
    sessionVibeEyebrow: document.getElementById("sessionVibeEyebrow"),
    sessionVibeTitle: document.getElementById("sessionVibeTitle"),
    sessionVibeGrid: document.getElementById("sessionVibeGrid"),
    listenAgainSection: document.getElementById("listenAgainSection"),
    listenAgainGrid: document.getElementById("listenAgainGrid"),
    clusterMixesGrid: document.getElementById("clusterMixesGrid"),
    mixesEyebrow: document.getElementById("mixesEyebrow"),
    mixesTitle: document.getElementById("mixesTitle"),
    mixesGrid: document.getElementById("mixesGrid"),
    playMixesBtn: document.getElementById("playMixesBtn"),
    regionalTrendsSection: document.getElementById("regionalTrendsSection"),
    regionalTrendsGrid: document.getElementById("regionalTrendsGrid"),
    searchBoxWrap: document.getElementById("searchBoxWrap"),
    searchForm: document.getElementById("searchForm"),
    searchInput: document.getElementById("searchInput"),
    searchClear: document.getElementById("searchClear"),
    searchSuggestDropdown: document.getElementById("searchSuggestDropdown"),
    searchFilters: document.getElementById("searchFilters"),
    searchMeta: document.getElementById("searchMeta"),
    searchNotice: document.getElementById("searchNotice"),
    searchIntro: document.getElementById("searchIntro"),
    searchResults: document.getElementById("searchResults"),
    libraryTabs: document.getElementById("libraryTabs"),
    librarySearchForm: document.getElementById("librarySearchForm"),
    librarySearchInput: document.getElementById("librarySearchInput"),
    librarySearchClear: document.getElementById("librarySearchClear"),
    libraryDownloads: document.getElementById("libraryDownloads"),
    libraryBody: document.getElementById("libraryBody"),
    favoritesBody: document.getElementById("favoritesBody"),
    playlistsBody: document.getElementById("playlistsBody"),
  });

  searchDebounce = debounce(() => {
    if (suggestState.open || suggestPending) return;
    runSearch();
  }, 460);

  suggestDebounce = debounce(() => {
    loadSuggestions(state.search.query);
  }, 130);

  dom.searchInput?.addEventListener("focus", () => {
    const q = (dom.searchInput?.value || "").trim();
    if (q.length >= 1) loadSuggestions(q);
  });

  dom.searchInput?.addEventListener("keydown", (event) => {
    if (!suggestState.open || !suggestState.items.length) {
      if (event.key === "Escape") dom.searchInput?.blur();
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      suggestState.activeIndex = (suggestState.activeIndex + 1) % suggestState.items.length;
      renderSuggestDropdown();
      dom.searchSuggestDropdown?.querySelector(".suggest-row.is-active")?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      suggestState.activeIndex = (suggestState.activeIndex - 1 + suggestState.items.length) % suggestState.items.length;
      renderSuggestDropdown();
      dom.searchSuggestDropdown?.querySelector(".suggest-row.is-active")?.scrollIntoView({ block: "nearest" });
    } else if (event.key === "Escape") {
      event.preventDefault();
      closeSuggestDropdown();
    } else if (event.key === "Enter" && suggestState.activeIndex >= 0) {
      event.preventDefault();
      const chosen = suggestState.items[suggestState.activeIndex];
      closeSuggestDropdown();
      if (chosen?.type === "local" && chosen.track) {
        playList([chosen.track], 0);
        dom.searchInput?.blur();
      } else if (chosen?.text) {
        applySuggestion(chosen.text);
      }
    }
  });

  renderHomeMoods();
  renderSearch();

  document.addEventListener("click", handleClick);
  document.addEventListener("submit", handleSubmit);
  document.addEventListener("input", handleInput);
  document.addEventListener("search", handleNativeSearch);

  on("favoriteschange", () => {
    if (state.view === "favorites") renderFavorites();
    if (state.view === "discover" && !state.forYou.tracks.length && !state.forYou.loading && hasTasteData()) {
      loadForYou();
    }
  });

  on("playlistschange", () => {
    if (state.view === "playlists") renderPlaylists();
  });

  on("historychange", () => {
    if (state.view === "playlists" && !state.playlistsUI.openId) renderPlaylists();
    if (state.view === "discover" && !hasTasteData()) renderForYou();
  });

  const refreshHomeLive = debounce(() => {
    if (state.view === "discover") renderHome();
  }, 350);

  on("tastechange", () => {
    if (state.view === "library") renderLibrary();
    if (state.view === "discover") {
      if (!state.forYou.tracks.length && !state.forYou.loading && hasTasteData()) {
        loadForYou();
      } else {
        refreshHomeLive();
      }
    }
  });

  on("foryouchange", () => {
    if (state.view === "discover") {
      renderForYou();
      renderDiscover();
    }
  });

  const refreshActiveView = debounce(() => {
    if (state.view === "library") renderLibrary();
    else if (state.view === "favorites") renderFavorites();
    else if (state.view === "playlists") renderPlaylists();
    else if (state.view === "search") renderSearch();
    else if (state.view === "discover") renderDiscover();
  }, 200);

  on("trackmeta", refreshActiveView);
  on("networkchange", refreshActiveView);

  dom.playlistsBody?.addEventListener("input", (event) => {
    const target = event.target;
    if (target instanceof HTMLInputElement && target.id === "playlistFilterInput") {
      playlistFilterQuery = target.value;
      listPages.delete(`playlist:${playlistFilterId}`);
      renderPlaylists();
    }
  });

  on("offlinechange", () => {
    if (state.view === "discover") renderHomeQuickGrid();
    if (state.view === "library") renderLibrary();
    if (state.view === "favorites") renderFavorites();
    if (state.view === "playlists") renderPlaylists();
    if (state.view === "search" && state.search.openCollection) renderSearch();
  });

  on("offlineprogress", () => {
    if (state.view === "library") renderLibraryDownloads();
  });

  const localAudioInput = document.getElementById("importLocalAudioInput");
  if (localAudioInput) {
    localAudioInput.addEventListener("change", async () => {
      const files = localAudioInput.files ? Array.from(localAudioInput.files) : [];
      localAudioInput.value = "";
      if (!files.length) return;
      toast(`Importando ${files.length} ${files.length === 1 ? "archivo" : "archivos"} de audio…`, "info", 2600);
      const res = await importLocalAudioFiles(files);
      if (res.imported > 0) {
        toast(
          `Listo: ${res.imported} ${res.imported === 1 ? "canción local importada" : "canciones locales importadas"}${res.skipped ? ` (${res.skipped} omitidos)` : ""}`,
          "success",
          4200
        );
        libraryTab = "downloads";
        renderLibrary();
      } else {
        toast("No se pudo importar ningún archivo. Usa MP3, FLAC, M4A, OGG/OPUS o WAV.", "error", 3800);
      }
    });
  }

  on("settingschange", ({ previousBackendUrl, previousDiscoverRegion } = {}) => {
    const regionChanged = previousDiscoverRegion !== undefined && previousDiscoverRegion !== state.settings.discoverRegion;
    if (regionChanged) {
      state.discover.tracks = [];
      if (state.view === "discover") loadDiscover();
    }

    const backendChanged = previousBackendUrl !== undefined && previousBackendUrl !== state.settings.backendUrl;
    if (!backendChanged) return;

    state.backend = { status: "unknown", info: null, error: null, checkedAt: 0 };
    if (state.view === "discover") {
      loadDiscover();
      loadForYou({ force: true });
    }
    if (state.view === "search") renderSearch();

    // Los resultados guardados pueden venir de una fuente que acaba de cambiar.
    const hadSearch = state.search.ran || state.search.loading || Boolean(state.search.searchedQuery);
    if (hadSearch) {
      searchAbort?.abort();
      searchAbort = null;
      const keepQuery = state.search.query;
      resetSearchResults();
      state.search.query = keepQuery;
      if (state.view === "search" && keepQuery.trim().length >= 2) {
        runSearch();
      } else if (state.view === "search") {
        renderSearch();
      }
    }
  });
}

async function runCollectionBatchDownload(tracks, label = "esta colección") {
  const pending = (tracks || []).filter((t) => t?.uid && t.source !== "local" && !isOfflineSaved(t.uid));
  if (!pending.length) {
    toast("Todas las canciones de esta colección ya están descargadas.", "info", 2600);
    return;
  }
  if (isAppOffline()) {
    toast("Necesitas conexión a internet para descargar canciones.", "error", 3000);
    return;
  }
  const approxMb = Math.max(4, Math.round(pending.length * 3.8));
  if (pending.length > 15) {
    const ok = await sonoraConfirm({
      eyebrow: "Descarga sin conexión",
      title: `¿Descargar ${pending.length} canciones de «${label}»?`,
      message: `Ocuparán aproximadamente ${approxMb} MB en este dispositivo para escucharlas sin internet.`,
      confirmText: "Descargar todo",
      cancelText: "Ahora no",
    });
    if (!ok) return;
  }
  toast(
    `Descargando ${pending.length} ${pending.length === 1 ? "canción" : "canciones"} de «${label}»… Puedes ver el progreso en Biblioteca → Descargas.`,
    "info",
    3800
  );
  const summary = await downloadTracksBatch(pending, { concurrency: 1, delayMs: 1000 });
  if (summary.downloaded > 0) {
    const extra = [];
    if (summary.failed > 0) extra.push(`${summary.failed} fallaron`);
    if (summary.cancelled > 0) extra.push(`${summary.cancelled} canceladas`);
    toast(
      `Descarga completa: ${summary.downloaded} ${summary.downloaded === 1 ? "canción guardada" : "canciones guardadas"} de «${label}»${extra.length ? ` (${extra.join(", ")})` : ""}`,
      "success",
      4500
    );
  } else if (summary.failed > 0) {
    toast("No se pudieron descargar las canciones. Comprueba tu conexión.", "error", 3800);
  }
}

async function sharePlaylistWithCode(playlist) {
  if (!playlist?.tracks?.length) {
    toast("Esta lista está vacía.", "info", 2400);
    return;
  }
  if (isAppOffline()) {
    toast("Necesitas internet para generar un código de lista compartida.", "error", 3200);
    return;
  }
  const shareableTracks = playlist.tracks.filter((t) => t?.uid && t.source !== "local");
  if (!shareableTracks.length) {
    toast("Esta lista solo contiene archivos locales de tu dispositivo y no se puede compartir por enlace.", "info", 4000);
    return;
  }
  toast("Cifrando y generando código corto de tu lista…", "info", 2400);
  try {
    const payload = {
      type: "sonora-playlist-v1",
      name: playlist.name,
      tracks: shareableTracks.map((t) => ({
        uid: t.uid,
        id: t.id,
        source: t.source,
        title: t.title,
        artist: t.artist,
        album: t.album || "",
        artwork: t.artwork || "",
        duration: Number(t.duration) || 0,
        streamUrl: t.streamUrl || "",
      })),
    };
    const session = await startP2PBackupShare(payload);
    const formattedCode = `${session.code.slice(0, 3)}-${session.code.slice(3)}`;
    const shareText = `Te comparto mi lista «${playlist.name}» en Sonora (${shareableTracks.length} canciones).\n\nAbre Sonora → Mis listas → Importar código y escribe: ${formattedCode}`;
    let shared = false;
    if (navigator.share) {
      try {
        await navigator.share({ title: `Lista Sonora: ${playlist.name}`, text: shareText });
        shared = true;
      } catch {
        /* usuario cerró el diálogo nativo; copiamos al portapapeles */
      }
    }
    if (!shared && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(shareText);
        toast(`Código ${formattedCode} copiado al portapapeles. Pégalo en WhatsApp.`, "success", 5200);
        return;
      } catch {
        /* fallback modal Sonora */
      }
    }
    if (!shared) {
      await sonoraPrompt({
        eyebrow: "Lista lista para compartir",
        title: `Código de «${playlist.name}»`,
        message: "Copia este código y envíalo por WhatsApp. Quien lo reciba solo abre Sonora → Mis listas → Importar código:",
        defaultValue: formattedCode,
        confirmText: "Listo",
        cancelText: "",
      });
    }
  } catch (err) {
    toast(err?.message || "No se pudo compartir la lista. Intenta de nuevo.", "error", 4000);
  }
}

async function importSharedPlaylistByCode() {
  if (isAppOffline()) {
    toast("Necesitas conexión a internet para importar una lista por código.", "error", 3200);
    return;
  }
  const raw = await sonoraPrompt({
    eyebrow: "Importar lista",
    title: "Escribe el código compartido",
    message: "Introduce el código de 6 letras o números que te enviaron (por ejemplo, K7M-4P9):",
    placeholder: "K7M-4P9",
    confirmText: "Importar lista",
    cancelText: "Cancelar",
    maxLength: 24,
  });
  if (!raw || !raw.trim()) return;
  toast("Descargando y descifrando lista…", "info", 2400);
  try {
    const payload = await receiveP2PBackup(raw.trim());
    if (payload?.type !== "sonora-playlist-v1" || !Array.isArray(payload.tracks) || !payload.tracks.length) {
      toast("Ese código no corresponde a una lista compartida válida.", "error", 3800);
      return;
    }
    const created = createPlaylist(String(payload.name || "Lista importada").slice(0, 50));
    let added = 0;
    for (const t of payload.tracks) {
      if (t?.uid && t.title && addToPlaylist(created.id, t)) added += 1;
    }
    toast(`Lista «${created.name}» importada con ${added} ${added === 1 ? "canción" : "canciones"}.`, "success", 4200);
    navigateTo("playlists");
    openPlaylist(created.id);
  } catch (err) {
    toast(err?.message || "No se pudo importar la lista. Revisa el código e intenta de nuevo.", "error", 4200);
  }
}
