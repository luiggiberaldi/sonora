// Sonora — Conector ligero con Estación Sonora (Cloudflare Workers + D1).
// Corre en segundo plano sin frenar el arranque ni afectar la calidad de audio.

import { APP_VERSION, STATION_API_URL, STORAGE_PREFIX } from "./config.js";
import { getBackendBase } from "./api.js";
import { on } from "./bus.js";
import { currentTrack, getAudioElement } from "./audio.js";
import { pauseVideoIfPlaying } from "./video-player.js";
import { toast } from "./ui.js";

const KEY_CACHE = `${STORAGE_PREFIX}station_cache`;
const KEY_WEB_ID = `${STORAGE_PREFIX}station_device_id`;
const KEY_LICENSE_CODE = `${STORAGE_PREFIX}station_license_code`;
const KEY_USER_NAME = `${STORAGE_PREFIX}station_user_name`;
const KEY_SYNC_NAME = `${STORAGE_PREFIX}sync_device_name`;
const HEARTBEAT_MS = 30000;

let deviceHash = "";
let heartbeatTimer = null;
let stationState = {
  ready: false,
  allowed: true,
  reason: "ok",
  videoAllowed: false,
  videoLockedMode: "hidden",
  videoLockedMessage: "Zona Video está disponible en el Plan Full. Escribe al administrador para activarla.",
  daysLeft: null,
  showWarning: false,
  canAutoDemo: true,
  demoUsed: false,
  license: null,
  config: null,
  message: "",
  lastServerTime: 0,
  offlineMaxHours: 72,
};

function detectPlatform() {
  if (typeof window !== "undefined") {
    if (window.SonoraAndroid) return "android";
    if (window.pywebview || window.sonoraElectron) return "windows";
  }
  const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
  if (/Android/i.test(ua)) return "android";
  if (/Windows/i.test(ua) && (location.hostname === "127.0.0.1" || location.hostname === "localhost")) return "windows";
  return "web";
}

async function sha256Hex(text) {
  try {
    const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text || "")));
    return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
  } catch {
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return ("fallback-" + (h >>> 0).toString(16).padStart(8, "0") + "-" + text.length);
  }
}

async function resolveDeviceHash() {
  if (deviceHash) return deviceHash;
  // 1. Android APK nativo (ANDROID_ID cifrado, sobrevive reinstalación)
  try {
    if (window.SonoraAndroid?.getDeviceId) {
      const nativeId = String(window.SonoraAndroid.getDeviceId() || "").trim();
      if (nativeId.length >= 16) {
        deviceHash = nativeId;
        return deviceHash;
      }
    }
  } catch {
    // fallback
  }
  // 2. Windows .exe / PC local (MachineGuid cifrado vía backend local)
  try {
    const base = getBackendBase();
    const res = await fetch(`${base}/api/device-id`, { cache: "no-store" });
    if (res.ok) {
      const data = await res.json();
      if (data?.device_hash && String(data.device_hash).length >= 16) {
        deviceHash = String(data.device_hash);
        return deviceHash;
      }
    }
  } catch {
    // fallback web
  }
  // 3. Web/PWA persistente
  let webId = "";
  try {
    webId = localStorage.getItem(KEY_WEB_ID) || "";
    if (!webId) {
      webId = crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem(KEY_WEB_ID, webId);
    }
  } catch {
    webId = `ephemeral-${Date.now()}`;
  }
  deviceHash = await sha256Hex(`sonora-web:${webId}`);
  return deviceHash;
}

function readStoredName() {
  try {
    return (
      localStorage.getItem(KEY_USER_NAME) ||
      localStorage.getItem(KEY_SYNC_NAME) ||
      ""
    ).trim();
  } catch {
    return "";
  }
}

function saveStoredName(name) {
  const clean = String(name || "").trim().slice(0, 60);
  if (!clean) return;
  try {
    localStorage.setItem(KEY_USER_NAME, clean);
    if (!localStorage.getItem(KEY_SYNC_NAME)) {
      localStorage.setItem(KEY_SYNC_NAME, clean);
    }
  } catch {
    // noop
  }
}

function readStoredCode() {
  try {
    return (localStorage.getItem(KEY_LICENSE_CODE) || "").trim();
  } catch {
    return "";
  }
}

function saveStoredCode(code) {
  const clean = String(code || "").trim().toUpperCase();
  if (!clean) return;
  try {
    localStorage.setItem(KEY_LICENSE_CODE, clean);
  } catch {
    // noop
  }
}

function readCache() {
  try {
    return JSON.parse(localStorage.getItem(KEY_CACHE) || "null");
  } catch {
    return null;
  }
}

