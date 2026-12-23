// Sonora — Sala Sonora (Escuchar juntos): sincronización en tiempo real entre
// PC + móvil, 2 móviles o 2 PCs (hasta 4 dispositivos), con código corto de 6 letras,
// QR, Modo DJ opcional, corrección suave sin saltos y ajuste manual anti-eco.

import { emit } from "./bus.js";
import { state } from "./store.js";
import { getBackendBase } from "./api.js";
import { clamp } from "./utils.js";
import {
  addToQueue,
  applySyncPlayback,
  currentTrack,
  getAudioElement,
  loadIndex,
  next as nextTrack,
  playList,
  playNext,
  playTrackAsMix,
  prev as prevTrack,
  removeFromQueue,
  seekTo,
  setSyncController,
  togglePlay,
} from "./audio.js";
import { toast } from "./ui.js";
import {
  applyVideoSyncPlayback,
  getVideoElement,
  setVideoSyncController,
} from "./video-player.js";
import { videoState } from "./video-store.js";
import { setZone } from "./video-views.js";

export const MAX_ROOM_DEVICES = 4;
export const CHAT_MAX_LENGTH = 160;
export const CHAT_MAX_MESSAGES = 50;
export const CHAT_MAX_STICKER_CHARS = 75000; // ~55 KB base64 máx.
const SIGNAL_HOST = "0.peerjs.com";
const SIGNAL_PATH = "/peerjs";
const SIGNAL_KEY = "peerjs";
const ROOM_PREFIX = "sonora-r-";
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // Sin 0/O ni 1/I/L
const OFFSET_STORAGE_KEY = "sonora:v1:sync_offset_ms";
const DEVICE_NAME_KEY = "sonora:v1:sync_device_name";
const DEVICE_NAME_CUSTOM_KEY = "sonora:v1:sync_device_name_custom";
const ICE_SERVERS = [
  { urls: "stun:stun.l.google.com:19302" },
  { urls: "stun:stun1.l.google.com:19302" },
  { urls: "stun:stun2.l.google.com:19302" },
  { urls: "stun:stun3.l.google.com:19302" },
  { urls: "stun:stun.cloudflare.com:3478" },
];

const HOST_DISCONNECT_GRACE_MS = 9000;
const GUEST_MAX_RECONNECT_ATTEMPTS = 3;
const RTC_CONFIG = { iceServers: ICE_SERVERS, iceCandidatePoolSize: 4 };

const DEADBAND_MS = 35;
const HARD_SEEK_MS = 460;

/* ----------------------------- Utilidades puras ----------------------------- */

export function normalizeRoomCode(raw) {
  const text = String(raw || "").trim();
  if (!text) return "";
  // Acepta URL con ?room=XXXXXX, sonora://room/XXXXXX, o código directo XXX-XXX
  const urlMatch = text.match(/[?&]room=([a-zA-Z0-9-]{4,12})/i) || text.match(/room\/([a-zA-Z0-9-]{4,12})/i);
  const candidate = urlMatch ? urlMatch[1] : text;
  const clean = candidate.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return clean.slice(0, 6);
}

export function formatRoomCode(code) {
  const clean = normalizeRoomCode(code);
  if (clean.length <= 3) return clean;
  return `${clean.slice(0, 3)}-${clean.slice(3)}`;
}

export function generateRoomCode() {
  let out = "";
  const buf = new Uint8Array(6);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    crypto.getRandomValues(buf);
    for (let i = 0; i < 6; i += 1) out += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
  } else {
    for (let i = 0; i < 6; i += 1) out += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  }
  return out;
}

export function estimateClockOffset(samples) {
  if (!Array.isArray(samples) || !samples.length) return { offsetMs: 0, rttMs: null };
  // Filtro NTP/Cristian: la muestra con menor ida y vuelta (RTT) tiene menos ruido de red.
  let best = samples[0];
  for (const s of samples) {
    if (s.rttMs < best.rttMs) best = s;
  }
  return { offsetMs: best.offsetMs, rttMs: Math.round(best.rttMs) };
}

export function computeSyncDrift({ expectedSec, currentSec, manualOffsetMs = 0 }) {
  const targetSec = Math.max(0, Number(expectedSec || 0) + Number(manualOffsetMs || 0) / 1000);
  const driftMs = (targetSec - Number(currentSec || 0)) * 1000;
  const absDrift = Math.abs(driftMs);
  if (absDrift <= DEADBAND_MS) {
    return { action: "hold", targetSec, driftMs, playbackRate: 1.0 };
  }
  if (absDrift > HARD_SEEK_MS) {
    return { action: "seek", targetSec, driftMs, playbackRate: 1.0 };
  }
  // Ajuste suave proporcional (0.95x a 1.05x) sin alterar el tono de la voz.
  const rateDelta = clamp(driftMs / 3500, -0.05, 0.05);
  const playbackRate = Number((1 + rateDelta).toFixed(3));
  return { action: "nudge", targetSec, driftMs, playbackRate };
}

function defaultDeviceName() {
  if (typeof navigator === "undefined") return "Dispositivo";
  const ua = navigator.userAgent || "";
  if (typeof window !== "undefined" && window.SonoraAndroid) return "Móvil Android";
  if (/Android/i.test(ua)) return "Android";
  if (/iPhone|iPad/i.test(ua)) return "iPhone";
  if (/Windows/i.test(ua)) return "PC Windows";
  if (/Mac/i.test(ua)) return "Mac";
  if (/Linux/i.test(ua)) return "PC Linux";
  return "Navegador";
}

function readStoredOffset() {
  try {
    const raw = Number(localStorage.getItem(OFFSET_STORAGE_KEY));
    return Number.isFinite(raw) ? clamp(Math.round(raw / 10) * 10, -250, 250) : 0;
  } catch {
    return 0;
  }
}

function readStoredDeviceName() {
  try {
    const isCustom = localStorage.getItem(DEVICE_NAME_CUSTOM_KEY) === "1";
    const raw = String(localStorage.getItem(DEVICE_NAME_KEY) || "").trim();
    if (isCustom && raw) return raw.slice(0, 24);
    return "";
  } catch {
    return "";
  }
}

export function hasCustomDeviceName() {
  return Boolean(String(syncState.deviceName || "").trim());
}

export function validateDeviceName(raw) {
  const clean = String(raw ?? "").replace(/\s+/g, " ").trim();
  if (!clean) return { valid: false, name: "", reason: "Escribe tu nombre para entrar a la sala." };
  if (clean.length < 2) return { valid: false, name: clean, reason: "Tu nombre debe tener al menos 2 caracteres." };
  return { valid: true, name: clean.slice(0, 24), reason: "" };
}

export function validateChatText(raw) {
  const clean = String(raw ?? "").replace(/\r\n?/g, "\n").trim();
  const len = Array.from(clean).length;
  if (!clean) return { valid: false, text: "", reason: "Escribe un mensaje." };
  if (len > CHAT_MAX_LENGTH) {
    return { valid: false, text: clean, reason: `Máximo ${CHAT_MAX_LENGTH} caracteres.` };
  }
  return { valid: true, text: clean, reason: "" };
}

