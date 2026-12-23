// Sonora — Transferencia instantánea y cifrada de extremo a extremo (AES-GCM-256)
// de biblioteca y algoritmo entre dispositivos, sin Firewall y sin requerir la misma Wi-Fi.
// Usa un relay HTTPS efímero (ntfy.sh) que solo almacena bytes cifrados opacos.

import { getBackendBase } from "./api.js";

const RELAY_BASE = "https://ntfy.sh";
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // Sin 0/O ni 1/I/L
const TOPIC_SALT = "sonora:e2e:topic:v2";
const KEY_SALT = "sonora:e2e:aes256:v2";
const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024; // 4 MB

function randomFromAlphabet(len) {
  let out = "";
  const arr = typeof crypto !== "undefined" && crypto.getRandomValues
    ? crypto.getRandomValues(new Uint8Array(len))
    : Array.from({ length: len }, () => Math.floor(Math.random() * 256));
  for (let i = 0; i < len; i++) {
    out += CODE_ALPHABET[arr[i] % CODE_ALPHABET.length];
  }
  return out;
}

export function normalizeP2PBackupCode(raw) {
  const clean = String(raw || "").trim();
  if (!clean) return "";
  // Formatos admitidos: "K7M4P9", "K7M-4P9", "sonora://backup/K7M4P9", "https://.../?p2pbackup=K7M4P9"
  const uriMatch = clean.match(/^sonora:\/\/backup\/([A-Za-z0-9-]{6,10})\/?$/i);
  if (uriMatch) {
    const code = uriMatch[1].replace(/-/g, "").toUpperCase();
    return /^[A-Z0-9]{6}$/.test(code) ? code : "";
  }
  if (/^https?:\/\//i.test(clean)) {
    try {
      const u = new URL(clean);
      const q = (u.searchParams.get("p2pbackup") || "").replace(/-/g, "").trim().toUpperCase();
      if (/^[A-Z0-9]{6}$/.test(q)) return q;
    } catch {
      return "";
    }
    return "";
  }
  const stripped = clean.replace(/[\s-]/g, "").toUpperCase();
  if (/^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{6}$/.test(stripped)) {
    return stripped;
  }
  return "";
}

async function sha256Bytes(text) {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest("SHA-256", data);
  return new Uint8Array(hash);
}

function bytesToHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64(bytes) {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64ToBytes(b64) {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveTopicAndKey(code) {
  const topicHash = await sha256Bytes(`${TOPIC_SALT}:${code}`);
  const topic = `sonora-bk-${bytesToHex(topicHash).slice(0, 18)}`;
  const keyRaw = await sha256Bytes(`${KEY_SALT}:${code}`);
  const aesKey = await crypto.subtle.importKey(
    "raw",
    keyRaw,
    { name: "AES-GCM" },
    false,
    ["encrypt", "decrypt"]
  );
  return { topic, aesKey };
}

async function maybeGzip(bytes) {
  if (typeof CompressionStream === "undefined") return { gzipped: false, bytes };
  try {
    const cs = new CompressionStream("gzip");
    const writer = cs.writable.getWriter();
    writer.write(bytes);
    writer.close();
    const compressed = new Uint8Array(await new Response(cs.readable).arrayBuffer());
    if (compressed.length < bytes.length) return { gzipped: true, bytes: compressed };
  } catch {
    /* fallback sin compresión */
  }
  return { gzipped: false, bytes };
}

async function maybeGunzip(bytes, gzipped) {
  if (!gzipped) return bytes;
  if (typeof DecompressionStream === "undefined") {
    throw new Error("Tu navegador no soporta descompresión gzip para este respaldo.");
  }
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return new Uint8Array(await new Response(ds.readable).arrayBuffer());
}

async function encryptBackupPayload(payload, code) {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(payload));
  if (jsonBytes.length > MAX_PAYLOAD_BYTES) {
    throw new Error("El respaldo supera el límite de 4 MB. Usa Exportar respaldo (.json).");
  }
  const { gzipped, bytes } = await maybeGzip(jsonBytes);
  const { topic, aesKey } = await deriveTopicAndKey(code);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuf = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aesKey, bytes);
  const envelope = JSON.stringify({
    v: 2,
    gz: gzipped ? 1 : 0,
    iv: bytesToBase64(iv),
    ct: bytesToBase64(new Uint8Array(cipherBuf)),
  });
  return { topic, envelope };
}

async function decryptBackupEnvelope(envelopeText, code) {
  let env = null;
  try {
    env = JSON.parse(String(envelopeText || ""));
  } catch {
    throw new Error("El respaldo recibido no tiene un formato válido.");
  }
  if (!env || env.v !== 2 || !env.iv || !env.ct) {
    throw new Error("El respaldo recibido está incompleto o corrupto.");
  }
  const { aesKey } = await deriveTopicAndKey(code);
  const iv = base64ToBytes(env.iv);
  const ct = base64ToBytes(env.ct);
  let plainBytes;
  try {
    const plainBuf = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, aesKey, ct);
    plainBytes = new Uint8Array(plainBuf);
  } catch {
    throw new Error("No se pudo descifrar el respaldo. Revisa que el código sea correcto.");
  }
  const decodedBytes = await maybeGunzip(plainBytes, Boolean(env.gz));
  const text = new TextDecoder().decode(decodedBytes);
  const parsed = JSON.parse(text);
  if (!parsed || typeof parsed !== "object") {
    throw new Error("El respaldo descifrado no es válido.");
  }
  return parsed;
}