function writeCache(data) {
  try {
    localStorage.setItem(
      KEY_CACHE,
      JSON.stringify({
        allowed: Boolean(data.allowed),
        reason: data.reason || "ok",
        videoAllowed: Boolean(data.video_allowed),
        videoLockedMode: data.config?.video_locked_mode || "hidden",
        videoLockedMessage: data.config?.video_locked_message || "",
        plan: data.license?.plan || "",
        code: data.license?.code || "",
        expiresAt: data.license?.expires_at || null,
        serverTime: Number(data.server_time) || Date.now(),
        savedAt: Date.now(),
        offlineMaxHours: Number(data.offline_max_hours) || 72,
        config: data.config || null,
      })
    );
  } catch {
    // noop
  }
}

export function isStationVideoAllowed() {
  return Boolean(stationState.videoAllowed);
}

export function getStationVideoLockMessage() {
  return (
    stationState.videoLockedMessage ||
    "Zona Video está disponible en el Plan Full. Escribe al administrador para activarla."
  );
}

export function getStationState() {
  return { ...stationState };
}

function applyVideoGateUI() {
  const root = document.documentElement;
  if (stationState.videoAllowed) {
    root.dataset.stationVideo = "allowed";
    return;
  }
  const mode = stationState.videoLockedMode === "locked" ? "locked" : "hidden";
  root.dataset.stationVideo = mode;

  // Si estaba dentro de Zona Video y el dueño la apagó, regresar limpio a Música
  if (root.dataset.zone === "video") {
    try {
      pauseVideoIfPlaying();
    } catch {
      // noop
    }
    const musicBtn = document.querySelector('[data-zone-switch="music"]');
    if (musicBtn instanceof HTMLElement) musicBtn.click();
  }
}

function pauseAllMedia() {
  try {
    const audio = getAudioElement?.();
    if (audio && !audio.paused) audio.pause();
  } catch {
    // noop
  }
  try {
    pauseVideoIfPlaying?.();
  } catch {
    // noop
  }
}

function renderWarningPill() {
  let pill = document.getElementById("stationWarnPill");
  if (!stationState.allowed || !stationState.showWarning || stationState.daysLeft === null) {
    if (pill) pill.remove();
    return;
  }
  if (!pill) {
    pill = document.createElement("button");
    pill.id = "stationWarnPill";
    pill.type = "button";
    pill.className = "station-warn-pill";
    pill.addEventListener("click", () => openStationGate(true));
    document.body.appendChild(pill);
  }
  const cfg = stationState.config || {};
  const isDemo = stationState.license?.plan === "demo";
  const d = stationState.daysLeft;
  if (isDemo) {
    pill.textContent = d <= 1 ? "Prueba: te queda 1 día · Activar llave" : `Prueba: te quedan ${d} días`;
  } else {
    const price = cfg.monthly_price_usd ?? 2;
    const rate = cfg.monthly_rate_label || "tasa BCV";
    const day = cfg.billing_day || 27;
    pill.textContent = `Tu mensualidad ($${price} ${rate}) vence el ${day}`;
  }
}

