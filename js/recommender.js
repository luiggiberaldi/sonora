// Sonora — motor de recomendaciones v2 (estilo TikTok / YouTube / Instagram, 100% local).
// Incluye:
// - Retención continua (% escuchado, replays, fast_skip < 5s)
// - Memoria de sesión en tiempo real (enfriamiento instantáneo + re-ranking de cola)
// - Grafo de co-escucha entre artistas (coPlays)
// - Fatiga por impresiones ignoradas en «Para ti»
// - Intención de búsqueda (searchIntents) y limpieza inteligente de sellos/feat.
// - Decaimiento exponencial continuo y exploración adaptativa (bandit por rama)

import { isLocalSource } from "./config.js";
import {
  cleanArtistName,
  currentTimeSlot,
  extractArtistsFromTrack,
  extractTitleTags,
  favoriteTracks,
  isNonMusicNoiseTitle,
  normalizeArtistKey,
  offlineTracks,
  state,
} from "./store.js";
import { fetchLocalRelated, fetchYouTubeDiscover, searchLocal } from "./api.js";

const DAY_MS = 24 * 3600 * 1000;
const SESSION_HALF_LIFE_MS = 22 * 60 * 1000;
const FOR_YOU_TTL_MS = 12 * 60 * 1000;
const WARMUP_INTERVAL_MS = 4 * 60 * 1000;

const SLOT_LABEL = {
  morning: "tu mañana",
  afternoon: "tu tarde",
  night: "tu noche",
};

let lastWarmupAt = 0;
let lastWarmupUid = "";

/**
 * Decaimiento exponencial continuo: 1.0 hoy, 0.5 tras `halfLifeDays`, suelo `floor`.
 */
function expRecency(timestamp, halfLifeDays = 21, floor = 0.25) {
  if (!timestamp) return 0.55;
  const ageDays = Math.max(0, (Date.now() - timestamp) / DAY_MS);
  const decay = Math.exp((-Math.LN2 * ageDays) / Math.max(0.5, halfLifeDays));
  return floor + (1 - floor) * decay;
}

function sessionRecency(timestamp) {
  if (!timestamp) return 0;
  const ageMs = Math.max(0, Date.now() - timestamp);
  if (ageMs > 60 * 60 * 1000) return 0;
  return Math.exp((-Math.LN2 * ageMs) / SESSION_HALF_LIFE_MS);
}

function buildFavoriteArtistSet() {
  const set = new Set();
  for (const track of state.favorites.values()) {
    const { primaryKey } = extractArtistsFromTrack(track);
    if (primaryKey) set.add(primaryKey);
  }
  for (const pl of state.playlists) {
    for (const track of pl.tracks || []) {
      const { primaryKey } = extractArtistsFromTrack(track);
      if (primaryKey) set.add(primaryKey);
    }
  }
  for (const track of state.offline.values()) {
    const { primaryKey } = extractArtistsFromTrack(track);
    if (primaryKey) set.add(primaryKey);
  }
  return set;
}

function recentHistoryUids(limit = 18) {
  return new Set(state.history.slice(0, limit).map((entry) => entry.track.uid));
}

function activeSessionAnchors(seed = null) {
  const anchors = [];
  const seen = new Set();
  const push = (artistKey, weight) => {
    if (!artistKey || seen.has(artistKey) || artistKey === "youtube") return;
    seen.add(artistKey);
    anchors.push({ key: artistKey, weight });
  };
  if (seed) {
    const { primaryKey } = extractArtistsFromTrack(seed);
    push(primaryKey, 1.0);
  }
  const recent = state.session?.recent || [];
  for (let i = 0; i < Math.min(4, recent.length); i += 1) {
    const r = recent[i];
    if (r.retention >= 0.45 && r.artistKey) {
      push(r.artistKey, Math.max(0.35, 0.9 - i * 0.2) * sessionRecency(r.at));
    }
  }
  return anchors;
}

export function hasTasteData() {
  if (state.history.length > 0 || state.favorites.size > 0 || state.offline.size > 0) return true;
  if (Object.keys(state.taste.tracks || {}).length > 0) return true;
  if (Object.keys(state.taste.artists || {}).length > 0) return true;
  return state.playlists.some((p) => (p.tracks || []).length > 0);
}

/**
 * Puntúa una pista candidata usando:
 * 1) Afinidad histórica de artista + colaboradores (con retención y decaimiento exponencial)
 * 2) Memoria de sesión en tiempo real (boost de vibe actual + enfriamiento al saltar)
 * 3) Grafo de co-escucha (coPlays) respecto a los últimos artistas de la sesión
 * 4) Intención de búsqueda reciente (searchIntents)
 * 5) Franja horaria y formato de título (live/acoustic/remix/etc.)
 * 6) Historial de retención/replays de la pista y fatiga por impresiones ignoradas
 * 7) Exploración adaptativa (UCB ligero para artistas nuevos)
 */
