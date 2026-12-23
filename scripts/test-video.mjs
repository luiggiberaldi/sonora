// Sonora — arnés automático y guardarraíles de la Zona Video.
// Verifica sin navegador externo: aislamiento de datos, Algoritmo Video v2,
// ciclo completo de play/pause/seek/calidad/volumen en video-player.js,
// reglas visuales (sin <select> cuadrados ni doble ×) y paridad exacta con Android.

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Entorno DOM/localStorage mínimo aislado en memoria (nunca toca datos reales)
const memStorage = new Map();
globalThis.localStorage = {
  getItem: (k) => (memStorage.has(k) ? memStorage.get(k) : null),
  setItem: (k, v) => memStorage.set(String(k), String(v)),
  removeItem: (k) => memStorage.delete(k),
  clear: () => memStorage.clear(),
  key: (i) => [...memStorage.keys()][i] ?? null,
  get length() { return memStorage.size; },
};

function makeFakeMediaEl(tag = "video") {
  const listeners = new Map();
  return {
    tagName: tag.toUpperCase(),
    src: "",
    paused: true,
    ended: false,
    muted: false,
    volume: 1,
    currentTime: 0,
    duration: 300,
    playbackRate: 1,
    readyState: 0,
    preservesPitch: true,
    playCalls: 0,
    pauseCalls: 0,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatch(type, detail = {}) {
      for (const fn of [...(listeners.get(type) || [])]) fn(detail);
    },
    removeAttribute(attr) {
      if (attr === "src") this.src = "";
    },
    load() {
      this.readyState = 2;
    },
    play() {
      this.playCalls += 1;
      this.paused = false;
      this.dispatch("play");
      this.dispatch("playing");
      return Promise.resolve();
    },
    pause() {
      this.pauseCalls += 1;
      this.paused = true;
      this.dispatch("pause");
    },
  };
}

globalThis.window = {
  location: { protocol: "http:", hostname: "127.0.0.1", port: "8787", origin: "http://127.0.0.1:8787", hash: "" },
  addEventListener() {},
  dispatchEvent() {},
};
globalThis.document = {
  body: { dataset: {} },
  documentElement: { dataset: {} },
  pictureInPictureEnabled: false,
  pictureInPictureElement: null,
  fullscreenElement: null,
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => [],
  createElement: (t) => makeFakeMediaEl(t),
  addEventListener() {},
};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes("/api/video/info")) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        ok: true,
        id: "dQw4w9WgXcQ",
        title: "Video de prueba",
        channel: "Canal Test",
        channelId: "UC123456789012",
        duration: 300,
        views: 15000,
        description: "Desc 01:20 https://example.com",
        qualities: [
          { quality: "1080p", height: 1080, ext: "mp4", mime: "video/mp4", videoOnly: true },
          { quality: "720p", height: 720, ext: "mp4", mime: "video/mp4", videoOnly: true },
          { quality: "360p", height: 360, ext: "mp4", mime: "video/mp4", videoOnly: false },
        ],
      }),
    };
  }
  return { ok: true, status: 200, json: async () => ({ ok: true, items: [] }) };
};

let passed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log(`PASS | ${name}`);
  } catch (err) {
    console.error(`FAIL | ${name}:`, err?.stack || err?.message || err);
    process.exitCode = 1;
  }
}

const storeMod = await import("../js/video-store.js");
const playerMod = await import("../js/video-player.js");

await test("V01 Aislamiento total: Zona Video nunca escribe en sonora:v1: (Música)", () => {
  storeMod.recordVideoProgress({ id: "abc123456", title: "Test", channel: "Ch1", duration: 200 }, 45);
  storeMod.toggleWatchLater({ id: "abc123456", title: "Test", channel: "Ch1", duration: 200 });
  storeMod.toggleFollowChannel({ channel: "Ch1", channelId: "UC111111111111" });
  storeMod.recordVideoTasteSignal({ channel: "Ch1", title: "Podcast Ciencia" }, "complete");
  const musicKeys = [...memStorage.keys()].filter((k) => k.startsWith("sonora:v1:"));
  assert.equal(musicKeys.length, 0, `Se contaminó música: ${musicKeys.join(", ")}`);
});