export function validateStickerPayload(sticker) {
  if (typeof sticker !== "string") return { valid: false, reason: "Sticker no válido." };
  const clean = sticker.trim();
  if (!clean) return { valid: false, reason: "Sticker vacío." };
  if (/^builtin:[a-z0-9_-]{2,32}$/i.test(clean)) {
    return { valid: true, sticker: clean, reason: "" };
  }
  if (/^data:image\/(webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/i.test(clean)) {
    if (clean.length > CHAT_MAX_STICKER_CHARS) {
      return { valid: false, reason: "El sticker es demasiado pesado." };
    }
    return { valid: true, sticker: clean, reason: "" };
  }
  return { valid: false, reason: "Formato de sticker no compatible." };
}

function randomToken(len = 10) {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  for (let i = 0; i < len; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
  return out;
}

function slimTrack(track) {
  if (!track || !track.id) return null;
  return {
    uid: String(track.uid || `youtube:${track.id}`),
    source: "youtube",
    id: String(track.id),
    title: String(track.title || "Sin título").slice(0, 140),
    artist: String(track.artist || "YouTube").slice(0, 100),
    artwork: String(track.artwork || ""),
    artworkLarge: String(track.artworkLarge || track.artwork || ""),
    duration: Math.max(0, Math.round(Number(track.duration) || 0)),
    genre: String(track.genre || ""),
    pageUrl: String(track.pageUrl || ""),
  };
}

function hydrateLocalTrack(raw) {
  if (!raw || !raw.id) return null;
  const id = String(raw.id);
  const base = getBackendBase();
  return {
    uid: `youtube:${id}`,
    source: "youtube",
    id,
    title: String(raw.title || "Sin título"),
    artist: String(raw.artist || "YouTube"),
    artistHandle: "",
    album: "",
    artwork: String(raw.artwork || ""),
    artworkLarge: String(raw.artworkLarge || raw.artwork || ""),
    duration: Math.max(0, Math.round(Number(raw.duration) || 0)),
    genre: String(raw.genre || ""),
    mood: "",
    playCount: 0,
    streamUrl: `${base}/api/stream?source=youtube&id=${encodeURIComponent(id)}`,
    pageUrl: String(raw.pageUrl || ""),
    downloadUrl: "",
    licenseUrl: "",
  };
}

/* ----------------------------- Estado de la sala ---------------------------- */

const syncState = {
  status: "idle", // idle | connecting | open | error
  role: "none", // none | host | guest
  code: "",
  deviceName: readStoredDeviceName(),
  djOnly: false,
  manualOffsetMs: readStoredOffset(),
  rttMs: null,
  clockOffsetMs: 0,
  lastDriftMs: 0,
  autoplayBlocked: false,
  error: "",
  peers: [], // [{ id, name, role, rttMs }]
  chatMessages: [], // [{ id, senderId, senderName, kind, text, sticker, ts, reactions }]
  unreadChat: 0,
  typingPeers: [], // [{ id, name }]
};

const typingTimers = new Map();
let lastTypingSentAt = 0;

function markPeerTyping(peerId, name) {
  if (!peerId || peerId === myPeerId) return;
  const cleanName = String(name || "Alguien").slice(0, 24);
  if (typingTimers.has(peerId)) clearTimeout(typingTimers.get(peerId));
  const exists = syncState.typingPeers.some((p) => p.id === peerId);
  if (!exists) {
    syncState.typingPeers = [...syncState.typingPeers, { id: peerId, name: cleanName }];
    notifySyncUI();
  }
  const timer = setTimeout(() => {
    typingTimers.delete(peerId);
    const next = syncState.typingPeers.filter((p) => p.id !== peerId);
    if (next.length !== syncState.typingPeers.length) {
      syncState.typingPeers = next;
      notifySyncUI();
    }
  }, 3200);
  typingTimers.set(peerId, timer);
}

function clearPeerTyping(peerId) {
  if (!peerId) return;
  if (typingTimers.has(peerId)) {
    clearTimeout(typingTimers.get(peerId));
    typingTimers.delete(peerId);
  }
  const next = syncState.typingPeers.filter((p) => p.id !== peerId);
  if (next.length !== syncState.typingPeers.length) {
    syncState.typingPeers = next;
    notifySyncUI();
  }
}

function applyChatReaction(msgId, emoji, peerId) {
  if (!msgId || !emoji || !peerId) return false;
  const target = syncState.chatMessages.find((m) => m.id === msgId);
  if (!target || target.kind === "system") return false;
  const cleanEmoji = String(emoji).slice(0, 8);
  if (!target.reactions || typeof target.reactions !== "object") {
    target.reactions = {};
  }
  const list = Array.isArray(target.reactions[cleanEmoji]) ? [...target.reactions[cleanEmoji]] : [];
  const idx = list.indexOf(peerId);
  if (idx >= 0) {
    list.splice(idx, 1);
  } else {
    list.push(peerId);
  }
  if (list.length) target.reactions[cleanEmoji] = list;
  else delete target.reactions[cleanEmoji];
  notifySyncUI();
  return true;
}

let ws = null;
let wsHeartbeat = null;
let myPeerId = "";
let myToken = "";
let roomRev = 0;
let suppressLocalBroadcast = false;

// Conexiones WebRTC activas: peerId -> { pc, dc, name, rttMs, connectionId }
const connections = new Map();
let hostConn = null; // En modo invitado: { pc, dc, connectionId }

// Reloj y corrección en modo invitado
const clockSamples = [];
let pingTimer = null;
let driftTimer = null;
let hostHeartbeatTimer = null;
let hostReconnectTimer = null;
let guestReconnectTimer = null;
let guestReconnectAttempts = 0;
let startWaitTimer = null;
let connectTimeout = null;
let latestRoomSnapshot = null;
let lastAudioDriftTickMs = 0;
let lastAudioPingMs = 0;
let lastHostBroadcastMs = 0;

let handoffInProgress = false;
let handoffTimer = null;

function notifySyncUI() {
  emit("syncchange", getSyncStatus());
}

export function getSyncStatus() {
  return {
    ...syncState,
    myPeerId,
    formattedCode: formatRoomCode(syncState.code),
    active: syncState.status === "open" || syncState.status === "connecting",
    peerCount: syncState.status === "open" ? 1 + syncState.peers.length : 0,
    maxDevices: MAX_ROOM_DEVICES,
    shareText: buildShareText(),
  };
}

function buildShareText() {
  if (!syncState.code) return "";
  try {
    const loc = window.location;
    if (loc && /^https?:$/i.test(loc.protocol) && loc.hostname !== "127.0.0.1" && loc.hostname !== "localhost") {
      return `${loc.origin}${loc.pathname}?room=${syncState.code}`;
    }
  } catch {
    /* noop */
  }
  return `sonora://room/${syncState.code}`;
}

export function setDeviceName(name) {
  const clean = String(name || "").replace(/\s+/g, " ").trim().slice(0, 24);
  syncState.deviceName = clean;
  try {
    if (clean) {
      localStorage.setItem(DEVICE_NAME_KEY, clean);
      localStorage.setItem(DEVICE_NAME_CUSTOM_KEY, "1");
    } else {
      localStorage.removeItem(DEVICE_NAME_KEY);
      localStorage.removeItem(DEVICE_NAME_CUSTOM_KEY);
    }
  } catch {
    /* noop */
  }
  const effectiveName = clean || defaultDeviceName();
  if (syncState.status === "open") {
    if (syncState.role === "host") {
      broadcastPeerList();
    } else if (syncState.role === "guest") {
      sendToHost({ t: "hello", name: effectiveName });
    }
  }
  notifySyncUI();
}

export function setManualOffsetMs(ms) {
  const clamped = clamp(Math.round((Number(ms) || 0) / 10) * 10, -250, 250);
  syncState.manualOffsetMs = clamped;
  try {
    localStorage.setItem(OFFSET_STORAGE_KEY, String(clamped));
  } catch {
    /* noop */
  }
  if (syncState.role === "guest" && syncState.status === "open") {
    applyDriftCorrection({ forceSeek: true });
  }
  notifySyncUI();
}

export function setDjOnly(flag) {
  if (syncState.role !== "host" || syncState.status !== "open") return;
  syncState.djOnly = Boolean(flag);
  broadcastState("dj-toggle");
  notifySyncUI();
  toast(
    syncState.djOnly ? "Modo DJ activado: solo tú controlas la sala" : "Todos los conectados pueden controlar la música",
    "info",
    2600
  );
}

/* ----------------------------- Señalización PeerJS -------------------------- */

function openSignaling(peerId) {
  return new Promise((resolve, reject) => {
    myPeerId = peerId;
    myToken = randomToken(12);
    const url = `wss://${SIGNAL_HOST}${SIGNAL_PATH}?key=${SIGNAL_KEY}&id=${encodeURIComponent(peerId)}&token=${encodeURIComponent(myToken)}`;
    let settled = false;
    let socket;
    try {
      socket = new WebSocket(url);
    } catch (err) {
      reject(new Error("Tu navegador no permite abrir la conexión de sala."));
      return;
    }
    ws = socket;

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          socket.close();
        } catch {
          /* noop */
        }
        reject(new Error("No se pudo contactar al servicio de enlace. Revisa tu conexión a internet."));
      }
    }, 10000);

    socket.addEventListener("message", (event) => {
      let msg = null;
      try {
        msg = JSON.parse(event.data);
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "OPEN") {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          startWsHeartbeat();
          resolve(socket);
        }
        return;
      }

      if (msg.type === "ID-TAKEN") {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error("ID_TAKEN"));
        }
        return;
      }

      if (msg.type === "ERROR") {
        const text = msg?.payload?.msg || "Error en el enlace de sala.";
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(text));
        }
        return;
      }

      if (msg.type === "PEER-UNAVAILABLE" || msg.type === "EXPIRE") {
        if (syncState.role === "guest" && syncState.status === "connecting") {
          failRoom("No encontramos ninguna sala activa con ese código. Comprueba las 6 letras.");
        }
        return;
      }

      handleSignalingMessage(msg);
    });

    socket.addEventListener("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error("No se pudo conectar al enlace de salas. Comprueba tu internet."));
      }
    });

    socket.addEventListener("close", () => {
      stopWsHeartbeat();
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error("Se cerró la conexión antes de abrir la sala."));
        return;
      }
      // Si el anfitrión sigue con la sala abierta, reconecta el canal de enlace en segundo plano
      // para que nuevos equipos puedan seguir uniéndose con el mismo código de 6 letras.
      if (ws === socket && syncState.role === "host" && syncState.status === "open" && syncState.code) {
        scheduleHostSignalingReconnect();
      }
    });
  });
}

