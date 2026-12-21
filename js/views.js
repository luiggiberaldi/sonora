// Sonora — vistas: Descubrir (YouTube), Buscar, Favoritos y Mis listas.

import {
  SEARCH_SOURCES,
  SEARCH_SUGGESTIONS,
  VIEWS,
  VIEW_TITLES,
  YOUTUBE_GENRES,
  YOUTUBE_TIMES,
} from "./config.js";
import { debounce, escapeHtml, fmtCount, fmtTime, timeAgo } from "./utils.js";
import { icon } from "./icons.js";
import {
  state,
  clearHistory,
  createPlaylist,
  deletePlaylist,
  favoriteTracks,
  getPlaylist,
  getTrackPlays,
  hasStrongTaste,
  offlineTracks,
  readViewCache,
  recordGenrePick,
  removeFromPlaylist,
  saveSettings,
  toggleFavorite,
  writeViewCache,
} from "./store.js";
import {
  cancelOfflineDownload,
  clearAllOffline,
  formatBytes,
  formatSpeed,
  getActiveDownloads,
  totalOfflineBytes,
} from "./offline.js";
import {
  apiErrorMessage,
  fetchYouTubeDiscover,
  searchLocal,
} from "./api.js";
import {
  SOURCE_LABEL,
  artBox,
  emptyState,
  errorState,
  likeButton,
  notice,
  skeletonCards,
  skeletonRows,
  sourcePill,
  toast,
  trackCard,
  trackList,
  trackRow,
} from "./ui.js";
import { emit, on } from "./bus.js";
import { playList, playShuffled } from "./audio.js";
import { buildForYou, hasTasteData } from "./recommender.js";

const dom = {};

/* ---------------------------------- Descubrir --------------------------------- */

let discoverAbort = null;

function orderedDiscoverGenres() {
  const mode = state.settings.discoverMode || "personalized";
  if (mode !== "personalized") return YOUTUBE_GENRES;
  const genreStats = state.taste.genres || {};
  const allChip = YOUTUBE_GENRES.find((g) => !g.value);
  const rest = YOUTUBE_GENRES.filter((g) => g.value);
  const scoreFor = (g) => {
    const byVal = genreStats[g.value]?.plays || 0;
    const byLabel = genreStats[g.label]?.plays || 0;
    return byVal + byLabel;
  };
  const preferred = rest.filter((g) => scoreFor(g) > 0).sort((a, b) => scoreFor(b) - scoreFor(a));
  const others = rest.filter((g) => scoreFor(g) === 0);
  return [...(allChip ? [allChip] : []), ...preferred, ...others];
}

function renderDiscoverControls() {
  dom.timeSeg.innerHTML = YOUTUBE_TIMES.map(
    (t) => `<button class="seg-btn" type="button" data-audius-time="${t.value}" aria-pressed="${state.discover.time === t.value}">${t.label}</button>`
  ).join("");
  dom.audiusGenres.innerHTML = orderedDiscoverGenres()
    .map(
      (g) =>
        `<button class="chip" type="button" data-audius-genre="${escapeHtml(g.value)}" aria-pressed="${state.discover.genre === g.value}">${escapeHtml(g.label)}</button>`
    )
    .join("");
  updateDiscoverModeControls();
}

function updateDiscoverModeControls() {
  const mode = state.settings.discoverMode || "personalized";
  dom.discoverModeSeg?.querySelectorAll("[data-discover-mode]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.discoverMode === mode));
  });
}

function shouldUsePersonalHero() {
  return (
    (state.settings.discoverMode || "personalized") === "personalized" &&
    !state.discover.genre &&
    hasStrongTaste() &&
    state.forYou.tracks.length > 0
  );
}

function updateDiscoverControls() {
  dom.timeSeg?.querySelectorAll("[data-audius-time]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.audiusTime === state.discover.time));
  });
  dom.audiusGenres?.querySelectorAll("[data-audius-genre]").forEach((btn) => {
    btn.setAttribute("aria-pressed", String(btn.dataset.audiusGenre === state.discover.genre));
  });
}

