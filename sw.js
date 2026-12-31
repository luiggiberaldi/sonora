/* Sonora — service worker: cachea el shell de la app para uso offline.
   Las APIs (LRCLIB), el backend local (/api/), el audio y las
   fuentes externas van directos a la red: nunca se cachean. */
const VERSION = "sonora-v1.1.12-r1";
const OFFLINE_AUDIO_CACHE = "sonora-offline-audio-v1";
const OFFLINE_ART_CACHE = "sonora-offline-art-v1";
const OFFLINE_VIDEO_CACHE = "sonora-offline-video-v1";
const APP_SHELL = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/base.css",
  "./css/layout.css",
  "./css/components.css",
  "./css/player.css",
  "./css/video.css",
  "./js/app.js",
  "./js/config.js",
  "./js/bus.js",
  "./js/utils.js",
  "./js/icons.js",
  "./js/store.js",
  "./js/video-store.js",
  "./js/video-offline.js",
  "./js/video-player.js",
  "./js/video-views.js",
  "./js/api.js",
  "./js/recommender.js",
  "./js/offline.js",
  "./js/qr.js",
  "./js/transfer.js",
  "./js/sync.js",
  "./js/chat.js",
  "./js/updater.js",
  "./js/station.js",
  "./js/ui.js",
  "./js/audio.js",
  "./js/views.js",
  "./js/overlays.js",
  "./icons/icon.svg",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-192.png",
  "./icons/icon-maskable-512.png"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(VERSION)
      .then((cache) => cache.addAll(APP_SHELL))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key !== VERSION && key !== OFFLINE_AUDIO_CACHE && key !== OFFLINE_ART_CACHE && key !== OFFLINE_VIDEO_CACHE)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Portadas guardadas para modo sin conexión: servidas directo desde caché local.
  if (url.pathname.includes("/offline-art/")) {
    event.respondWith(
      caches
        .open(OFFLINE_ART_CACHE)
        .then((cache) => cache.match(request))
        .then((hit) => hit || new Response("", { status: 404 }))
    );
    return;
  }

  // Backend local (búsqueda, salud y streaming de audio): siempre a la red.
  if (url.pathname.startsWith("/api/")) return;
  if (request.headers.has("range")) return;

  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put("./index.html", copy));
          return response;
        })
        .catch(() => caches.match("./index.html"))
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((response) => {
        if (response && response.ok && response.type === "basic") {
          const copy = response.clone();
          caches.open(VERSION).then((cache) => cache.put(request, copy));
        }
        return response;
      })
      .catch(() => caches.match(request))
  );
});

self.addEventListener("message", (event) => {
  if (event.data === "SKIP_WAITING") self.skipWaiting();
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clients) => {
      for (const client of clients) {
        if ("focus" in client) {
          client.focus();
          client.postMessage({ type: "OPEN_SONORA_CHAT" });
          return;
        }
      }
      if (self.clients.openWindow) {
        return self.clients.openWindow("./");
      }
      return undefined;
    })
  );
});
