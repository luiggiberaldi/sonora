// Estación Sonora — Cloudflare Worker (API + Panel Privado)
// 100% configurable en vivo desde D1 (station_config), $0/mes, sin pausas.

import { ADMIN_HTML } from "./admin-ui.js";

const ONLINE_WINDOW_MS = 75 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const COOKIE_NAME = "sonora_station_session";
const VE_OFFSET_MS = -4 * 60 * 60 * 1000; // Venezuela UTC-4 (referencia BCV)
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/* ------------------------------ Utilidades ------------------------------ */

function json(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(),
      ...extraHeaders,
    },
  });
}

function corsHeaders() {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, PUT, PATCH, DELETE, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
  };
}

function toHex(buffer) {
  return [...new Uint8Array(buffer)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function fromHex(hex) {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text || ""));
  const hash = await crypto.subtle.digest("SHA-256", data);
  return toHex(hash);
}

function randomCode(prefix = "SONORA") {
  const buf = new Uint8Array(8);
  crypto.getRandomValues(buf);
  let raw = "";
  for (let i = 0; i < 8; i++) raw += CODE_ALPHABET[buf[i] % CODE_ALPHABET.length];
  return `${prefix}-${raw.slice(0, 4)}-${raw.slice(4)}`;
}

function cleanCode(raw) {
  return String(raw || "")
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9-]/g, "")
    .slice(0, 32);
}

function cleanText(raw, max = 80) {
  return String(raw || "").trim().slice(0, max);
}

function compareVersions(a, b) {
  const pa = String(a || "").replace(/^v/i, "").split(/[-+]/)[0].split(".").map((n) => parseInt(n, 10) || 0);
  const pb = String(b || "").replace(/^v/i, "").split(/[-+]/)[0].split(".").map((n) => parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va > vb) return 1;
    if (va < vb) return -1;
  }
  return 0;
}

/**
 * Calcula la fecha de vencimiento alineada al día de corte fijo (ej. día 27 a las 23:59:59 UTC-4).
 */
function computeNextBillingDate(baseMs, billingDay = 27, monthsToAdd = 1, isExtension = false) {
  const day = Math.min(28, Math.max(1, Math.round(Number(billingDay) || 27)));
  const months = Math.max(1, Math.min(24, Math.round(Number(monthsToAdd) || 1)));
  const veDate = new Date(baseMs + VE_OFFSET_MS);
  let y = veDate.getUTCFullYear();
  let m = veDate.getUTCMonth(); // 0..11
  const currentDay = veDate.getUTCDate();

  if (isExtension) {
    m += months;
  } else {
    // Si paga faltando 5 días o menos para el corte (o el mismo día / después), salta al mes siguiente.
    if (currentDay >= day - 5) {
      m += months;
    } else {
      m += months - 1;
    }
  }
  y += Math.floor(m / 12);
  m = ((m % 12) + 12) % 12;

  // 23:59:59 en UTC-4 equivale a sumar 4 horas en UTC
  const utcMs = Date.UTC(y, m, day, 23, 59, 59, 999) - VE_OFFSET_MS;
  return utcMs;
}

/* ------------------------------ Seguridad Admin ------------------------------ */

async function hashPassword(password, saltHex = null) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(password),
    "PBKDF2",
    false,
    ["deriveBits"]
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt, iterations: 100000, hash: "SHA-256" },
    key,
    256
  );
  return `${toHex(salt)}:${toHex(bits)}`;
}