export function scoreCandidate(
  track,
  {
    excludeUids = new Set(),
    recentUids = new Set(),
    favArtists = null,
    slot = currentTimeSlot(),
    sessionAnchors = null,
    mode = "general",
  } = {}
) {
  if (!track?.uid || excludeUids.has(track.uid)) return -1e6;
  const taste = state.taste;
  const session = state.session;
  const now = Date.now();
  if (taste.dismissed?.[track.uid]) return -1e6;

  const { primaryKey: artistKey, secondary } = extractArtistsFromTrack(track);
  const favSet = favArtists || buildFavoriteArtistSet();
  const anchors = sessionAnchors || activeSessionAnchors();

  let score = 0;

  // 0. Penalización fuerte a tutoriales, covers amateur, reacciones o karaoke
  if (isNonMusicNoiseTitle(track.title, track.artist)) {
    score -= 28;
  }

  // 1. Afinidad histórica con el artista principal (escala logarítmica + retención + afinidad continua)
  const artistStat = artistKey ? taste.artists?.[artistKey] : null;
  if (artistStat) {
    const w = expRecency(artistStat.lastAt, 24, 0.35);
    const compFactor = 0.6 + Math.min(1.2, artistStat.completionAvg ?? 0.75) * 0.65;
    const baseAff = (Math.log1p(artistStat.plays) * 6.2 - Math.log1p(artistStat.skips) * 4.8) * compFactor;
    const contAff = Math.max(-5, Math.min(8, (artistStat.affinity || 0) * 0.22));
    score += (baseAff + contAff) * w;
  }
  if (artistKey && favSet.has(artistKey)) {
    score += 4.2;
  }

  // 1b. Afinidad con colaboradores (feat./ft.) al 45% de peso
  if (secondary.length) {
    let secBonus = 0;
    for (const sec of secondary) {
      const st = taste.artists?.[sec.key];
      if (!st) continue;
      const w = expRecency(st.lastAt, 28, 0.35);
      secBonus += (Math.log1p(st.plays) * 2.8 - Math.log1p(st.skips) * 2.0) * w;
    }
    score += Math.max(-4, Math.min(6, secBonus));
  }

  // 2. Memoria de sesión en tiempo real (últimos 45 min) — clave estilo TikTok/YouTube
  if (artistKey && session) {
    if ((session.cooledArtists?.[artistKey] || 0) > now) {
      score -= 16;
    }
    if ((session.explorationMisses?.[artistKey] || 0) > now) {
      score -= 14;
    }
    const sArtist = session.artists?.[artistKey];
    if (sArtist) {
      const sw = sessionRecency(sArtist.lastAt);
      const sessionMultiplier = mode === "radio" ? 3.2 : 2.2;
      score += sArtist.score * sessionMultiplier * sw;
    }
  }

  // 3. Grafo de co-escucha (coPlays): premia artistas que el usuario suele escuchar después de la sesión actual
  if (artistKey && anchors.length && taste.coPlays) {
    let coScore = 0;
    for (const anchor of anchors) {
      if (anchor.key === artistKey) continue;
      const w = taste.coPlays[anchor.key]?.[artistKey] || 0;
      if (w > 0) {
        coScore += Math.log1p(w) * 3.6 * anchor.weight;
      }
    }
    score += Math.min(11, coScore);
  }

  // 4. Intención de búsqueda explícita reciente (searchIntents)
  if (taste.searchIntents && artistKey) {
    const si = taste.searchIntents[artistKey];
    if (si && si.count > 0) {
      const sw = expRecency(si.lastAt, 10, 0.15);
      score += Math.min(7.5, Math.log1p(si.count) * 3.8 * sw);
    }
  }

  // 5. Contexto por franja horaria (mañana / tarde / noche)
  const slotCount = artistKey ? taste.timeSlots?.[slot]?.[artistKey] || 0 : 0;
  if (slotCount > 0) {
    score += Math.min(8.5, Math.log1p(slotCount) * 2.7);
  }

  // 6. Preferencia por formato/vibe del título (live, acoustic, remix, cover, etc.) + enfriamiento en sesión
  const titleTags = extractTitleTags(track.title);
  if (titleTags.length) {
    for (const tag of titleTags) {
      if ((session?.cooledTags?.[tag] || 0) > now) {
        score -= 9;
      }
      const sTag = session?.tags?.[tag];
      if (sTag) {
        score += sTag.score * 1.4 * sessionRecency(sTag.lastAt);
      }
      const stat = taste.tags?.[tag];
      if (!stat) continue;
      if (stat.plays > stat.skips) {
        score += Math.min(3.5, Math.log1p(stat.plays - stat.skips) * 1.15);
      } else if (stat.skips > stat.plays) {
        score -= Math.min(6.0, Math.log1p(stat.skips - stat.plays) * 2.2);
      }
    }
  }

  // 7. Afinidad con el género (si el metadato existe)
  if (track.genre && taste.genres?.[track.genre]) {
    const g = taste.genres[track.genre];
    score += Math.log1p(g.plays) * 2.8 * expRecency(g.lastAt, 30, 0.3);
  }

  // 8. Historial directo de esta pista (retención real + replays + cooldown reciente)
  const trackStat = taste.tracks?.[track.uid];
  if (trackStat) {
    if (trackStat.skips > trackStat.plays) {
      score -= 12 + (trackStat.skips - trackStat.plays) * 4.5;
    } else if (trackStat.plays > 0) {
      const comp = trackStat.completionAvg ?? 0.75;
      const replayBonus = Math.min(5.0, Math.log1p(trackStat.replays || 0) * 2.4);
      const retentionDelta = (comp - 0.5) * 4.5 + replayBonus;
      score += recentUids.has(track.uid) ? -6.0 : retentionDelta;
    }
  } else if (recentUids.has(track.uid)) {
    score -= 5.0;
  }

  // 9. Fatiga por impresiones ignoradas (estilo YouTube Home / Instagram)
  const imp = taste.impressions?.[track.uid];
  if (imp && !imp.clicked && imp.count >= 3) {
    const ageDays = Math.max(0, (now - imp.lastAt) / DAY_MS);
    if (ageDays <= 7) {
      score -= Math.min(10, (imp.count - 2) * 2.6 * expRecency(imp.lastAt, 5, 0.2));
    }
  }

  // 10. Exploración adaptativa (UCB ligero): artistas aún no explorados reciben bono controlado de curiosidad
  const isNovelArtist = Boolean(artistKey && !artistStat);
  if (isNovelArtist && !recentUids.has(track.uid)) {
    score += 2.2;
  } else if (!state.favorites.has(track.uid) && !recentUids.has(track.uid)) {
    score += 1.2;
  }

  // Pequeña variación estocástica para evitar orden rígido
  score += Math.random() * 1.1;
  return score;
}

/**
 * Ordena y diversifica candidatos evitando que un mismo artista acapare la lista.
 */
export function rankAndDiversify(
  candidates,
  { excludeUids = new Set(), limit = 16, maxPerArtist = 2, seed = null, mode = "general" } = {}
) {
  const favArtists = buildFavoriteArtistSet();
  const recentUids = recentHistoryUids(18);
  const slot = currentTimeSlot();
  const sessionAnchors = activeSessionAnchors(seed);
  const seen = new Set(excludeUids);
  const scored = [];

  for (const track of candidates) {
    if (!track?.uid || seen.has(track.uid)) continue;
    seen.add(track.uid);
    const score = scoreCandidate(track, { excludeUids, recentUids, favArtists, slot, sessionAnchors, mode });
    if (score <= -999) continue;
    scored.push({ track, score });
  }

  scored.sort((a, b) => b.score - a.score);

  const picked = [];
  const overflow = [];
  const artistCounts = new Map();

  for (const item of scored) {
    const { primaryKey } = extractArtistsFromTrack(item.track);
    const key = primaryKey || item.track.uid;
    const count = artistCounts.get(key) || 0;
    if (count < maxPerArtist) {
      picked.push(item.track);
      artistCounts.set(key, count + 1);
      if (picked.length >= limit) break;
    } else {
      overflow.push(item.track);
    }
  }

  for (const track of overflow) {
    if (picked.length >= limit) break;
    picked.push(track);
  }
  return picked;
}

/**
 * Re-ordena en tiempo real las pistas pendientes de la cola de Radio cuando el usuario
 * hace skip rápido o da like (mantiene la frescura instantánea estilo TikTok/YouTube).
 */
export function rerankQueueTail(queueTail, { seed = null, maxPerArtist = 2 } = {}) {
  if (!Array.isArray(queueTail) || queueTail.length <= 2) return queueTail || [];
  return rankAndDiversify(queueTail, {
    limit: queueTail.length,
    maxPerArtist,
    seed,
    mode: "radio",
  });
}

/**
 * Mezcla balanceada 68/20/12:
 * - ~68% afinidad directa + sesión actual + co-escucha
 * - ~20% redescubrimiento (favoritos/escuchados queridos con buena retención, no recientes)
 * - ~12% exploración adaptativa (artistas nuevos marcados con `_exploration: true`)
 */
