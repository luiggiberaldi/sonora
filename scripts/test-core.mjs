#!/usr/bin/env node
// Sonora — pruebas rápidas de regresión (integridad de datos, descargas y versiones).
// Uso: npm test  o  node scripts/test-core.mjs

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

let failWrites = false;
const mem = new Map();
const cacheStore = new Map();
const mockCaches = {
  open: async () => ({
    put: async (k, v) => cacheStore.set(k, v),
    delete: async (k) => cacheStore.delete(k),
    match: async (k) => cacheStore.get(k) || null,
  }),
  delete: async () => {
    cacheStore.clear();
    return true;
  },
};

globalThis.caches = mockCaches;
globalThis.window = {
  location: {
    href: "http://127.0.0.1:8787/",
    protocol: "http:",
    hostname: "127.0.0.1",
    port: "8787",
    origin: "http://127.0.0.1:8787",
  },
  caches: mockCaches,
};
globalThis.location = globalThis.window.location;
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => {
    if (failWrites) throw new Error("QuotaExceededError");
    mem.set(k, String(v));
  },
  removeItem: (k) => mem.delete(k),
};

const store = await import(pathToFileURL(path.join(ROOT, "js/store.js")).href);
const offline = await import(pathToFileURL(path.join(ROOT, "js/offline.js")).href);

const mk = (id, title) => ({
  uid: "youtube:" + id,
  source: "youtube",
  id,
  title,
  artist: "Artista Prueba",
  streamUrl: "http://127.0.0.1:8787/api/stream?source=youtube&id=" + id,
});

let passed = 0;
let failed = 0;
function check(name, cond, detail = "") {
  if (cond) {
    passed += 1;
    console.log(`PASS | ${name}`);
  } else {
    failed += 1;
    console.error(`FAIL | ${name}${detail ? " — " + detail : ""}`);
  }
}

// 01: Guardado sin espacio -> rollback atómico
store.toggleFavorite(mk("aaaaaaaaaaa", "FavPrev"));
failWrites = true;
const r01 = store.importBackupPayload({ favorites: [mk("bbbbbbbbbbb", "FavNew")] });
failWrites = false;
check(
  "01 Rollback atómico sin espacio",
  r01.ok === false && store.state.favorites.size === 1 && store.state.favorites.has("youtube:aaaaaaaaaaa")
);

// 02 + 14: Listas homónimas con distinto ID + sin duplicados en lista nueva
const r02 = store.importBackupPayload({
  playlists: [
    { id: "pl-1", name: "X", tracks: [mk("ccccccccccc", "T1"), mk("ccccccccccc", "T1")] },
    { id: "pl-2", name: "X", tracks: [mk("ddddddddddd", "T2")] },
  ],
});
check("02 Listas homónimas con distinto ID no se fusionan", r02.ok && store.state.playlists.length === 2);
check("14 Sin duplicados al crear lista nueva", store.state.playlists[0].tracks.length === 1);

// 03a: Rechaza text/html
globalThis.fetch = async () =>
  new Response("<html>" + "x".repeat(2048) + "</html>", {
    status: 200,
    headers: { "content-type": "text/html", "content-length": "2061" },
  });
const r03a = await offline.downloadTrackOffline(mk("eeeeeeeeeee", "HtmlFake"));
check("03a Rechaza descarga text/html", r03a.ok === false && !store.state.offline.has("youtube:eeeeeeeeeee"));

// 03b: Rechaza octet-stream sin firma binaria de audio
globalThis.fetch = async () =>
  new Response("NOT_AUDIO_DATA_".repeat(200), {
    status: 200,
    headers: { "content-type": "application/octet-stream" },
  });
const r03b = await offline.downloadTrackOffline(mk("fffffffffff", "OctetFake"));
check("03b Rechaza octet-stream sin firma audio", r03b.ok === false && !store.state.offline.has("youtube:fffffffffff"));