async function verifyPassword(password, stored) {
  const [saltHex, expectedHex] = String(stored || "").split(":");
  if (!saltHex || !expectedHex) return false;
  const computed = await hashPassword(password, saltHex);
  const [, actualHex] = computed.split(":");
  if (!actualHex || actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

async function signSession(secretHex, expMs) {
  const payload = String(expMs);
  const key = await crypto.subtle.importKey(
    "raw",
    fromHex(secretHex),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${toHex(sig)}`;
}

async function verifySession(secretHex, token) {
  if (!token || !secretHex) return false;
  const [payload, sigHex] = String(token).split(".");
  if (!payload || !sigHex) return false;
  const expMs = Number(payload);
  if (!Number.isFinite(expMs) || expMs < Date.now()) return false;
  const expected = await signSession(secretHex, expMs);
  if (expected.length !== token.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ token.charCodeAt(i);
  }
  return diff === 0;
}

function getCookie(request, name) {
  const raw = request.headers.get("Cookie") || "";
  for (const part of raw.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return "";
}

function sessionCookieHeader(value, maxAgeSec) {
  return `${COOKIE_NAME}=${encodeURIComponent(value)}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAgeSec}`;
}

async function getAdminAuth(env) {
  return env.DB.prepare("SELECT password_hash, jwt_secret FROM admin_auth WHERE id = 1").first();
}

async function requireAdmin(request, env) {
  const auth = await getAdminAuth(env);
  if (!auth) return { ok: false, status: 401, error: "not_initialized" };
  const token = getCookie(request, COOKIE_NAME);
  const valid = await verifySession(auth.jwt_secret, token);
  if (!valid) return { ok: false, status: 401, error: "unauthorized" };
  return { ok: true, auth };
}

/* ------------------------------ Config & Evaluación ------------------------------ */

async function getConfig(env) {
  let row = await env.DB.prepare("SELECT * FROM station_config WHERE id = 1").first();
  if (!row) {
    await env.DB.prepare("INSERT OR IGNORE INTO station_config (id, updated_at) VALUES (1, ?)").bind(Date.now()).run();
    row = await env.DB.prepare("SELECT * FROM station_config WHERE id = 1").first();
  }
  return row;
}

function publicConfig(cfg) {
  return {
    auto_demo_enabled: Boolean(cfg.auto_demo_enabled),
    demo_days: Number(cfg.demo_days) || 7,
    demo_warn_days: Number(cfg.demo_warn_days) || 2,
    demo_offline_hours: Number(cfg.demo_offline_hours) || 24,
    monthly_price_usd: Number(cfg.monthly_price_usd) || 2,
    monthly_rate_label: cfg.monthly_rate_label || "tasa BCV",
    billing_day: Number(cfg.billing_day) || 27,
    billing_warn_days: Number(cfg.billing_warn_days) || 3,
    paid_offline_hours: Number(cfg.paid_offline_hours) || 72,
    global_video_enabled: Boolean(cfg.global_video_enabled),
    video_locked_mode: cfg.video_locked_mode === "locked" ? "locked" : "hidden",
    video_locked_message: cfg.video_locked_message || "",
    access_mode: cfg.access_mode || "key_offline",
    require_name: Boolean(cfg.require_name),
    report_now_playing: Boolean(cfg.report_now_playing),
    whatsapp_number: cfg.whatsapp_number || "",
    payment_instructions: cfg.payment_instructions || "",
    maintenance_mode: Boolean(cfg.maintenance_mode),
    maintenance_message: cfg.maintenance_message || "",
    min_version: cfg.min_version || "",
  };
}

function buildStationDecision({ cfg, device, license, now }) {
  const pubCfg = publicConfig(cfg);
  const base = {
    server_time: now,
    config: pubCfg,
    device_name: device?.user_name || license?.owner_name || "",
    can_auto_demo: Boolean(cfg.auto_demo_enabled && !device?.demo_used_at),
    demo_used: Boolean(device?.demo_used_at),
    video_allowed: false,
    offline_max_hours: pubCfg.paid_offline_hours,
    license: license
      ? {
          code: license.code,
          plan: license.plan,
          status: license.status,
          owner_name: license.owner_name,
          video_enabled: Boolean(license.video_enabled),
          expires_at: license.expires_at,
        }
      : null,
  };

  if (cfg.maintenance_mode) {
    return { ...base, allowed: false, reason: "maintenance", message: pubCfg.maintenance_message };
  }

  if (cfg.min_version && device?.app_version && compareVersions(device.app_version, cfg.min_version) < 0) {
    return {
      ...base,
      allowed: false,
      reason: "update_required",
      message: `Hay una versión obligatoria de Sonora (${cfg.min_version}). Actualiza la app para continuar.`,
    };
  }

  if (device?.status === "banned") {
    return {
      ...base,
      allowed: false,
      reason: "banned",
      message: device.ban_reason || "Tu acceso a Sonora fue suspendido por el administrador.",
    };
  }

  // Modo abierto (solo baneo)
  if (cfg.access_mode === "open") {
    if (cfg.require_name && !(device?.user_name || "").trim()) {
      return { ...base, allowed: false, reason: "need_name" };
    }
    return {
      ...base,
      allowed: true,
      reason: "open",
      video_allowed: Boolean(cfg.global_video_enabled && license?.video_enabled),
    };
  }

  // Modos con licencia (key / key_offline)
  if (!license) {
    return {
      ...base,
      allowed: false,
      reason: device?.demo_used_at ? "demo_expired" : "onboarding",
    };
  }

  if (license.status === "banned" || license.status === "revoked") {
    return {
      ...base,
      allowed: false,
      reason: "banned",
      message: license.ban_reason || "Tu licencia fue suspendida por el administrador.",
    };
  }

  if (license.plan === "permanent") {
    return {
      ...base,
      allowed: true,
      reason: "ok",
      days_left: null,
      show_warning: false,
      offline_max_hours: pubCfg.paid_offline_hours,
      video_allowed: Boolean(cfg.global_video_enabled && license.video_enabled),
    };
  }

  const expiresAt = Number(license.expires_at || 0);
  if (expiresAt && now > expiresAt) {
    return {
      ...base,
      allowed: false,
      reason: license.plan === "demo" ? "demo_expired" : "subscription_expired",
      days_left: 0,
    };
  }

  const msLeft = expiresAt ? Math.max(0, expiresAt - now) : 0;
  const daysLeft = expiresAt ? Math.ceil(msLeft / 86400000) : null;
  const warnThreshold = license.plan === "demo" ? pubCfg.demo_warn_days : pubCfg.billing_warn_days;
  const offlineHours =
    cfg.access_mode === "key"
      ? 24 * 365
      : license.plan === "demo"
      ? pubCfg.demo_offline_hours
      : pubCfg.paid_offline_hours;

  return {
    ...base,
    allowed: true,
    reason: "ok",
    days_left: daysLeft,
    show_warning: daysLeft !== null && daysLeft <= warnThreshold,
    offline_max_hours: offlineHours,
    video_allowed: Boolean(cfg.global_video_enabled && license.video_enabled),
  };
}

/* ------------------------------ Rutas Públicas ------------------------------ */

async function handlePublicHeartbeat(request, env) {
  const body = await request.json().catch(() => ({}));
  const deviceHash = cleanText(body.device_hash, 128);
  if (!deviceHash || deviceHash.length < 8) {
    return json({ ok: false, error: "invalid_device_hash" }, 400);
  }
  const now = Date.now();
  const cfg = await getConfig(env);
  const platform = ["android", "windows", "web"].includes(body.platform) ? body.platform : "web";
  const appVersion = cleanText(body.app_version, 32);
  const userName = cleanText(body.user_name, 60);
  const isPlaying = cfg.report_now_playing && body.is_playing ? 1 : 0;
  const nowPlaying = cfg.report_now_playing ? cleanText(body.now_playing, 120) : "";
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = ip ? (await sha256Hex(`sonora-ip:${ip}`)).slice(0, 24) : "";
  const country = cleanText(request.cf?.country || "", 8);

  let device = await env.DB.prepare("SELECT * FROM devices WHERE device_hash = ?").bind(deviceHash).first();
  if (!device) {
    await env.DB.prepare(
      `INSERT INTO devices (device_hash, user_name, platform, app_version, ip_hash, country, is_playing, now_playing, first_seen_at, last_seen_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
    )
      .bind(deviceHash, userName, platform, appVersion, ipHash, country, isPlaying, nowPlaying, now, now)
      .run();
    device = await env.DB.prepare("SELECT * FROM devices WHERE device_hash = ?").bind(deviceHash).first();
  } else {
    const nextName = userName || device.user_name || "";
    await env.DB.prepare(
      `UPDATE devices
       SET user_name = ?, platform = ?, app_version = ?, ip_hash = ?, country = ?, is_playing = ?, now_playing = ?, last_seen_at = ?
       WHERE device_hash = ?`
    )
      .bind(nextName, platform, appVersion || device.app_version, ipHash || device.ip_hash, country || device.country, isPlaying, nowPlaying, now, deviceHash)
      .run();
    device = { ...device, user_name: nextName, platform, app_version: appVersion || device.app_version, last_seen_at: now };
  }

  let license = null;
  if (device.license_id) {
    license = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(device.license_id).first();
  } else if (body.license_code) {
    const code = cleanCode(body.license_code);
    if (code) {
      const candidate = await env.DB.prepare("SELECT * FROM licenses WHERE code = ?").bind(code).first();
      if (candidate && candidate.status === "active") {
        const countRow = await env.DB.prepare(
          "SELECT COUNT(*) AS c FROM devices WHERE license_id = ? AND device_hash != ?"
        )
          .bind(candidate.id, deviceHash)
          .first();
        if ((countRow?.c || 0) < (candidate.max_devices || 1)) {
          await env.DB.prepare("UPDATE devices SET license_id = ? WHERE device_hash = ?")
            .bind(candidate.id, deviceHash)
            .run();
          license = candidate;
        }
      }
    }
  }

  // Si la licencia no tenía nombre y el usuario envió uno, lo rellenamos automáticamente
  if (license && !license.owner_name && device.user_name) {
    await env.DB.prepare("UPDATE licenses SET owner_name = ?, updated_at = ? WHERE id = ?")
      .bind(device.user_name, now, license.id)
      .run();
    license = { ...license, owner_name: device.user_name };
  }

  const decision = buildStationDecision({ cfg, device, license, now });
  return json({ ok: true, ...decision });
}

async function handleStartDemo(request, env) {
  const body = await request.json().catch(() => ({}));
  const deviceHash = cleanText(body.device_hash, 128);
  if (!deviceHash || deviceHash.length < 8) {
    return json({ ok: false, error: "invalid_device_hash", message: "Dispositivo no válido." }, 400);
  }
  const now = Date.now();
  const cfg = await getConfig(env);
  if (!cfg.auto_demo_enabled) {
    return json({ ok: false, error: "auto_demo_disabled", message: "La prueba automática está pausada. Pide una llave al administrador." }, 403);
  }
  const userName = cleanText(body.user_name, 60);
  if (cfg.require_name && userName.length < 2) {
    return json({ ok: false, error: "name_required", message: "Escribe tu nombre o apodo para iniciar la prueba." }, 400);
  }

  const platform = ["android", "windows", "web"].includes(body.platform) ? body.platform : "web";
  const appVersion = cleanText(body.app_version, 32);
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = ip ? (await sha256Hex(`sonora-ip:${ip}`)).slice(0, 24) : "";
  const country = cleanText(request.cf?.country || "", 8);

  const existing = await env.DB.prepare("SELECT * FROM devices WHERE device_hash = ?").bind(deviceHash).first();
  if (existing?.status === "banned") {
    return json({ ok: false, error: "banned", message: existing.ban_reason || "Acceso suspendido." }, 403);
  }
  if (existing?.demo_used_at) {
    return json({ ok: false, error: "demo_already_used", message: "Este dispositivo ya usó su prueba gratis. Ingresa tu llave de acceso para continuar." }, 403);
  }

  // Límite suave anti-abuso por IP en Web/PWA (permite hasta 3 demos por Wi-Fi familiar en 30 días)
  if (platform === "web" && ipHash) {
    const thirtyDaysAgo = now - 30 * 86400000;
    const ipCount = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM devices WHERE ip_hash = ? AND platform = 'web' AND demo_used_at IS NOT NULL AND demo_used_at > ?"
    )
      .bind(ipHash, thirtyDaysAgo)
      .first();
    if ((ipCount?.c || 0) >= 3) {
      return json(
        { ok: false, error: "ip_demo_limit", message: "Se alcanzó el límite de pruebas en esta red. Solicita una llave al administrador." },
        429
      );
    }
  }

  const demoDays = Math.max(1, Math.min(60, Number(cfg.demo_days) || 7));
  const licenseId = crypto.randomUUID();
  const code = randomCode("DEMO");
  const expiresAt = now + demoDays * 86400000;

  await env.DB.prepare(
    `INSERT INTO licenses (id, code, plan, status, owner_name, admin_note, video_enabled, max_devices, started_at, expires_at, created_at, updated_at)
     VALUES (?, ?, 'demo', 'active', ?, 'Auto-Demo', 0, 1, ?, ?, ?, ?)`
  )
    .bind(licenseId, code, userName, now, expiresAt, now, now)
    .run();

  if (!existing) {
    await env.DB.prepare(
      `INSERT INTO devices (device_hash, license_id, user_name, platform, app_version, ip_hash, country, demo_used_at, first_seen_at, last_seen_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
    )
      .bind(deviceHash, licenseId, userName, platform, appVersion, ipHash, country, now, now, now)
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE devices
       SET license_id = ?, user_name = ?, platform = ?, app_version = ?, ip_hash = ?, country = ?, demo_used_at = ?, last_seen_at = ?
       WHERE device_hash = ?`
    )
      .bind(licenseId, userName || existing.user_name, platform, appVersion || existing.app_version, ipHash, country, now, now, deviceHash)
      .run();
  }

  const device = await env.DB.prepare("SELECT * FROM devices WHERE device_hash = ?").bind(deviceHash).first();
  const license = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(licenseId).first();
  return json({ ok: true, ...buildStationDecision({ cfg, device, license, now }) });
}