function buildBalancedMix(relatedCandidates, { excludeUids = new Set(), limit = 12 } = {}) {
  const dismissed = state.taste.dismissed || {};
  const recentShort = recentHistoryUids(10);
  const knownArtists = new Set(Object.keys(state.taste.artists || {}));

  // Redescubrimiento: favoritos o pistas queridas con buena retención que no oíste en los últimos 10 temas
  const rediscoveryPool = [];
  const redSeen = new Set(excludeUids);
  for (const fav of favoriteTracks()) {
    if (redSeen.has(fav.uid) || recentShort.has(fav.uid) || dismissed[fav.uid]) continue;
    redSeen.add(fav.uid);
    rediscoveryPool.push(fav);
  }
  for (const [uid, entry] of Object.entries(state.taste.tracks || {})) {
    if (!entry?.track || entry.plays < 2 || entry.skips > entry.plays) continue;
    if ((entry.completionAvg ?? 0.75) < 0.55) continue;
    if (redSeen.has(uid) || recentShort.has(uid) || dismissed[uid]) continue;
    redSeen.add(uid);
    rediscoveryPool.push(entry.track);
  }

  // Ranking principal de candidatos relacionados (pedimos extra para el pool de reemplazo)
  const rankedRelated = rankAndDiversify(relatedCandidates, {
    excludeUids,
    limit: Math.max(limit * 2, 26),
    maxPerArtist: 2,
    mode: "foryou",
  });

  // Exploración adaptativa: artistas nuevos presentes en los resultados del Mix
  const novelTracks = rankedRelated
    .filter((t) => {
      const { primaryKey } = extractArtistsFromTrack(t);
      return primaryKey && !knownArtists.has(primaryKey);
    })
    .map((t) => ({ ...t, _exploration: true }));

  const targetRediscovery = rediscoveryPool.length ? Math.max(1, Math.round(limit * 0.2)) : 0;
  const targetNovel = novelTracks.length ? Math.max(1, Math.round(limit * 0.14)) : 0;
  const targetCore = Math.max(1, limit - targetRediscovery - targetNovel);

  const finalList = [];
  const used = new Set();
  const pushUnique = (track) => {
    if (!track?.uid || used.has(track.uid) || dismissed[track.uid]) return false;
    used.add(track.uid);
    finalList.push(track);
    return true;
  };

  for (const t of rankedRelated) {
    if (finalList.length >= targetCore) break;
    pushUnique(t);
  }
  for (const t of rediscoveryPool.sort(() => Math.random() - 0.5)) {
    if (finalList.length >= targetCore + targetRediscovery) break;
    pushUnique(t);
  }
  for (const t of novelTracks) {
    if (finalList.length >= limit) break;
    pushUnique(t);
  }
  for (const t of rankedRelated) {
    if (finalList.length >= limit) break;
    pushUnique(t);
  }

  // Pool de respaldo en memoria para reemplazo instantáneo al pulsar "No me interesa"
  const pool = rankedRelated.filter((t) => !used.has(t.uid) && !dismissed[t.uid]);
  return { tracks: finalList, pool };
}

function pickWeighted(items, usedArtists, usedUids) {
  const eligible = items.filter((item) => {
    if (!item?.track?.uid || usedUids.has(item.track.uid)) return false;
    const { primaryKey: ak } = extractArtistsFromTrack(item.track);
    if (ak && usedArtists.has(ak)) return false;
    return item.score > 0;
  });
  if (!eligible.length) return null;
  const total = eligible.reduce((acc, it) => acc + it.score, 0);
  let r = Math.random() * total;
  for (const item of eligible) {
    r -= item.score;
    if (r <= 0) return item;
  }
  return eligible[0];
}

/**
 * Selecciona hasta `maxSeeds` pistas semilla con rotación ponderada:
 * 1 de la sesión activa o reciente (con alta retención),
 * 1 de la franja horaria actual,
 * y 1 del Top histórico / favoritos / búsquedas recientes.
 */
