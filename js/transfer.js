// Sonora — Transferencia P2P (WebRTC) de biblioteca y algoritmo sin Firewall ni misma Wi-Fi.
// Usa el mismo servidor de señalización PeerJS + STUN que Sala Sonora, pero en un canal efímero dedicado.

const SIGNAL_HOST = "0.peerjs.com";
const SIGNAL_PATH = "/peerjs";
const SIGNAL_KEY = "peerjs";
const BACKUP_PEER_PREFIX = "sonora-bk-";
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789"; // Sin 0/O ni 1/I/L
const CHUNK_SIZE = 12000;
const SHARE_TTL_MS = 10 * 60 * 1000;

const RTC_CONFIG = {
  iceServers: [
    { urls: "stun:stun.l.google.com:19302" },
    { urls: "stun:stun1.l.google.com:19302" },
    { urls: "stun:stun2.l.google.com:19302" },
    { urls: "stun:stun.cloudflare.com:3478" },
  ],
};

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

function openSignalSocket(peerId, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    const token = randomFromAlphabet(12).toLowerCase();
    const url = `wss://${SIGNAL_HOST}${SIGNAL_PATH}?key=${SIGNAL_KEY}&id=${encodeURIComponent(peerId)}&token=${encodeURIComponent(token)}`;
    let settled = false;
    let ws;
    try {
      ws = new WebSocket(url);
    } catch {
      reject(new Error("Este navegador no permite abrir la conexión P2P."));
      return;
    }

    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try { ws.close(); } catch { /* noop */ }
        reject(new Error("No se pudo conectar al servidor de enlace P2P. Comprueba tu conexión a internet."));
      }
    }, timeoutMs);

    ws.addEventListener("message", (ev) => {
      let msg = null;
      try { msg = JSON.parse(String(ev.data || "")); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "OPEN" && !settled) {
        settled = true;
        clearTimeout(timer);
        resolve(ws);
      } else if ((msg.type === "ID-TAKEN" || msg.type === "ERROR") && !settled) {
        settled = true;
        clearTimeout(timer);
        try { ws.close(); } catch { /* noop */ }
        reject(new Error(msg.payload?.msg || "No se pudo reservar el código de transferencia."));
      }
    });

    ws.addEventListener("error", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error("No se pudo establecer el enlace P2P. Verifica tu conexión a internet."));
      }
    });

    ws.addEventListener("close", () => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(new Error("La conexión P2P se cerró antes de completarse."));
      }
    });
  });
}