async function handleActivateLicense(request, env) {
  const body = await request.json().catch(() => ({}));
  const deviceHash = cleanText(body.device_hash, 128);
  const code = cleanCode(body.code);
  const userName = cleanText(body.user_name, 60);
  if (!deviceHash || deviceHash.length < 8) {
    return json({ ok: false, error: "invalid_device_hash", message: "Dispositivo no válido." }, 400);
  }
  if (!code || code.length < 4) {
    return json({ ok: false, error: "invalid_code", message: "Escribe una llave de acceso válida." }, 400);
  }

  const now = Date.now();
  const cfg = await getConfig(env);
  const platform = ["android", "windows", "web"].includes(body.platform) ? body.platform : "web";
  const appVersion = cleanText(body.app_version, 32);
  const ip = request.headers.get("CF-Connecting-IP") || "";
  const ipHash = ip ? (await sha256Hex(`sonora-ip:${ip}`)).slice(0, 24) : "";
  const country = cleanText(request.cf?.country || "", 8);

  const existingDevice = await env.DB.prepare("SELECT * FROM devices WHERE device_hash = ?").bind(deviceHash).first();
  if (existingDevice?.status === "banned") {
    return json({ ok: false, error: "banned", message: existingDevice.ban_reason || "Este dispositivo está suspendido." }, 403);
  }

  let license = await env.DB.prepare("SELECT * FROM licenses WHERE code = ?").bind(code).first();
  if (!license) {
    return json({ ok: false, error: "not_found", message: "Esa llave no existe. Verifica que esté bien escrita." }, 404);
  }
  if (license.status === "banned" || license.status === "revoked") {
    return json({ ok: false, error: "banned", message: license.ban_reason || "Esta llave fue suspendida." }, 403);
  }

  if (cfg.require_name && !userName && !license.owner_name && !existingDevice?.user_name) {
    return json({ ok: false, error: "name_required", message: "Escribe tu nombre o apodo para activar la llave." }, 400);
  }

  // Verificar límite de dispositivos simultáneos en esa licencia
  const countRow = await env.DB.prepare(
    "SELECT COUNT(*) AS c FROM devices WHERE license_id = ? AND device_hash != ?"
  )
    .bind(license.id, deviceHash)
    .first();
  const maxDevices = Math.max(1, Number(license.max_devices) || 1);
  if ((countRow?.c || 0) >= maxDevices) {
    return json(
      { ok: false, error: "max_devices", message: `Esta llave ya alcanzó su límite de ${maxDevices} dispositivo(s). Pide al administrador liberar o ampliar el cupo.` },
      403
    );
  }

  // Si la licencia nunca se había estrenado, arranca su reloj ahora
  let startedAt = license.started_at;
  let expiresAt = license.expires_at;
  if (!startedAt) {
    startedAt = now;
    if (license.plan === "demo" && !expiresAt) {
      expiresAt = now + (Number(cfg.demo_days) || 7) * 86400000;
    } else if (license.plan === "monthly" && !expiresAt) {
      expiresAt = computeNextBillingDate(now, cfg.billing_day, 1, false);
    } else if (license.plan === "permanent") {
      expiresAt = null;
    }
  }

  const finalOwner = license.owner_name || userName || existingDevice?.user_name || "";
  await env.DB.prepare(
    "UPDATE licenses SET started_at = ?, expires_at = ?, owner_name = ?, updated_at = ? WHERE id = ?"
  )
    .bind(startedAt, expiresAt, finalOwner, now, license.id)
    .run();

  const finalDeviceName = userName || existingDevice?.user_name || finalOwner;
  if (!existingDevice) {
    await env.DB.prepare(
      `INSERT INTO devices (device_hash, license_id, user_name, platform, app_version, ip_hash, country, first_seen_at, last_seen_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')`
    )
      .bind(deviceHash, license.id, finalDeviceName, platform, appVersion, ipHash, country, now, now)
      .run();
  } else {
    await env.DB.prepare(
      `UPDATE devices SET license_id = ?, user_name = ?, platform = ?, app_version = ?, ip_hash = ?, country = ?, last_seen_at = ? WHERE device_hash = ?`
    )
      .bind(license.id, finalDeviceName, platform, appVersion || existingDevice.app_version, ipHash, country, now, deviceHash)
      .run();
  }

  const device = await env.DB.prepare("SELECT * FROM devices WHERE device_hash = ?").bind(deviceHash).first();
  license = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(license.id).first();
  return json({ ok: true, ...buildStationDecision({ cfg, device, license, now }) });
}