function pickSeeds({ maxSeeds = 3, preferLocal = true } = {}) {
  const pool = new Map();
  const slot = currentTimeSlot();
  const slotMap = state.taste.timeSlots?.[slot] || {};
  const dismissed = state.taste.dismissed || {};
  const cooled = state.session?.cooledArtists || {};
  const now = Date.now();

  // 0. Sesión activa (máxima prioridad si el usuario acaba de completar una canción)
  for (const r of state.session?.recent || []) {
    if (!r.track?.uid || dismissed[r.uid] || r.retention < 0.6) continue;
    if ((cooled[r.artistKey] || 0) > now) continue;
    const sw = sessionRecency(r.at);
    if (sw <= 0.1) continue;
    pool.set(r.uid, {
      track: r.track,
      score: 18 * r.retention * sw,
      lastAt: r.at,
      slotCount: slotMap[r.artistKey] || 0,
      fromSession: true,
    });
  }

  // 1. Pistas con escuchas reales del perfil taste (retención + replays + decaimiento exponencial)
  for (const [uid, entry] of Object.entries(state.taste.tracks || {})) {
    if (!entry?.track || dismissed[uid]) continue;
    if (entry.skips > entry.plays) continue;
    const { primaryKey: artistKey } = extractArtistsFromTrack(entry.track);
    if (artistKey && (cooled[artistKey] || 0) > now) continue;
    const slotCount = artistKey ? slotMap[artistKey] || 0 : 0;
    const slotBonus = slotCount > 0 ? Math.min(7.5, Math.log1p(slotCount) * 2.4) : 0;
    const compFactor = 0.65 + Math.min(1.2, entry.completionAvg ?? 0.75) * 0.6;
    const replayBonus = Math.min(4.0, Math.log1p(entry.replays || 0) * 1.8);
    const score =
      (Math.log1p(entry.plays) * 6.5 * compFactor + replayBonus + 1.5) * expRecency(entry.lastAt, 21, 0.3) + slotBonus;
    const prev = pool.get(uid);
    pool.set(uid, {
      track: entry.track,
      score: (prev?.score || 0) + score,
      lastAt: Math.max(prev?.lastAt || 0, entry.lastAt || 0),
      slotCount: Math.max(prev?.slotCount || 0, slotCount),
      fromSession: Boolean(prev?.fromSession),
    });
  }

  // 2. Favoritos (peso moderado para no eclipsar las escuchas reales)
  for (const track of favoriteTracks().slice(0, 30)) {
    if (dismissed[track.uid]) continue;
    const { primaryKey: artistKey } = extractArtistsFromTrack(track);
    if (artistKey && (cooled[artistKey] || 0) > now) continue;
    const prev = pool.get(track.uid);
    const slotCount = artistKey ? slotMap[artistKey] || 0 : 0;
    const slotBonus = slotCount > 0 ? Math.min(6.0, Math.log1p(slotCount) * 2.0) : 0;
    const favScore = 6.0 * expRecency(track.likedAt || now - 20 * DAY_MS, 30, 0.35) + slotBonus;
    pool.set(track.uid, {
      track,
      score: (prev?.score || 0) + favScore,
      lastAt: Math.max(prev?.lastAt || 0, track.likedAt || 0),
      slotCount: Math.max(prev?.slotCount || 0, slotCount),
      fromSession: Boolean(prev?.fromSession),
    });
  }

  // 2b. Descargas offline (señal fuerte de afinidad)
  for (const track of offlineTracks().slice(0, 20)) {
    if (dismissed[track.uid]) continue;
    const { primaryKey: artistKey } = extractArtistsFromTrack(track);
    if (artistKey && (cooled[artistKey] || 0) > now) continue;
    const prev = pool.get(track.uid);
    const slotCount = artistKey ? slotMap[artistKey] || 0 : 0;
    const slotBonus = slotCount > 0 ? Math.min(5.0, Math.log1p(slotCount) * 1.8) : 0;
    const dlScore = 5.5 * expRecency(track.savedAt || now, 30, 0.35) + slotBonus;
    pool.set(track.uid, {
      track,
      score: (prev?.score || 0) + dlScore,
      lastAt: Math.max(prev?.lastAt || 0, track.savedAt || 0),
      slotCount: Math.max(prev?.slotCount || 0, slotCount),
      fromSession: Boolean(prev?.fromSession),
    });
  }

  // 3. Historial reciente
  state.history.slice(0, 15).forEach((entry, idx) => {
    if (dismissed[entry.track.uid]) return;
    const { primaryKey: artistKey } = extractArtistsFromTrack(entry.track);
    if (artistKey && (cooled[artistKey] || 0) > now) return;
    const prev = pool.get(entry.track.uid);
    const histScore = Math.max(1.5, 6 - idx * 0.35);
    pool.set(entry.track.uid, {
      track: entry.track,
      score: (prev?.score || 0) + histScore,
      lastAt: Math.max(prev?.lastAt || 0, entry.at || now),
      slotCount: prev?.slotCount || 0,
      fromSession: Boolean(prev?.fromSession),
    });
  });

  const ranked = [...pool.values()].sort((a, b) => {
    if (preferLocal) {
      const aLocal = isLocalSource(a.track.source) ? 1 : 0;
      const bLocal = isLocalSource(b.track.source) ? 1 : 0;
      if (aLocal !== bLocal) return bLocal - aLocal;
    }
    return b.score - a.score;
  });

  const seeds = [];
  const usedArtists = new Set();
  const usedUids = new Set();
  const addSeed = (item) => {
    if (!item?.track?.uid) return false;
    seeds.push(item.track);
    usedUids.add(item.track.uid);
    const { primaryKey: ak } = extractArtistsFromTrack(item.track);
    if (ak) usedArtists.add(ak);
    return true;
  };

  // Semilla 1: sesión activa o reciente (últimos 14 días)
  const sessionCandidates = ranked.filter((it) => it.fromSession);
  const recentCandidates = sessionCandidates.length
    ? sessionCandidates
    : ranked.filter((it) => it.lastAt && now - it.lastAt <= 14 * DAY_MS).slice(0, 18);
  if (recentCandidates.length && seeds.length < maxSeeds) {
    addSeed(pickWeighted(recentCandidates, usedArtists, usedUids));
  }

  // Semilla 2: fuerte en la franja horaria actual
  const slotCandidates = ranked
    .filter((it) => it.slotCount > 0)
    .sort((a, b) => b.slotCount * 2 + b.score - (a.slotCount * 2 + a.score))
    .slice(0, 20);
  if (slotCandidates.length && seeds.length < maxSeeds) {
    addSeed(pickWeighted(slotCandidates, usedArtists, usedUids));
  }

  // Semilla 3+: muestreo ponderado del Top 30 histórico
  const topPool = ranked.slice(0, 30);
  while (seeds.length < maxSeeds) {
    const picked = pickWeighted(topPool, usedArtists, usedUids) || pickWeighted(ranked, usedArtists, usedUids);
    if (!picked) break;
    addSeed(picked);
  }

  return seeds;
}

function topPreferredGenre() {
  const entries = Object.entries(state.taste.genres || {});
  if (entries.length) {
    entries.sort((a, b) => b[1].plays * expRecency(b[1].lastAt, 30, 0.3) - a[1].plays * expRecency(a[1].lastAt, 30, 0.3));
    return entries[0][0];
  }
  const withGenre = [...favoriteTracks(), ...state.history.map((h) => h.track)].find((t) => t.genre);
  return withGenre?.genre || "";
}

function topPreferredArtist() {
  const entries = Object.entries(state.taste.artists || {}).filter(([, v]) => v.plays >= v.skips);
  if (entries.length) {
    entries.sort((a, b) => b[1].plays * expRecency(b[1].lastAt, 24, 0.3) - a[1].plays * expRecency(a[1].lastAt, 24, 0.3));
    return entries[0][1].name;
  }
  const first = favoriteTracks()[0] || state.history[0]?.track;
  return first ? extractArtistsFromTrack(first).primaryName : "";
}

/**
 * Pre-calentamiento silencioso de la caché de /api/related en el backend.
 * Se ejecuta como máximo una vez cada 4 minutos al confirmar una escucha real.
 */
export function warmUpRelated(track) {
  if (!track?.id || !isLocalSource(track.source)) return;
  if (state.backend.status === "offline") return;
  const now = Date.now();
  if (track.uid === lastWarmupUid) return;
  if (now - lastWarmupAt < WARMUP_INTERVAL_MS) return;
  lastWarmupAt = now;
  lastWarmupUid = track.uid;
  fetchLocalRelated(track.source, track.id, { limit: 20 }).catch(() => {
    /* precarga silenciosa opcional */
  });
}

/**
 * Construye la sección «Para ti» en Descubrir.
 * Usa caché en memoria de 12 min salvo `force: true` o cambio notable de sesión.
 */
