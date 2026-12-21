// Sonora — motor de recomendaciones local (perfil de gustos + YouTube Mix).
// Incluye contexto horario, detector de formato en título, bloqueo "No me interesa",
// mezcla balanceada 70/20/10 y pre-calentamiento silencioso de caché.

import { isLocalSource } from "./config.js";
import {
  cleanArtistName,
  currentTimeSlot,
  extractTitleTags,
  favoriteTracks,
  normalizeArtistKey,
  offlineTracks,
  state,
} from "./store.js";
import { fetchLocalRelated, fetchYouTubeDiscover, searchLocal } from "./api.js";

const DAY_MS = 24 * 3600 * 1000;
const FOR_YOU_TTL_MS = 20 * 60 * 1000;
const WARMUP_INTERVAL_MS = 4 * 60 * 1000;

const SLOT_LABEL = {
  morning: "tu mañana",
  afternoon: "tu tarde",
  night: "tu noche",
};

let lastWarmupAt = 0;
let lastWarmupUid = "";

function recencyWeight(timestamp) {
  if (!timestamp) return 0.7;
  const ageDays = Math.max(0, (Date.now() - timestamp) / DAY_MS);
  if (ageDays <= 3) return 1.6;
  if (ageDays <= 10) return 1.25;
  if (ageDays <= 30) return 0.9;
  return 0.6;
}

function buildFavoriteArtistSet() {
  const set = new Set();
  for (const track of state.favorites.values()) {
    const key = normalizeArtistKey(track.artist);
    if (key) set.add(key);
  }
  for (const pl of state.playlists) {
    for (const track of pl.tracks || []) {
      const key = normalizeArtistKey(track.artist);
      if (key) set.add(key);
    }
  }
  for (const track of state.offline.values()) {
    const key = normalizeArtistKey(track.artist);
    if (key) set.add(key);
  }
  return set;
}

function recentHistoryUids(limit = 18) {
  return new Set(state.history.slice(0, limit).map((entry) => entry.track.uid));
}

export function hasTasteData() {
  if (state.history.length > 0 || state.favorites.size > 0 || state.offline.size > 0) return true;
  if (Object.keys(state.taste.tracks || {}).length > 0) return true;
  return state.playlists.some((p) => (p.tracks || []).length > 0);
}

/**
 * Puntúa una pista candidata usando afinidad de artista/género, franja horaria,
 * etiquetas de título (live/remix/acoustic/etc.), saltos, bloqueos y frescura.
 */
export function scoreCandidate(
  track,
  { excludeUids = new Set(), recentUids = new Set(), favArtists = null, slot = currentTimeSlot() } = {}
) {
  if (!track?.uid || excludeUids.has(track.uid)) return -1e6;
  const taste = state.taste;
  if (taste.dismissed?.[track.uid]) return -1e6;

  const artistKey = normalizeArtistKey(track.artist);
  const favSet = favArtists || buildFavoriteArtistSet();

  let score = 0;

  // 1. Afinidad con el artista
  const artistStat = artistKey ? taste.artists?.[artistKey] : null;
  if (artistStat) {
    const w = recencyWeight(artistStat.lastAt);
    score += (artistStat.plays * 3.0 - artistStat.skips * 2.5) * w;
  }
  if (artistKey && favSet.has(artistKey)) {
    score += 4.0;
  }

  // 2. Contexto por franja horaria (mañana / tarde / noche)
  const slotCount = artistKey ? taste.timeSlots?.[slot]?.[artistKey] || 0 : 0;
  if (slotCount > 0) {
    score += Math.min(3, slotCount) * 2.2;
  }

  // 3. Preferencia por formato/vibe del título (live, acoustic, remix, cover, etc.)
  const titleTags = extractTitleTags(track.title);
  if (titleTags.length && taste.tags) {
    for (const tag of titleTags) {
      const stat = taste.tags[tag];
      if (!stat) continue;
      if (stat.plays > stat.skips) {
        score += Math.min(2.4, (stat.plays - stat.skips) * 0.8);
      } else if (stat.skips > stat.plays) {
        score -= Math.min(6.0, (stat.skips - stat.plays) * 2.2);
      }
    }
  }

  // 4. Afinidad con el género (Audius / metadatos)
  if (track.genre && taste.genres?.[track.genre]) {
    const g = taste.genres[track.genre];
    score += g.plays * 1.5 * recencyWeight(g.lastAt);
  }

  // 5. Historial directo de esta pista
  const trackStat = taste.tracks?.[track.uid];
  if (trackStat) {
    if (trackStat.skips > trackStat.plays) {
      score -= 12 + (trackStat.skips - trackStat.plays) * 4;
    } else if (trackStat.plays > 0) {
      score += recentUids.has(track.uid) ? -5.0 : 1.0;
    }
  } else if (recentUids.has(track.uid)) {
    score -= 4.5;
  }

  // Bono ligero a pistas no oídas recientemente
  if (!state.favorites.has(track.uid) && !recentUids.has(track.uid)) {
    score += 1.6;
  }

  // Pequeña variación aleatoria para mantener viva la mezcla
  score += Math.random() * 1.4;
  return score;
}

