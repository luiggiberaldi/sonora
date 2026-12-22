// Sonora Chat — alertas suaves (Web Audio API + vibración + notificaciones del sistema),
// emojis rápidos, stickers integrados y colección local de stickers importados (WhatsApp .webp / PNG / Ctrl+V).

const MUTE_KEY = "sonora:v1:chat_muted";
const DB_NAME = "sonora-chat-stickers";
const STORE_NAME = "stickers";
export const MAX_CUSTOM_STICKERS = 200;
const STICKER_DIM = 220;
const MAX_DATAURL_CHARS = 70000;

export const QUICK_CHIPS = [
  "Súbele 🔊",
  "Buen tema 🔥",
  "Cambia esta ⏭️",
  "¿Me escuchas? 🎧",
];

export const QUICK_REACTIONS = ["🔥", "❤️", "😂", "👏", "🤯"];

export const CHAT_USER_COLORS = [
  "#ff8a65", // Coral cálido
  "#4fd1c5", // Turquesa menta
  "#a78bfa", // Lavanda
  "#fbbf24", // Ámbar dorado
  "#f472b6", // Rosa suave
  "#60a5fa", // Azul cielo
  "#4ade80", // Verde esmeralda
  "#fb7185", // Frambuesa
];

export function getChatUserColor(senderId, syncStatus = null) {
  const id = String(senderId || "").trim();
  if (!id) return CHAT_USER_COLORS[0];

  // Orden determinista de los participantes activos (anfitrión primero, invitados por ID)
  // para garantizar colores 100% distintos entre los hasta 4 equipos e idénticos en todos los dispositivos.
  if (syncStatus && typeof syncStatus === "object") {
    const participants = [];
    if (syncStatus.myPeerId) {
      participants.push({ id: String(syncStatus.myPeerId), isHost: syncStatus.role === "host" });
    }
    if (Array.isArray(syncStatus.peers)) {
      for (const p of syncStatus.peers) {
        if (p?.id && !participants.some((x) => x.id === p.id)) {
          participants.push({ id: String(p.id), isHost: p.role === "host" });
        }
      }
    }
    participants.sort((a, b) => {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
      return a.id.localeCompare(b.id);
    });
    const idx = participants.findIndex((p) => p.id === id);
    if (idx >= 0) {
      return CHAT_USER_COLORS[idx % CHAT_USER_COLORS.length];
    }
  }

  // Respaldo determinista por hash si el usuario ya salió de la sala
  let hash = 0;
  for (let i = 0; i < id.length; i += 1) {
    hash = (hash * 31 + id.charCodeAt(i)) >>> 0;
  }
  return CHAT_USER_COLORS[hash % CHAT_USER_COLORS.length];
}

export const QUICK_EMOJIS = [
  "🔥", "🎵", "🎶", "🎧", "💃", "🕺", "❤️", "😂",
  "😍", "🙌", "👏", "💯", "🔊", "⚡", "🎉", "😎",
  "🥳", "👌", "🙏", "👀", "😢", "🤯", "💖", "🚀",
];

export const BUILTIN_STICKERS = [
  { id: "builtin:fire", label: "TEMAZO", emoji: "🔥", bg: "#ff4d2e", accent: "#ffd166" },
  { id: "builtin:vibe", label: "BUEN VIBE", emoji: "🎧", bg: "#5b4bff", accent: "#c7f9ff" },
  { id: "builtin:loud", label: "SÚBELE", emoji: "🔊", bg: "#00b894", accent: "#d8ff3e" },
  { id: "builtin:dance", label: "A BAILAR", emoji: "💃", bg: "#e84393", accent: "#ffeaa7" },
  { id: "builtin:love", label: "ME ENCANTA", emoji: "❤️", bg: "#ff3864", accent: "#ffd6e0" },
  { id: "builtin:dj", label: "MODO DJ", emoji: "🎛️", bg: "#1e272e", accent: "#d8ff3e" },
  { id: "builtin:next", label: "SIGUIENTE", emoji: "⏭️", bg: "#0984e3", accent: "#74b9ff" },
  { id: "builtin:party", label: "FIESTA", emoji: "🥳", bg: "#f39c12", accent: "#fff3b0" },
];

const TWEMOJI_SVG_BASE = "https://cdn.jsdelivr.net/gh/jdecked/twemoji@latest/assets/svg";

export function emojiToCodepointHex(emoji) {
  const str = String(emoji || "");
  if (!str) return "";
  const pts = [];
  const hasZwj = str.includes("\u200d");
  for (const ch of str) {
    const cp = ch.codePointAt(0);
    if (!hasZwj && cp === 0xfe0f) continue;
    pts.push(cp.toString(16));
  }
  return pts.join("-");
}

export function renderEmojiHtml(emoji, { size = 24, className = "sc-emoji-img" } = {}) {
  const clean = String(emoji || "").trim();
  const hex = emojiToCodepointHex(clean);
  if (!hex) return clean;
  const px = Math.max(14, Math.round(Number(size) || 24));
  return `<img class="${className}" src="${TWEMOJI_SVG_BASE}/${hex}.svg" alt="${clean}" width="${px}" height="${px}" draggable="false" loading="lazy" decoding="async" onerror="this.replaceWith(document.createTextNode(this.alt))">`;
}