export async function buildForYou({ limit = 12, force = false, signal } = {}) {
  const now = Date.now();
  const sessionShifted =
    (state.session?.recent?.length || 0) > 0 &&
    (state.session.recent[0].at || 0) > (state.forYou.updatedAt || 0) + 90_000;

  if (!force && !sessionShifted && state.forYou.tracks.length && now - (state.forYou.updatedAt || 0) < FOR_YOU_TTL_MS) {
    return {
      tracks: state.forYou.tracks,
      pool: state.forYou.pool || [],
      basedOn: state.forYou.basedOn,
      cached: true,
    };
  }

  if (!hasTasteData()) {
    return { tracks: [], pool: [], basedOn: "", cached: false };
  }

  const seeds = pickSeeds({ maxSeeds: 3, preferLocal: state.backend.status !== "offline" });
  const excludeUids = new Set(seeds.map((s) => s.uid));
  const candidates = [];
  const usedLabels = [];

  const seedJobs = seeds.map(async (seed) => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const artistLabel = extractArtistsFromTrack(seed).primaryName || cleanArtistName(seed.artist);

    if (isLocalSource(seed.source)) {
      try {
        const related = await fetchLocalRelated(seed.source, seed.id, { limit: 16, signal });
        if (related.length) {
          return { tracks: related, label: artistLabel };
        }
      } catch (err) {
        if (err?.name === "AbortError") throw err;
      }
    }

    if (artistLabel) {
      try {
        const byArtist = await searchLocal("youtube", artistLabel, { limit: 14, signal });
        if (byArtist.length) {
          return { tracks: byArtist, label: artistLabel };
        }
      } catch (err) {
        if (err?.name === "AbortError") throw err;
      }
    }
    return { tracks: [], label: "" };
  });

  const settled = await Promise.allSettled(seedJobs);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  for (const res of settled) {
    if (res.status !== "fulfilled" || !res.value) continue;
    if (res.value.tracks.length) candidates.push(...res.value.tracks);
    if (res.value.label && !usedLabels.includes(res.value.label)) usedLabels.push(res.value.label);
  }

  if (candidates.length < limit) {
    const genre = topPreferredGenre();
    try {
      const trending = await fetchYouTubeDiscover({ genre, time: "week", limit: 20, signal });
      candidates.push(...trending);
      if (!usedLabels.length && genre) usedLabels.push(genre);
    } catch (err) {
      if (err?.name === "AbortError") throw err;
    }
  }

  const { tracks, pool } = buildBalancedMix(candidates, { excludeUids, limit });
  const slot = currentTimeSlot();
  const hasSlotData = Object.keys(state.taste.timeSlots?.[slot] || {}).length > 0;
  const slotSuffix = hasSlotData ? ` · Para ${SLOT_LABEL[slot]}` : "";
  const basedOn = usedLabels.length
    ? `Basado en ${usedLabels.slice(0, 2).join(" y ")}${slotSuffix}`
    : topPreferredArtist()
      ? `Basado en ${topPreferredArtist()}${slotSuffix}`
      : `Recomendado para ${SLOT_LABEL[slot]}`;

  return { tracks, pool, basedOn, cached: false };
}

const MOOD_HINTS = {
  relax: { tags: ["acoustic", "lofi"], suffix: "acoustic chill", rx: /\b(chill|relax|acoustic|ac[uú]stic|unplugged|calm|soft|lofi|piano|suave)\b/i },
  energize: { tags: ["live", "remix"], suffix: "live hits", rx: /\b(energy|upbeat|rock|dance|live|remix|power|run|hit)\b/i },
  focus: { tags: ["instrumental", "lofi"], suffix: "instrumental acoustic", rx: /\b(instrumental|lofi|study|focus|ambient|piano|beat|session)\b/i },
  workout: { tags: ["remix", "live"], suffix: "remix rock", rx: /\b(workout|gym|rock|metal|remix|rap|trap|power|fast)\b/i },
  party: { tags: ["remix"], suffix: "remix dance", rx: /\b(party|fiesta|dance|reggaeton|club|remix|perreo|latin|salsa|merengue)\b/i },
  romance: { tags: ["acoustic"], suffix: "love acoustic", rx: /\b(love|amor|romance|rom[aá]ntic|coraz[oó]n|beso|te amo|bossa|bolero|ballad)\b/i },
  sad: { tags: ["acoustic"], suffix: "sad acoustic", rx: /\b(sad|triste|cry|llor|alone|lonely|broken|dolor|melancol|acoustic|unplugged)\b/i },
  sleep: { tags: ["lofi", "instrumental"], suffix: "ambient piano", rx: /\b(sleep|sue[ñn]o|ambient|calm|piano|lofi|night|noche|rain|lluvia)\b/i },
};

/**
 * Construye una mezcla personalizada para un ambiente (Relajación, Actívate, etc.)
 * combinando tus artistas del perfil con búsqueda en YouTube y respaldo local
 * para que nunca quede vacía.
 */
export async function buildMoodMix(mood, { limit = 16, signal } = {}) {
  if (!mood?.id) return [];
  const hint = MOOD_HINTS[mood.id] || { tags: [], suffix: mood.label, rx: null };
  const dismissed = state.taste.dismissed || {};

  // 1. Pistas locales de tu perfil que encajan con el ambiente
  const localPool = [];
  const localSeen = new Set();
  const pushLocal = (track) => {
    if (!track?.uid || localSeen.has(track.uid) || dismissed[track.uid]) return;
    localSeen.add(track.uid);
    localPool.push(track);
  };

  for (const entry of Object.values(state.taste.tracks || {})) {
    if (!entry?.track || entry.skips > entry.plays) continue;
    const t = entry.track;
    const tags = extractTitleTags(t.title);
    const matchesTag = hint.tags.some((tg) => tags.includes(tg));
    const matchesText = hint.rx ? hint.rx.test(`${t.title} ${t.artist}`) : false;
    if (matchesTag || matchesText) pushLocal(t);
  }
  for (const fav of favoriteTracks()) {
    const tags = extractTitleTags(fav.title);
    if (hint.tags.some((tg) => tags.includes(tg)) || (hint.rx && hint.rx.test(`${fav.title} ${fav.artist}`))) {
      pushLocal(fav);
    }
  }

  // 2. Búsquedas en YouTube: 1 personalizada con un artista top tuyo + 1 del ambiente
  const topArtists = Object.entries(state.taste.artists || {})
    .filter(([, a]) => a && a.plays > a.skips)
    .sort((a, b) => Math.log1p(b[1].plays) * expRecency(b[1].lastAt, 24, 0.3) - Math.log1p(a[1].plays) * expRecency(a[1].lastAt, 24, 0.3))
    .slice(0, 15)
    .map(([, a]) => a.name);

  const queries = [];
  if (topArtists.length) {
    const pickA = topArtists[Math.floor(Math.random() * Math.min(8, topArtists.length))];
    queries.push(`${pickA} ${hint.suffix}`);
  }
  queries.push(mood.query);

  const jobs = queries.map((q) =>
    searchLocal("youtube", q, { limit: 12, signal }).catch((err) => {
      if (err?.name === "AbortError") throw err;
      return [];
    })
  );

  const settled = await Promise.all(jobs);
  if (signal?.aborted) throw new DOMException("Aborted", "AbortError");

  const candidates = [...localPool];
  for (const list of settled) {
    if (Array.isArray(list)) candidates.push(...list);
  }

  // 3. Respaldo garantizado: si aún faltan pistas, completa con tu perfil/favoritos
  if (candidates.length < 6) {
    for (const fav of favoriteTracks()) candidates.push(fav);
    for (const entry of Object.values(state.taste.tracks || {})) {
      if (entry?.track && entry.plays >= entry.skips) candidates.push(entry.track);
    }
  }

  return rankAndDiversify(candidates, { limit, maxPerArtist: 2 });
}