function sendSignal(ws, payload) {
  if (ws && ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

async function sendPayloadOverChannel(dc, jsonStr, onProgress) {
  const totalChunks = Math.max(1, Math.ceil(jsonStr.length / CHUNK_SIZE));
  dc.send(JSON.stringify({ type: "meta", totalChunks, totalChars: jsonStr.length }));
  for (let i = 0; i < totalChunks; i++) {
    if (dc.readyState !== "open") throw new Error("El canal P2P se cerró durante el envío.");
    while (dc.bufferedAmount > 128 * 1024) {
      await new Promise((r) => setTimeout(r, 20));
      if (dc.readyState !== "open") throw new Error("El canal P2P se cerró durante el envío.");
    }
    const slice = jsonStr.slice(i * CHUNK_SIZE, (i + 1) * CHUNK_SIZE);
    dc.send(JSON.stringify({ type: "chunk", index: i, data: slice }));
    if (typeof onProgress === "function") {
      onProgress(Math.round(((i + 1) / totalChunks) * 100));
    }
  }
  dc.send(JSON.stringify({ type: "done" }));
}

export async function startP2PBackupShare(payload, { onStatus, onSent } = {}) {
  const jsonStr = JSON.stringify(payload);
  const code = randomFromAlphabet(6);
  const myPeerId = `${BACKUP_PEER_PREFIX}${code}`;
  const ws = await openSignalSocket(myPeerId);

  const peers = new Map();
  let stopped = false;

  const heartbeat = setInterval(() => {
    sendSignal(ws, { type: "HEARTBEAT" });
  }, 20000);

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(heartbeat);
    clearTimeout(ttlTimer);
    for (const entry of peers.values()) {
      try { entry.dc?.close(); } catch { /* noop */ }
      try { entry.pc?.close(); } catch { /* noop */ }
    }
    peers.clear();
    try { ws.close(); } catch { /* noop */ }
  };

  const ttlTimer = setTimeout(() => {
    stop();
    if (typeof onStatus === "function") onStatus("Código expirado. Genera uno nuevo si aún lo necesitas.");
  }, SHARE_TTL_MS);

  ws.addEventListener("message", async (ev) => {
    if (stopped) return;
    let msg = null;
    try { msg = JSON.parse(String(ev.data || "")); } catch { return; }
    if (!msg || typeof msg !== "object") return;
    const src = String(msg.src || "");
    if (!src) return;

    if (msg.type === "OFFER" && msg.payload?.sdp) {
      const connId = msg.payload.connectionId || `bk_${randomFromAlphabet(6)}`;
      const pc = new RTCPeerConnection(RTC_CONFIG);
      const entry = { pc, dc: null, remoteReady: false, pending: [] };
      peers.set(src, entry);

      pc.onicecandidate = (e) => {
        if (e.candidate && !stopped) {
          sendSignal(ws, {
            type: "CANDIDATE",
            dst: src,
            payload: { candidate: e.candidate, connectionId: connId, type: "data" },
          });
        }
      };

      pc.ondatachannel = (e) => {
        const dc = e.channel;
        entry.dc = dc;
        dc.onopen = async () => {
          if (typeof onStatus === "function") onStatus("Dispositivo conectado. Enviando respaldo…");
          try {
            await sendPayloadOverChannel(dc, jsonStr, (pct) => {
              if (typeof onStatus === "function") onStatus(`Enviando respaldo… ${pct}%`);
            });
          } catch {
            if (typeof onStatus === "function") onStatus("Se interrumpió el envío. Puedes intentar de nuevo.");
          }
        };
        dc.onmessage = (mev) => {
          try {
            const reply = JSON.parse(String(mev.data || ""));
            if (reply?.type === "ack") {
              if (typeof onStatus === "function") onStatus("Respaldo enviado correctamente.");
              if (typeof onSent === "function") onSent();
              setTimeout(() => {
                try { dc.close(); } catch { /* noop */ }
                try { pc.close(); } catch { /* noop */ }
                peers.delete(src);
              }, 300);
            }
          } catch { /* noop */ }
        };
      };

      try {
        await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
        entry.remoteReady = true;
        for (const cand of entry.pending) {
          await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
        }
        entry.pending = [];
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        sendSignal(ws, {
          type: "ANSWER",
          dst: src,
          payload: { sdp: pc.localDescription, connectionId: connId, type: "data" },
        });
      } catch {
        try { pc.close(); } catch { /* noop */ }
        peers.delete(src);
      }
    } else if (msg.type === "CANDIDATE" && msg.payload?.candidate) {
      const entry = peers.get(src);
      if (!entry) return;
      if (entry.remoteReady) {
        entry.pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate)).catch(() => {});
      } else {
        entry.pending.push(msg.payload.candidate);
      }
    }
  });

  ws.addEventListener("close", () => {
    clearInterval(heartbeat);
  });

  return {
    code,
    qrText: `sonora://backup/${code}`,
    stop,
  };
}