function featureCard(track, { isPersonal = false } = {}) {
  const uid = escapeHtml(track.uid);
  const title = escapeHtml(track.title);
  const sourceLabel = SOURCE_LABEL[track.source] || "la fuente";
  const tags = [];
  if (track.genre) tags.push(`<span class="meta-chip">${escapeHtml(track.genre)}</span>`);
  if (track.mood) tags.push(`<span class="meta-chip">${escapeHtml(track.mood)}</span>`);
  if (track.playCount) tags.push(`<span class="meta-chip">${escapeHtml(fmtCount(track.playCount))} reproducciones</span>`);
  const link = track.pageUrl
    ? `<a class="text-link" href="${escapeHtml(track.pageUrl)}" target="_blank" rel="noopener noreferrer">Ver en ${sourceLabel} ${icon("external")}</a>`
    : "";
  const eyebrow = isPersonal
    ? escapeHtml(state.forYou.basedOn || "Elegido para ti")
    : "Destacado · Nº 1 en tendencia";
  return `
  <article class="feature-card" data-feature-uid="${uid}">
    <div class="feature-art-wrap">
      ${artBox(track.artworkLarge || track.artwork, "feature-art", "")}
      <button class="feature-play" type="button" data-action="play" data-uid="${uid}" aria-label="Reproducir ${title}" aria-pressed="false">
        <span class="ic-play">${icon("play")}</span><span class="ic-pause">${icon("pause")}</span>
      </button>
      ${sourcePill(track.source)}
    </div>
    <div class="feature-info">
      <p class="eyebrow">${eyebrow}</p>
      <h2 class="feature-title" title="${title}">${title}</h2>
      <p class="feature-artist">${escapeHtml(track.artist)}</p>
      <div class="feature-tags">${tags.join("")}</div>
      <div class="feature-actions">
        ${likeButton(track, "like-btn--lg")}
        ${link}
      </div>
    </div>
  </article>`;
}

function featureSkeleton() {
  return `
  <div class="feature-card feature-card--skeleton" aria-hidden="true">
    <div class="skeleton feature-art-skeleton"></div>
    <div class="feature-info">
      <div class="skeleton skeleton-line skeleton-line--eyebrow"></div>
      <div class="skeleton skeleton-line skeleton-line--title-lg"></div>
      <div class="skeleton skeleton-line skeleton-line--sub"></div>
      <div class="skeleton skeleton-line skeleton-line--sub skeleton-line--short"></div>
    </div>
  </div>`;
}

function renderDiscover() {
  if (!dom.featureWrap) return;
  const d = state.discover;
  const dismissed = state.taste.dismissed || {};
  const visibleTrends = d.tracks.filter((t) => t && !dismissed[t.uid]);
  const personalHero = shouldUsePersonalHero();

  if (d.loading && !personalHero) {
    dom.featureWrap.dataset.context = "discover";
    dom.featureWrap.innerHTML = featureSkeleton();
    dom.discoverGrid.innerHTML = skeletonCards(8);
  } else if (d.error && !personalHero) {
    dom.featureWrap.dataset.context = "discover";
    dom.featureWrap.innerHTML = errorState(d.error, { retryAction: "retry-discover" });
    dom.discoverGrid.innerHTML = "";
  } else if (personalHero) {
    const heroTrack = state.forYou.tracks[0];
    dom.featureWrap.dataset.context = "foryou";
    dom.featureWrap.innerHTML = featureCard(heroTrack, { isPersonal: true });
    if (d.loading) {
      dom.discoverGrid.innerHTML = skeletonCards(8);
    } else if (d.error) {
      dom.discoverGrid.innerHTML = errorState(d.error, { retryAction: "retry-discover" });
    } else {
      dom.discoverGrid.innerHTML = visibleTrends.map((t) => trackCard(t)).join("");
    }
  } else if (!visibleTrends.length) {
    dom.featureWrap.dataset.context = "discover";
    const action = d.genre
      ? `<button class="btn btn-ghost btn-sm" type="button" data-action="clear-audius-genre">${icon("compass")} Ver todas las tendencias</button>`
      : `<button class="btn btn-ghost btn-sm" type="button" data-action="retry-discover">${icon("radio")} Reintentar</button>`;
    dom.featureWrap.innerHTML = emptyState({
      iconName: "compass",
      title: "Sin novedades por aquí",
      text: "No hay tendencias para este filtro ahora mismo. Prueba con otro género o periodo.",
      actionHtml: action,
    });
    dom.discoverGrid.innerHTML = "";
  } else {
    dom.featureWrap.dataset.context = "discover";
    dom.featureWrap.innerHTML = featureCard(visibleTrends[0], { isPersonal: false });
    dom.discoverGrid.innerHTML = visibleTrends.slice(1).map((t) => trackCard(t)).join("");
  }

  if (dom.playFeaturedBtn) {
    const heroTrack = personalHero ? state.forYou.tracks[0] : visibleTrends[0];
    const hasFeatured = Boolean(heroTrack);
    dom.playFeaturedBtn.disabled = (!personalHero && d.loading) || !hasFeatured;
    dom.playFeaturedBtn.dataset.context = personalHero ? "foryou" : "discover";
    dom.playFeaturedBtn.dataset.uid = hasFeatured ? heroTrack.uid : "";
    dom.playFeaturedBtn.setAttribute("aria-busy", String(!personalHero && d.loading));
  }
  emit("views:rendered", { view: "discover" });
}