/* ------------------------------ Rutas Admin ------------------------------ */

async function handleAdminAuth(request, env, path) {
  if (path === "/api/admin/auth/status" && request.method === "GET") {
    const auth = await getAdminAuth(env);
    if (!auth) return json({ ok: true, initialized: false, authenticated: false });
    const token = getCookie(request, COOKIE_NAME);
    const authenticated = await verifySession(auth.jwt_secret, token);
    return json({ ok: true, initialized: true, authenticated });
  }

  if (path === "/api/admin/auth/setup" && request.method === "POST") {
    const existing = await getAdminAuth(env);
    if (existing) return json({ ok: false, error: "already_initialized", message: "La clave de administrador ya está creada." }, 409);
    const body = await request.json().catch(() => ({}));
    const password = String(body.password || "");
    if (password.length < 6) {
      return json({ ok: false, error: "weak_password", message: "Usa al menos 6 caracteres para tu clave de dueño." }, 400);
    }
    const passwordHash = await hashPassword(password);
    const jwtSecret = toHex(crypto.getRandomValues(new Uint8Array(32)));
    const now = Date.now();
    await env.DB.prepare("INSERT INTO admin_auth (id, password_hash, jwt_secret, updated_at) VALUES (1, ?, ?, ?)")
      .bind(passwordHash, jwtSecret, now)
      .run();
    const token = await signSession(jwtSecret, now + SESSION_TTL_MS);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookieHeader(token, Math.floor(SESSION_TTL_MS / 1000)) });
  }

  if (path === "/api/admin/auth/login" && request.method === "POST") {
    const auth = await getAdminAuth(env);
    if (!auth) return json({ ok: false, error: "not_initialized" }, 400);
    const body = await request.json().catch(() => ({}));
    const valid = await verifyPassword(String(body.password || ""), auth.password_hash);
    if (!valid) return json({ ok: false, error: "invalid_credentials", message: "Clave incorrecta." }, 401);
    const token = await signSession(auth.jwt_secret, Date.now() + SESSION_TTL_MS);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookieHeader(token, Math.floor(SESSION_TTL_MS / 1000)) });
  }

  if (path === "/api/admin/auth/logout" && request.method === "POST") {
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookieHeader("", 0) });
  }

  if (path === "/api/admin/auth/change-password" && request.method === "POST") {
    const guard = await requireAdmin(request, env);
    if (!guard.ok) return json({ ok: false, error: guard.error }, guard.status);
    const body = await request.json().catch(() => ({}));
    const current = String(body.current_password || "");
    const next = String(body.new_password || "");
    if (!(await verifyPassword(current, guard.auth.password_hash))) {
      return json({ ok: false, error: "invalid_credentials", message: "La clave actual no coincide." }, 401);
    }
    if (next.length < 6) {
      return json({ ok: false, error: "weak_password", message: "La nueva clave debe tener al menos 6 caracteres." }, 400);
    }
    const nextHash = await hashPassword(next);
    const nextSecret = toHex(crypto.getRandomValues(new Uint8Array(32)));
    const now = Date.now();
    await env.DB.prepare("UPDATE admin_auth SET password_hash = ?, jwt_secret = ?, updated_at = ? WHERE id = 1")
      .bind(nextHash, nextSecret, now)
      .run();
    const token = await signSession(nextSecret, now + SESSION_TTL_MS);
    return json({ ok: true }, 200, { "Set-Cookie": sessionCookieHeader(token, Math.floor(SESSION_TTL_MS / 1000)) });
  }

  return null;
}