function scheduleHostSignalingReconnect() {
  clearTimeout(hostReconnectTimer);
  hostReconnectTimer = setTimeout(async () => {
    hostReconnectTimer = null;
    if (syncState.role !== "host" || syncState.status !== "open" || !syncState.code) return;
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) return;
    try {
      await openSignaling(`${ROOM_PREFIX}${syncState.code.toLowerCase()}`);
    } catch {
      if (syncState.role === "host" && syncState.status === "open") {
        scheduleHostSignalingReconnect();
      }
    }
  }, 3500);
}

function sendSignal(obj) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {
      /* noop */
    }
  }
}

function startWsHeartbeat() {
  stopWsHeartbeat();
  wsHeartbeat = setInterval(() => {
    sendSignal({ type: "HEARTBEAT" });
  }, 20000);
}

function stopWsHeartbeat() {
  if (wsHeartbeat) {
    clearInterval(wsHeartbeat);
    wsHeartbeat = null;
  }
}

/* ----------------------------- WebRTC Host / Guest -------------------------- */

async function flushPendingCandidates(pc, queue) {
  if (!pc || !Array.isArray(queue) || !queue.length) return;
  const copy = queue.splice(0, queue.length);
  for (const cand of copy) {
    try {
      await pc.addIceCandidate(new RTCIceCandidate(cand));
    } catch {
      /* noop */
    }
  }
}

async function handleSignalingMessage(msg) {
  const { type, src, payload } = msg;
  if (!src || !payload) return;

  if (syncState.role === "host") {
    if (type === "OFFER") {
      await acceptGuestOffer(src, payload);
    } else if (type === "CANDIDATE") {
      const entry = connections.get(src);
      if (entry && payload.candidate) {
        if (!entry.remoteDescReady) {
          entry.pendingCandidates.push(payload.candidate);
        } else {
          try {
            await entry.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
          } catch {
            /* noop */
          }
        }
      }
    }
    return;
  }

  if (syncState.role === "guest" && hostConn) {
    if (type === "ANSWER" && payload.sdp) {
      try {
        await hostConn.pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
        hostConn.remoteDescReady = true;
        await flushPendingCandidates(hostConn.pc, hostConn.pendingCandidates);
      } catch (err) {
        failRoom("No se pudo completar el enlace con la sala.");
      }
    } else if (type === "CANDIDATE" && payload.candidate) {
      if (!hostConn.remoteDescReady) {
        hostConn.pendingCandidates.push(payload.candidate);
      } else {
        try {
          await hostConn.pc.addIceCandidate(new RTCIceCandidate(payload.candidate));
        } catch {
          /* noop */
        }
      }
    }
  }
}

async function acceptGuestOffer(remoteId, payload) {
  // Limpia conexión previa si el mismo peer reintenta
  closePeerEntry(remoteId);

  const pc = new RTCPeerConnection(RTC_CONFIG);
  const connectionId = payload.connectionId || `dc_${randomToken(8)}`;
  const isFull = connections.size >= MAX_ROOM_DEVICES - 1;

  const entry = {
    id: remoteId,
    pc,
    dc: null,
    name: "Invitado",
    rttMs: null,
    connectionId,
    rejectedFull: isFull,
    remoteDescReady: false,
    pendingCandidates: [],
    disconnectTimer: null,
  };
  if (!isFull) {
    connections.set(remoteId, entry);
  }

  pc.onicecandidate = (ev) => {
    if (!isFull && connections.get(remoteId) !== entry) return;
    if (ev.candidate) {
      sendSignal({
        type: "CANDIDATE",
        dst: remoteId,
        payload: { candidate: ev.candidate, type: "data", connectionId },
      });
    }
  };

  pc.ondatachannel = (ev) => {
    if (!isFull && connections.get(remoteId) !== entry) return;
    const dc = ev.channel;
    entry.dc = dc;
    dc.onopen = () => {
      if (entry.rejectedFull) {
        try {
          dc.send(JSON.stringify({ t: "room-full", max: MAX_ROOM_DEVICES }));
        } catch {
          /* noop */
        }
        setTimeout(() => {
          try {
            dc.close();
            pc.close();
          } catch {
            /* noop */
          }
        }, 250);
        return;
      }
      if (connections.get(remoteId) !== entry) return;
      clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = null;
      refreshHostPeersList();
      broadcastPeerList();
      sendSnapshotTo(entry, buildRoomSnapshot("welcome"));
      sendChatHistoryTo(entry);
      notifySyncUI();
    };
    dc.onmessage = (msgEv) => {
      if (entry.rejectedFull || connections.get(remoteId) !== entry) return;
      handleHostDataMessage(entry, msgEv.data);
    };
    dc.onclose = () => {
      if (!entry.rejectedFull && connections.get(remoteId) === entry) {
        handleGuestLeft(remoteId);
      }
    };
  };

  pc.onconnectionstatechange = () => {
    if (entry.rejectedFull || connections.get(remoteId) !== entry) return;
    const st = pc.connectionState;
    if (st === "connected") {
      clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = null;
      return;
    }
    if (st === "disconnected") {
      // Estado transitorio en WebRTC (microcorte de Wi-Fi o móvil bloqueado): damos margen de recuperación.
      if (!entry.disconnectTimer) {
        entry.disconnectTimer = setTimeout(() => {
          entry.disconnectTimer = null;
          if (connections.get(remoteId) === entry && pc.connectionState !== "connected") {
            handleGuestLeft(remoteId);
          }
        }, HOST_DISCONNECT_GRACE_MS);
      }
      return;
    }
    if (st === "failed" || st === "closed") {
      clearTimeout(entry.disconnectTimer);
      entry.disconnectTimer = null;
      handleGuestLeft(remoteId);
    }
  };

  try {
    await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp));
    entry.remoteDescReady = true;
    await flushPendingCandidates(pc, entry.pendingCandidates);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendSignal({
      type: "ANSWER",
      dst: remoteId,
      payload: { sdp: pc.localDescription, type: "data", connectionId },
    });
  } catch {
    closePeerEntry(remoteId);
  }
}

function handleGuestLeft(remoteId) {
  const existed = connections.has(remoteId);
  const name = connections.get(remoteId)?.name;
  closePeerEntry(remoteId);
  if (existed) {
    refreshHostPeersList();
    broadcastPeerList();
    notifySyncUI();
    if (name) toast(`${name} salió de la sala`, "info", 2200);
  }
}

function closePeerEntry(remoteId) {
  const entry = connections.get(remoteId);
  if (!entry) return;
  connections.delete(remoteId);
  clearTimeout(entry.disconnectTimer);
  entry.disconnectTimer = null;
  try {
    if (entry.dc) {
      entry.dc.onopen = null;
      entry.dc.onmessage = null;
      entry.dc.onclose = null;
      entry.dc.close();
    }
  } catch {
    /* noop */
  }
  try {
    if (entry.pc) {
      entry.pc.onicecandidate = null;
      entry.pc.ondatachannel = null;
      entry.pc.onconnectionstatechange = null;
      entry.pc.close();
    }
  } catch {
    /* noop */
  }
}

function refreshHostPeersList() {
  syncState.peers = [...connections.values()]
    .filter((e) => e.dc && e.dc.readyState === "open")
    .map((e) => ({
      id: e.id,
      name: e.name || "Invitado",
      role: "guest",
      rttMs: e.rttMs,
    }));
}

function broadcastPeerList() {
  refreshHostPeersList();
  const list = [
    { id: myPeerId, name: syncState.deviceName || defaultDeviceName(), role: "host", rttMs: 0 },
    ...syncState.peers,
  ];
  broadcastRaw({ t: "peers", peers: list, djOnly: syncState.djOnly });
}

function sendChatHistoryTo(entry) {
  if (!entry?.dc || entry.dc.readyState !== "open" || !syncState.chatMessages.length) return;
  try {
    entry.dc.send(JSON.stringify({ t: "chat-history", messages: syncState.chatMessages.slice(-30) }));
  } catch {
    /* noop */
  }
}

function sanitizeIncomingChat(raw, fallbackSenderId, fallbackSenderName) {
  if (!raw || typeof raw !== "object") return null;
  const kind = raw.kind === "sticker" ? "sticker" : raw.kind === "system" ? "system" : "text";
  const id = String(raw.id || `m_${Date.now().toString(36)}_${randomToken(6)}`).slice(0, 48);
  const senderId = String(fallbackSenderId || raw.senderId || "").slice(0, 48);
  const senderName = String(fallbackSenderName || raw.senderName || "Equipo").trim().slice(0, 24) || "Equipo";
  const ts = Number.isFinite(Number(raw.ts)) ? Number(raw.ts) : Date.now();

  if (kind === "sticker") {
    const check = validateStickerPayload(raw.sticker);
    if (!check.valid) return null;
    return { id, senderId, senderName, kind: "sticker", text: "", sticker: check.sticker, ts };
  }
  const check = validateChatText(raw.text);
  if (!check.valid) return null;
  return { id, senderId, senderName, kind, text: check.text, sticker: "", ts };
}