export async function receiveP2PBackup(rawCode, { onProgress, timeoutMs = 22000 } = {}) {
  const code = normalizeP2PBackupCode(rawCode);
  if (!code) {
    throw new Error("Código de transferencia no válido. Debe tener 6 letras o números.");
  }
  const targetPeerId = `${BACKUP_PEER_PREFIX}${code}`;
  const myPeerId = `sonora-bkr-${randomFromAlphabet(8).toLowerCase()}`;
  const ws = await openSignalSocket(myPeerId, 10000);

  return new Promise((resolve, reject) => {
    const connId = `bk_${randomFromAlphabet(6)}`;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    const dc = pc.createDataChannel("sonora-backup", { ordered: true });
    let remoteReady = false;
    const pendingCandidates = [];
    let settled = false;
    let totalChunks = 0;
    const chunks = [];

    const cleanup = () => {
      clearTimeout(timer);
      try { dc.close(); } catch { /* noop */ }
      try { pc.close(); } catch { /* noop */ }
      try { ws.close(); } catch { /* noop */ }
    };

    const fail = (message) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(message));
    };

    const finish = (backupObj) => {
      if (settled) return;
      settled = true;
      try {
        if (dc.readyState === "open") dc.send(JSON.stringify({ type: "ack" }));
      } catch { /* noop */ }
      setTimeout(cleanup, 250);
      resolve(backupObj);
    };

    const timer = setTimeout(() => {
      fail("No se pudo conectar con el otro dispositivo. Verifica que el código siga abierto en pantalla y que ambos tengan internet.");
    }, timeoutMs);

    pc.onicecandidate = (e) => {
      if (e.candidate && !settled) {
        sendSignal(ws, {
          type: "CANDIDATE",
          dst: targetPeerId,
          payload: { candidate: e.candidate, connectionId: connId, type: "data" },
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === "failed") {
        fail("La conexión directa entre dispositivos falló. Intenta generar un nuevo código o usar Exportar/Importar .json.");
      }
    };

    dc.onmessage = (ev) => {
      if (settled) return;
      let msg = null;
      try { msg = JSON.parse(String(ev.data || "")); } catch { return; }
      if (!msg || typeof msg !== "object") return;
      if (msg.type === "meta") {
        totalChunks = Math.max(1, Number(msg.totalChunks) || 1);
        chunks.length = totalChunks;
      } else if (msg.type === "chunk") {
        const idx = Number(msg.index);
        if (idx >= 0 && idx < totalChunks) {
          chunks[idx] = String(msg.data || "");
          if (typeof onProgress === "function") {
            const received = chunks.filter((c) => typeof c === "string").length;
            onProgress(Math.round((received / totalChunks) * 100));
          }
        }
      } else if (msg.type === "done") {
        try {
          const fullJson = chunks.join("");
          const parsed = JSON.parse(fullJson);
          if (!parsed || typeof parsed !== "object") {
            fail("El respaldo recibido está incompleto o dañado.");
            return;
          }
          finish(parsed);
        } catch {
          fail("No se pudo leer el respaldo recibido. Intenta de nuevo.");
        }
      }
    };

    ws.addEventListener("message", async (ev) => {
      if (settled) return;
      let msg = null;
      try { msg = JSON.parse(String(ev.data || "")); } catch { return; }
      if (!msg || typeof msg !== "object") return;

      if (msg.type === "ANSWER" && msg.payload?.sdp) {
        try {
          await pc.setRemoteDescription(new RTCSessionDescription(msg.payload.sdp));
          remoteReady = true;
          for (const cand of pendingCandidates) {
            await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
          }
          pendingCandidates.length = 0;
        } catch {
          fail("No se pudo negociar la conexión directa con el otro dispositivo.");
        }
      } else if (msg.type === "CANDIDATE" && msg.payload?.candidate) {
        if (remoteReady) {
          pc.addIceCandidate(new RTCIceCandidate(msg.payload.candidate)).catch(() => {});
        } else {
          pendingCandidates.push(msg.payload.candidate);
        }
      } else if (msg.type === "LEAVE" || msg.type === "EXPIRE") {
        fail("El código expiró o el otro dispositivo cerró la ventana de compartir.");
      }
    });

    (async () => {
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        sendSignal(ws, {
          type: "OFFER",
          dst: targetPeerId,
          payload: { sdp: pc.localDescription, connectionId: connId, type: "data" },
        });
      } catch {
        fail("No se pudo iniciar la transferencia P2P.");
      }
    })();
  });
}