async function handleAdminApi(request, env, url) {
  const path = url.pathname;
  if (path.startsWith("/api/admin/auth/")) {
    const res = await handleAdminAuth(request, env, path);
    if (res) return res;
  }

  const guard = await requireAdmin(request, env);
  if (!guard.ok) return json({ ok: false, error: guard.error }, guard.status);
  const now = Date.now();
  const cfg = await getConfig(env);

  // Overview + stats
  if (path === "/api/admin/overview" && request.method === "GET") {
    const onlineCutoff = now - ONLINE_WINDOW_MS;
    const [onlineRow, totalDevRow, licRows] = await Promise.all([
      env.DB.prepare("SELECT COUNT(*) AS c FROM devices WHERE last_seen_at >= ?").bind(onlineCutoff).first(),
      env.DB.prepare("SELECT COUNT(*) AS c FROM devices").first(),
      env.DB.prepare("SELECT plan, status, expires_at, video_enabled FROM licenses").all(),
    ]);
    let activeDemo = 0, activeMonthly = 0, activePermanent = 0, expired = 0, banned = 0, videoEnabled = 0;
    for (const l of licRows.results || []) {
      if (l.status === "banned" || l.status === "revoked") {
        banned++;
        continue;
      }
      if (l.video_enabled) videoEnabled++;
      if (l.plan === "permanent") {
        activePermanent++;
      } else if (l.expires_at && now > l.expires_at) {
        expired++;
      } else if (l.plan === "demo") {
        activeDemo++;
      } else {
        activeMonthly++;
      }
    }
    return json({
      ok: true,
      server_time: now,
      stats: {
        online_now: onlineRow?.c || 0,
        total_devices: totalDevRow?.c || 0,
        active_demo: activeDemo,
        active_monthly: activeMonthly,
        active_permanent: activePermanent,
        expired,
        banned,
        video_enabled: videoEnabled,
      },
      config: publicConfig(cfg),
    });
  }

  // Config GET/PUT
  if (path === "/api/admin/config" && request.method === "GET") {
    return json({ ok: true, config: publicConfig(cfg) });
  }

  if (path === "/api/admin/config" && request.method === "PUT") {
    const b = await request.json().catch(() => ({}));
    const next = {
      auto_demo_enabled: b.auto_demo_enabled !== undefined ? (b.auto_demo_enabled ? 1 : 0) : cfg.auto_demo_enabled,
      demo_days: b.demo_days !== undefined ? Math.max(1, Math.min(90, Math.round(Number(b.demo_days) || 7))) : cfg.demo_days,
      demo_warn_days: b.demo_warn_days !== undefined ? Math.max(0, Math.min(30, Math.round(Number(b.demo_warn_days) || 2))) : cfg.demo_warn_days,
      demo_offline_hours: b.demo_offline_hours !== undefined ? Math.max(1, Math.min(720, Math.round(Number(b.demo_offline_hours) || 24))) : cfg.demo_offline_hours,
      monthly_price_usd: b.monthly_price_usd !== undefined ? Math.max(0, Number(b.monthly_price_usd) || 0) : cfg.monthly_price_usd,
      monthly_rate_label: b.monthly_rate_label !== undefined ? cleanText(b.monthly_rate_label, 40) : cfg.monthly_rate_label,
      billing_day: b.billing_day !== undefined ? Math.max(1, Math.min(28, Math.round(Number(b.billing_day) || 27))) : cfg.billing_day,
      billing_warn_days: b.billing_warn_days !== undefined ? Math.max(0, Math.min(15, Math.round(Number(b.billing_warn_days) || 3))) : cfg.billing_warn_days,
      paid_offline_hours: b.paid_offline_hours !== undefined ? Math.max(1, Math.min(2160, Math.round(Number(b.paid_offline_hours) || 72))) : cfg.paid_offline_hours,
      global_video_enabled: b.global_video_enabled !== undefined ? (b.global_video_enabled ? 1 : 0) : cfg.global_video_enabled,
      video_locked_mode: b.video_locked_mode === "locked" ? "locked" : b.video_locked_mode === "hidden" ? "hidden" : cfg.video_locked_mode,
      video_locked_message: b.video_locked_message !== undefined ? cleanText(b.video_locked_message, 220) : cfg.video_locked_message,
      access_mode: ["key_offline", "key", "open"].includes(b.access_mode) ? b.access_mode : cfg.access_mode,
      require_name: b.require_name !== undefined ? (b.require_name ? 1 : 0) : cfg.require_name,
      report_now_playing: b.report_now_playing !== undefined ? (b.report_now_playing ? 1 : 0) : cfg.report_now_playing,
      whatsapp_number: b.whatsapp_number !== undefined ? cleanText(b.whatsapp_number, 30) : cfg.whatsapp_number,
      payment_instructions: b.payment_instructions !== undefined ? cleanText(b.payment_instructions, 280) : cfg.payment_instructions,
      maintenance_mode: b.maintenance_mode !== undefined ? (b.maintenance_mode ? 1 : 0) : cfg.maintenance_mode,
      maintenance_message: b.maintenance_message !== undefined ? cleanText(b.maintenance_message, 220) : cfg.maintenance_message,
      min_version: b.min_version !== undefined ? cleanText(b.min_version, 24) : cfg.min_version,
    };
    await env.DB.prepare(
      `UPDATE station_config SET
        auto_demo_enabled=?, demo_days=?, demo_warn_days=?, demo_offline_hours=?,
        monthly_price_usd=?, monthly_rate_label=?, billing_day=?, billing_warn_days=?, paid_offline_hours=?,
        global_video_enabled=?, video_locked_mode=?, video_locked_message=?,
        access_mode=?, require_name=?, report_now_playing=?,
        whatsapp_number=?, payment_instructions=?,
        maintenance_mode=?, maintenance_message=?, min_version=?, updated_at=?
       WHERE id = 1`
    )
      .bind(
        next.auto_demo_enabled, next.demo_days, next.demo_warn_days, next.demo_offline_hours,
        next.monthly_price_usd, next.monthly_rate_label, next.billing_day, next.billing_warn_days, next.paid_offline_hours,
        next.global_video_enabled, next.video_locked_mode, next.video_locked_message,
        next.access_mode, next.require_name, next.report_now_playing,
        next.whatsapp_number, next.payment_instructions,
        next.maintenance_mode, next.maintenance_message, next.min_version, now
      )
      .run();
    const updated = await getConfig(env);
    return json({ ok: true, config: publicConfig(updated) });
  }

  // Paginated list of licenses + devices
  if (path === "/api/admin/users" && request.method === "GET") {
    const page = Math.max(1, parseInt(url.searchParams.get("page") || "1", 10) || 1);
    const limit = Math.max(5, Math.min(50, parseInt(url.searchParams.get("limit") || "15", 10) || 15));
    const q = cleanText(url.searchParams.get("q") || "", 80).toLowerCase();
    const statusFilter = url.searchParams.get("status") || "all";
    const platformFilter = url.searchParams.get("platform") || "all";
    const videoFilter = url.searchParams.get("video") || "all";

    const [licRes, devRes] = await Promise.all([
      env.DB.prepare("SELECT * FROM licenses ORDER BY updated_at DESC").all(),
      env.DB.prepare("SELECT * FROM devices ORDER BY last_seen_at DESC").all(),
    ]);

    const devicesByLicense = new Map();
    const orphanDevices = [];
    for (const d of devRes.results || []) {
      if (d.license_id) {
        if (!devicesByLicense.has(d.license_id)) devicesByLicense.set(d.license_id, []);
        devicesByLicense.get(d.license_id).push(d);
      } else {
        orphanDevices.push(d);
      }
    }

    const onlineCutoff = now - ONLINE_WINDOW_MS;
    const rows = [];

    for (const l of licRes.results || []) {
      const devs = devicesByLicense.get(l.id) || [];
      const latestDev = devs[0] || null;
      const isOnline = devs.some((d) => d.last_seen_at >= onlineCutoff);
      const isPlaying = devs.some((d) => d.last_seen_at >= onlineCutoff && d.is_playing);
      const nowPlaying = devs.find((d) => d.last_seen_at >= onlineCutoff && d.now_playing)?.now_playing || "";
      let computedState = "active";
      if (l.status === "banned" || l.status === "revoked") computedState = "banned";
      else if (l.plan === "permanent") computedState = "permanent";
      else if (l.expires_at && now > l.expires_at) computedState = "expired";
      else if (l.plan === "demo") computedState = "demo";
      else computedState = "monthly";

      rows.push({
        kind: "license",
        id: l.id,
        code: l.code,
        plan: l.plan,
        status: l.status,
        computed_state: computedState,
        owner_name: l.owner_name || latestDev?.user_name || "Sin nombre",
        admin_note: l.admin_note || "",
        video_enabled: Boolean(l.video_enabled),
        max_devices: l.max_devices || 1,
        device_count: devs.length,
        expires_at: l.expires_at,
        ban_reason: l.ban_reason || "",
        online: isOnline,
        is_playing: isPlaying,
        now_playing: nowPlaying,
        platform: latestDev?.platform || "sin_activar",
        app_version: latestDev?.app_version || "",
        country: latestDev?.country || "",
        last_seen_at: latestDev?.last_seen_at || l.updated_at,
        created_at: l.created_at,
      });
    }

    for (const d of orphanDevices) {
      const isOnline = d.last_seen_at >= onlineCutoff;
      rows.push({
        kind: "device",
        id: d.device_hash,
        code: "SIN LLAVE",
        plan: "none",
        status: d.status,
        computed_state: d.status === "banned" ? "banned" : "no_license",
        owner_name: d.user_name || "Visitante sin nombre",
        admin_note: "",
        video_enabled: false,
        max_devices: 1,
        device_count: 1,
        expires_at: null,
        ban_reason: d.ban_reason || "",
        online: isOnline,
        is_playing: isOnline && Boolean(d.is_playing),
        now_playing: isOnline ? d.now_playing || "" : "",
        platform: d.platform || "web",
        app_version: d.app_version || "",
        country: d.country || "",
        last_seen_at: d.last_seen_at,
        created_at: d.first_seen_at,
      });
    }

    // Orden estable: online primero, luego licencias antes que visitantes sin llave,
    // luego alfabético por nombre y desempate determinista por id (evita saltos entre refrescos)
    rows.sort((a, b) =>
      Number(b.online) - Number(a.online) ||
      (a.kind === b.kind ? 0 : a.kind === "license" ? -1 : 1) ||
      String(a.owner_name || "").localeCompare(String(b.owner_name || ""), "es", { sensitivity: "base" }) ||
      String(a.id).localeCompare(String(b.id))
    );

    const filtered = rows.filter((r) => {
      if (q) {
        const hay = `${r.owner_name} ${r.code} ${r.admin_note} ${r.now_playing} ${r.platform}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (statusFilter === "online" && !r.online) return false;
      if (statusFilter === "demo" && r.computed_state !== "demo") return false;
      if (statusFilter === "monthly" && r.computed_state !== "monthly") return false;
      if (statusFilter === "permanent" && r.computed_state !== "permanent") return false;
      if (statusFilter === "expired" && r.computed_state !== "expired") return false;
      if (statusFilter === "banned" && r.computed_state !== "banned") return false;
      if (platformFilter !== "all" && r.platform !== platformFilter) return false;
      if (videoFilter === "on" && !r.video_enabled) return false;
      if (videoFilter === "off" && r.video_enabled) return false;
      return true;
    });

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const start = (safePage - 1) * limit;
    const items = filtered.slice(start, start + limit);

    return json({ ok: true, server_time: now, page: safePage, limit, total, total_pages: totalPages, items });
  }

  // Create license (Permanent / Monthly / Demo)
  if (path === "/api/admin/licenses" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const plan = ["permanent", "monthly", "demo"].includes(b.plan) ? b.plan : "monthly";
    const ownerName = cleanText(b.owner_name, 60);
    const adminNote = cleanText(b.admin_note, 160);
    const videoEnabled = b.video_enabled ? 1 : 0;
    const maxDevices = Math.max(1, Math.min(10, Math.round(Number(b.max_devices) || 1)));
    const prefix = plan === "permanent" ? "SONORA-VIP" : plan === "demo" ? "DEMO" : "SONORA";
    const code = cleanCode(b.code) || randomCode(prefix);
    const id = crypto.randomUUID();

    let startedAt = null;
    let expiresAt = null;
    if (plan === "monthly") {
      const months = Math.max(1, Math.min(24, Math.round(Number(b.months) || 1)));
      expiresAt = computeNextBillingDate(now, cfg.billing_day, months, false);
      startedAt = now;
    } else if (plan === "demo" && b.start_now) {
      const days = Math.max(1, Math.min(90, Math.round(Number(b.days) || cfg.demo_days || 7)));
      startedAt = now;
      expiresAt = now + days * 86400000;
    }

    try {
      await env.DB.prepare(
        `INSERT INTO licenses (id, code, plan, status, owner_name, admin_note, video_enabled, max_devices, started_at, expires_at, created_at, updated_at)
         VALUES (?, ?, ?, 'active', ?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(id, code, plan, ownerName, adminNote, videoEnabled, maxDevices, startedAt, expiresAt, now, now)
        .run();
    } catch {
      return json({ ok: false, error: "duplicate_code", message: "Ya existe una licencia con ese código." }, 409);
    }

    const created = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(id).first();
    return json({ ok: true, license: created }, 201);
  }

  // Edit license metadata
  const licMatch = path.match(/^\/api\/admin\/licenses\/([^/]+)$/);
  if (licMatch && request.method === "PATCH") {
    const id = licMatch[1];
    const l = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(id).first();
    if (!l) return json({ ok: false, error: "not_found" }, 404);
    const b = await request.json().catch(() => ({}));
    const ownerName = b.owner_name !== undefined ? cleanText(b.owner_name, 60) : l.owner_name;
    const adminNote = b.admin_note !== undefined ? cleanText(b.admin_note, 160) : l.admin_note;
    const maxDevices = b.max_devices !== undefined ? Math.max(1, Math.min(10, Math.round(Number(b.max_devices) || 1))) : l.max_devices;
    await env.DB.prepare("UPDATE licenses SET owner_name = ?, admin_note = ?, max_devices = ?, updated_at = ? WHERE id = ?")
      .bind(ownerName, adminNote, maxDevices, now, id)
      .run();
    return json({ ok: true });
  }

  // License quick actions
  const licActionMatch = path.match(/^\/api\/admin\/licenses\/([^/]+)\/action$/);
  if (licActionMatch && request.method === "POST") {
    const id = licActionMatch[1];
    const l = await env.DB.prepare("SELECT * FROM licenses WHERE id = ?").bind(id).first();
    if (!l) return json({ ok: false, error: "not_found" }, 404);
    const b = await request.json().catch(() => ({}));
    const action = String(b.action || "");

    if (action === "pay_month" || action === "pay_months") {
      const months = action === "pay_months" ? Math.max(1, Math.min(24, Number(b.months) || 3)) : 1;
      const isExt = l.plan === "monthly" && l.expires_at && l.expires_at > now;
      const base = isExt ? l.expires_at : now;
      const nextExp = computeNextBillingDate(base, cfg.billing_day, months, Boolean(isExt));
      await env.DB.prepare(
        "UPDATE licenses SET plan = 'monthly', status = 'active', ban_reason = '', started_at = COALESCE(started_at, ?), expires_at = ?, updated_at = ? WHERE id = ?"
      )
        .bind(now, nextExp, now, id)
        .run();
      await env.DB.prepare("UPDATE devices SET status = 'active', ban_reason = '' WHERE license_id = ?").bind(id).run();
      return json({ ok: true, expires_at: nextExp });
    }

    if (action === "extend_demo") {
      const days = Math.max(1, Math.min(90, Number(b.days) || Number(cfg.demo_days) || 7));
      const base = l.expires_at && l.expires_at > now ? l.expires_at : now;
      const nextExp = base + days * 86400000;
      await env.DB.prepare(
        "UPDATE licenses SET plan = 'demo', status = 'active', ban_reason = '', started_at = COALESCE(started_at, ?), expires_at = ?, updated_at = ? WHERE id = ?"
      )
        .bind(now, nextExp, now, id)
        .run();
      await env.DB.prepare("UPDATE devices SET status = 'active', ban_reason = '' WHERE license_id = ?").bind(id).run();
      return json({ ok: true, expires_at: nextExp });
    }

    if (action === "make_permanent") {
      await env.DB.prepare(
        "UPDATE licenses SET plan = 'permanent', status = 'active', ban_reason = '', expires_at = NULL, started_at = COALESCE(started_at, ?), updated_at = ? WHERE id = ?"
      )
        .bind(now, now, id)
        .run();
      await env.DB.prepare("UPDATE devices SET status = 'active', ban_reason = '' WHERE license_id = ?").bind(id).run();
      return json({ ok: true });
    }

    if (action === "toggle_video") {
      const nextVal = l.video_enabled ? 0 : 1;
      await env.DB.prepare("UPDATE licenses SET video_enabled = ?, updated_at = ? WHERE id = ?")
        .bind(nextVal, now, id)
        .run();
      return json({ ok: true, video_enabled: Boolean(nextVal) });
    }

    if (action === "ban") {
      const reason = cleanText(b.reason || "Acceso suspendido por el administrador.", 160);
      await env.DB.prepare("UPDATE licenses SET status = 'banned', ban_reason = ?, updated_at = ? WHERE id = ?")
        .bind(reason, now, id)
        .run();
      await env.DB.prepare("UPDATE devices SET status = 'banned', ban_reason = ? WHERE license_id = ?")
        .bind(reason, id)
        .run();
      return json({ ok: true });
    }

    if (action === "unban") {
      await env.DB.prepare("UPDATE licenses SET status = 'active', ban_reason = '', updated_at = ? WHERE id = ?")
        .bind(now, id)
        .run();
      await env.DB.prepare("UPDATE devices SET status = 'active', ban_reason = '' WHERE license_id = ?")
        .bind(id)
        .run();
      return json({ ok: true });
    }

    return json({ ok: false, error: "unknown_action" }, 400);
  }

  // Direct device actions (orphan devices)
  const devActionMatch = path.match(/^\/api\/admin\/devices\/([^/]+)\/action$/);
  if (devActionMatch && request.method === "POST") {
    const hash = decodeURIComponent(devActionMatch[1]);
    const b = await request.json().catch(() => ({}));
    const action = String(b.action || "");
    if (action === "ban") {
      const reason = cleanText(b.reason || "Dispositivo suspendido por el administrador.", 160);
      await env.DB.prepare("UPDATE devices SET status = 'banned', ban_reason = ? WHERE device_hash = ?")
        .bind(reason, hash)
        .run();
      return json({ ok: true });
    }
    if (action === "unban") {
      await env.DB.prepare("UPDATE devices SET status = 'active', ban_reason = '' WHERE device_hash = ?")
        .bind(hash)
        .run();
      return json({ ok: true });
    }
    if (action === "rename") {
      await env.DB.prepare("UPDATE devices SET user_name = ? WHERE device_hash = ?")
        .bind(cleanText(b.user_name, 60), hash)
        .run();
      return json({ ok: true });
    }
    return json({ ok: false, error: "unknown_action" }, 400);
  }

  return json({ ok: false, error: "not_found" }, 404);
}

/* --------------------- Traducción IA de Letras (Workers AI) --------------------- */

const TRANSLATE_LANG_NAMES = {
  es: "Español (latinoamericano natural)",
  en: "English (natural)",
  pt: "Português (natural)",
  fr: "Français (naturel)",
  it: "Italiano (naturale)",
  de: "Deutsch (natürlich)",
  ja: "日本語 (自然)",
  ko: "한국어 (자연스러운)",
  "zh-CN": "简体中文 (自然)",
  ru: "Русский (естественный)",
};

const TRANSLATABLE_LINE_RE = /[\p{L}\p{N}]/u;

function langBase(code) {
  return String(code || "").trim().toLowerCase().split("-")[0];
}

function parseAiJsonResponse(raw) {
  if (!raw) return null;
  if (typeof raw === "object" && Array.isArray(raw.translations)) return raw;
  const text = String(raw || "").trim();
  const tryParse = (s) => {
    try {
      const parsed = JSON.parse(s);
      return parsed && typeof parsed === "object" ? parsed : null;
    } catch {
      return null;
    }
  };
  let obj = tryParse(text);
  if (obj) return obj;
  // Extraer bloque JSON si vino envuelto en ```json ... ``` o texto alrededor
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start !== -1 && end > start) {
    obj = tryParse(text.slice(start, end + 1));
    if (obj) return obj;
  }
  return null;
}

async function runWorkersAiChunk(env, chunkTexts, targetCode, titleHint = "", { allowSmallFallback = false } = {}) {
  const targetName = TRANSLATE_LANG_NAMES[targetCode] || "Español";
  const numbered = chunkTexts.map((line, i) => `${i + 1}: ${line}`);
  const systemPrompt =
    `Eres un traductor literario y musical de élite especializado en letras de canciones. Tu prioridad es que suene 100% natural, fiel al sentido real y emotivo en ${targetName}, JAMÁS traducción literal palabra por palabra.\n` +
    `Reglas estrictas:\n` +
    `1. Traduce al idioma destino: ${targetName}, con ortografía y puntuación impecables (en español cierra siempre '¿...?' y '¡...!', nunca mezcles '¿' con '!').\n` +
    `2. Interpreta modismos, jerga, phrasal verbs, metáforas y contracciones según el contexto real de la canción (ej. "How long will I slide?" -> "¿Cuánto tiempo seguiré cayendo?", "let me down" -> "me defraudes", "fall for you" -> "enamorarme de ti", "Separate my side, I don't / believe it's bad" -> "Apártame de esto, no / creo que esté mal").\n` +
    `3. Si una frase está partida en dos versos seguidos, traduce primero la idea completa en tu cabeza y luego repártela de forma natural y gramaticalmente coherente entre esos mismos dos versos.\n` +
    `4. NO incluyas números de línea ni comentarios en las traducciones.\n` +
    `5. Devuelve ÚNICAMENTE un objeto JSON válido con este formato exacto: {"detectedLang":"en","translations":[...]} donde "translations" tiene EXACTAMENTE ${chunkTexts.length} elementos en el mismo orden que las entradas.`;

  const userPayload = titleHint
    ? `Canción: ${titleHint}\nVersos (${chunkTexts.length}):\n${numbered.join("\n")}`
    : `Versos (${chunkTexts.length}):\n${numbered.join("\n")}`;

  const models = allowSmallFallback
    ? ["@cf/meta/llama-3.3-70b-instruct-fp8-fast", "@cf/meta/llama-3.1-8b-instruct-fast"]
    : ["@cf/meta/llama-3.3-70b-instruct-fp8-fast"];

  let lastErr = null;
  for (const model of models) {
    try {
      const out = await env.AI.run(model, {
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPayload },
        ],
        temperature: 0.2,
        max_tokens: Math.min(2048, Math.max(512, chunkTexts.length * 56)),
      });
      const rawResp = out?.response ?? out?.choices?.[0]?.message?.content ?? null;
      const parsed = parseAiJsonResponse(rawResp);
      if (parsed && Array.isArray(parsed.translations) && parsed.translations.length === chunkTexts.length) {
        const clean = parsed.translations.map((t) =>
          String(t ?? "")
            .replace(/^\s*\d+\s*[:.)\-]\s*/, "")
            .replace(/\r?\n/g, " ")
            .trim()
        );
        const detected = typeof parsed.detectedLang === "string" ? parsed.detectedLang.trim() : "";
        return { translations: clean, detectedLang: detected, model };
      }
      lastErr = new Error(`line_count_mismatch:${parsed?.translations?.length ?? "null"}!=${chunkTexts.length}`);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error("workers_ai_failed");
}

async function translateChunkAiAligned(env, chunkTexts, targetCode, titleHint, detectedCounts) {
  try {
    // Priorizar siempre Llama 3.3 70B; solo usar modelo pequeño si ya no se puede dividir más
    const res = await runWorkersAiChunk(env, chunkTexts, targetCode, titleHint, {
      allowSmallFallback: chunkTexts.length <= 6,
    });
    if (res.detectedLang) {
      detectedCounts[res.detectedLang] = (detectedCounts[res.detectedLang] || 0) + chunkTexts.length;
    }
    return res.translations;
  } catch (err) {
    if (chunkTexts.length > 6) {
      const mid = Math.floor(chunkTexts.length / 2);
      const [left, right] = await Promise.all([
        translateChunkAiAligned(env, chunkTexts.slice(0, mid), targetCode, titleHint, detectedCounts),
        translateChunkAiAligned(env, chunkTexts.slice(mid), targetCode, titleHint, detectedCounts),
      ]);
      return [...left, ...right];
    }
    throw err;
  }
}

async function handleTranslateLyricsAi(request, env) {
  if (!env.AI) {
    return json({ ok: false, error: "ai_not_configured" }, 503);
  }
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return json({ ok: false, error: "invalid_json" }, 400);
  }
  const target = String(body.target || "es").trim();
  if (!TRANSLATE_LANG_NAMES[target]) {
    return json({ ok: false, error: "unsupported_target" }, 400);
  }
  const rawLines = Array.isArray(body.lines) ? body.lines.slice(0, 300) : [];
  if (!rawLines.length) {
    return json({ ok: false, error: "empty_lines" }, 400);
  }

  const lines = rawLines.map((l) => String(l || "").replace(/\r?\n/g, " ").trim().slice(0, 400));
  const titleHint = cleanText(body.title || "", 120);

  // Caché global en Cloudflare Edge (30 días): 0 neuronas para canciones ya traducidas
  const cacheSig = await sha256Hex(`v2|${target}|${lines.join("\n")}`);
  const cacheKey = new Request(`https://sonora-lyrics-ai.internal/${cacheSig}`, { method: "GET" });
  try {
    const cachedRes = await caches.default.match(cacheKey);
    if (cachedRes) {
      const cachedJson = await cachedRes.json().catch(() => null);
      if (cachedJson?.ok && Array.isArray(cachedJson.translations) && cachedJson.translations.length === lines.length) {
        return json({ ...cachedJson, edgeCache: true });
      }
    }
  } catch {
    /* noop */
  }

  const workIndices = [];
  for (let i = 0; i < lines.length; i++) {
    if (lines[i] && TRANSLATABLE_LINE_RE.test(lines[i])) workIndices.push(i);
  }
  const translations = Array(lines.length).fill("");
  if (!workIndices.length) {
    return json({ ok: true, target, detectedLang: "", sameLanguage: false, provider: "workers-ai", translations });
  }

  // Bloques de hasta 16 versos para que Llama 3.3 70B conserve el contexto y alineación 1:1 sin caer al modelo 8B
  const chunks = [];
  let cur = [];
  let curLen = 0;
  for (const idx of workIndices) {
    const len = lines[idx].length + 4;
    if (cur.length && (cur.length >= 16 || curLen + len > 900)) {
      chunks.push(cur);
      cur = [];
      curLen = 0;
    }
    cur.push(idx);
    curLen += len;
  }
  if (cur.length) chunks.push(cur);

  const detectedCounts = {};
  try {
    const results = await Promise.all(
      chunks.map(async (chunkIndices) => {
        const texts = chunkIndices.map((i) => lines[i]);
        const trs = await translateChunkAiAligned(env, texts, target, titleHint, detectedCounts);
        return { chunkIndices, trs };
      })
    );
    for (const { chunkIndices, trs } of results) {
      for (let i = 0; i < chunkIndices.length; i++) {
        translations[chunkIndices[i]] = trs[i] || "";
      }
    }
  } catch (err) {
    console.error(JSON.stringify({ level: "warn", event: "translate_ai_failed", message: err?.message || String(err) }));
    return json({ ok: false, error: "ai_unavailable" }, 502);
  }

  let detectedLang = "";
  let bestCount = 0;
  for (const [lang, count] of Object.entries(detectedCounts)) {
    if (count > bestCount) {
      bestCount = count;
      detectedLang = lang;
    }
  }
  const sameLanguage = Boolean(detectedLang && langBase(detectedLang) === langBase(target));
  const payload = {
    ok: true,
    target,
    detectedLang,
    sameLanguage,
    provider: "workers-ai",
    translations,
  };

  try {
    await caches.default.put(
      cacheKey,
      new Response(JSON.stringify(payload), {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "public, max-age=2592000",
        },
      })
    );
  } catch {
    /* noop */
  }

  return json(payload);
}