/**
 * Recomendaciones multi-semilla para la Radio infinita:
 * Combina la pista actual con (a) un hallazgo reciente de exploración exitoso o
 * (b) la pista con mayor retención de la sesión actual, priorizando co-escucha y vibe vivo.
 */
export async function getRadioRecommendations(seed, existingUids = new Set(), { limit = 18 } = {}) {
  const candidates = [];
  const seedsToFetch = [];
  if (seed?.id && isLocalSource(seed.source)) {
    seedsToFetch.push(seed);
  }

  // Segunda semilla adaptativa: si el usuario acaba de disfrutar un artista nuevo (>80%), expande esa rama;
  // si no, toma la pista mejor retenida de la sesión actual de un artista distinto.
  const primaryKey = seed ? extractArtistsFromTrack(seed).primaryKey : "";
  const expHit = (state.session?.explorationHits || []).find(
    (h) => h.track?.id && h.track.uid !== seed?.uid && h.artistKey !== primaryKey
  );
  if (expHit && isLocalSource(expHit.track.source)) {
    seedsToFetch.push(expHit.track);
  } else {
    const sessionBest = (state.session?.recent || []).find(
      (r) =>
        r.track?.id &&
        isLocalSource(r.track.source) &&
        r.track.uid !== seed?.uid &&
        r.artistKey !== primaryKey &&
        r.retention >= 0.75
    );
    if (sessionBest) seedsToFetch.push(sessionBest.track);
  }

  if (seedsToFetch.length) {
    const jobs = seedsToFetch.map((s, idx) =>
      fetchLocalRelated(s.source, s.id, { limit: idx === 0 ? 22 : 12 }).catch(() => [])
    );
    const settled = await Promise.all(jobs);
    for (const list of settled) {
      if (Array.isArray(list)) candidates.push(...list);
    }

    if (candidates.length < 5 && seed?.artist) {
      try {
        const clean = extractArtistsFromTrack(seed).primaryName || cleanArtistName(seed.artist);
        if (clean) {
          const byArtist = await searchLocal(seed.source, clean, { limit: 18 });
          candidates.push(...byArtist);
        }
      } catch {
        // Fallback a tendencias
      }
    }
  }

  // Marcar candidatos de artistas desconocidos como exploración adaptativa
  const knownArtists = new Set(Object.keys(state.taste.artists || {}));
  const taggedCandidates = candidates.map((t) => {
    const { primaryKey: ak } = extractArtistsFromTrack(t);
    return ak && !knownArtists.has(ak) ? { ...t, _exploration: true } : t;
  });

  const rankedLocal = rankAndDiversify(taggedCandidates, {
    excludeUids: existingUids,
    limit,
    maxPerArtist: 2,
    seed,
    mode: "radio",
  });
  if (rankedLocal.length) return rankedLocal;

  const genre = seed?.genre || topPreferredGenre();
  const attempts = [];
  if (genre) attempts.push({ genre, time: "week" });
  attempts.push({ genre: "", time: "week" });
  attempts.push({ genre: "", time: "month" });

  const tried = new Set();
  for (const opts of attempts) {
    const key = `${opts.genre}|${opts.time}`;
    if (tried.has(key)) continue;
    tried.add(key);
    try {
      const list = await fetchYouTubeDiscover({ ...opts, limit: 25 });
      const ranked = rankAndDiversify(list, { excludeUids: existingUids, limit, maxPerArtist: 3, seed, mode: "radio" });
      if (ranked.length) return ranked;
    } catch {
      // Siguiente intento
    }
  }
  return [];
}

/**
 * Modo «Descubrir» afinado por el algoritmo del usuario:
 * en lugar de devolver tendencias genéricas, explora artistas nuevos y vecinos
 * de co-escucha conectados con el perfil del usuario y la pista actual,
 * reordenando todo con el motor v2 y filtrando ruido no musical.
 */
export async function getDiscoverRecommendations(seed, existingUids = new Set(), { limit = 18 } = {}) {
  const candidates = [];
  const seedKey = seed ? extractArtistsFromTrack(seed).primaryKey : "";
  const taste = state.taste || {};
  const knownArtists = new Set(Object.keys(taste.artists || {}));

  // 1. Si hay perfil de gustos, recopilar 2-3 semillas variadas (vecinos de co-escucha, búsquedas recientes o artistas top distintos al actual)
  const jobs = [];
  if (seed?.id && isLocalSource(seed.source)) {
    jobs.push(fetchLocalRelated(seed.source, seed.id, { limit: 20 }).catch(() => []));
  }

  if (hasTasteData()) {
    const queryArtists = [];
    const seenKeys = new Set(seedKey ? [seedKey] : []);

    // Vecino de co-escucha de la pista actual
    if (seedKey && taste.coPlays?.[seedKey]) {
      const topNeighbor = Object.entries(taste.coPlays[seedKey])
        .filter(([k]) => k && !seenKeys.has(k))
        .sort((a, b) => b[1] - a[1])[0];
      if (topNeighbor) {
        seenKeys.add(topNeighbor[0]);
        const name = taste.artists?.[topNeighbor[0]]?.name || topNeighbor[0];
        if (name) queryArtists.push(cleanArtistName(name));
      }
    }

    // Artista de intención de búsqueda reciente
    const recentSearch = Object.entries(taste.searchIntents || {})
      .filter(([k, v]) => k && v?.term && !seenKeys.has(k))
      .sort((a, b) => (b[1].lastAt || 0) - (a[1].lastAt || 0))[0];
    if (recentSearch) {
      seenKeys.add(recentSearch[0]);
      queryArtists.push(cleanArtistName(recentSearch[1].term));
    }

    // Artistas top con buena retención distintos al actual
    const topPool = Object.entries(taste.artists || {})
      .filter(([k, a]) => k && !seenKeys.has(k) && a && a.plays > a.skips)
      .sort((a, b) => {
        const sa = Math.log1p(a[1].plays) * expRecency(a[1].lastAt, 24, 0.35);
        const sb = Math.log1p(b[1].plays) * expRecency(b[1].lastAt, 24, 0.35);
        return sb - sa;
      })
      .slice(0, 10);
    if (topPool.length) {
      const pick = topPool[Math.floor(Math.random() * Math.min(6, topPool.length))];
      if (pick) {
        seenKeys.add(pick[0]);
        queryArtists.push(cleanArtistName(pick[1].name || pick[0]));
      }
    }

    // Buscar música similar / descubrimiento alrededor de esas semillas
    for (const name of queryArtists.slice(0, 2)) {
      jobs.push(searchLocal("youtube", `${name} mix`, { limit: 12 }).catch(() => []));
    }

    // Añadir también pistas del pool «Para ti» que aún no se han escuchado mucho
    for (const t of [...(state.forYou?.pool || []), ...(state.forYou?.tracks || [])]) {
      if (t?.uid && !existingUids.has(t.uid)) candidates.push(t);
    }
  }

  if (jobs.length) {
    const settled = await Promise.all(jobs);
    for (const list of settled) {
      if (Array.isArray(list)) candidates.push(...list);
    }
  }

  // Filtrar ruido no musical y priorizar artistas nuevos o menos repetidos (exploración real)
  const cleanCandidates = candidates
    .filter((t) => t?.uid && !existingUids.has(t.uid) && !isNonMusicNoiseTitle(t.title, t.artist))
    .map((t) => {
      const { primaryKey: ak } = extractArtistsFromTrack(t);
      const plays = ak ? taste.artists?.[ak]?.plays || 0 : 0;
      return ak && (!knownArtists.has(ak) || plays <= 1) ? { ...t, _exploration: true } : t;
    });

  // En modo Descubrir evitamos repetir el mismo artista actual al principio
  const diverseFirst = cleanCandidates.filter((t) => extractArtistsFromTrack(t).primaryKey !== seedKey);
  const poolToRank = diverseFirst.length >= 6 ? diverseFirst : cleanCandidates;

  const ranked = rankAndDiversify(poolToRank, {
    excludeUids: existingUids,
    limit,
    maxPerArtist: 2,
    seed,
    mode: "foryou",
  });
  if (ranked.length >= 4) return ranked;

  // Respaldo: tendencias filtradas y reordenadas por el algoritmo del usuario
  try {
    const fresh = await fetchYouTubeDiscover({ time: "week", limit: 24 });
    const filtered = fresh.filter((t) => t?.uid && !existingUids.has(t.uid) && !isNonMusicNoiseTitle(t.title, t.artist));
    return rankAndDiversify(filtered, { excludeUids: existingUids, limit, maxPerArtist: 2, seed, mode: "foryou" });
  } catch {
    return ranked;
  }
}