function ensureGateElement() {
  let gate = document.getElementById("stationGate");
  if (gate) return gate;
  gate = document.createElement("div");
  gate.id = "stationGate";
  gate.className = "station-gate";
  gate.setAttribute("role", "dialog");
  gate.setAttribute("aria-modal", "true");
  gate.setAttribute("aria-labelledby", "stationGateTitle");
  gate.innerHTML = `
    <div class="station-gate-card">
      <div class="station-gate-head">
        <div class="station-gate-logo">S</div>
        <div>
          <h2 id="stationGateTitle">Bienvenido a Sonora</h2>
          <p id="stationGateSub" class="station-gate-sub"></p>
        </div>
      </div>
      <div id="stationGateNotice" class="station-gate-notice"></div>

      <div id="stationNameField" class="station-field">
        <label for="stationNameInput">Tu nombre o apodo</label>
        <input id="stationNameInput" class="station-input" type="text" maxlength="60" placeholder="Ej. Carlos Pérez" autocomplete="name" />
      </div>

      <button id="stationDemoBtn" class="station-btn station-btn--primary" type="button" hidden>
        Iniciar prueba gratis
      </button>

      <div id="stationKeyBlock" class="station-key-block">
        <div class="station-field">
          <label for="stationKeyInput">Llave de acceso</label>
          <input id="stationKeyInput" class="station-input" type="text" maxlength="32" placeholder="Ej. SONORA-XXXX-XXXX" autocomplete="off" />
        </div>
        <button id="stationActivateBtn" class="station-btn station-btn--secondary" type="button">
          Activar llave
        </button>
      </div>

      <div class="station-gate-actions">
        <a id="stationWhatsappBtn" class="station-btn station-btn--whatsapp" target="_blank" rel="noopener" hidden>
          Escribir por WhatsApp para renovar
        </a>
        <button id="stationRetryBtn" class="station-btn station-btn--ghost" type="button">
          Reintentar conexión
        </button>
        <button id="stationCloseBtn" class="station-btn station-btn--ghost" type="button" hidden>
          Cerrar
        </button>
      </div>
      <p id="stationGateError" class="station-gate-err" aria-live="polite"></p>
      <p class="station-gate-safe">Tus favoritos, listas y descargas locales permanecen intactos en este dispositivo.</p>
    </div>
  `;
  document.body.appendChild(gate);

  gate.querySelector("#stationDemoBtn").addEventListener("click", handleStartDemoClick);
  gate.querySelector("#stationActivateBtn").addEventListener("click", handleActivateClick);
  gate.querySelector("#stationRetryBtn").addEventListener("click", () => sendHeartbeat(true));
  gate.querySelector("#stationCloseBtn").addEventListener("click", () => {
    if (stationState.allowed) gate.classList.remove("is-open");
  });
  gate.querySelector("#stationKeyInput").addEventListener("keydown", (e) => {
    if (e.key === "Enter") handleActivateClick();
  });
  return gate;
}

export function openStationGate(allowClose = false) {
  const gate = ensureGateElement();
  const title = gate.querySelector("#stationGateTitle");
  const sub = gate.querySelector("#stationGateSub");
  const notice = gate.querySelector("#stationGateNotice");
  const nameField = gate.querySelector("#stationNameField");
  const nameInput = gate.querySelector("#stationNameInput");
  const demoBtn = gate.querySelector("#stationDemoBtn");
  const keyBlock = gate.querySelector("#stationKeyBlock");
  const keyInput = gate.querySelector("#stationKeyInput");
  const waBtn = gate.querySelector("#stationWhatsappBtn");
  const closeBtn = gate.querySelector("#stationCloseBtn");
  const errEl = gate.querySelector("#stationGateError");

  errEl.textContent = "";
  const cfg = stationState.config || {};
  const price = cfg.monthly_price_usd ?? 2;
  const rate = cfg.monthly_rate_label || "tasa BCV";
  const day = cfg.billing_day || 27;
  const demoDays = cfg.demo_days || 7;

  if (!nameInput.value.trim()) {
    nameInput.value = readStoredName();
  }
  if (!keyInput.value.trim() && stationState.license?.code && !stationState.license.code.startsWith("DEMO-")) {
    keyInput.value = stationState.license.code;
  }

  const reason = stationState.reason;
  const needName = cfg.require_name !== false;
  nameField.hidden = !needName && reason !== "need_name";
  demoBtn.hidden = !(stationState.canAutoDemo && (reason === "onboarding" || reason === "need_name"));
  demoBtn.textContent = `Iniciar prueba gratis (${demoDays} días)`;
  keyBlock.hidden = reason === "maintenance" || reason === "update_required" || reason === "need_name";
  closeBtn.hidden = !(allowClose && stationState.allowed);

  if (reason === "banned") {
    title.textContent = "Acceso suspendido";
    sub.textContent = "Tu acceso fue pausado por el administrador.";
    notice.textContent = stationState.message || "Contacta al administrador si crees que es un error.";
  } else if (reason === "maintenance") {
    title.textContent = "Sonora en mantenimiento";
    sub.textContent = "Volvemos muy pronto.";
    notice.textContent = stationState.message || "Estamos haciendo un ajuste breve.";
  } else if (reason === "update_required") {
    title.textContent = "Actualización requerida";
    sub.textContent = `Versión mínima: ${cfg.min_version || ""}`;
    notice.textContent = stationState.message || "Actualiza Sonora a la última versión para continuar.";
  } else if (reason === "demo_expired") {
    title.textContent = `Tu prueba de ${demoDays} días terminó`;
    sub.textContent = `Mensualidad: $${price} ${rate} · Corte día ${day}`;
    notice.textContent = cfg.payment_instructions || `Activa tu mensualidad ($${price} ${rate}, pago los ${day} de cada mes) o ingresa tu llave de acceso.`;
  } else if (reason === "subscription_expired") {
    title.textContent = `Tu mensualidad venció el ${day}`;
    sub.textContent = `Tarifa: $${price} ${rate}`;
    notice.textContent = cfg.payment_instructions || `Renueva tu mensualidad ($${price} ${rate}) para reactivar Sonora al instante sin cambiar tu llave.`;
  } else if (reason === "offline_expired") {
    title.textContent = "Conéctate un momento a internet";
    sub.textContent = "Validación de licencia pendiente";
    notice.textContent = "Pasaste el límite de horas sin conexión. Conéctate brevemente a internet para validar tu acceso y seguir escuchando offline.";
  } else if (reason === "need_name") {
    title.textContent = "¿Cómo te llamas?";
    sub.textContent = "Para identificar tu dispositivo en Sonora";
    notice.textContent = "Escribe tu nombre o apodo para continuar.";
  } else {
    title.textContent = "Bienvenido a Sonora";
    sub.textContent = stationState.canAutoDemo
      ? `Prueba gratis por ${demoDays} días o ingresa tu llave`
      : `Mensualidad: $${price} ${rate} · Corte día ${day}`;
    notice.textContent = stationState.canAutoDemo
      ? `Disfruta música en máxima calidad durante ${demoDays} días gratis. Luego: $${price} ${rate} los ${day} de cada mes.`
      : cfg.payment_instructions || "Ingresa tu llave de acceso para continuar.";
  }

  const wa = String(cfg.whatsapp_number || "").replace(/\D/g, "");
  if (wa) {
    const myName = nameInput.value.trim() || readStoredName() || "usuario";
    const myCode = stationState.license?.code || readStoredCode() || "";
    const msg = encodeURIComponent(`Hola, quiero activar/renovar mi Sonora ($${price} ${rate}). Nombre: ${myName}${myCode ? " · Llave: " + myCode : ""}`);
    waBtn.href = `https://wa.me/${wa}?text=${msg}`;
    waBtn.hidden = false;
  } else {
    waBtn.hidden = true;
  }

  gate.classList.add("is-open");
}