function appendChatMessage(msg, { isSelf = false, silent = false } = {}) {
  if (!msg || !msg.id) return false;
  if (syncState.chatMessages.some((m) => m.id === msg.id)) return false;
  syncState.chatMessages.push(msg);
  if (syncState.chatMessages.length > CHAT_MAX_MESSAGES) {
    syncState.chatMessages.splice(0, syncState.chatMessages.length - CHAT_MAX_MESSAGES);
  }
  if (!isSelf && msg.kind !== "system" && !silent) {
    syncState.unreadChat += 1;
  }
  emit("sync:chat-message", { message: msg, isSelf, silent });
  notifySyncUI();
  return true;
}

function pushSystemChatMessage(text, { broadcast = false } = {}) {
  const msg = {
    id: `sys_${Date.now().toString(36)}_${randomToken(5)}`,
    senderId: "system",
    senderName: "Sonora",
    kind: "system",
    text: String(text || "").slice(0, CHAT_MAX_LENGTH),
    sticker: "",
    ts: Date.now(),
  };
  appendChatMessage(msg, { isSelf: true, silent: true });
  if (broadcast && syncState.role === "host") {
    broadcastRaw({ t: "chat", msg });
  }
}

function broadcastRaw(obj) {
  const serialized = JSON.stringify(obj);
  for (const entry of connections.values()) {
    if (entry.dc && entry.dc.readyState === "open") {
      try {
        entry.dc.send(serialized);
      } catch {
        /* noop */
      }
    }
  }
}

function sendSnapshotTo(entry, snapshot) {
  if (!entry?.dc || entry.dc.readyState !== "open") return;
  try {
    entry.dc.send(JSON.stringify({ t: "state", snapshot }));
  } catch {
    /* noop */
  }
}

function buildRoomSnapshot(reason = "sync", { leadMs = 0 } = {}) {
  const deck = getAudioElement();
  const track = currentTrack();
  const p = state.player;
  const now = Date.now();
  const queueSlice = (p.queue || []).slice(Math.max(0, p.index), Math.max(0, p.index) + 25).map(slimTrack).filter(Boolean);
  const pos = Number.isFinite(deck?.currentTime) ? deck.currentTime : p.currentTime || 0;
  const playing = Boolean(!deck?.paused && track);

  return {
    rev: ++roomRev,
    reason,
    djOnly: syncState.djOnly,
    track: slimTrack(track),
    queue: queueSlice,
    index: 0,
    playing,
    anchorPos: Number(pos.toFixed(3)),
    anchorHostMs: now + leadMs,
    startAtHostMs: leadMs > 0 ? now + leadMs : 0,
  };
}

function broadcastState(reason = "sync", { leadMs = 0 } = {}) {
  if (syncState.role !== "host" || syncState.status !== "open") return;
  lastHostBroadcastMs = Date.now();
  const snapshot = buildRoomSnapshot(reason, { leadMs });
  broadcastRaw({ t: "state", snapshot });
}

function handleHostDataMessage(entry, raw) {
  let msg = null;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  if (!msg || typeof msg !== "object") return;

  if (msg.t === "ping") {
    if (entry.dc && entry.dc.readyState === "open") {
      try {
        entry.dc.send(JSON.stringify({ t: "pong", c0: msg.c0, h: Date.now() }));
      } catch {
        /* noop */
      }
    }
    return;
  }

  if (msg.t === "hello") {
    const prevName = entry.name;
    entry.name = String(msg.name || "Invitado").trim().slice(0, 24) || "Invitado";
    if (typeof msg.rttMs === "number") entry.rttMs = Math.round(msg.rttMs);
    broadcastPeerList();
    notifySyncUI();
    if (prevName === "Invitado") {
      toast(`${entry.name} se unió a la sala`, "success", 2400);
    }
    return;
  }

  if (msg.t === "rtt" && typeof msg.rttMs === "number") {
    entry.rttMs = Math.round(msg.rttMs);
    refreshHostPeersList();
    notifySyncUI();
    return;
  }

  if (msg.t === "request-sync") {
    sendSnapshotTo(entry, buildRoomSnapshot("resync"));
    if (videoState.zone === "video" && videoState.currentVideo) {
      sendVideoSnapshotTo(entry, "resync");
    }
    return;
  }

  if (msg.t === "video-cmd") {
    if (syncState.djOnly) {
      if (entry.dc && entry.dc.readyState === "open") {
        try { entry.dc.send(JSON.stringify({ t: "dj-blocked" })); } catch { /* noop */ }
      }
      return;
    }
    handleHostVideoCommand(msg);
    return;
  }

  if (msg.t === "chat" && msg.msg) {
    const clean = sanitizeIncomingChat(msg.msg, entry.id, entry.name);
    if (!clean || clean.kind === "system") return;
    clearPeerTyping(entry.id);
    appendChatMessage(clean, { isSelf: false });
    broadcastRaw({ t: "chat", msg: clean });
    return;
  }

  if (msg.t === "chat-react" && msg.msgId && msg.emoji) {
    if (applyChatReaction(String(msg.msgId), String(msg.emoji), entry.id)) {
      broadcastRaw({ t: "chat-react", msgId: String(msg.msgId), emoji: String(msg.emoji), senderId: entry.id });
    }
    return;
  }

  if (msg.t === "chat-typing") {
    markPeerTyping(entry.id, entry.name);
    broadcastRaw({ t: "chat-typing", senderId: entry.id, senderName: entry.name });
    return;
  }

  if (msg.t === "cmd") {
    if (syncState.djOnly) {
      try {
        entry.dc?.send(JSON.stringify({ t: "dj-blocked" }));
      } catch {
        /* noop */
      }
      return;
    }
    executeRemoteCommandOnHost(msg, entry.name);
  }
}

function executeRemoteCommandOnHost(msg, fromName) {
  const action = msg.action;
  if (action === "toggle") {
    togglePlay();
  } else if (action === "seek" && Number.isFinite(Number(msg.seconds))) {
    seekTo(Number(msg.seconds));
  } else if (action === "next") {
    nextTrack({ auto: false });
  } else if (action === "prev") {
    prevTrack();
  } else if (action === "play-track" && msg.track?.id) {
    const hydrated = hydrateLocalTrack(msg.track);
    if (hydrated) {
      playTrackAsMix(hydrated);
      toast(`${fromName} puso «${hydrated.title}»`, "info", 2400);
    }
  } else if (action === "play-list" && Array.isArray(msg.list) && msg.list.length) {
    const list = msg.list.map(hydrateLocalTrack).filter(Boolean);
    if (list.length) {
      const idx = clamp(Math.trunc(Number(msg.index) || 0), 0, list.length - 1);
      playList(list, idx);
      toast(`${fromName} cambió la música`, "info", 2200);
    }
  } else if (action === "play-next" && msg.track?.id) {
    const hydrated = hydrateLocalTrack(msg.track);
    if (hydrated) {
      playNext(hydrated);
      toast(`${fromName} puso a continuación «${hydrated.title}»`, "info", 2200);
    }
  } else if (action === "add-to-queue" && msg.track?.id) {
    const hydrated = hydrateLocalTrack(msg.track);
    if (hydrated) {
      addToQueue(hydrated);
      toast(`${fromName} añadió «${hydrated.title}» a la cola`, "info", 2200);
    }
  } else if (action === "remove-queue" && Number.isInteger(msg.index)) {
    removeFromQueue(msg.index);
  } else if (action === "load-index" && Number.isInteger(msg.index)) {
    loadIndex(msg.index, { autoplay: true });
  }
}

/* ----------------------------- Modo Invitado -------------------------------- */