// 03c: Acepta WebM válido (EBML 1A 45 DF A3)
const webmBytes = new Uint8Array(2048);
webmBytes.set([0x1a, 0x45, 0xdf, 0xa3], 0);
globalThis.fetch = async () =>
  new Response(webmBytes, {
    status: 200,
    headers: { "content-type": "audio/webm", "content-length": "2048" },
  });
const r03c = await offline.downloadTrackOffline(mk("ggggggggggg", "WebmReal"));
check("03c Acepta audio/webm válido", r03c.ok === true && store.state.offline.has("youtube:ggggggggggg"));

// 05: Reset aborta descarga en vuelo y no reaparece
globalThis.fetch = async (_u, opts) =>
  new Promise((resolve, reject) => {
    opts?.signal?.addEventListener("abort", () =>
      reject(Object.assign(new Error("aborted"), { name: "AbortError" }))
    );
    setTimeout(() => resolve(new Response(webmBytes, { status: 200, headers: { "content-type": "audio/webm" } })), 150);
  });
const p05 = offline.downloadTrackOffline(mk("hhhhhhhhhhh", "InFlight"));
await new Promise((r) => setTimeout(r, 20));
await offline.clearAllOffline();
const r05 = await p05;
check(
  "05 Reset aborta descarga en vuelo",
  r05.ok === false && r05.reason === "cancelled" && !store.state.offline.has("youtube:hhhhhhhhhhh")
);

// 13: Cancelación contada como cancelled, 0 failed
const p13 = offline.downloadTracksBatch([mk("iiiiiiiiiii", "BatchCancel")], { concurrency: 1, delayMs: 0 });
await new Promise((r) => setTimeout(r, 20));
await offline.clearAllOffline();
const r13 = await p13;
check(
  "13 Cancelación separada de fallos",
  r13.cancelled === 1 && r13.failed === 0 && r13.downloaded === 0
);

// 08: Búsquedas recientes limpias tras resetAllData
store.addRecentSearch("Demo");
store.resetAllData({ keepTaste: true });
store.addRecentSearch("Otro");
check("08 Búsquedas recientes limpias tras reset", JSON.stringify(store.state.recentSearches) === JSON.stringify(["Otro"]));

// 06: resetTasteOnly activa tasteResetPending
store.resetTasteOnly();
check("06 tasteResetPending activo tras resetTasteOnly", store.isTasteResetPending() === true);

// 15: Versiones alineadas en package.json, js/config.js, server/app.py y Android
const vPkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).version;
const vCfg = fs.readFileSync(path.join(ROOT, "js/config.js"), "utf8").match(/APP_VERSION = "([^"]+)"/)?.[1];
const vSrv = fs.readFileSync(path.join(ROOT, "server/app.py"), "utf8").match(/APP_VERSION = "([^"]+)"/)?.[1];
const vAnd = fs.readFileSync(path.join(ROOT, "android/app/build.gradle.kts"), "utf8").match(/versionName = "([^"]+)"/)?.[1];
check(
  "15 Versiones alineadas en todos los módulos",
  Boolean(vPkg) && vPkg === vCfg && vPkg === vSrv && vPkg === vAnd,
  JSON.stringify({ vPkg, vCfg, vSrv, vAnd })
);

const qr = await import(pathToFileURL(path.join(ROOT, "js/qr.js")).href);
const qrSvg = qr.renderQrSvg("sonora://room/K7M4P9");
check("16 Generador QR SVG produce matriz válida", qrSvg.startsWith("<svg ") && qrSvg.includes("<path d=\"M"));

const updater = await import(pathToFileURL(path.join(ROOT, "js/updater.js")).href);
const cleanedNotes = updater.formatReleaseNotes(
  "Corrige el problema al pulsar Play (ERR-014).\n\n**Full Changelog**: https://github.com/luiggiberaldi/sonora/compare/v1.0.5...v1.0.6"
);
check(
  "17 Notas de actualización ocultan URL del repositorio y códigos internos",
  cleanedNotes.length === 1 &&
    !cleanedNotes.join(" ").includes("github.com") &&
    !cleanedNotes.join(" ").includes("Full Changelog") &&
    !cleanedNotes.join(" ").includes("ERR-014"),
  JSON.stringify(cleanedNotes)
);