/**
 * Ordena y diversifica candidatos evitando que un mismo artista acapare la lista.
 */
export function rankAndDiversify(candidates, { excludeUids = new Set(), limit = 16, maxPerArtist = 2 } = {}) {
  const favArtists = buildFavoriteArtistSet();
  const recentUids = recentHistoryUids(18);
  const slot = currentTimeSlot();
  const seen = new Set(excludeUids);
  const scored = [];

  for (const track of candidates) {
    if (!track?.uid || seen.has(track.uid)) continue;
    seen.add(track.uid);
    const score = scoreCandidate(track, { excludeUids, recentUids, favArtists, slot });
    if (score <= -999) continue;
    scored.push({ track, score });
  }

  scored.sort((a, b) => b.score - a.score);

  const picked = [];
  const overflow = [];
  const artistCounts = new Map();

  for (const item of scored) {
    const key = normalizeArtistKey(item.track.artist) || item.track.uid;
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
 * Mezcla balanceada 70/20/10:
 * - ~70% afinidad directa a tus últimas semillas
 * - ~20% redescubrimiento (favoritos/escuchados antiguos no recientes)
 * - ~10% exploración (artistas nuevos del Mix que nunca has reproducido)
 */
function buildBalancedMix(relatedCandidates, { excludeUids = new Set(), limit = 12 } = {}) {
  const dismissed = state.taste.dismissed || {};
  const recentShort = recentHistoryUids(10);
  const knownArtists = new Set(Object.keys(state.taste.artists || {}));

  // Redescubrimiento: favoritos o pistas queridas que no oíste en los últimos 10 temas
  const rediscoveryPool = [];
  const redSeen = new Set(excludeUids);
  for (const fav of favoriteTracks()) {
    if (redSeen.has(fav.uid) || recentShort.has(fav.uid) || dismissed[fav.uid]) continue;
    redSeen.add(fav.uid);
    rediscoveryPool.push(fav);
  }
  for (const [uid, entry] of Object.entries(state.taste.tracks || {})) {
    if (!entry?.track || entry.plays < 2 || entry.skips > entry.plays) continue;
    if (redSeen.has(uid) || recentShort.has(uid) || dismissed[uid]) continue;
    redSeen.add(uid);
    rediscoveryPool.push(entry.track);
  }

  // Ranking principal de candidatos relacionados (pedimos extra para el pool de reemplazo)
  const rankedRelated = rankAndDiversify(relatedCandidates, {
    excludeUids,
    limit: Math.max(limit * 2, 24),
    maxPerArtist: 2,
  });

  // Exploración: artistas nuevos presentes en los resultados del Mix
  const novelTracks = rankedRelated.filter((t) => {
    const k = normalizeArtistKey(t.artist);
    return k && !knownArtists.has(k);
  });

  const targetRediscovery = rediscoveryPool.length ? Math.max(1, Math.round(limit * 0.2)) : 0;
  const targetNovel = novelTracks.length ? Math.max(1, Math.round(limit * 0.12)) : 0;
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

/**
 * Selecciona 1-2 pistas semilla de alta afinidad (ponderando también la franja horaria actual).
 */
function pickSeeds({ maxSeeds = 2, preferLocal = true } = {}) {
  const pool = new Map();
  const slot = currentTimeSlot();
  const slotMap = state.taste.timeSlots?.[slot] || {};
  const dismissed = state.taste.dismissed || {};

  // 1. Pistas con escuchas reales del perfil taste
  for (const [uid, entry] of Object.entries(state.taste.tracks || {})) {
    if (!entry?.track || dismissed[uid]) continue;
    if (entry.skips > entry.plays) continue;
    const artistKey = normalizeArtistKey(entry.track.artist);
    const slotBonus = artistKey && slotMap[artistKey] ? Math.min(3, slotMap[artistKey]) * 2.5 : 0;
    const score = (entry.plays * 4 + 2) * recencyWeight(entry.lastAt) + slotBonus;
    pool.set(uid, { track: entry.track, score });
  }

  // 2. Favoritos (peso alto)
  for (const track of favoriteTracks().slice(0, 20)) {
    if (dismissed[track.uid]) continue;
    const prev = pool.get(track.uid);
    const artistKey = normalizeArtistKey(track.artist);
    const slotBonus = artistKey && slotMap[artistKey] ? Math.min(3, slotMap[artistKey]) * 2.0 : 0;
    const favScore = 7 * recencyWeight(track.likedAt || Date.now()) + slotBonus;
    pool.set(track.uid, { track, score: (prev?.score || 0) + favScore });
  }

  // 2b. Descargas offline (señal fuerte de afinidad)
  for (const track of offlineTracks().slice(0, 15)) {
    if (dismissed[track.uid]) continue;
    const prev = pool.get(track.uid);
    const artistKey = normalizeArtistKey(track.artist);
    const slotBonus = artistKey && slotMap[artistKey] ? Math.min(3, slotMap[artistKey]) * 1.8 : 0;
    const dlScore = 6.5 * recencyWeight(track.savedAt || Date.now()) + slotBonus;
    pool.set(track.uid, { track, score: (prev?.score || 0) + dlScore });
  }

  // 3. Historial reciente (por si aún no se acumularon 30 s en taste)
  state.history.slice(0, 12).forEach((entry, idx) => {
    if (dismissed[entry.track.uid]) return;
    const prev = pool.get(entry.track.uid);
    const histScore = Math.max(1, 5 - idx * 0.35);
    pool.set(entry.track.uid, { track: entry.track, score: (prev?.score || 0) + histScore });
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
  for (const item of ranked) {
    const artistKey = normalizeArtistKey(item.track.artist);
    if (artistKey && usedArtists.has(artistKey) && ranked.length > maxSeeds) continue;
    seeds.push(item.track);
    if (artistKey) usedArtists.add(artistKey);
    if (seeds.length >= maxSeeds) break;
  }
  return seeds;
}

function topPreferredGenre() {
  const entries = Object.entries(state.taste.genres || {});
  if (entries.length) {
    entries.sort((a, b) => b[1].plays * recencyWeight(b[1].lastAt) - a[1].plays * recencyWeight(a[1].lastAt));
    return entries[0][0];
  }
  const withGenre = [...favoriteTracks(), ...state.history.map((h) => h.track)].find((t) => t.genre);
  return withGenre?.genre || "";
}

function topPreferredArtist() {
  const entries = Object.entries(state.taste.artists || {}).filter(([, v]) => v.plays >= v.skips);
  if (entries.length) {
    entries.sort((a, b) => b[1].plays * recencyWeight(b[1].lastAt) - a[1].plays * recencyWeight(a[1].lastAt));
    return entries[0][1].name;
  }
  const first = favoriteTracks()[0] || state.history[0]?.track;
  return first ? cleanArtistName(first.artist) : "";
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
 * Usa caché en memoria de 20 min salvo `force: true`.
 */
export async function buildForYou({ limit = 12, force = false, signal } = {}) {
  const now = Date.now();
  if (!force && state.forYou.tracks.length && now - (state.forYou.updatedAt || 0) < FOR_YOU_TTL_MS) {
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

  const seeds = pickSeeds({ maxSeeds: 2, preferLocal: state.backend.status !== "offline" });
  const excludeUids = new Set(seeds.map((s) => s.uid));
  const candidates = [];
  const usedLabels = [];

  const seedJobs = seeds.map(async (seed) => {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    const artistLabel = cleanArtistName(seed.artist);

    if (isLocalSource(seed.source)) {
      try {
        const related = await fetchLocalRelated(seed.source, seed.id, { limit: 20, signal });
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

/**
 * Recomendaciones para la Radio infinita al terminar la cola.
 * Prioriza YouTube Mix (/api/related) -> búsqueda por artista limpio -> tendencias de YouTube.
 */
export async function getRadioRecommendations(seed, existingUids = new Set(), { limit = 18 } = {}) {
  const candidates = [];

  if (isLocalSource(seed?.source) && seed.id) {
    try {
      const related = await fetchLocalRelated(seed.source, seed.id, { limit: 22 });
      candidates.push(...related);
    } catch {
      // Fallback a búsqueda por artista limpio
    }

    if (candidates.length < 5 && seed.artist) {
      try {
        const clean = cleanArtistName(seed.artist);
        if (clean) {
          const byArtist = await searchLocal(seed.source, clean, { limit: 18 });
          candidates.push(...byArtist);
        }
      } catch {
        // Fallback a Audius
      }
    }
  }

  const rankedLocal = rankAndDiversify(candidates, { excludeUids: existingUids, limit, maxPerArtist: 3 });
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
      const ranked = rankAndDiversify(list, { excludeUids: existingUids, limit, maxPerArtist: 3 });
      if (ranked.length) return ranked;
    } catch {
      // Siguiente intento
    }
  }
  return [];
}