function closeStationGate() {
  const gate = document.getElementById("stationGate");
  if (gate) gate.classList.remove("is-open");
}

function applyDecision(data) {
  stationState = {
    ready: true,
    allowed: Boolean(data.allowed),
    reason: data.reason || (data.allowed ? "ok" : "onboarding"),
    videoAllowed: Boolean(data.video_allowed),
    videoLockedMode: data.config?.video_locked_mode || "hidden",
    videoLockedMessage: data.config?.video_locked_message || stationState.videoLockedMessage,
    daysLeft: data.days_left ?? null,
    showWarning: Boolean(data.show_warning),
    canAutoDemo: Boolean(data.can_auto_demo),
    demoUsed: Boolean(data.demo_used),
    license: data.license || null,
    config: data.config || null,
    message: data.message || "",
    lastServerTime: Number(data.server_time) || Date.now(),
    offlineMaxHours: Number(data.offline_max_hours) || 72,
  };

  if (data.license?.code) saveStoredCode(data.license.code);
  if (data.device_name) saveStoredName(data.device_name);
  writeCache(data);
  applyVideoGateUI();
  renderWarningPill();

  if (!stationState.allowed) {
    pauseAllMedia();
    openStationGate(false);
  } else {
    closeStationGate();
  }
}

function evaluateOfflineFallback() {
  const cached = readCache();
  if (!cached) {
    // Sin caché previa y sin internet: mantenemos Video oculto y no bloqueamos si nunca se validó offline
    applyVideoGateUI();
    return;
  }
  const now = Date.now();
  // Antitrampa de retroceso de reloj (> 5 min atrás respecto al último tiempo de servidor)
  if (cached.serverTime && now + 5 * 60000 < cached.serverTime) {
    stationState.allowed = false;
    stationState.reason = "offline_expired";
    stationState.videoAllowed = false;
    applyVideoGateUI();
    pauseAllMedia();
    openStationGate(false);
    return;
  }
  const elapsedHours = (now - (cached.savedAt || 0)) / 3600000;
  const expired = cached.expiresAt && now > cached.expiresAt;
  const tooLongOffline = elapsedHours > (cached.offlineMaxHours || 72);

  if (!cached.allowed || expired || tooLongOffline) {
    stationState.allowed = false;
    stationState.reason = !cached.allowed ? cached.reason : expired ? (cached.plan === "demo" ? "demo_expired" : "subscription_expired") : "offline_expired";
    stationState.videoAllowed = false;
    stationState.config = cached.config || null;
    applyVideoGateUI();
    pauseAllMedia();
    openStationGate(false);
    return;
  }

  stationState.allowed = true;
  stationState.videoAllowed = Boolean(cached.videoAllowed);
  stationState.videoLockedMode = cached.videoLockedMode || "hidden";
  stationState.videoLockedMessage = cached.videoLockedMessage || stationState.videoLockedMessage;
  stationState.config = cached.config || null;
  applyVideoGateUI();
}