const noopEl = () => ({
  addEventListener: () => {},
  setAttribute: () => {},
  removeAttribute: () => {},
  play: async () => {},
  pause: () => {},
  load: () => {},
  paused: true,
  volume: 1,
  currentTime: 0,
  playbackRate: 1,
});
globalThis.window.addEventListener = () => {};
globalThis.document = {
  getElementById: () => noopEl(),
  createElement: () => noopEl(),
  querySelector: () => null,
  querySelectorAll: () => [],
  addEventListener: () => {},
  visibilityState: "visible",
};
const syncMod = await import(pathToFileURL(path.join(ROOT, "js/sync.js")).href);
check(
  "18 Validación de nombre obligatorio para Sala Sonora",
  syncMod.validateDeviceName("").valid === false &&
    syncMod.validateDeviceName("A").valid === false &&
    syncMod.validateDeviceName("  Luiggi  ").valid === true &&
    syncMod.validateDeviceName("  Luiggi  ").name === "Luiggi"
);
check(
  "19 Validación de mensajes y stickers de Sonora Chat",
  syncMod.validateChatText("").valid === false &&
    syncMod.validateChatText("a".repeat(161)).valid === false &&
    syncMod.validateChatText("Súbele 🔥").valid === true &&
    syncMod.validateStickerPayload("builtin:fire").valid === true &&
    syncMod.validateStickerPayload("data:image/webp;base64,UklGRh4AAABXRUJQVlA4").valid === true &&
    syncMod.validateStickerPayload("javascript:alert(1)").valid === false &&
    syncMod.validateStickerPayload("data:image/webp;base64," + "A".repeat(80000)).valid === false
);