export async function startP2PBackupShare(payload, { onStatus } = {}) {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Este entorno no soporta cifrado WebCrypto para transferencia segura.");
  }
  const code = randomFromAlphabet(6);
  if (typeof onStatus === "function") onStatus("Cifrando y preparando código…");

  const { topic, envelope } = await encryptBackupPayload(payload, code);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  let uploaded = false;
  let lastError = "";

  // 1. Subir a través del proxy local (PC/Android) para evitar el bloqueo de ntfy.sh a la cabecera Origin
  try {
    const base = getBackendBase();
    if (base) {
      const proxyResp = await fetch(`${base}/api/transfer/relay/${encodeURIComponent(topic)}`, {
        method: "POST",
        headers: { "Content-Type": "text/plain; charset=utf-8" },
        body: envelope,
        signal: controller.signal,
      });
      if (proxyResp.ok) {
        uploaded = true;
      } else if (proxyResp.status !== 404) {
        lastError = `El servidor de transferencia respondió ${proxyResp.status}.`;
      }
    }
  } catch {
    /* intenta directo como respaldo */
  }

  // 2. Respaldo directo (entornos sin backend local)
  if (!uploaded) {
    try {
      const resp = await fetch(`${RELAY_BASE}/${encodeURIComponent(topic)}`, {
        method: "PUT",
        headers: {
          Filename: "sonora-backup.enc",
          "Content-Type": "text/plain; charset=utf-8",
        },
        body: envelope,
        signal: controller.signal,
      });
      if (resp.ok) {
        uploaded = true;
      } else {
        lastError = `El servidor de transferencia respondió ${resp.status}. Intenta de nuevo.`;
      }
    } catch {
      lastError = lastError || "No se pudo subir el respaldo cifrado. Comprueba tu conexión a internet.";
    }
  }

  clearTimeout(timer);

  if (!uploaded) {
    throw new Error(lastError || "No se pudo subir el respaldo cifrado. Comprueba tu conexión a internet.");
  }

  if (typeof onStatus === "function") {
    onStatus(`Listo para escanear o escribir el código ${code} (cifrado E2E, sin Firewall).`);
  }

  return {
    code,
    qrText: `sonora://backup/${code}`,
    stop: () => {},
  };
}

export async function receiveP2PBackup(rawCode, { timeoutMs = 15000 } = {}) {
  const code = normalizeP2PBackupCode(rawCode);
  if (!code) {
    throw new Error("Código de transferencia no válido. Debe tener 6 letras o números.");
  }
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Este entorno no soporta cifrado WebCrypto.");
  }

  const { topic } = await deriveTopicAndKey(code);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  // 1. Descargar a través del proxy local si está disponible
  try {
    const base = getBackendBase();
    if (base) {
      const proxyResp = await fetch(`${base}/api/transfer/relay/${encodeURIComponent(topic)}`, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (proxyResp.ok) {
        const envelopeText = await proxyResp.text();
        clearTimeout(timer);
        return decryptBackupEnvelope(envelopeText, code);
      }
      if (proxyResp.status === 404) {
        const contentType = proxyResp.headers.get("content-type") || "";
        if (contentType.includes("application/json")) {
          const errData = await proxyResp.json().catch(() => null);
          const detail = errData?.detail || errData?.error || "";
          if (detail && /código no encontrado|expir/i.test(detail)) {
            clearTimeout(timer);
            throw new Error(detail);
          }
        }
      }
    }
  } catch (err) {
    if (err?.message && /código no encontrado|expir/i.test(err.message)) {
      clearTimeout(timer);
      throw err;
    }
    /* cae a descarga directa desde ntfy.sh */
  }

  // 2. Descarga directa desde ntfy.sh (compatible con versiones anteriores y PWA sin backend)
  let attachmentUrl = "";
  let inlineMessage = "";

  for (let attempt = 0; attempt < 2; attempt++) {
    let pollResp;
    try {
      pollResp = await fetch(`${RELAY_BASE}/${encodeURIComponent(topic)}/json?poll=1&since=1h`, {
        cache: "no-store",
        signal: controller.signal,
      });
    } catch {
      clearTimeout(timer);
      throw new Error("No se pudo conectar para descargar el respaldo. Comprueba tu conexión a internet.");
    }

    if (!pollResp.ok) {
      clearTimeout(timer);
      throw new Error("No se encontró ningún respaldo con ese código.");
    }

    const rawLines = await pollResp.text();
    const lines = rawLines
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    for (let i = lines.length - 1; i >= 0; i--) {
      try {
        const msg = JSON.parse(lines[i]);
        if (msg?.attachment?.url) {
          attachmentUrl = String(msg.attachment.url);
          break;
        }
        if (typeof msg?.message === "string" && msg.message.startsWith('{"v":2')) {
          inlineMessage = msg.message;
          break;
        }
      } catch {
        /* ignora líneas no JSON */
      }
    }

    if (attachmentUrl || inlineMessage) break;
    if (attempt === 0) {
      await new Promise((r) => setTimeout(r, 850));
    }
  }

  if (!attachmentUrl && !inlineMessage) {
    clearTimeout(timer);
    throw new Error("Código no encontrado o expirado. Verifica las 6 letras o genera un código nuevo.");
  }

  let envelopeText = inlineMessage;
  if (attachmentUrl) {
    let dlResp;
    try {
      dlResp = await fetch(attachmentUrl, { cache: "no-store", signal: controller.signal });
    } catch {
      clearTimeout(timer);
      throw new Error("Se interrumpió la descarga del respaldo. Intenta de nuevo.");
    }
    if (!dlResp.ok) {
      clearTimeout(timer);
      throw new Error("El respaldo expiró o ya no está disponible. Genera un código nuevo.");
    }
    envelopeText = await dlResp.text();
  }
  clearTimeout(timer);

  return decryptBackupEnvelope(envelopeText, code);
}