await test("V02 Algoritmo Video v2 limita máx 2/canal y oculta videos terminados", () => {
  storeMod.recordVideoProgress({ id: "done_vid_1", title: "Terminado", channel: "ChA", duration: 100 }, 100);
  const subs = [
    { id: "done_vid_1", title: "Terminado", channel: "ChA" },
    { id: "v_a1_12345", title: "A1", channel: "ChA" },
    { id: "v_a2_12345", title: "A2", channel: "ChA" },
    { id: "v_a3_12345", title: "A3", channel: "ChA" },
  ];
  const ranked = storeMod.rankAndFilterHomeFeed({ subsItems: subs, limit: 10 });
  assert.equal(ranked.some((v) => v.id === "done_vid_1"), false);
  assert.equal(ranked.filter((v) => v.channel === "ChA").length, 2);
});

await test("V03 Campanita individual por canal y notificaciones sin duplicados", () => {
  assert.equal(storeMod.isChannelNotifyEnabled("Ch1"), true);
  assert.equal(storeMod.toggleChannelNotify("Ch1"), false);
  assert.equal(storeMod.isChannelNotifyEnabled("Ch1"), false);
  const added1 = storeMod.addVideoNotifications([{ id: "notif_vid1", title: "Nuevo", channel: "Ch1" }]);
  const added2 = storeMod.addVideoNotifications([{ id: "notif_vid1", title: "Nuevo", channel: "Ch1" }]);
  assert.equal(added1.length, 1);
  assert.equal(added2.length, 0);
  assert.equal(storeMod.getUnreadVideoNotifCount(), 1);
  storeMod.markAllVideoNotificationsRead();
  assert.equal(storeMod.getUnreadVideoNotifCount(), 0);
});

await test("V04 Reproductor Sonora Pro: playVideo, toggleVideoPlay (Play/Pausa), seek, calidad y velocidad sin errores", async () => {
  const fakeVideo = makeFakeMediaEl("video");
  const fakeAudio = makeFakeMediaEl("audio");
  playerMod.initVideoPlayer(fakeVideo, fakeAudio);

  await playerMod.playVideo({ id: "dQw4w9WgXcQ", title: "Video de prueba", channel: "Canal Test", duration: 300 });
  fakeVideo.dispatch("loadedmetadata");
  assert.ok(fakeVideo.playCalls >= 1, "videoEl.play() debe ejecutarse al cargar");
  assert.equal(fakeVideo.paused, false, "El video debe quedar reproduciéndose");

  playerMod.toggleVideoPlay();
  assert.equal(fakeVideo.paused, true, "toggleVideoPlay debe pausar");

  playerMod.toggleVideoPlay();
  assert.equal(fakeVideo.paused, false, "toggleVideoPlay debe reanudar sin lanzar ReferenceError");

  playerMod.seekVideoTo(120);
  assert.equal(fakeVideo.currentTime, 120);
  playerMod.seekVideoBy(10);
  assert.equal(fakeVideo.currentTime, 130);

  playerMod.setVideoSpeed(1.5);
  assert.equal(fakeVideo.playbackRate, 1.5);

  playerMod.setVideoVolume(0.5);
  assert.equal(playerMod.getVideoVolume(), 0.5);
  playerMod.toggleVideoMute();
  assert.equal(playerMod.isVideoMuted(), true);

  playerMod.setVideoQuality("360p");
  assert.ok(fakeVideo.src.includes("quality=360p"));

  playerMod.closeVideoPlayer();
  assert.equal(storeMod.videoState.currentVideo, null);
});

await test("V05 Guardarraíles UI: cero <select> cuadrados en Zona Video y doble × oculta", () => {
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
  const videoBlock = html.slice(html.indexOf('id="videoZoneRoot"'), html.indexOf("<!-- Mini-reproductor flotante de video -->"));
  assert.equal(/<select\b/i.test(videoBlock), false, "No debe haber <select> nativos cuadrados en Zona Video");
  const css = fs.readFileSync(path.join(ROOT, "css", "video.css"), "utf8");
  assert.ok(css.includes("::-webkit-search-cancel-button"), "video.css debe ocultar la doble × nativa");
});

await test("V06 Paridad exacta Web ↔ Android (assets/www sincronizado)", () => {
  const files = [
    "index.html",
    "sw.js",
    "css/video.css",
    "js/video-store.js",
    "js/video-offline.js",
    "js/video-player.js",
    "js/video-views.js",
  ];
  for (const rel of files) {
    const a = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const b = fs.readFileSync(path.join(ROOT, "android", "app", "src", "main", "assets", "www", rel), "utf8");
    assert.equal(a, b, `Desincronizado en Android: ${rel}`);
  }
});

if (!process.exitCode) {
  console.log(`\nResultado Video Harness: ${passed}/${passed} guardarraíles en verde.`);
}