async function handleStartDemoClick() {
  const gate = ensureGateElement();
  const errEl = gate.querySelector("#stationGateError");
  const name = gate.querySelector("#stationNameInput").value.trim();
  const btn = gate.querySelector("#stationDemoBtn");
  errEl.textContent = "";
  if (stationState.config?.require_name !== false && name.length < 2) {
    errEl.textContent = "Escribe tu nombre o apodo (mínimo 2 letras).";
    gate.querySelector("#stationNameInput").focus();
    return;
  }
  btn.disabled = true;
  try {
    saveStoredName(name);
    const hash = await resolveDeviceHash();
    const res = await fetch(`${STATION_API_URL}/api/station/start-demo`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_hash: hash,
        user_name: name,
        platform: detectPlatform(),
        app_version: APP_VERSION,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      errEl.textContent = data.message || "No se pudo iniciar la prueba gratis.";
      return;
    }
    applyDecision(data);
    toast(`¡Prueba gratis activada! Disfruta Sonora.`, "success", 3200);
  } catch {
    errEl.textContent = "Sin conexión con Estación Sonora. Revisa tu internet.";
  } finally {
    btn.disabled = false;
  }
}

async function handleActivateClick() {
  const gate = ensureGateElement();
  const errEl = gate.querySelector("#stationGateError");
  const name = gate.querySelector("#stationNameInput").value.trim();
  const code = gate.querySelector("#stationKeyInput").value.trim();
  const btn = gate.querySelector("#stationActivateBtn");
  errEl.textContent = "";
  if (code.length < 4) {
    errEl.textContent = "Escribe tu llave de acceso.";
    gate.querySelector("#stationKeyInput").focus();
    return;
  }
  btn.disabled = true;
  try {
    if (name) saveStoredName(name);
    const hash = await resolveDeviceHash();
    const res = await fetch(`${STATION_API_URL}/api/station/activate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_hash: hash,
        code,
        user_name: name || readStoredName(),
        platform: detectPlatform(),
        app_version: APP_VERSION,
      }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      errEl.textContent = data.message || "No se pudo activar esa llave.";
      return;
    }
    applyDecision(data);
    toast("¡Llave activada correctamente!", "success", 3200);
  } catch {
    errEl.textContent = "Sin conexión con Estación Sonora. Revisa tu internet.";
  } finally {
    btn.disabled = false;
  }
}

export async function sendHeartbeat(manual = false) {
  if (!STATION_API_URL) return;
  try {
    const hash = await resolveDeviceHash();
    const audio = getAudioElement?.();
    const track = currentTrack?.();
    const isPlaying = Boolean(audio && !audio.paused && track);
    const nowPlaying = isPlaying ? `${track.title || ""}${track.artist ? " — " + track.artist : ""}`.slice(0, 110) : "";

    const res = await fetch(`${STATION_API_URL}/api/station/heartbeat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        device_hash: hash,
        user_name: readStoredName(),
        platform: detectPlatform(),
        app_version: APP_VERSION,
        license_code: readStoredCode(),
        is_playing: isPlaying,
        now_playing: nowPlaying,
      }),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    if (data?.ok) {
      applyDecision(data);
      if (manual && data.allowed) toast("Conexión verificada.", "success", 2000);
    }
  } catch {
    evaluateOfflineFallback();
    if (manual) toast("Sin conexión con la Estación.", "info", 2200);
  }
}

export function initStation() {
  if (!STATION_API_URL) return;
  // Video apagado de fábrica hasta que la Estación confirme permiso
  document.documentElement.dataset.stationVideo = "hidden";

  // Aplicar caché local de inmediato (sin frenar arranque) y luego validar en vivo
  evaluateOfflineFallback();
  sendHeartbeat(false);

  if (heartbeatTimer) clearInterval(heartbeatTimer);
  heartbeatTimer = setInterval(() => {
    if (document.visibilityState !== "hidden") sendHeartbeat(false);
  }, HEARTBEAT_MS);

  window.addEventListener("online", () => sendHeartbeat(false));
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") sendHeartbeat(false);
  });

  // Validar también al cambiar de pista para que un baneo corte al instante al cambiar canción
  try {
    on("track:changed", () => sendHeartbeat(false));
  } catch {
    // noop
  }
}