/* ------------------------------ Entrypoint ------------------------------ */

export default {
  async fetch(request, env) {
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders() });
    }
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      if (path === "/manifest.webmanifest") {
        return new Response(
          JSON.stringify({
            name: "Estación Sonora",
            short_name: "Estación",
            description: "Control total en vivo de licencias, dispositivos y configuración de Sonora.",
            start_url: "/",
            scope: "/",
            display: "standalone",
            background_color: "#0b0c10",
            theme_color: "#0b0c10",
            icons: [
              { src: "/icon.svg", sizes: "any", type: "image/svg+xml", purpose: "any maskable" },
            ],
          }),
          {
            status: 200,
            headers: { "Content-Type": "application/manifest+json; charset=utf-8", "Cache-Control": "public, max-age=3600" },
          }
        );
      }

      if (path === "/icon.svg") {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#ff7a4d"/><stop offset="100%" stop-color="#ff4d7d"/></linearGradient></defs><rect width="512" height="512" rx="118" fill="url(#g)"/><text x="256" y="346" text-anchor="middle" font-family="system-ui,-apple-system,Segoe UI,Roboto,sans-serif" font-size="300" font-weight="800" fill="#0b0c10">S</text></svg>`;
        return new Response(svg, {
          status: 200,
          headers: { "Content-Type": "image/svg+xml; charset=utf-8", "Cache-Control": "public, max-age=86400" },
        });
      }

      if (path === "/sw.js") {
        const sw = `self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(self.clients.claim()));self.addEventListener("fetch",()=>{});`;
        return new Response(sw, {
          status: 200,
          headers: { "Content-Type": "application/javascript; charset=utf-8", "Cache-Control": "no-cache" },
        });
      }

      if (path === "/" || path === "/admin") {
        return new Response(ADMIN_HTML, {
          status: 200,
          headers: {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Frame-Options": "DENY",
            "X-Content-Type-Options": "nosniff",
          },
        });
      }

      if (path === "/api/station/health" && request.method === "GET") {
        return json({ ok: true, server_time: Date.now() });
      }
      if (path === "/api/station/heartbeat" && request.method === "POST") {
        return await handlePublicHeartbeat(request, env);
      }
      if (path === "/api/station/start-demo" && request.method === "POST") {
        return await handleStartDemo(request, env);
      }
      if (path === "/api/station/activate" && request.method === "POST") {
        return await handleActivateLicense(request, env);
      }
      if (path === "/api/station/translate-lyrics" && request.method === "POST") {
        return await handleTranslateLyricsAi(request, env);
      }
      if (path.startsWith("/api/admin/")) {
        return await handleAdminApi(request, env, url);
      }

      return json({ ok: false, error: "not_found" }, 404);
    } catch (err) {
      console.error(JSON.stringify({ level: "error", path, message: err?.message || String(err) }));
      return json({ ok: false, error: "internal_error" }, 500);
    }
  },
};