/**
 * Filtra ruido no musical y adapta una lista de descubrimiento/tendencias
 * al algoritmo del usuario cuando existe perfil de gustos.
 */
export function rankDiscoverShelf(tracks, { excludeUids = new Set(), limit = 12 } = {}) {
  const clean = (Array.isArray(tracks) ? tracks : []).filter(
    (t) => t?.uid && !excludeUids.has(t.uid) && !isNonMusicNoiseTitle(t.title, t.artist)
  );
  if (!clean.length) return [];
  if (!hasTasteData()) return clean.slice(0, limit);
  return rankAndDiversify(clean, { excludeUids, limit, maxPerArtist: 2, mode: "foryou" });
}

/**
 * Construye «Volver a escuchar» diversificado (máximo `maxPerArtist` por artista)
 * mezclando historial reciente, pistas muy repetidas/completadas y descargas offline
 * para evitar bloques de 8 portadas idénticas del mismo álbum.
 */
export function buildDiverseListenAgain({ limit = 16, maxPerArtist = 2 } = {}) {
  const dismissed = state.taste.dismissed || {};
  const raw = [];
  const seenUid = new Set();
  const push = (t) => {
    if (!t?.uid || seenUid.has(t.uid) || dismissed[t.uid]) return;
    seenUid.add(t.uid);
    raw.push(t);
  };

  for (const entry of state.history || []) {
    if (entry?.track) push(entry.track);
  }

  // Añadir pistas queridas del perfil con buena retención / replays para enriquecer la rotación
  const loved = Object.values(state.taste.tracks || {})
    .filter((e) => e?.track && e.plays >= 2 && e.skips <= e.plays && (e.completionAvg ?? 0.75) >= 0.6)
    .sort((a, b) => {
      const sa = (Math.log1p(a.plays) + (a.replays || 0) * 1.5) * expRecency(a.lastAt, 28, 0.35);
      const sb = (Math.log1p(b.plays) + (b.replays || 0) * 1.5) * expRecency(b.lastAt, 28, 0.35);
      return sb - sa;
    })
    .slice(0, 30);
  for (const entry of loved) push(entry.track);

  for (const track of offlineTracks()) push(track);

  const picked = [];
  const overflow = [];
  const artistCounts = new Map();
  for (const track of raw) {
    const { primaryKey } = extractArtistsFromTrack(track);
    const key = primaryKey || track.uid;
    const count = artistCounts.get(key) || 0;
    if (count < maxPerArtist) {
      picked.push(track);
      artistCounts.set(key, count + 1);
      if (picked.length >= limit) break;
    } else {
      overflow.push(track);
    }
  }
  for (const track of overflow) {
    if (picked.length >= limit) break;
    picked.push(track);
  }
  return picked;
}

/**
 * Construye hasta `maxClusters` tarjetas de Mixes personalizados reales a partir
 * del grafo de co-escucha (`coPlays`), tus artistas principales y tu franja horaria.
 * 100% local (0 ms).
 */