export function isEmojiOnlyMessage(text) {
  const clean = String(text || "").trim();
  if (!clean || clean.length > 16) return false;
  // Acepta 1 a 3 emojis (sin letras ni números) para mostrarlos grandes en HD estilo WhatsApp
  const stripped = clean.replace(/[\p{Extended_Pictographic}\u200d\ufe0f\s]/gu, "");
  return stripped.length === 0 && /\p{Extended_Pictographic}/u.test(clean);
}

export function renderEmojiOnlyHtml(text, { size = 40 } = {}) {
  const clean = String(text || "").trim();
  const parts = clean.split(/\s+/).filter(Boolean);
  const segs = [];
  for (const part of parts) {
    if (typeof Intl !== "undefined" && Intl.Segmenter) {
      const seg = new Intl.Segmenter("es", { granularity: "grapheme" });
      for (const s of seg.segment(part)) {
        if (s.segment.trim()) segs.push(s.segment);
      }
    } else {
      segs.push(part);
    }
  }
  return segs.slice(0, 3).map((em) => renderEmojiHtml(em, { size, className: "sc-emoji-big" })).join("");
}

export function getBuiltinSticker(id) {
  return BUILTIN_STICKERS.find((s) => s.id === id) || null;
}

export function renderBuiltinStickerHtml(id) {
  const s = getBuiltinSticker(id);
  if (!s) return "";
  return `<span class="sc-builtin-sticker" style="--st-bg:${s.bg};--st-accent:${s.accent}" aria-label="${s.label}">
    <span class="sc-builtin-emoji" aria-hidden="true">${renderEmojiHtml(s.emoji, { size: 40, className: "sc-builtin-emoji-img" })}</span>
    <span class="sc-builtin-label">${s.label}</span>
  </span>`;
}

/* ----------------------------- Silencio y sonido ---------------------------- */

let audioCtx = null;

export function isChatMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
}

export function setChatMuted(flag) {
  try {
    if (flag) localStorage.setItem(MUTE_KEY, "1");
    else localStorage.removeItem(MUTE_KEY);
  } catch {
    /* noop */
  }
}

export function playChatAlertSound() {
  if (isChatMuted()) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    const now = audioCtx.currentTime;
    const playTone = (freq, startOffset, duration) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = "sine";
      osc.frequency.setValueAtTime(freq, now + startOffset);
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(0.065, now + startOffset + 0.018);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };
    // Doble tono suave (Do6 -> Sol6) que se distingue sobre la música sin molestar
    playTone(1046.5, 0, 0.13);
    playTone(1567.98, 0.09, 0.16);
  } catch {
    /* noop */
  }
}

export function vibrateChatAlert() {
  if (isChatMuted()) return;
  try {
    if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
      navigator.vibrate([90, 50, 90]);
    }
  } catch {
    /* noop */
  }
}

/* ------------------------ Notificaciones del sistema ------------------------ */

function hasNativeAndroidNotifications() {
  return Boolean(typeof window !== "undefined" && typeof window.SonoraAndroid?.notifyChatMessage === "function");
}

export function isSystemNotificationSupported() {
  return hasNativeAndroidNotifications() || (typeof window !== "undefined" && "Notification" in window);
}

export function getNotificationPermission() {
  if (hasNativeAndroidNotifications()) {
    try {
      return window.SonoraAndroid.isNativeNotificationGranted?.() ? "granted" : "default";
    } catch {
      return "default";
    }
  }
  if (!isSystemNotificationSupported()) return "unsupported";
  return Notification.permission; // "default" | "granted" | "denied"
}

export async function requestChatNotificationPermission() {
  if (hasNativeAndroidNotifications()) {
    try {
      if (window.SonoraAndroid.isNativeNotificationGranted?.()) return "granted";
      window.SonoraAndroid.requestNativeNotificationPermission?.();
      return window.SonoraAndroid.isNativeNotificationGranted?.() ? "granted" : "default";
    } catch {
      return "default";
    }
  }
  if (!isSystemNotificationSupported()) return "unsupported";
  if (Notification.permission === "granted") return "granted";
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission || "denied";
  }
}

export function clearSystemChatNotifications() {
  try {
    window.SonoraAndroid?.clearChatNotifications?.();
  } catch {
    /* noop */
  }
}