async function loadDiscover() {
  discoverAbort?.abort();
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

function renderForYou() {
  if (!dom.forYouSection || !dom.forYouGrid) return;
  const fy = state.forYou;
  const mode = state.settings.discoverMode || "personalized";
  const hasData = hasTasteData();

  if (mode === "global" || (!hasData && !fy.tracks.length && !fy.loading)) {
    dom.forYouSection.hidden = true;
    dom.forYouGrid.innerHTML = "";
    return;
  }

  if (fy.loading) {
    dom.forYouSection.hidden = false;
    if (dom.forYouEyebrow) dom.forYouEyebrow.textContent = "Analizando tus gustos…";
    dom.forYouGrid.innerHTML = skeletonCards(6);
    if (dom.playForYouBtn) dom.playForYouBtn.disabled = true;
    if (dom.refreshForYouBtn) dom.refreshForYouBtn.disabled = true;
    emit("views:rendered", { view: "discover" });
    return;
  }

  if (!fy.tracks.length) {
    dom.forYouSection.hidden = true;
    dom.forYouGrid.innerHTML = "";
    if (dom.playForYouBtn) dom.playForYouBtn.disabled = true;
    if (dom.refreshForYouBtn) dom.refreshForYouBtn.disabled = false;
    return;
  }

  const skipFirst = shouldUsePersonalHero() && fy.tracks.length > 1;
  const gridTracks = skipFirst ? fy.tracks.slice(1) : fy.tracks;

  dom.forYouSection.hidden = false;
  if (dom.forYouEyebrow) dom.forYouEyebrow.textContent = fy.basedOn || "Recomendado para ti";
  dom.forYouGrid.innerHTML = gridTracks.map((track) => trackCard(track, { dismissible: true })).join("");
  if (dom.playForYouBtn) dom.playForYouBtn.disabled = false;
  if (dom.refreshForYouBtn) dom.refreshForYouBtn.disabled = false;
  emit("views:rendered", { view: "discover" });
}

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
let searchDebounce = null;

export function getVisibleSearchResults() {
  const s = state.search;
  if (!s.ran || s.loading) return [];
  return s.youtube || [];
}

function searchIntroHtml() {
  const suggestions = SEARCH_SUGGESTIONS.map(
    (term) => `<button class="chip chip--suggestion" type="button" data-suggestion="${escapeHtml(term)}">${icon("search")} ${escapeHtml(term)}</button>`
  ).join("");
  return `
  <div class="search-intro">
    <p class="intro-label">Prueba a buscar</p>
    <div class="chip-row">${suggestions}</div>
    <div class="search-tips">
      <div class="tip-card">
        <span class="tip-icon tip-icon--youtube">${icon("video")}</span>
        <div><strong>YouTube</strong><p>Audios oficiales, videoclips, conciertos y versiones en directo con audio Opus de alta fidelidad.</p></div>
      </div>
    </div>
  </div>`;
}

function resetSearchResults() {
  const s = state.search;
  s.loading = false;
  s.ran = false;
  s.youtube = [];
  s.youtubeError = null;
  s.searchedQuery = "";
}

function renderSearch() {
  if (!dom.searchResults) return;
  const s = state.search;
  const query = s.query.trim();
  if (dom.searchInput && dom.searchInput.value !== s.query) dom.searchInput.value = s.query;
  if (dom.searchClear) dom.searchClear.hidden = !s.query;

  if (query.length < 2) {
    dom.searchIntro.innerHTML = searchIntroHtml();
    dom.searchIntro.hidden = false;
    dom.searchMeta.textContent = query.length === 1 ? "Escribe al menos 2 letras para buscar." : "";
    dom.searchNotice.innerHTML = "";
    dom.searchResults.innerHTML = "";
    emit("views:rendered", { view: "search" });
    return;
  }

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

  const results = getVisibleSearchResults();
  const queried = s.searchedQuery || query;

  if (results.length) {
    dom.searchMeta.innerHTML = `<strong>${results.length}</strong> ${results.length === 1 ? "resultado" : "resultados"} para «${escapeHtml(queried)}»`;
    dom.searchResults.innerHTML = trackList(results);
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
      dom.searchResults.innerHTML = emptyState({
        iconName: "search",
        title: `Sin resultados para «${queried}»`,
        text: "Prueba con otra ortografía, el nombre del artista o con una búsqueda más sencilla.",
        actionHtml: `<div class="chip-row chip-row--center">${suggestions}</div>`,
      });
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
  const controller = new AbortController();
  searchAbort = controller;
  const s = state.search;
  s.loading = true;
  s.ran = true;
  s.youtubeError = null;
  s.youtube = [];
  s.searchedQuery = query;
  renderSearch();

  try {
    const results = await searchLocal("youtube", query, { limit: 16, signal: controller.signal });
    if (controller.signal.aborted) return;
    s.youtube = results;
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

function applySuggestion(term) {
  const value = String(term || "");
  state.search.query = value;
  if (dom.searchInput) {
    dom.searchInput.value = value;
    dom.searchInput.focus({ preventScroll: true });
  }
  searchDebounce?.cancel();
  resetSearchResults();
  runSearch();
}

/* --------------------------------- Favoritos ---------------------------------- */

function renderFavorites() {
  if (!dom.favoritesBody) return;
  const tracks = favoriteTracks();
  if (!tracks.length) {
    dom.favoritesBody.innerHTML = emptyState({
      iconName: "heart",
      title: "Aún no tienes favoritos",
      text: "Pulsa el corazón en cualquier canción para guardarla aquí y escucharla cuando quieras.",
      actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-nav="discover">${icon("compass")} Descubrir música</button>
        <button class="btn btn-ghost btn-sm" type="button" data-nav="search">${icon("search")} Buscar</button>`,
    });
  } else {
    dom.favoritesBody.innerHTML = `
      <div class="collection-toolbar">
        <p class="collection-count">${icon("heart")} <strong>${tracks.length}</strong> ${tracks.length === 1 ? "canción guardada" : "canciones guardadas"}</p>
        <div class="toolbar-actions">
          <button class="btn btn-primary btn-sm" type="button" data-action="play-favorites">${icon("play")} Reproducir todo</button>
          <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-favorites">${icon("shuffle")} Aleatorio</button>
        </div>
      </div>
      <div data-context="favorites">${trackList(tracks)}</div>`;
  }
  emit("views:rendered", { view: "favorites" });
}

/* --------------------------------- Biblioteca --------------------------------- */

let libraryQuery = "";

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
  const allTracks = offlineTracks();
  const activeCount = getActiveDownloads().length;
  const query = libraryQuery.trim();

  if (dom.librarySearchInput && dom.librarySearchInput.value !== libraryQuery) {
    dom.librarySearchInput.value = libraryQuery;
  }
  if (dom.librarySearchClear) dom.librarySearchClear.hidden = !libraryQuery;
  if (dom.librarySearchForm) {
    dom.librarySearchForm.hidden = allTracks.length === 0 && activeCount === 0 && !query;
  }

  renderLibraryDownloads();

  if (!allTracks.length) {
    if (activeCount > 0) {
      dom.libraryBody.innerHTML = "";
    } else {
      dom.libraryBody.innerHTML = emptyState({
        iconName: "download",
        title: "Tu biblioteca está vacía",
        text: "Pulsa el icono de descarga en cualquier canción para guardarla en este dispositivo. Aquí aparecerán primero las que más reproduces.",
        actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-nav="discover">${icon("compass")} Descubrir música</button>
          <button class="btn btn-ghost btn-sm" type="button" data-nav="search">${icon("search")} Buscar</button>`,
      });
    }
    emit("views:rendered", { view: "library" });
    return;
  }

  const tracks = filteredOfflineTracks();
  const size = formatBytes(tracks.reduce((sum, t) => sum + (Number(t.sizeBytes) || 0), 0));
  const dur = fmtTotal(totalDuration(tracks));
  const countText = query
    ? `<strong>${tracks.length}</strong> de ${allTracks.length} ${allTracks.length === 1 ? "canción" : "canciones"}`
    : `<strong>${allTracks.length}</strong> ${allTracks.length === 1 ? "canción descargada" : "canciones descargadas"}`;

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

  const rowsHtml = `<ul class="track-list" role="list">${displayTracks
    .map((t) => trackRow(t, { subSuffix: t._weight }))
    .join("")}</ul>`;

  dom.libraryBody.innerHTML = `
    <div class="collection-toolbar">
      <p class="collection-count">${icon("download")} ${countText} · ${dur} · ${size}</p>
      <div class="toolbar-actions">
        <button class="btn btn-primary btn-sm" type="button" data-action="play-offline">${icon("play")} Reproducir todo</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="shuffle-offline">${icon("shuffle")} Aleatorio</button>
        <button class="btn btn-ghost btn-sm" type="button" data-action="clear-offline">${icon("trash")} Vaciar</button>
      </div>
    </div>
    <div data-context="offline">${rowsHtml}</div>`;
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
  const downloadsHtml = downloads.length
    ? `<div data-context="offline">${trackList(downloads)}</div>`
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
          <p class="playlist-card-meta">${count === 0 ? "Lista vacía" : `${count} ${count === 1 ? "canción" : "canciones"} · ${fmtTotal(dur)}`}</p>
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

  const historyHtml = history.length
    ? `<div data-context="history">${trackList(
        history.map((entry) => entry.track),
        { subSuffix: "" }
      )}</div>`
    : emptyState({
        iconName: "history",
        title: "Todavía no hay historial",
        text: "Las canciones que escuches aparecerán aquí para que puedas volver a ellas.",
        extraClass: "empty-state--compact",
      });

  return `
    <div class="lists-layout">
      <section class="lists-section" aria-labelledby="downloadsHeading">
        <div class="section-head">
          <div>
            <p class="eyebrow">Escucha sin internet${downloads.length ? ` · ${downloads.length} ${downloads.length === 1 ? "canción" : "canciones"} · ${downloadsSize}` : ""}</p>
            <h2 id="downloadsHeading">Descargas</h2>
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
      <section class="lists-section" aria-labelledby="playlistsHeading">
        <div class="section-head">
          <div>
            <p class="eyebrow">Colecciones</p>
            <h2 id="playlistsHeading">Tus listas</h2>
          </div>
          <button class="btn btn-primary btn-sm" type="button" data-action="toggle-new-playlist">${icon("plus")} Nueva lista</button>
        </div>
        ${formHtml}
        ${playlistsHtml}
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

function playlistDetailHtml(playlist) {
  const count = playlist.tracks.length;
  const dur = totalDuration(playlist.tracks);
  const hasTracks = count > 0;
  const listHtml = hasTracks
    ? trackList(playlist.tracks, { removePlaylistId: playlist.id })
    : emptyState({
        iconName: "music",
        title: "Esta lista está vacía",
        text: "Busca canciones y pulsa el icono de lista para añadirlas aquí.",
        actionHtml: `<button class="btn btn-primary btn-sm" type="button" data-nav="discover">${icon("compass")} Descubrir música</button>
          <button class="btn btn-ghost btn-sm" type="button" data-nav="search">${icon("search")} Buscar</button>`,
        extraClass: "empty-state--compact",
      });

  return `
    <button class="back-link" type="button" data-action="close-playlist">${icon("chevronLeft")} Todas las listas</button>
    <div class="playlist-hero">
      ${playlistMosaic(playlist, "playlist-hero-cover")}
      <div class="playlist-hero-info">
        <p class="eyebrow">Lista personal</p>
        <h2 class="playlist-hero-title">${escapeHtml(playlist.name)}</h2>
        <p class="playlist-hero-meta">${count} ${count === 1 ? "canción" : "canciones"}${hasTracks ? ` · ${fmtTotal(dur)}` : ""} · Creada ${escapeHtml(timeAgo(playlist.createdAt))}</p>
        <div class="playlist-hero-actions">
          <button class="btn btn-primary" type="button" data-action="play-playlist" data-playlist-id="${escapeHtml(playlist.id)}" ${hasTracks ? "" : "disabled"}>${icon("play")} Reproducir</button>
          <button class="btn btn-ghost" type="button" data-action="shuffle-playlist" data-playlist-id="${escapeHtml(playlist.id)}" ${hasTracks ? "" : "disabled"}>${icon("shuffle")} Aleatorio</button>
          <button class="btn btn-ghost btn-danger" type="button" data-action="delete-playlist" data-playlist-id="${escapeHtml(playlist.id)}">${icon("trash")} Eliminar lista</button>
        </div>
      </div>
    </div>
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
  dom.playlistsBody.innerHTML = playlist ? playlistDetailHtml(playlist) : playlistsOverviewHtml();
  emit("views:rendered", { view: "playlists" });

  if (!playlist && state.playlistsUI.showForm) {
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
  searchAbort?.abort();
  searchAbort = null;
  if (value.trim().length < 2) {
    resetSearchResults();
    renderSearch();
    return;
  }
  // Mientras se espera al debounce se ocultan los resultados de la consulta anterior.
  dom.searchIntro.hidden = true;
  dom.searchIntro.innerHTML = "";
  dom.searchNotice.innerHTML = "";
  dom.searchResults.innerHTML = "";
  dom.searchMeta.innerHTML = `<span class="searching-label">Escribiendo…</span>`;
  searchDebounce?.();
}

function clearSearch({ focus = true } = {}) {
  searchDebounce?.cancel();
  searchAbort?.abort();
  searchAbort = null;
  state.search.query = "";
  if (dom.searchInput) dom.searchInput.value = "";
  if (dom.searchClear) dom.searchClear.hidden = true;
  resetSearchResults();
  renderSearch();
  if (focus) dom.searchInput?.focus({ preventScroll: true });
}

function handleClick(event) {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  const navEl = target.closest("[data-nav]");
  if (navEl) {
    event.preventDefault();
    navigateTo(navEl.dataset.nav || "discover");
    return;
  }

  const timeBtn = target.closest("[data-audius-time]");
  if (timeBtn) {
    const value = timeBtn.dataset.audiusTime || "week";
    if (state.discover.time !== value) {
      state.discover.time = value;
      updateDiscoverControls();
      loadDiscover();
    }
    return;
  }

  const discoverModeBtn = target.closest("[data-discover-mode]");
  if (discoverModeBtn) {
    const mode = discoverModeBtn.dataset.discoverMode === "global" ? "global" : "personalized";
    if (state.settings.discoverMode !== mode) {
      saveSettings({ discoverMode: mode });
      renderDiscoverControls();
      renderForYou();
      renderDiscover();
      if (mode === "personalized" && !state.forYou.tracks.length && hasTasteData()) {
        loadForYou();
      }
    }
    return;
  }

  const audiusGenreBtn = target.closest("[data-audius-genre]");
  if (audiusGenreBtn) {
    const value = audiusGenreBtn.dataset.audiusGenre || "";
    if (state.discover.genre !== value) {
      state.discover.genre = value;
      if (value) recordGenrePick(value);
      updateDiscoverControls();
      renderForYou();
      loadDiscover();
    }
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
      loadDiscover();
      break;
    case "play-for-you":
      if (state.forYou.tracks.length) playList(state.forYou.tracks, 0);
      break;
    case "refresh-for-you":
      loadForYou({ force: true });
      break;
    case "clear-audius-genre":
      state.discover.genre = "";
      updateDiscoverControls();
      loadDiscover();
      break;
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
    case "delete-playlist": {
      const playlist = getPlaylist(actionEl.dataset.playlistId || "");
      if (!playlist) break;
      if (!window.confirm(`¿Eliminar la lista «${playlist.name}»? Esta acción no se puede deshacer.`)) break;
      state.playlistsUI.openId = null;
      deletePlaylist(playlist.id);
      toast("Lista eliminada", "info");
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
      if (!window.confirm("¿Vaciar todo el historial de escucha?")) break;
      clearHistory();
      toast("Historial vaciado", "info");
      break;
    }
    case "play-offline": {
      const tracks = filteredOfflineTracks();
      if (tracks.length) playList(tracks, 0);
      break;
    }
    case "shuffle-offline": {
      const tracks = filteredOfflineTracks();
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
      if (!window.confirm("¿Borrar todas las canciones descargadas sin conexión?")) break;
      clearAllOffline().then(() => toast("Descargas eliminadas", "info"));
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
    discoverModeSeg: document.getElementById("discoverModeSeg"),
    featureWrap: document.getElementById("featureWrap"),
    forYouSection: document.getElementById("forYouSection"),
    forYouEyebrow: document.getElementById("forYouEyebrow"),
    forYouGrid: document.getElementById("forYouGrid"),
    playForYouBtn: document.getElementById("playForYouBtn"),
    refreshForYouBtn: document.getElementById("refreshForYouBtn"),
    discoverGrid: document.getElementById("discoverGrid"),
    audiusGenres: document.getElementById("audiusGenres"),
    timeSeg: document.getElementById("audiusTimeSeg"),
    playFeaturedBtn: document.getElementById("playFeaturedBtn"),
    searchForm: document.getElementById("searchForm"),
    searchInput: document.getElementById("searchInput"),
    searchClear: document.getElementById("searchClear"),
    searchMeta: document.getElementById("searchMeta"),
    searchNotice: document.getElementById("searchNotice"),
    searchIntro: document.getElementById("searchIntro"),
    searchResults: document.getElementById("searchResults"),
    librarySearchForm: document.getElementById("librarySearchForm"),
    librarySearchInput: document.getElementById("librarySearchInput"),
    librarySearchClear: document.getElementById("librarySearchClear"),
    libraryDownloads: document.getElementById("libraryDownloads"),
    libraryBody: document.getElementById("libraryBody"),
    favoritesBody: document.getElementById("favoritesBody"),
    playlistsBody: document.getElementById("playlistsBody"),
  });

  searchDebounce = debounce(() => {
    runSearch();
  }, 320);

  if (dom.timeSeg) {
    dom.timeSeg.innerHTML = YOUTUBE_TIMES.map(
      (t) => `<button class="seg-btn" type="button" data-audius-time="${t.value}" aria-pressed="false">${t.label}</button>`
    ).join("");
  }
  if (dom.audiusGenres) {
    dom.audiusGenres.innerHTML = YOUTUBE_GENRES.map(
      (g) => `<button class="chip" type="button" data-audius-genre="${escapeHtml(g.value)}" aria-pressed="false">${escapeHtml(g.label)}</button>`
    ).join("");
  }
  renderDiscoverControls();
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

  on("tastechange", () => {
    if (state.view === "library") renderLibrary();
    if (state.view === "discover" && !state.forYou.tracks.length && !state.forYou.loading && hasTasteData()) {
      loadForYou();
    }
  });

  on("foryouchange", () => {
    if (state.view === "discover") {
      renderForYou();
      renderDiscover();
    }
  });

  on("offlinechange", () => {
    if (state.view === "library") renderLibrary();
    if (state.view === "playlists" && !state.playlistsUI.openId) renderPlaylists();
  });

  on("offlineprogress", () => {
    if (state.view === "library") renderLibraryDownloads();
  });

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