export function buildPersonalizedClusters({ maxClusters = 4 } = {}) {
  const taste = state.taste;
  const dismissed = taste.dismissed || {};
  const tracksByArtist = new Map();

  const indexTrack = (track, weight = 1) => {
    if (!track?.uid || dismissed[track.uid]) return;
    const { primaryKey } = extractArtistsFromTrack(track);
    if (!primaryKey || primaryKey === "youtube") return;
    const list = tracksByArtist.get(primaryKey) || [];
    if (!list.some((x) => x.track.uid === track.uid)) {
      list.push({ track, weight });
      tracksByArtist.set(primaryKey, list);
    }
  };

  for (const entry of Object.values(taste.tracks || {})) {
    if (!entry?.track || entry.skips > entry.plays) continue;
    const w = (Math.log1p(entry.plays) + (entry.replays || 0)) * (entry.completionAvg ?? 0.75) * expRecency(entry.lastAt, 30, 0.35);
    indexTrack(entry.track, w);
  }
  for (const fav of favoriteTracks()) indexTrack(fav, 3.0);
  for (const t of state.forYou.pool || []) indexTrack(t, 2.2);
  for (const t of state.forYou.tracks || []) indexTrack(t, 1.8);

  for (const list of tracksByArtist.values()) {
    list.sort((a, b) => b.weight - a.weight);
  }

  const rankedArtists = Object.entries(taste.artists || {})
    .filter(([k, a]) => a && a.plays > a.skips && (tracksByArtist.get(k)?.length || 0) > 0)
    .sort((a, b) => {
      const sa = (Math.log1p(a[1].plays) * 6 + Math.max(0, a[1].affinity || 0) * 0.25) * expRecency(a[1].lastAt, 30, 0.35);
      const sb = (Math.log1p(b[1].plays) * 6 + Math.max(0, b[1].affinity || 0) * 0.25) * expRecency(b[1].lastAt, 30, 0.35);
      return sb - sa;
    });

  if (!rankedArtists.length) return [];

  const coPlays = taste.coPlays || {};
  const usedAnchors = new Set();
  const clusters = [];

  for (const [anchorKey, anchorStat] of rankedArtists) {
    if (clusters.length >= maxClusters - 1) break;
    if (usedAnchors.has(anchorKey)) continue;

    // Buscar vecinos conectados en coPlays que tengan canciones disponibles
    const neighbors = Object.entries(coPlays[anchorKey] || {})
      .filter(([nk]) => nk !== anchorKey && !usedAnchors.has(nk) && (tracksByArtist.get(nk)?.length || 0) > 0)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 3)
      .map(([nk]) => nk);

    const groupKeys = [anchorKey, ...neighbors];
    groupKeys.forEach((k) => usedAnchors.add(k));

    const groupNames = groupKeys
      .map((k) => taste.artists?.[k]?.name || tracksByArtist.get(k)?.[0]?.track?.artist || k)
      .map(cleanArtistName)
      .filter(Boolean);

    // Recopilar hasta 14 pistas del grupo (máx 4 por artista para variedad)
    const mixTracks = [];
    const seen = new Set();
    for (let round = 0; round < 4 && mixTracks.length < 14; round += 1) {
      for (const gk of groupKeys) {
        const list = tracksByArtist.get(gk) || [];
        const item = list[round];
        if (item && !seen.has(item.track.uid)) {
          seen.add(item.track.uid);
          mixTracks.push(item.track);
          if (mixTracks.length >= 14) break;
        }
      }
    }

    if (mixTracks.length < 2) continue;

    const artworks = [];
    const seenArt = new Set();
    for (const t of mixTracks) {
      if (t.artwork && !seenArt.has(t.artwork)) {
        seenArt.add(t.artwork);
        artworks.push(t.artwork);
        if (artworks.length >= 4) break;
      }
    }

    const idx = clusters.length + 1;
    clusters.push({
      id: `mix-cluster-${idx}`,
      eyebrow: idx === 1 ? "Tu mix principal" : "Hecho con tu algoritmo",
      title: `Tu Mix ${idx}`,
      subtitle: groupNames.slice(0, 3).join(", ") + (groupNames.length > 3 ? " y más" : ""),
      artworks,
      tracks: mixTracks,
      seedTrack: mixTracks[0],
    });
  }

  // Mix extra de descubrimiento / franja horaria si hay material
  const slot = currentTimeSlot();
  const slotMap = taste.timeSlots?.[slot] || {};
  const slotArtists = Object.entries(slotMap)
    .filter(([k]) => (tracksByArtist.get(k)?.length || 0) > 0)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([k]) => k);

  if (clusters.length < maxClusters && slotArtists.length >= 2) {
    const slotTracks = [];
    const seen = new Set();
    for (let r = 0; r < 3 && slotTracks.length < 12; r += 1) {
      for (const ak of slotArtists) {
        const item = (tracksByArtist.get(ak) || [])[r];
        if (item && !seen.has(item.track.uid)) {
          seen.add(item.track.uid);
          slotTracks.push(item.track);
        }
      }
    }
    if (slotTracks.length >= 2) {
      const artworks = [...new Set(slotTracks.map((t) => t.artwork).filter(Boolean))].slice(0, 4);
      const names = slotArtists.map((k) => cleanArtistName(taste.artists?.[k]?.name || k)).slice(0, 3);
      clusters.push({
        id: `mix-slot-${slot}`,
        eyebrow: `Para ${SLOT_LABEL[slot]}`,
        title: `Mix de ${SLOT_LABEL[slot]}`,
        subtitle: names.join(", "),
        artworks,
        tracks: slotTracks,
        seedTrack: slotTracks[0],
      });
    }
  }

  return clusters;
}

/**
 * Estantería dinámica «Tu vibra de ahora» / «Porque escuchaste [Artista]»:
 * reacciona en tiempo real a tu sesión activa (últimos 45 min) o a tus búsquedas recientes.
 */
export function buildSessionVibeShelf({ excludeUids = new Set(), limit = 12 } = {}) {
  const taste = state.taste;
  const session = state.session;
  const now = Date.now();
  const cooled = session?.cooledArtists || {};

  let anchorKey = "";
  let anchorName = "";
  let eyebrow = "Tu vibra de ahora";

  // 1. Priorizar el artista más reciente escuchado con buena retención en esta sesión
  for (const r of session?.recent || []) {
    if (!r.artistKey || (cooled[r.artistKey] || 0) > now) continue;
    if (r.retention >= 0.45 && now - r.at <= 45 * 60 * 1000) {
      anchorKey = r.artistKey;
      anchorName = extractArtistsFromTrack(r.track).primaryName || taste.artists?.[anchorKey]?.name || "";
      break;
    }
  }

  // 2. Si no hay sesión activa aún, usar la intención de búsqueda más reciente (< 7 días)
  if (!anchorKey && taste.searchIntents) {
    const recentSearch = Object.entries(taste.searchIntents)
      .filter(([k, v]) => v && now - (v.lastAt || 0) <= 7 * DAY_MS && (cooled[k] || 0) <= now)
      .sort((a, b) => (b[1].lastAt || 0) - (a[1].lastAt || 0))[0];
    if (recentSearch) {
      anchorKey = recentSearch[0];
      anchorName = taste.artists?.[anchorKey]?.name || recentSearch[1].term;
      eyebrow = "Por tus búsquedas recientes";
    }
  }

  if (!anchorKey || !anchorName) return null;

  const neighborKeys = new Set([anchorKey, ...Object.keys(taste.coPlays?.[anchorKey] || {})]);
  const candidates = [];
  for (const t of [...(state.forYou.pool || []), ...(state.forYou.tracks || [])]) {
    if (!t?.uid || excludeUids.has(t.uid)) continue;
    const { primaryKey } = extractArtistsFromTrack(t);
    if (primaryKey && neighborKeys.has(primaryKey)) candidates.push(t);
  }
  for (const entry of Object.values(taste.tracks || {})) {
    if (!entry?.track || entry.skips > entry.plays || excludeUids.has(entry.track.uid)) continue;
    const { primaryKey } = extractArtistsFromTrack(entry.track);
    if (primaryKey && neighborKeys.has(primaryKey)) candidates.push(entry.track);
  }

  const tracks = rankAndDiversify(candidates, { excludeUids, limit, maxPerArtist: 2, mode: "radio" });
  if (tracks.length < 3) return null;

  return {
    eyebrow,
    title: `Porque escuchaste ${cleanArtistName(anchorName)}`,
    tracks,
  };
}

/**
 * Construye pistas personalizadas para «Mixes de canciones» (sin contaminar con tendencias ajenas).
 */
export function buildPersonalizedMixShelf({ excludeUids = new Set(), limit = 12 } = {}) {
  const candidates = [...(state.forYou.pool || [])];
  for (const entry of Object.values(state.taste.tracks || {})) {
    if (entry?.track && entry.plays >= 1 && entry.skips <= entry.plays) {
      candidates.push(entry.track);
    }
  }
  for (const fav of favoriteTracks()) candidates.push(fav);
  return rankAndDiversify(candidates, { excludeUids, limit, maxPerArtist: 2, mode: "foryou" });
}