function sendToHost(obj) {
  if (hostConn?.dc && hostConn.dc.readyState === "open") {
    try {
      hostConn.dc.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function hostNow() {
  return Date.now() + syncState.clockOffsetMs;
}

function sendClockPing() {
  lastAudioPingMs = Date.now();
  sendToHost({ t: "ping", c0: lastAudioPingMs });
}

function startGuestTimers() {
  stopGuestTimers();
  // 3 pings rápidos al entrar para calibrar el reloj al instante
  sendClockPing();
  setTimeout(sendClockPing, 350);
  setTimeout(sendClockPing, 800);

  pingTimer = setInterval(sendClockPing, 4000);
  driftTimer = setInterval(() => applyDriftCorrection({ forceSeek: false }), 650);
}

function stopGuestTimers() {
  if (pingTimer) {
    clearInterval(pingTimer);
    pingTimer = null;
  }
  if (driftTimer) {
    clearInterval(driftTimer);
    driftTimer = null;
  }
  if (startWaitTimer) {
    clearTimeout(startWaitTimer);
    startWaitTimer = null;
  }
}

function handleGuestDataMessage(raw) {
  let msg = null;
  try {
    msg = JSON.parse(raw);
  } catch {
    return;
  }
  if (!msg || typeof msg !== "object") return;

  if (msg.t === "room-full") {
    failRoom(`La sala ya está llena (máximo ${MAX_ROOM_DEVICES} dispositivos).`);
    return;
  }

  if (msg.t === "dj-blocked") {
    toast("Modo DJ activo: solo el anfitrión controla la sala", "info", 2600);
    return;
  }

  if (msg.t === "pong" && typeof msg.c0 === "number" && typeof msg.h === "number") {
    const c1 = Date.now();
    const rttMs = Math.max(1, c1 - msg.c0);
    const offsetMs = msg.h - (msg.c0 + rttMs / 2);
    clockSamples.push({ rttMs, offsetMs });
    if (clockSamples.length > 6) clockSamples.shift();
    const est = estimateClockOffset(clockSamples);
    syncState.clockOffsetMs = est.offsetMs;
    syncState.rttMs = est.rttMs;
    sendToHost({ t: "rtt", rttMs: est.rttMs });
    notifySyncUI();
    return;
  }

  if (msg.t === "peers" && Array.isArray(msg.peers)) {
    syncState.djOnly = Boolean(msg.djOnly);
    syncState.peers = msg.peers.filter((p) => p.id !== myPeerId);
    notifySyncUI();
    return;
  }

  if (msg.t === "chat" && msg.msg) {
    const clean = sanitizeIncomingChat(msg.msg);
    if (!clean) return;
    clearPeerTyping(clean.senderId);
    const isSelf = clean.senderId === myPeerId;
    appendChatMessage(clean, { isSelf });
    return;
  }

  if (msg.t === "chat-react" && msg.msgId && msg.emoji && msg.senderId) {
    if (msg.senderId !== myPeerId) {
      applyChatReaction(String(msg.msgId), String(msg.emoji), String(msg.senderId));
    }
    return;
  }

  if (msg.t === "chat-typing" && msg.senderId) {
    markPeerTyping(String(msg.senderId), String(msg.senderName || "Alguien"));
    return;
  }

  if (msg.t === "chat-history" && Array.isArray(msg.messages)) {
    for (const rawItem of msg.messages.slice(-30)) {
      const clean = sanitizeIncomingChat(rawItem);
      if (clean) appendChatMessage(clean, { isSelf: clean.senderId === myPeerId, silent: true });
    }
    return;
  }

  if (msg.t === "kicked") {
    const by = String(msg.by || "el anfitrión").slice(0, 24);
    leaveRoom({ silent: true });
    syncState.status = "error";
    syncState.error = `Fuiste retirado de la sala por ${by}.`;
    notifySyncUI();
    toast(syncState.error, "error", 4200);
    return;
  }

  if (msg.t === "handoff" && msg.newCode && msg.newHostId) {
    handleGuestHandoff(msg);
    return;
  }

  if (msg.t === "video-state" && msg.video?.id) {
    handleGuestVideoState(msg);
    return;
  }

  if (msg.t === "state" && msg.snapshot) {
    applyHostSnapshot(msg.snapshot);
  }
}

function applyHostSnapshot(snapshot) {
  latestRoomSnapshot = snapshot;
  syncState.djOnly = Boolean(snapshot.djOnly);

  // Latido ligero (heartbeat): si ya estamos en la misma canción y mismo estado play/pausa,
  // NO reconstruimos la cola ni cortamos el ajuste suave de velocidad (evita parpadeos cada 3 s).
  if (snapshot.reason === "heartbeat" && snapshot.track?.id) {
    const cur = currentTrack();
    const deck = getAudioElement();
    const sameTrack = Boolean(cur && cur.id === String(snapshot.track.id));
    const samePlay = Boolean(deck && !deck.paused === Boolean(snapshot.playing));
    if (sameTrack && samePlay) {
      applyDriftCorrection({ forceSeek: false });
      return;
    }
  }

  if (startWaitTimer) {
    clearTimeout(startWaitTimer);
    startWaitTimer = null;
  }

  const targetTrack = hydrateLocalTrack(snapshot.track);
  const queue = Array.isArray(snapshot.queue) ? snapshot.queue.map(hydrateLocalTrack).filter(Boolean) : [];
  if (targetTrack && !queue.some((t) => t.uid === targetTrack.uid)) {
    queue.unshift(targetTrack);
  }

  if (!targetTrack) {
    suppressLocalBroadcast = true;
    applySyncPlayback({ track: null, queue: [], index: -1, playing: false, positionSec: 0, playbackRate: 1.0 });
    suppressLocalBroadcast = false;
    notifySyncUI();
    return;
  }

  const nowHost = hostNow();
  const waitMs = snapshot.startAtHostMs && snapshot.playing ? snapshot.startAtHostMs - nowHost : 0;

  if (waitMs > 40 && waitMs < 2500) {
    // Arranque coordinado: precarga en silencio en la posición inicial y suelta el play exacto al compás.
    suppressLocalBroadcast = true;
    applySyncPlayback({
      track: targetTrack,
      queue,
      index: 0,
      playing: false,
      positionSec: Math.max(0, snapshot.anchorPos + syncState.manualOffsetMs / 1000),
      playbackRate: 1.0,
    });
    suppressLocalBroadcast = false;
    startWaitTimer = setTimeout(() => {
      startWaitTimer = null;
      if (syncState.role === "guest" && latestRoomSnapshot === snapshot) {
        triggerGuestPlayAtExpected(snapshot);
      }
    }, waitMs);
  } else {
    triggerGuestPlayAtExpected(snapshot, { targetTrack, queue });
  }
  notifySyncUI();
}

function computeExpectedPosition(snapshot) {
  if (!snapshot) return 0;
  if (!snapshot.playing) return Math.max(0, Number(snapshot.anchorPos) || 0);
  const elapsedSec = (hostNow() - Number(snapshot.anchorHostMs || hostNow())) / 1000;
  return Math.max(0, Number(snapshot.anchorPos || 0) + elapsedSec);
}

function triggerGuestPlayAtExpected(snapshot, prebuilt = null) {
  const targetTrack = prebuilt?.targetTrack || hydrateLocalTrack(snapshot.track);
  const queue = prebuilt?.queue || (Array.isArray(snapshot.queue) ? snapshot.queue.map(hydrateLocalTrack).filter(Boolean) : [targetTrack]);
  const expected = computeExpectedPosition(snapshot);
  const targetPos = Math.max(0, expected + syncState.manualOffsetMs / 1000);

  suppressLocalBroadcast = true;
  const playPromise = applySyncPlayback({
    track: targetTrack,
    queue,
    index: 0,
    playing: Boolean(snapshot.playing),
    positionSec: targetPos,
    playbackRate: 1.0,
  });
  suppressLocalBroadcast = false;

  if (playPromise && typeof playPromise.then === "function") {
    playPromise
      .then((res) => {
        syncState.autoplayBlocked = Boolean(res?.blocked);
        notifySyncUI();
      })
      .catch(() => {});
  }
}

function applyDriftCorrection({ forceSeek = false } = {}) {
  if (syncState.role !== "guest" || syncState.status !== "open" || !latestRoomSnapshot) return;
  if (!latestRoomSnapshot.playing || !latestRoomSnapshot.track) return;
  const deck = getAudioElement();
  if (!deck || deck.paused || deck.readyState < 2) return;

  const expectedSec = computeExpectedPosition(latestRoomSnapshot);
  const res = computeSyncDrift({
    expectedSec,
    currentSec: deck.currentTime || 0,
    manualOffsetMs: syncState.manualOffsetMs,
  });
  syncState.lastDriftMs = Math.round(res.driftMs);

  if (forceSeek || res.action === "seek") {
    try {
      deck.playbackRate = 1.0;
      deck.currentTime = res.targetSec;
    } catch {
      /* noop */
    }
  } else if (res.action === "nudge") {
    try {
      if ("preservesPitch" in deck) deck.preservesPitch = true;
      deck.playbackRate = res.playbackRate;
    } catch {
      /* noop */
    }
  } else {
    try {
      if (deck.playbackRate !== 1.0) deck.playbackRate = 1.0;
    } catch {
      /* noop */
    }
  }
}

/* ----------------------------- API pública de sala -------------------------- */

export async function createRoom({ fixedCode = "", preserveChat = null, djOnly = false, silent = false } = {}) {
  leaveRoom({ silent: true, preserveHandoffFlag: Boolean(fixedCode) });
  syncState.status = "connecting";
  syncState.role = "host";
  syncState.djOnly = Boolean(djOnly);
  syncState.error = "";
  syncState.peers = [];
  syncState.autoplayBlocked = false;
  if (Array.isArray(preserveChat) && preserveChat.length) {
    syncState.chatMessages = preserveChat.slice(-CHAT_MAX_MESSAGES);
  }
  notifySyncUI();

  const normalizedFixed = normalizeRoomCode(fixedCode);
  const maxAttempts = normalizedFixed.length === 6 ? 1 : 3;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const code = normalizedFixed.length === 6 ? normalizedFixed : generateRoomCode();
    const peerId = `${ROOM_PREFIX}${code.toLowerCase()}`;
    try {
      await openSignaling(peerId);
      handoffInProgress = false;
      syncState.code = code;
      syncState.status = "open";
      syncState.error = "";
      bindAudioSyncController();
      startHostHeartbeat();
      notifySyncUI();
      if (!silent) toast(`Sala creada: ${formatRoomCode(code)}`, "success", 3200);
      return { ok: true, code };
    } catch (err) {
      if (err?.message === "ID_TAKEN" && attempt < maxAttempts - 1) continue;
      handoffInProgress = false;
      failRoom(err?.message || "No se pudo crear la sala.");
      return { ok: false, error: syncState.error };
    }
  }
  handoffInProgress = false;
  failRoom("No se pudo reservar un código de sala libre.");
  return { ok: false, error: syncState.error };
}

export async function joinRoom(rawCode, { preserveChat = null, silent = false, retryOnFail = 0, isReconnect = false } = {}) {
  const code = normalizeRoomCode(rawCode);
  if (code.length !== 6) {
    toast("Escribe el código completo de 6 letras/números.", "error", 2800);
    return { ok: false, error: "Código incompleto" };
  }

  if (!isReconnect) {
    guestReconnectAttempts = 0;
  }
  leaveRoom({ silent: true, preserveHandoffFlag: retryOnFail > 0 || Boolean(preserveChat) || isReconnect });
  syncState.status = "connecting";
  syncState.role = "guest";
  syncState.code = code;
  syncState.error = "";
  syncState.peers = [];
  syncState.autoplayBlocked = false;
  if (Array.isArray(preserveChat) && preserveChat.length) {
    syncState.chatMessages = preserveChat.slice(-CHAT_MAX_MESSAGES);
  }
  clockSamples.length = 0;
  notifySyncUI();

  const guestPeerId = `sonora-g-${randomToken(8)}`;
  const hostPeerId = `${ROOM_PREFIX}${code.toLowerCase()}`;

  try {
    await openSignaling(guestPeerId);
  } catch (err) {
    if (retryOnFail > 0) {
      handoffTimer = setTimeout(() => {
        joinRoom(code, { preserveChat, silent, retryOnFail: retryOnFail - 1, isReconnect });
      }, 1200);
      return { ok: false, retrying: true };
    }
    handoffInProgress = false;
    failRoom(err?.message || "No se pudo conectar al enlace de salas.");
    return { ok: false, error: syncState.error };
  }

  const pc = new RTCPeerConnection(RTC_CONFIG);
  const connectionId = `dc_${randomToken(8)}`;
  const dc = pc.createDataChannel("sonora-sync", { ordered: true });
  hostConn = { pc, dc, connectionId, remoteDescReady: false, pendingCandidates: [] };

  connectTimeout = setTimeout(() => {
    if (hostConn?.pc !== pc) return;
    if (syncState.status === "connecting") {
      if (retryOnFail > 0) {
        joinRoom(code, { preserveChat, silent, retryOnFail: retryOnFail - 1, isReconnect });
      } else {
        handoffInProgress = false;
        failRoom(
          isReconnect
            ? "Se perdió la conexión con el anfitrión de la sala."
            : "La sala no respondió. Verifica que el código esté activo en el otro dispositivo."
        );
      }
    }
  }, retryOnFail > 0 ? 5000 : 12000);

  pc.onicecandidate = (ev) => {
    if (hostConn?.pc !== pc) return;
    if (ev.candidate) {
      sendSignal({
        type: "CANDIDATE",
        dst: hostPeerId,
        payload: { candidate: ev.candidate, type: "data", connectionId },
      });
    }
  };

  dc.onopen = () => {
    if (hostConn?.pc !== pc) return;
    clearTimeout(connectTimeout);
    connectTimeout = null;
    clearTimeout(guestReconnectTimer);
    guestReconnectTimer = null;
    guestReconnectAttempts = 0;
    handoffInProgress = false;
    syncState.status = "open";
    syncState.error = "";
    bindAudioSyncController();
    sendToHost({ t: "hello", name: syncState.deviceName || defaultDeviceName() });
    startGuestTimers();
    notifySyncUI();
    if (!silent) {
      toast(
        isReconnect
          ? `Conexión recuperada en la sala ${formatRoomCode(code)}`
          : `Conectado a la sala ${formatRoomCode(code)}`,
        "success",
        2800
      );
    }
  };

  dc.onmessage = (ev) => {
    if (hostConn?.pc !== pc) return;
    handleGuestDataMessage(ev.data);
  };

  dc.onclose = () => {
    if (hostConn?.pc !== pc) return;
    if (handoffInProgress) return;
    if (syncState.status === "open") {
      attemptGuestReconnect();
    }
  };

  pc.onconnectionstatechange = () => {
    if (hostConn?.pc !== pc) return;
    if (handoffInProgress) return;
    const st = pc.connectionState;
    if (st === "connected") {
      clearTimeout(guestReconnectTimer);
      guestReconnectTimer = null;
      return;
    }
    if (st === "failed" || st === "closed") {
      if (syncState.status === "open") {
        attemptGuestReconnect();
      } else if (syncState.status === "connecting") {
        if (retryOnFail > 0) {
          joinRoom(code, { preserveChat, silent, retryOnFail: retryOnFail - 1, isReconnect });
        } else {
          failRoom(
            isReconnect
              ? "Se perdió la conexión con el anfitrión de la sala."
              : "No se pudo enlazar con la sala (red o firewall restrictivo). Prueba en el mismo Wi-Fi o intenta de nuevo."
          );
        }
      }
    }
  };

  try {
    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    sendSignal({
      type: "OFFER",
      dst: hostPeerId,
      payload: {
        sdp: pc.localDescription,
        type: "data",
        connectionId,
        label: "sonora-sync",
        serialization: "json",
        reliable: true,
      },
    });
    return { ok: true, code };
  } catch {
    handoffInProgress = false;
    failRoom("No se pudo iniciar la conexión con la sala.");
    return { ok: false, error: syncState.error };
  }
}

function attemptGuestReconnect() {
  if (handoffInProgress || guestReconnectTimer) return;
  if (syncState.role !== "guest" || !syncState.code) return;
  if (guestReconnectAttempts >= GUEST_MAX_RECONNECT_ATTEMPTS) {
    guestReconnectAttempts = 0;
    failRoom("Se perdió la conexión con el anfitrión de la sala.");
    return;
  }
  const code = syncState.code;
  const preserveChat = syncState.chatMessages.slice(-CHAT_MAX_MESSAGES);
  guestReconnectAttempts += 1;
  const delayMs = guestReconnectAttempts === 1 ? 1100 : guestReconnectAttempts === 2 ? 2200 : 3500;
  if (guestReconnectAttempts === 1) {
    toast("Reconectando con la sala…", "info", 2200);
  }
  guestReconnectTimer = setTimeout(() => {
    guestReconnectTimer = null;
    if (handoffInProgress) return;
    joinRoom(code, {
      preserveChat,
      silent: guestReconnectAttempts > 1,
      retryOnFail: Math.max(0, GUEST_MAX_RECONNECT_ATTEMPTS - guestReconnectAttempts),
      isReconnect: true,
    });
  }, delayMs);
}

/* --------------------- Sonora Chat, Expulsión y Relevo ---------------------- */

export function sendTypingIndicator() {
  if (syncState.status !== "open") return;
  const now = Date.now();
  if (now - lastTypingSentAt < 2000) return;
  lastTypingSentAt = now;
  const senderName = syncState.deviceName || defaultDeviceName();
  const payload = { t: "chat-typing", senderId: myPeerId, senderName };
  if (syncState.role === "host") {
    broadcastRaw(payload);
  } else if (hostConn?.dc?.readyState === "open") {
    try {
      hostConn.dc.send(JSON.stringify(payload));
    } catch {
      /* noop */
    }
  }
}

export function toggleChatReaction(msgId, emoji) {
  if (syncState.status !== "open" || !msgId || !emoji) return false;
  const cleanId = String(msgId);
  const cleanEmoji = String(emoji).slice(0, 8);
  if (!applyChatReaction(cleanId, cleanEmoji, myPeerId)) return false;
  const payload = { t: "chat-react", msgId: cleanId, emoji: cleanEmoji, senderId: myPeerId };
  if (syncState.role === "host") {
    broadcastRaw(payload);
  } else if (hostConn?.dc?.readyState === "open") {
    try {
      hostConn.dc.send(JSON.stringify(payload));
    } catch {
      /* noop */
    }
  }
  return true;
}

export function sendChatMessage({ text = "", sticker = "" } = {}) {
  if (syncState.status !== "open") {
    return { ok: false, error: "Conéctate primero a una sala." };
  }
  const isSticker = Boolean(sticker);
  let msg = null;
  const senderName = syncState.deviceName || defaultDeviceName();

  if (isSticker) {
    const check = validateStickerPayload(sticker);
    if (!check.valid) return { ok: false, error: check.reason };
    msg = {
      id: `m_${Date.now().toString(36)}_${randomToken(6)}`,
      senderId: myPeerId,
      senderName,
      kind: "sticker",
      text: "",
      sticker: check.sticker,
      ts: Date.now(),
    };
  } else {
    const check = validateChatText(text);
    if (!check.valid) return { ok: false, error: check.reason };
    msg = {
      id: `m_${Date.now().toString(36)}_${randomToken(6)}`,
      senderId: myPeerId,
      senderName,
      kind: "text",
      text: check.text,
      sticker: "",
      ts: Date.now(),
    };
  }

  if (syncState.role === "host") {
    appendChatMessage(msg, { isSelf: true });
    broadcastRaw({ t: "chat", msg });
    return { ok: true, message: msg };
  }

  const sent = sendToHost({ t: "chat", msg });
  if (!sent) return { ok: false, error: "No se pudo enviar el mensaje." };
  appendChatMessage(msg, { isSelf: true });
  return { ok: true, message: msg };
}

export function markChatRead() {
  if (syncState.unreadChat === 0) return;
  syncState.unreadChat = 0;
  notifySyncUI();
}

export function clearChatMessages() {
  syncState.chatMessages = [];
  syncState.unreadChat = 0;
  notifySyncUI();
}

export function kickPeer(peerId) {
  if (syncState.role !== "host" || syncState.status !== "open") return false;
  const entry = connections.get(peerId);
  if (!entry) return false;
  const targetName = entry.name || "Invitado";
  try {
    entry.dc?.send(JSON.stringify({ t: "kicked", by: syncState.deviceName || "el anfitrión" }));
  } catch {
    /* noop */
  }
  pushSystemChatMessage(`${targetName} fue retirado de la sala`, { broadcast: true });
  setTimeout(() => {
    closePeerEntry(peerId);
    refreshHostPeersList();
    broadcastPeerList();
    notifySyncUI();
  }, 140);
  toast(`${targetName} fue retirado de la sala`, "info", 2400);
  return true;
}

export function transferHost(targetPeerId = "", { andLeave = false } = {}) {
  if (syncState.role !== "host" || syncState.status !== "open") return false;
  const openEntries = [...connections.values()].filter((e) => e.dc && e.dc.readyState === "open");
  if (!openEntries.length) {
    toast("No hay otros equipos en la sala para pasar el relevo.", "info", 2400);
    return false;
  }
  const target = (targetPeerId && connections.get(targetPeerId)) || openEntries[0];
  if (!target || !target.dc || target.dc.readyState !== "open") return false;

  const newCode = generateRoomCode();
  const hostName = syncState.deviceName || defaultDeviceName();
  const targetName = target.name || "Invitado";
  const preserveChat = syncState.chatMessages.slice(-30);
  const sysMsg = {
    id: `sys_${Date.now().toString(36)}_${randomToken(5)}`,
    senderId: "system",
    senderName: "Sonora",
    kind: "system",
    text: `${hostName} pasó el relevo de anfitrión a ${targetName}`,
    sticker: "",
    ts: Date.now(),
  };
  preserveChat.push(sysMsg);

  handoffInProgress = true;
  broadcastRaw({
    t: "handoff",
    newHostId: target.id,
    newHostName: targetName,
    fromName: hostName,
    newCode,
    djOnly: syncState.djOnly,
    chatHistory: preserveChat,
  });

  clearTimeout(handoffTimer);
  handoffTimer = setTimeout(() => {
    if (andLeave) {
      handoffInProgress = false;
      leaveRoom({ silent: true });
      toast(`Saliste y pasaste el relevo a ${targetName}`, "success", 3000);
    } else {
      toast(`Relevo pasado a ${targetName}. Reconectando como invitado…`, "info", 2800);
      joinRoom(newCode, { preserveChat, silent: true, retryOnFail: 3 });
    }
  }, 240);
  return true;
}

function handleGuestHandoff(msg) {
  const newCode = normalizeRoomCode(msg.newCode);
  if (newCode.length !== 6) return;
  const preserveChat = Array.isArray(msg.chatHistory) ? msg.chatHistory.slice(-30) : syncState.chatMessages.slice(-30);
  const amNewHost = msg.newHostId === myPeerId;

  handoffInProgress = true;
  clearTimeout(handoffTimer);

  if (amNewHost) {
    toast("Ahora eres el anfitrión de la sala", "success", 3200);
    handoffTimer = setTimeout(() => {
      createRoom({ fixedCode: newCode, preserveChat, djOnly: Boolean(msg.djOnly), silent: true });
    }, 180);
  } else {
    const newHostName = String(msg.newHostName || "otro equipo").slice(0, 24);
    toast(`${newHostName} ahora es el anfitrión. Reconectando…`, "info", 2800);
    handoffTimer = setTimeout(() => {
      joinRoom(newCode, { preserveChat, silent: true, retryOnFail: 3 });
    }, 950);
  }
}

export function resyncNow() {
  if (syncState.status !== "open") return;
  if (syncState.role === "guest") {
    syncState.autoplayBlocked = false;
    sendClockPing();
    sendToHost({ t: "request-sync" });
    if (latestRoomSnapshot) {
      triggerGuestPlayAtExpected(latestRoomSnapshot);
    }
    toast("Emparejando sonido con la sala…", "info", 1800);
  } else if (syncState.role === "host") {
    broadcastState("manual-resync");
    toast("Sincronización enviada a todos los equipos", "info", 2000);
  }
}

export function unlockGuestAudio() {
  syncState.autoplayBlocked = false;
  if (latestRoomSnapshot) {
    triggerGuestPlayAtExpected(latestRoomSnapshot);
  } else {
    resyncNow();
  }
  notifySyncUI();
}

export function leaveRoom({ silent = false, preserveHandoffFlag = false } = {}) {
  const wasActive = syncState.status === "open" || syncState.status === "connecting";
  clearTimeout(connectTimeout);
  connectTimeout = null;
  clearTimeout(hostReconnectTimer);
  hostReconnectTimer = null;
  clearTimeout(guestReconnectTimer);
  guestReconnectTimer = null;
  if (!preserveHandoffFlag) {
    clearTimeout(handoffTimer);
    handoffTimer = null;
    handoffInProgress = false;
    guestReconnectAttempts = 0;
  }
  stopGuestTimers();
  stopHostHeartbeat();
  stopWsHeartbeat();
  setSyncController(null);

  for (const id of [...connections.keys()]) closePeerEntry(id);
  if (hostConn) {
    const oldConn = hostConn;
    hostConn = null;
    try {
      if (oldConn.dc) {
        oldConn.dc.onopen = null;
        oldConn.dc.onmessage = null;
        oldConn.dc.onclose = null;
        oldConn.dc.close();
      }
    } catch {
      /* noop */
    }
    try {
      if (oldConn.pc) {
        oldConn.pc.onicecandidate = null;
        oldConn.pc.onconnectionstatechange = null;
        oldConn.pc.close();
      }
    } catch {
      /* noop */
    }
  }
  if (ws) {
    try {
      ws.close();
    } catch {
      /* noop */
    }
    ws = null;
  }

  // Restaurar velocidad normal al salir
  const deck = getAudioElement();
  if (deck && deck.playbackRate !== 1.0) {
    try {
      deck.playbackRate = 1.0;
    } catch {
      /* noop */
    }
  }

  latestRoomSnapshot = null;
  clockSamples.length = 0;
  syncState.status = "idle";
  syncState.role = "none";
  syncState.code = "";
  syncState.djOnly = false;
  syncState.rttMs = null;
  syncState.clockOffsetMs = 0;
  syncState.lastDriftMs = 0;
  syncState.autoplayBlocked = false;
  syncState.error = "";
  syncState.peers = [];
  syncState.chatMessages = [];
  syncState.unreadChat = 0;
  notifySyncUI();

  if (wasActive && !silent) {
    toast("Saliste de la sala", "info", 2200);
  }
}

function failRoom(message) {
  leaveRoom({ silent: true });
  syncState.status = "error";
  syncState.error = message;
  notifySyncUI();
  toast(message, "error", 4000);
}

function startHostHeartbeat() {
  stopHostHeartbeat();
  hostHeartbeatTimer = setInterval(() => {
    if (syncState.role === "host" && syncState.status === "open" && connections.size > 0) {
      broadcastState("heartbeat");
    }
  }, 3000);
}

function stopHostHeartbeat() {
  if (hostHeartbeatTimer) {
    clearInterval(hostHeartbeatTimer);
    hostHeartbeatTimer = null;
  }
}

/* ----------------------------- Puente con audio.js -------------------------- */

function bindAudioSyncController() {
  setSyncController({
    interceptAction(action, payload = {}) {
      if (syncState.status !== "open") return false;
      if (syncState.role === "host") return false; // El anfitrión ejecuta localmente y difunde
      if (syncState.role === "guest") {
        if (syncState.djOnly) {
          toast("Modo DJ activo: solo el anfitrión controla la sala", "info", 2400);
          return true;
        }
        const msg = { t: "cmd", action };
        if (payload.seconds != null) msg.seconds = payload.seconds;
        if (payload.index != null) msg.index = payload.index;
        if (payload.track) msg.track = slimTrack(payload.track);
        if (Array.isArray(payload.list)) {
          // Ventana centrada desde la canción elegida para que listas de +25 canciones no corten la selección.
          const startIdx = clamp(Math.trunc(Number(payload.index) || 0), 0, Math.max(0, payload.list.length - 1));
          msg.list = payload.list.slice(startIdx, startIdx + 25).map(slimTrack).filter(Boolean);
          msg.index = 0;
        }
        sendToHost(msg);
        return true;
      }
      return false;
    },
    shouldSuppressAutoAdvance() {
      return syncState.status === "open" && syncState.role === "guest";
    },
    onAudioTimeUpdate() {
      // Mantiene sincronía activa en segundo plano (móvil bloqueado) usando el pulso del propio audio,
      // ya que Android/iOS duermen setInterval pero mantienen timeupdate vivo mientras suena música.
      if (syncState.status !== "open") return;
      const now = Date.now();
      if (syncState.role === "guest") {
        if (now - lastAudioDriftTickMs >= 900) {
          lastAudioDriftTickMs = now;
          applyDriftCorrection({ forceSeek: false });
        }
        if (now - lastAudioPingMs >= 6000) {
          sendClockPing();
        }
      } else if (syncState.role === "host" && connections.size > 0) {
        if (now - lastHostBroadcastMs >= 3500) {
          broadcastState("heartbeat");
        }
      }
    },
    onLocalStateChanged(reason) {
      if (suppressLocalBroadcast) return;
      if (syncState.status !== "open" || syncState.role !== "host") return;
      if (connections.size === 0) return;
      broadcastState(reason, { leadMs: 0 });
    },
  });
}

let lifecycleBound = false;

function bindBackgroundResync() {
  if (lifecycleBound || typeof document === "undefined") return;
  lifecycleBound = true;
  const handleWake = () => {
    if (document.visibilityState && document.visibilityState !== "visible") return;
    if (syncState.status !== "open") return;
    if (syncState.role === "guest") {
      const pcState = hostConn?.pc?.connectionState || "";
      const dcOpen = Boolean(hostConn?.dc && hostConn.dc.readyState === "open");
      if (!dcOpen || pcState === "failed" || pcState === "closed") {
        attemptGuestReconnect();
        return;
      }
      sendClockPing();
      sendToHost({ t: "request-sync" });
      applyDriftCorrection({ forceSeek: false });
    } else if (syncState.role === "host") {
      if (connections.size > 0) broadcastState("heartbeat");
      if (!ws || ws.readyState === WebSocket.CLOSED) scheduleHostSignalingReconnect();
    }
  };
  document.addEventListener("visibilitychange", handleWake);
  window.addEventListener("pageshow", handleWake);
  window.addEventListener("focus", handleWake);
}

export function initSync() {
  bindBackgroundResync();
  bindVideoSyncController();
  // Revisa si llegaron desde un enlace/QR con ?room=XXXXXX
  try {
    const params = new URLSearchParams(window.location.search);
    const roomParam = normalizeRoomCode(params.get("room") || "");
    if (roomParam.length === 6) {
      params.delete("room");
      const cleanSearch = params.toString();
      const cleanUrl = `${location.pathname}${cleanSearch ? "?" + cleanSearch : ""}${location.hash}`;
      history.replaceState(null, "", cleanUrl);
      emit("sync:open-prefill", { code: roomParam });
    }
  } catch {
    /* noop */
  }
}

/* ----------------------------- Ver juntos (Video en Sala Sonora) ----------------------------- */

function buildVideoSnapshot(reason = "video-sync") {
  const v = videoState.currentVideo;
  const el = getVideoElement();
  if (!v?.id) return null;
  return {
    t: "video-state",
    reason,
    video: {
      id: v.id,
      title: v.title || "Video",
      channel: v.channel || "YouTube",
      duration: v.duration || 0,
      thumbnail: v.thumbnail || `https://i.ytimg.com/vi/${v.id}/hqdefault.jpg`,
    },
    playing: Boolean(el && !el.paused && !el.ended),
    positionSec: Number((el?.currentTime || 0).toFixed(2)),
    hostMs: Date.now(),
  };
}

function sendVideoSnapshotTo(entry, reason = "resync") {
  const snap = buildVideoSnapshot(reason);
  if (!snap || !entry?.dc || entry.dc.readyState !== "open") return;
  try {
    entry.dc.send(JSON.stringify(snap));
  } catch {
    /* noop */
  }
}

function broadcastVideoState(reason = "video-sync") {
  if (syncState.status !== "open" || syncState.role !== "host") return;
  const snap = buildVideoSnapshot(reason);
  if (!snap) return;
  broadcastRaw(snap);
}

function handleHostVideoCommand(msg) {
  const el = getVideoElement();
  if (msg.action === "load" && msg.video?.id) {
    setZone("video", { view: "video-watch" });
    applyVideoSyncPlayback({ video: msg.video, playing: true, positionSec: Number(msg.positionSec) || 0 });
    setTimeout(() => broadcastVideoState("load"), 350);
    return;
  }
  if (!el || !videoState.currentVideo) return;
  if (msg.action === "play") {
    el.play().catch(() => {});
  } else if (msg.action === "pause") {
    el.pause();
  } else if (msg.action === "seek" && Number.isFinite(Number(msg.positionSec))) {
    el.currentTime = Math.max(0, Number(msg.positionSec));
  }
  broadcastVideoState(msg.action || "cmd");
}

function handleGuestVideoState(msg) {
  const nowHost = Date.now() + (syncState.clockOffsetMs || 0);
  const elapsedSec = msg.playing ? Math.max(0, (nowHost - (Number(msg.hostMs) || nowHost)) / 1000) : 0;
  const targetSec = Math.max(0, (Number(msg.positionSec) || 0) + elapsedSec);
  if (videoState.zone !== "video" || videoState.view !== "video-watch") {
    setZone("video", { view: "video-watch" });
  }
  applyVideoSyncPlayback({
    video: msg.video,
    playing: Boolean(msg.playing),
    positionSec: targetSec,
  });
  updateWatchPartyBanner();
}

function updateWatchPartyBanner() {
  const box = document.getElementById("vwWatchPartyBox");
  const status = document.getElementById("vwWatchPartyStatus");
  if (!box) return;
  const inRoom = syncState.status === "open";
  box.hidden = !inRoom;
  if (inRoom && status) {
    const count = 1 + (syncState.peers?.length || 0);
    status.textContent = `Sala ${formatRoomCode(syncState.code)} · ${count} dispositivo(s) viendo juntos. Cada quien puede ajustar su calidad (360p/720p).`;
  }
}

export function requestVideoResync() {
  if (syncState.status !== "open") return;
  if (syncState.role === "guest") {
    sendToHost({ t: "request-sync" });
    toast("Resincronizando video con la sala…", "info", 1800);
  } else if (syncState.role === "host") {
    broadcastVideoState("resync");
    toast("Sincronización enviada a todos los dispositivos.", "success", 1800);
  }
}

function bindVideoSyncController() {
  setVideoSyncController({
    isInRoom() {
      return syncState.status === "open";
    },
    onLocalVideoLoad(video) {
      updateWatchPartyBanner();
      if (syncState.status !== "open") return true;
      if (syncState.role === "host") {
        setTimeout(() => broadcastVideoState("load"), 350);
        return true;
      }
      if (syncState.role === "guest") {
        if (syncState.djOnly) {
          toast("Modo DJ activo: solo el anfitrión controla el video de la sala.", "info", 2400);
          return false;
        }
        sendToHost({ t: "video-cmd", action: "load", video, positionSec: 0 });
        return false;
      }
      return true;
    },
    onLocalVideoEvent(kind) {
      updateWatchPartyBanner();
      if (syncState.status !== "open") return;
      const el = getVideoElement();
      if (syncState.role === "host") {
        broadcastVideoState(kind);
      } else if (syncState.role === "guest") {
        if (syncState.djOnly) return;
        sendToHost({
          t: "video-cmd",
          action: kind,
          positionSec: Number((el?.currentTime || 0).toFixed(2)),
        });
      }
    },
  });

  document.addEventListener("click", (ev) => {
    if (ev.target.closest("#vwResyncBtn")) {
      requestVideoResync();
    } else if (ev.target.closest("#vwOpenChatBtn")) {
      emit("chat:open");
      document.querySelector("[data-chat-toggle], #chatFabBtn, #mobileChatBtn")?.click();
    }
  });
}