export async function showSystemChatNotification(message, { onFocus } = {}) {
  if (isChatMuted()) return;
  const sender = String(message?.senderName || "Sonora Chat");
  const body =
    message?.kind === "sticker"
      ? "Te envió un sticker"
      : String(message?.text || "Nuevo mensaje");

  if (hasNativeAndroidNotifications()) {
    try {
      if (window.SonoraAndroid.isNativeNotificationGranted?.()) {
        window.SonoraAndroid.notifyChatMessage(sender, body, String(message?.kind || "text"));
      }
    } catch {
      /* noop */
    }
    return;
  }

  if (!isSystemNotificationSupported() || Notification.permission !== "granted") return;

  const options = {
    body,
    icon: "./icons/icon-192.png",
    badge: "./icons/icon-192.png",
    tag: "sonora-chat-msg",
    renotify: true,
    silent: false,
    data: { openChat: true },
  };

  try {
    if ("serviceWorker" in navigator) {
      const reg = await navigator.serviceWorker.getRegistration();
      if (reg && typeof reg.showNotification === "function") {
        await reg.showNotification(`Sonora Chat · ${sender}`, options);
        return;
      }
    }
  } catch {
    /* fallback a Notification directa */
  }

  try {
    const notif = new Notification(`Sonora Chat · ${sender}`, options);
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        /* noop */
      }
      notif.close();
      if (typeof onFocus === "function") onFocus();
    };
  } catch {
    /* noop */
  }
}

/* --------------------- Mis stickers locales (IndexedDB) --------------------- */

function openStickerDb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("Tu navegador no soporta almacenamiento local de stickers."));
      return;
    }
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error("No se pudo abrir la base de stickers."));
  });
}

export async function listCustomStickers() {
  try {
    const db = await openStickerDb();
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => {
        const items = Array.isArray(req.result) ? req.result : [];
        items.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
        resolve(items);
      };
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteCustomSticker(id) {
  if (!id) return false;
  try {
    const db = await openStickerDb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      tx.objectStore(STORE_NAME).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    return false;
  }
}

function loadImageFromFile(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("Archivo de imagen no válido."));
    };
    img.src = url;
  });
}

function isSupportedStickerFile(file) {
  if (!file) return false;
  const type = String(file.type || "").toLowerCase();
  if (/^image\/(webp|png|jpeg|jpg|gif)$/i.test(type)) return true;
  // En Android (MIUI/Xiaomi y varios gestores), los .webp de WhatsApp suelen llegar con type="" o octet-stream.
  const name = String(file.name || "").toLowerCase();
  return /\.(webp|png|jpe?g|gif)$/i.test(name);
}

export async function compressStickerFile(file) {
  if (!isSupportedStickerFile(file)) {
    throw new Error("Solo se admiten imágenes WebP, PNG, JPG o GIF.");
  }
  const img = await loadImageFromFile(file);
  const w = img.naturalWidth || img.width || STICKER_DIM;
  const h = img.naturalHeight || img.height || STICKER_DIM;
  const scale = Math.min(1, STICKER_DIM / Math.max(w, h));
  const outW = Math.max(32, Math.round(w * scale));
  const outH = Math.max(32, Math.round(h * scale));

  const canvas = document.createElement("canvas");
  canvas.width = outW;
  canvas.height = outH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("No se pudo procesar la imagen.");
  ctx.clearRect(0, 0, outW, outH);
  ctx.drawImage(img, 0, 0, outW, outH);

  let dataUrl = "";
  for (const q of [0.8, 0.65, 0.5, 0.35]) {
    const attempt = canvas.toDataURL("image/webp", q);
    if (attempt.startsWith("data:image/webp") && attempt.length <= MAX_DATAURL_CHARS) {
      dataUrl = attempt;
      break;
    }
  }
  if (!dataUrl) {
    // Fallback PNG más pequeño si el navegador no codifica WebP
    const small = document.createElement("canvas");
    small.width = Math.min(144, outW);
    small.height = Math.min(144, outH);
    const sctx = small.getContext("2d");
    sctx?.drawImage(img, 0, 0, small.width, small.height);
    const pngUrl = small.toDataURL("image/png");
    if (pngUrl.length <= MAX_DATAURL_CHARS) dataUrl = pngUrl;
  }
  if (!dataUrl) {
    throw new Error("El sticker supera el tamaño máximo permitido.");
  }
  return dataUrl;
}

export async function importStickerFiles(fileList) {
  const files = Array.from(fileList || []).filter(isSupportedStickerFile);
  if (!files.length) return { imported: [], errors: 0, totalSelected: (fileList || []).length };

  const existing = await listCustomStickers();
  const availableSlots = Math.max(0, MAX_CUSTOM_STICKERS - existing.length);
  const toProcess = files.slice(0, availableSlots);
  const imported = [];
  let errors = 0;

  if (!toProcess.length) {
    return { imported: [], errors: 0, limitReached: true, totalSelected: files.length };
  }

  const db = await openStickerDb();
  for (let i = 0; i < toProcess.length; i += 1) {
    const file = toProcess[i];
    try {
      const dataUrl = await compressStickerFile(file);
      const item = {
        id: `st_${Date.now().toString(36)}_${i.toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        dataUrl,
        name: String(file.name || "Sticker").slice(0, 40),
        createdAt: Date.now() + i,
      };
      await new Promise((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, "readwrite");
        tx.objectStore(STORE_NAME).put(item);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
      imported.push(item);
    } catch {
      errors += 1;
    }
    if ((i + 1) % 8 === 0) {
      await new Promise((r) => setTimeout(r, 12));
    }
  }
  return {
    imported,
    errors,
    limitReached: files.length > availableSlots,
    totalSelected: files.length,
  };
}