// 20: Updater usa latest.json sin tocar api.github.com + cooldown >= 1 h
const updaterMod = await import(pathToFileURL(path.join(ROOT, "js/updater.js")).href);
const apiMod = await import(pathToFileURL(path.join(ROOT, "js/api.js")).href);
const fetchedUrls20 = [];
globalThis.fetch = async (url) => {
  fetchedUrls20.push(String(url));
  if (String(url).includes("latest.json")) {
    return new Response(
      JSON.stringify({
        version: "1.9.9",
        tag: "v1.9.9",
        notes: "Mejoras de rendimiento",
        releaseUrl: "https://github.com/luiggiberaldi/sonora/releases/tag/v1.9.9",
        assets: { apk: "https://github.com/luiggiberaldi/sonora/releases/download/v1.9.9/Sonora-v1.9.9.apk" },
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }
  throw new Error("No debía consultar api.github.com");
};
const rel20 = await updaterMod.fetchLatestReleaseInfo("android");
check(
  "20 Updater usa latest.json (CDN sin límite) y cooldown >= 1 h",
  updaterMod.CHECK_COOLDOWN_MS >= 3600000 &&
    rel20.status === "ok" &&
    rel20.source === "manifest" &&
    rel20.latest === "1.9.9" &&
    rel20.downloadUrl.endsWith(".apk") &&
    !fetchedUrls20.some((u) => u.includes("api.github.com"))
);

// 21: Updater cae a GitHub API si latest.json devuelve 404
globalThis.fetch = async (url) => {
  if (String(url).includes("latest.json")) {
    return new Response("Not Found", { status: 404 });
  }
  return new Response(
    JSON.stringify({
      tag_name: "v1.0.12",
      html_url: "https://github.com/luiggiberaldi/sonora/releases/tag/v1.0.12",
      body: "Release clásico",
      assets: [{ name: "Sonora-v1.0.12.apk", browser_download_url: "https://example.com/Sonora-v1.0.12.apk" }],
    }),
    { status: 200, headers: { "content-type": "application/json" } }
  );
};
const rel21 = await updaterMod.fetchLatestReleaseInfo("android");
check(
  "21 Updater hace respaldo a GitHub API si latest.json no existe",
  rel21.status === "ok" && rel21.source === "github_api" && rel21.latest === "1.0.12"
);
const noWinUrl = updaterMod.pickManifestDownloadUrl(
  {
    version: "1.1.4",
    tag: "v1.1.4",
    assets: { apk: "https://github.com/luiggiberaldi/sonora/releases/download/v1.1.4/Sonora-v1.1.4.apk" },
  },
  "windows"
);
const withWinUrl = updaterMod.pickManifestDownloadUrl(
  {
    version: "1.1.4",
    tag: "v1.1.4",
    assets: {
      apk: "https://github.com/luiggiberaldi/sonora/releases/download/v1.1.4/Sonora-v1.1.4.apk",
      windowsExe: "https://github.com/luiggiberaldi/sonora/releases/download/v1.1.4/Sonora-Setup-1.1.4.exe",
    },
  },
  "windows"
);
check(
  "21b Updater no inventa URL .exe si falta en latest.json",
  noWinUrl === null && withWinUrl?.endsWith("Sonora-Setup-1.1.4.exe") === true,
  JSON.stringify({ noWinUrl, withWinUrl })
);

// 22: Letras con respaldo lyrics.ovh cuando LRCLIB falla + caché persistente sin red
let lyricsNetCalls = 0;
globalThis.fetch = async (url) => {
  lyricsNetCalls += 1;
  if (String(url).includes("lrclib.net")) {
    return new Response("Service Unavailable", { status: 503 });
  }
  if (String(url).includes("api.lyrics.ovh")) {
    return new Response(JSON.stringify({ lyrics: "Hola mundo desde respaldo\nSegunda línea" }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }
  return new Response("", { status: 404 });
};
const lyrTrack = mk("lyrics00001", "Mi Canción");
const lyr1 = await apiMod.fetchLyrics(lyrTrack);
const callsAfterFirst = lyricsNetCalls;
globalThis.fetch = async () => {
  lyricsNetCalls += 1;
  throw new Error("Sin red");
};
const lyr2 = await apiMod.fetchLyrics(lyrTrack);
check(
  "22 Letras usan respaldo lyrics.ovh y caché persistente sin internet",
  lyr1?.provider === "lyrics.ovh" &&
    lyr1.plain.includes("Hola mundo") &&
    lyr2?.plain === lyr1.plain &&
    lyricsNetCalls === callsAfterFirst
);

// 23: Backoff 429 pausa prefetch y discover usa caché local ante fallos
apiMod.clearYouTubeRateLimit();
let prefetchCalls = 0;
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/api/discover")) {
    return new Response(
      JSON.stringify({
        results: [{ source: "youtube", id: "disc0000001", title: "Hit Local", artist: "Artista", duration: 200 }],
      }),
      { status: 200, headers: { "content-type": "application/json" } }
    );
  }
  prefetchCalls += 1;
  return new Response(JSON.stringify({ ok: false }), { status: 200 });
};
const disc1 = await apiMod.fetchYouTubeDiscover({ genre: "Pop", time: "week", region: "latam_intl", limit: 10 });
globalThis.fetch = async () => {
  prefetchCalls += 1;
  return new Response("Too Many Requests", { status: 429, headers: { "retry-after": "60" } });
};
const disc2 = await apiMod.fetchYouTubeDiscover({ genre: "Pop", time: "week", region: "latam_intl", limit: 10 });
apiMod.noteYouTubeRateLimit(60);
const beforePausedPrefetch = prefetchCalls;
const prefRes = await apiMod.prefetchLocalTrack("youtube", "rate0000001");
apiMod.clearYouTubeRateLimit();
check(
  "23 Caché cliente de discover y pausa de prefetch ante límite 429",
  disc1.length === 1 && disc2.length === 1 && prefRes === null && prefetchCalls === beforePausedPrefetch
);

// 24: Transferencia por QR multi-dispositivo (parseo de URL LAN + combinar/reemplazar algoritmo)
const pLan = apiMod.parseBackupImportInput("http://192.168.1.7:8787/?import=1PvSOepa");
const pApi = apiMod.parseBackupImportInput("http://192.168.1.9:8787/api/backup/AbCd1234");
const pBad = apiMod.parseBackupImportInput("javascript:alert(1)");
store.state.taste.artists = { viejo: { name: "Artista Viejo", plays: 9, skips: 0, lastAt: 100 } };
const incomingBackup = {
  taste: {
    artists: { nuevo: { name: "Artista Nuevo", plays: 5, skips: 0, lastAt: 200 } },
    tracks: {},
    genres: { rock: { plays: 5, lastAt: 200 } },
    tags: {},
    timeSlots: { morning: {}, afternoon: {}, night: {} },
    dismissed: {},
  },
};
const mergeRes = store.importBackupPayload(incomingBackup, { replaceTaste: false });
const mergedHasBoth = Boolean(store.state.taste.artists.viejo && store.state.taste.artists.nuevo);
const replaceRes = store.importBackupPayload(incomingBackup, { replaceTaste: true });
const replacedOnlyNew = !store.state.taste.artists.viejo && Boolean(store.state.taste.artists.nuevo);
check(
  "24 Transferencia QR multi-dispositivo y modo combinar/reemplazar algoritmo",
  pLan?.origin === "http://192.168.1.7:8787" &&
    pLan?.token === "1PvSOepa" &&
    pApi?.token === "AbCd1234" &&
    pBad === null &&
    mergeRes.ok &&
    mergedHasBoth &&
    replaceRes.ok &&
    replacedOnlyNew
);

// 25: Algoritmo v2 (limpieza de sellos/feat, sesión viva, coPlays, fatiga impresiones e intención de búsqueda)
const recMod = await import(pathToFileURL(path.join(ROOT, "js/recommender.js")).href);
store.resetTasteOnly();
const labelTrack = {
  ...mk("algv2000001", "Nickelback - How You Remind Me (feat. Coldplay) [Official Video]"),
  artist: "Roadrunner Records",
};
const parsedArt = store.extractArtistsFromTrack(labelTrack);
const tA = { ...mk("algv2000002", "Creep"), artist: "Radiohead" };
const tB = { ...mk("algv2000003", "Birds of a Feather"), artist: "Billie Eilish" };
const tSkip = { ...mk("algv2000004", "Tema Saltado"), artist: "Artista Molesto" };
const tFatigued = { ...mk("algv2000005", "Tema Ignorado"), artist: "Artista Neutro" };

store.recordTasteSignal(tA, { type: "complete", completion: 0.98, replays: 1 });
store.recordCoPlay(tA, tB, 2.5);
store.recordSearchIntent("Billie Eilish", tB);
store.recordTasteSignal(tSkip, { type: "fast_skip", completion: 0.03 });
store.recordTasteSignal(tSkip, { type: "fast_skip", completion: 0.04 });
// Simular 4 impresiones ignoradas para tFatigued
store.state.taste.impressions[tFatigued.uid] = { count: 4, lastAt: Date.now(), clicked: false };

const sB = recMod.scoreCandidate(tB, { mode: "radio" });
const sSkip = recMod.scoreCandidate(tSkip, { mode: "radio" });
const sFatigued = recMod.scoreCandidate(tFatigued, { mode: "foryou" });
const sFresh = recMod.scoreCandidate({ ...mk("algv2000006", "Tema Nuevo"), artist: "Artista Neutro" }, { mode: "foryou" });

check(
  "25 Algoritmo v2: sellos/feat, co-escucha, sesión viva, enfriamiento y fatiga de impresiones",
  parsedArt.primaryKey === "nickelback" &&
    parsedArt.secondary.some((s) => s.key === "coldplay") &&
    Boolean(store.state.session.cooledArtists["artista molesto"]) &&
    sB > sSkip + 15 &&
    sFresh > sFatigued + 3,
  JSON.stringify({ parsedArt, sB, sSkip, sFatigued, sFresh })
);

// 26: Principal Algoritmo v2 (Volver a escuchar diversificado máx 2/artista + Mixes por co-escucha)
store.clearHistory();
for (let i = 1; i <= 6; i += 1) {
  store.addHistory({ ...mk(`sameart000${i}`, `Track ${i}`), artist: "Sunset Rollercoaster" });
}
store.addHistory({ ...mk("otherart001", "Creep"), artist: "Radiohead" });
store.addHistory({ ...mk("otherart002", "Doma"), artist: "Jósean Log" });
const diverseRot = recMod.buildDiverseListenAgain({ limit: 8, maxPerArtist: 2 });
const firstTwoCount = diverseRot.slice(0, 4).filter((t) => t.artist === "Sunset Rollercoaster").length;
store.recordTasteSignal({ ...mk("cl000000001", "Creep"), artist: "Radiohead" }, { type: "complete", completion: 1 });
store.recordTasteSignal({ ...mk("cl000000002", "No Surprises"), artist: "Radiohead" }, { type: "complete", completion: 1 });
store.recordTasteSignal({ ...mk("cl000000003", "Birds"), artist: "Billie Eilish" }, { type: "complete", completion: 1 });
store.recordCoPlay(
  { ...mk("cl000000001", "Creep"), artist: "Radiohead" },
  { ...mk("cl000000003", "Birds"), artist: "Billie Eilish" },
  3
);
const clusters = recMod.buildPersonalizedClusters({ maxClusters: 4 });
check(
  "26 Principal Algoritmo v2: rotación diversificada (máx 2/artista) y Mixes por co-escucha",
  firstTwoCount <= 2 && clusters.length >= 1 && clusters[0].tracks.length >= 2,
  JSON.stringify({ firstTwoCount, clustersCount: clusters.length })
);

// 27: Letras rechazan coincidencias incorrectas de artista/título y degradan desfase >18s a texto plano
const wrongMatch = apiMod.pickBestLyricsCandidate(
  [
    {
      id: 1,
      trackName: "Otra Canción Totalmente Distinta",
      artistName: "Otro Artista",
      duration: 210,
      syncedLyrics: "[00:10.00] Letra equivocada",
    },
  ],
  { cleanTitle: "Me Porto Bonito", primaryArtist: "Bad Bunny", duration: 210, strictArtist: true }
);
const exactStudioMatch = apiMod.pickBestLyricsCandidate(
  [
    {
      id: 2,
      trackName: "Me Porto Bonito (Remix Live)",
      artistName: "Bad Bunny",
      duration: 210,
      syncedLyrics: "[00:10.00] Versión en vivo",
    },
    {
      id: 3,
      trackName: "Me Porto Bonito",
      artistName: "Bad Bunny, Chencho Corleone",
      duration: 179,
      syncedLyrics: "[00:08.00] Estudio real",
    },
  ],
  { cleanTitle: "Me Porto Bonito", primaryArtist: "Bad Bunny", rawTitle: "Me Porto Bonito", duration: 178 }
);
const bigIntroDesync = apiMod.pickBestLyricsCandidate(
  [
    {
      id: 4,
      trackName: "Thriller",
      artistName: "Michael Jackson",
      duration: 357,
      syncedLyrics: "[00:15.00] It's close to midnight",
    },
  ],
  { cleanTitle: "Thriller", primaryArtist: "Michael Jackson", rawTitle: "Thriller", duration: 820 }
);
check(
  "27 Letras: filtra canciones incorrectas, prioriza estudio y degrada desfase >18s a texto plano",
  wrongMatch === null &&
    exactStudioMatch?.syncedLines?.[0]?.text === "Estudio real" &&
    bigIntroDesync?.syncedLines?.length === 0 &&
    bigIntroDesync?.plain?.includes("close to midnight"),
  JSON.stringify({ wrongMatch, exactStudioMatch, bigIntroDesync })
);

console.log(`\nResultado: ${passed}/${passed + failed} pruebas en verde.`);
if (failed > 0) process.exit(1);
