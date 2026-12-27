// Estación Sonora — Panel Privado de Dueño (100% responsivo, paginado, dropdowns redondeados).

export const ADMIN_HTML = `<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
<meta name="theme-color" content="#0b0c10" />
<link rel="manifest" href="/manifest.webmanifest" />
<link rel="icon" href="/icon.svg" type="image/svg+xml" />
<link rel="apple-touch-icon" href="/icon.svg" />
<title>Estación Sonora · Control Total</title>
<style>
  :root {
    --bg: #0b0c10;
    --surface: #14161e;
    --surface-2: #1c1f2b;
    --border: rgba(255,255,255,0.09);
    --text: #f5f6fa;
    --muted: #9aa0b4;
    --accent: #ff7a4d;
    --accent-soft: rgba(255,122,77,0.16);
    --green: #38d996;
    --yellow: #f7c948;
    --red: #ff5c6c;
    --cyan: #5cd6ff;
    --radius: 16px;
    --radius-sm: 12px;
  }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; min-height: 100%; overflow-x: hidden; }
  button, input, textarea { font: inherit; color: inherit; }
  .wrap { max-width: 1200px; margin: 0 auto; padding: 16px 16px 48px; }
  .topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 18px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .logo-dot { width: 36px; height: 36px; border-radius: 12px; background: linear-gradient(135deg, #ff7a4d, #ff4d7d); display: grid; place-items: center; font-weight: 800; color: #0b0c10; }
  .brand h1 { margin: 0; font-size: 1.15rem; }
  .brand small { display: block; color: var(--muted); font-size: 0.78rem; }
  .tabs { display: flex; gap: 8px; flex-wrap: wrap; }
  .btn { border: 1px solid var(--border); background: var(--surface-2); color: var(--text); padding: 10px 14px; border-radius: 12px; cursor: pointer; min-height: 44px; font-weight: 600; font-size: 0.9rem; transition: transform .12s, background .15s, border-color .15s; display: inline-flex; align-items: center; justify-content: center; gap: 6px; }
  .btn:hover { background: #252938; }
  .btn:active { transform: scale(0.98); }
  .btn.primary { background: var(--accent); color: #120d0b; border-color: transparent; }
  .btn.primary:hover { filter: brightness(1.06); }
  .btn.danger { background: rgba(255,92,108,0.14); color: #ff8a96; border-color: rgba(255,92,108,0.35); }
  .btn.good { background: rgba(56,217,150,0.14); color: #6ef0b7; border-color: rgba(56,217,150,0.35); }
  .btn.sm { min-height: 36px; padding: 6px 10px; font-size: 0.8rem; border-radius: 10px; }
  .btn.active-tab { background: var(--accent-soft); border-color: var(--accent); color: var(--accent); }

  .card { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 16px; }
  .stats-caption { color: #b2b8cc; font-size: 0.82rem; margin: 0 0 8px; display: flex; align-items: center; gap: 6px; }
  .stats-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; margin-bottom: 16px; }
  .stat { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px; }
  .stat .label { color: #b2b8cc; font-size: 0.82rem; margin-bottom: 6px; }
  .stat .val { font-size: 1.55rem; font-weight: 800; }
  .val.green { color: var(--green); }
  .val.accent { color: var(--accent); }
  .val.red { color: var(--red); }
  .val.cyan { color: var(--cyan); }

  .toolbar { display: flex; flex-wrap: wrap; gap: 10px; align-items: center; margin-bottom: 14px; }
  .input { background: var(--surface-2); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; min-height: 44px; outline: none; width: 100%; }
  .input:focus { border-color: var(--accent); }
  .search-box { flex: 1 1 220px; }

  /* Dropdown redondeado propio (cero <select> nativos) */
  .dd { position: relative; min-width: 155px; }
  .dd-btn { width: 100%; justify-content: space-between; background: var(--surface-2); border: 1px solid var(--border); border-radius: 12px; min-height: 44px; padding: 8px 12px; cursor: pointer; display: flex; align-items: center; gap: 8px; font-size: 0.88rem; }
  .dd-menu { position: absolute; top: calc(100% + 6px); left: 0; min-width: 100%; max-width: calc(100vw - 32px); background: #1c1f2b; border: 1px solid rgba(255,255,255,0.14); border-radius: 14px; padding: 6px; box-shadow: 0 14px 36px rgba(0,0,0,0.48); z-index: 40; display: none; }
  .dd.open .dd-menu { display: block; }
  .dd-item { width: 100%; text-align: left; background: transparent; border: 0; border-radius: 10px; padding: 9px 10px; cursor: pointer; color: var(--text); font-size: 0.88rem; display: block; }
  .dd-item:hover, .dd-item.sel { background: var(--accent-soft); color: var(--accent); }

  .list-status { font-size: 0.84rem; color: var(--accent); margin: -4px 0 10px; display: none; align-items: center; gap: 8px; }
  .list-status.show { display: flex; }
  .user-list { display: grid; gap: 10px; transition: opacity .15s; }
  .user-list.is-loading { opacity: 0.5; pointer-events: none; user-select: none; }
  .user-row { background: var(--surface); border: 1px solid var(--border); border-radius: var(--radius); padding: 14px; display: flex; flex-direction: column; gap: 10px; }
  .user-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 8px; }
  .user-id { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
  .dot { width: 10px; height: 10px; border-radius: 50%; background: #555c70; flex-shrink: 0; }
  .dot.on { background: var(--green); box-shadow: 0 0 10px var(--green); }
  .pill { font-size: 0.76rem; padding: 3px 9px; border-radius: 999px; font-weight: 700; border: 1px solid var(--border); background: var(--surface-2); }
  .pill.demo { color: var(--yellow); border-color: rgba(247,201,72,0.35); background: rgba(247,201,72,0.1); }
  .pill.monthly { color: var(--cyan); border-color: rgba(92,214,255,0.35); background: rgba(92,214,255,0.1); }
  .pill.permanent { color: var(--green); border-color: rgba(56,217,150,0.35); background: rgba(56,217,150,0.1); }
  .pill.expired, .pill.banned { color: var(--red); border-color: rgba(255,92,108,0.35); background: rgba(255,92,108,0.1); }
  .pill.video-on { color: #d9a2ff; border-color: rgba(217,162,255,0.4); background: rgba(217,162,255,0.12); }
  .meta { color: #b2b8cc; font-size: 0.85rem; display: flex; flex-wrap: wrap; gap: 10px; align-items: center; }
  .key-group { display: inline-flex; align-items: center; gap: 4px; flex-wrap: wrap; }
  .code-chip { font-family: ui-monospace, Consolas, monospace; background: #101219; padding: 4px 8px; border-radius: 8px; border: 1px solid var(--border); font-size: 0.82rem; letter-spacing: 0.03em; }
  .key-btn { border: 1px solid var(--border); background: var(--surface-2); color: var(--text); border-radius: 8px; padding: 4px 8px; font-size: 0.76rem; font-weight: 600; cursor: pointer; min-height: 28px; }
  .key-btn:hover { background: #262b3b; }
  .actions { display: flex; flex-wrap: wrap; gap: 6px; }
  .pager { display: flex; align-items: center; justify-content: space-between; gap: 10px; margin-top: 14px; flex-wrap: wrap; }

  .cfg-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 14px; }
  .field { display: flex; flex-direction: column; gap: 6px; margin-bottom: 10px; }
  .field label { font-size: 0.86rem; color: #c4cadc; font-weight: 600; }
  .switch-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; background: var(--surface-2); border-radius: 12px; margin-bottom: 10px; }
  .switch-row span { font-size: 0.92rem; font-weight: 600; }
  .switch-row small { display: block; color: #b2b8cc; font-size: 0.82rem; font-weight: 400; margin-top: 2px; line-height: 1.35; }
  .diff-list { list-style: none; padding: 0; margin: 10px 0 14px; display: grid; gap: 8px; }
  .diff-list li { background: var(--surface-2); border: 1px solid var(--border); border-radius: 10px; padding: 9px 11px; font-size: 0.86rem; line-height: 1.35; }
  .diff-list li.crit { border-color: rgba(255,92,108,0.45); background: rgba(255,92,108,0.09); }
  .diff-list strong { display: block; margin-bottom: 2px; }
  .key-reveal-box { background: #101219; border: 1px solid var(--border); border-radius: 12px; padding: 14px; text-align: center; font-family: ui-monospace, Consolas, monospace; font-size: 1.08rem; letter-spacing: 0.06em; margin: 12px 0; word-break: break-all; }
  .toggle { width: 46px; height: 26px; border-radius: 999px; background: #34394d; border: 0; position: relative; cursor: pointer; flex-shrink: 0; transition: background .15s; }
  .toggle::after { content: ""; position: absolute; width: 20px; height: 20px; border-radius: 50%; background: #fff; top: 3px; left: 3px; transition: transform .15s; }
  .toggle.on { background: var(--accent); }
  .toggle.on::after { transform: translateX(20px); }

  .modal-bg { position: fixed; inset: 0; background: rgba(0,0,0,0.68); display: none; align-items: center; justify-content: center; padding: 16px; z-index: 60; }
  .modal-bg.open { display: flex; }
  .modal { width: 100%; max-width: 460px; max-height: 90vh; overflow-y: auto; background: var(--surface); border: 1px solid var(--border); border-radius: 20px; padding: 20px; }
  .modal h2 { margin: 0 0 12px; font-size: 1.1rem; }

  .auth-wrap { min-height: 100vh; display: grid; place-items: center; padding: 16px; }
  .auth-card { width: 100%; max-width: 390px; background: var(--surface); border: 1px solid var(--border); border-radius: 20px; padding: 24px; }
  .toast { position: fixed; bottom: 20px; left: 50%; transform: translateX(-50%); background: #222636; border: 1px solid var(--border); color: var(--text); padding: 10px 16px; border-radius: 14px; font-weight: 600; font-size: 0.88rem; z-index: 90; display: none; box-shadow: 0 12px 30px rgba(0,0,0,0.5); }
  .hidden { display: none !important; }
</style>
</head>
<body>

<div id="authScreen" class="auth-wrap hidden">
  <div class="auth-card">
    <div class="brand" style="margin-bottom:16px">
      <div class="logo-dot">S</div>
      <div>
        <h1>Estación Sonora</h1>
        <small id="authSub">Panel privado del dueño</small>
      </div>
    </div>
    <p id="authDesc" style="color:var(--muted);font-size:0.88rem;margin:0 0 14px"></p>
    <div class="field">
      <label for="authPass">Clave de administrador</label>
      <input id="authPass" class="input" type="password" placeholder="Mínimo 6 caracteres" autocomplete="current-password" />
    </div>
    <div id="authConfirmWrap" class="field hidden">
      <label for="authPass2">Confirmar clave</label>
      <input id="authPass2" class="input" type="password" placeholder="Repite tu clave" />
    </div>
    <button id="authSubmit" class="btn primary" style="width:100%;margin-top:6px">Entrar</button>
    <p id="authErr" style="color:var(--red);font-size:0.84rem;margin:10px 0 0"></p>
  </div>
</div>

<div id="appScreen" class="wrap hidden">
  <div class="topbar">
    <div class="brand">
      <div class="logo-dot">S</div>
      <div>
        <h1>Estación Sonora</h1>
        <small id="liveClock">Cloudflare · En vivo</small>
      </div>
    </div>
    <div class="tabs">
      <button class="btn active-tab" data-tab="users">Usuarios y Llaves</button>
      <button class="btn" data-tab="config">Configuración Total</button>
      <button class="btn primary" id="btnNewLicense">+ Nueva Llave</button>
      <button class="btn hidden" id="btnInstallApp" title="Instalar Estación Sonora como app">Instalar</button>
      <button class="btn" id="btnLogout">Salir</button>
    </div>
  </div>

  <div class="stats-caption">Totales globales de toda la Estación · no cambian al aplicar filtros</div>
  <div id="statsGrid" class="stats-grid"></div>

  <section id="tabUsers">
    <div class="toolbar">
      <div class="search-box"><input id="qSearch" class="input" placeholder="Buscar por nombre, llave o nota..." /></div>
      <div class="dd" id="ddStatus"></div>
      <div class="dd" id="ddPlatform"></div>
      <div class="dd" id="ddVideo"></div>
      <button class="btn" id="btnRefresh">Actualizar</button>
    </div>
    <div id="listStatus" class="list-status" aria-live="polite">Actualizando lista…</div>
    <div id="userList" class="user-list"></div>
    <div class="pager">
      <span id="pagerInfo" style="color:var(--muted);font-size:0.84rem"></span>
      <div style="display:flex;gap:8px">
        <button class="btn sm" id="btnPrev">Anterior</button>
        <button class="btn sm" id="btnNext">Siguiente</button>
      </div>
    </div>
  </section>

  <section id="tabConfig" class="hidden">
    <div class="cfg-grid">
      <div class="card">
        <h3 style="margin:0 0 12px">Auto-Demo y Acceso</h3>
        <div class="switch-row">
          <div><span>Auto-Demo activo</span><small>Quien instale Sonora prueba gratis automáticamente</small></div>
          <button class="toggle" id="cfgAutoDemo"></button>
        </div>
        <div class="field"><label>Días de Auto-Demo</label><input id="cfgDemoDays" class="input" type="number" min="1" max="90" /></div>
        <div class="field"><label>Avisar antes de vencer demo (días)</label><input id="cfgDemoWarn" class="input" type="number" min="0" max="30" /></div>
        <div class="field"><label>Tolerancia sin internet en demo (horas)</label><input id="cfgDemoOffline" class="input" type="number" min="1" max="720" /></div>
        <div class="field"><label>Modo de acceso</label><div class="dd" id="ddAccessMode"></div></div>
        <div class="switch-row">
          <div><span>Pedir nombre al entrar</span><small>Identifica de quién es cada licencia</small></div>
          <button class="toggle" id="cfgRequireName"></button>
        </div>
        <div class="switch-row">
          <div><span>Reportar si está reproduciendo</span><small>Muestra qué suena en vivo en tu Estación</small></div>
          <button class="toggle" id="cfgReportPlaying"></button>
        </div>
        <button id="btnSaveAccess" class="btn primary" style="width:100%;margin-top:8px">Guardar Auto-Demo y Acceso</button>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px">Mensualidad y Cobro</h3>
        <div class="field"><label>Monto mensual (USD)</label><input id="cfgPrice" class="input" type="number" step="0.5" min="0" /></div>
        <div class="field"><label>Etiqueta de tasa / moneda</label><input id="cfgRateLabel" class="input" placeholder="tasa BCV" /></div>
        <div class="field"><label>Día fijo de pago cada mes (1–28)</label><input id="cfgBillingDay" class="input" type="number" min="1" max="28" /></div>
        <div class="field"><label>Avisar cuántos días antes del corte</label><input id="cfgBillingWarn" class="input" type="number" min="0" max="15" /></div>
        <div class="field"><label>Tolerancia sin internet para pagos (horas)</label><input id="cfgPaidOffline" class="input" type="number" min="1" max="2160" /></div>
        <div class="field"><label>Tu WhatsApp (con código país, ej. 584121234567)</label><input id="cfgWhatsapp" class="input" placeholder="58412..." /></div>
        <div class="field"><label>Instrucciones de pago visibles al cobrar</label><textarea id="cfgPayInfo" class="input" rows="3"></textarea></div>
        <button id="btnSaveBilling" class="btn primary" style="width:100%;margin-top:8px">Guardar Mensualidad y Cobro</button>
      </div>

      <div class="card">
        <h3 style="margin:0 0 12px">Zona Video y Emergencia</h3>
        <div class="switch-row">
          <div><span>Video Global (maestro)</span><small>Apágalo para ocultar Video en todas las apps de golpe</small></div>
          <button class="toggle" id="cfgGlobalVideo"></button>
        </div>
        <div class="field"><label>Cómo ven Video quienes NO lo tienen</label><div class="dd" id="ddVideoMode"></div></div>
        <div class="field"><label>Mensaje del candado de Video</label><textarea id="cfgVideoMsg" class="input" rows="2"></textarea></div>
        <div class="switch-row">
          <div><span>Modo mantenimiento global</span><small>Pausa el acceso a todos temporalmente</small></div>
          <button class="toggle" id="cfgMaint"></button>
        </div>
        <div class="field"><label>Mensaje de mantenimiento</label><input id="cfgMaintMsg" class="input" /></div>
        <div class="field"><label>Versión mínima obligatoria (vacío = cualquiera)</label><input id="cfgMinVer" class="input" placeholder="ej. 1.1.9" /></div>
        <button id="btnSaveVideoMaint" class="btn primary" style="width:100%;margin-top:8px">Guardar Video y Emergencia</button>
      </div>
    </div>
  </section>
</div>

<div id="modalConfirmCfg" class="modal-bg">
  <div class="modal">
    <h2 id="confirmCfgTitle">Confirmar cambios</h2>
    <p id="confirmCfgSub" style="color:#b2b8cc;font-size:0.86rem;margin:0 0 8px">Revisa los cambios que se aplicarán en vivo:</p>
    <ul id="confirmCfgList" class="diff-list"></ul>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
      <button class="btn" id="btnCancelCfg">Cancelar</button>
      <button class="btn primary" id="btnApplyCfg">Confirmar y aplicar</button>
    </div>
  </div>
</div>

<div id="modalCreated" class="modal-bg">
  <div class="modal">
    <h2>Llave creada</h2>
    <p id="createdMeta" style="color:#b2b8cc;font-size:0.86rem;margin:0 0 8px"></p>
    <div id="createdKeyBox" class="key-reveal-box"></div>
    <p style="color:#b2b8cc;font-size:0.8rem;margin:0 0 12px">Por seguridad, la llave se mantiene oculta y no se copia automáticamente hasta que pulses «Copiar».</p>
    <div style="display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end">
      <button class="btn" id="btnToggleCreatedKey">Mostrar</button>
      <button class="btn primary" id="btnCopyCreatedKey">Copiar llave</button>
      <button class="btn" id="btnCloseCreated">Cerrar</button>
    </div>
  </div>
</div>

<div id="modalNew" class="modal-bg">
  <div class="modal">
    <h2>Crear nueva licencia</h2>
    <div class="field"><label>Nombre de la persona</label><input id="newOwner" class="input" placeholder="Ej. María Gómez" /></div>
    <div class="field"><label>Tipo de plan</label><div class="dd" id="ddNewPlan"></div></div>
    <div class="field"><label>Código personalizado (opcional)</label><input id="newCode" class="input" placeholder="Vacío = automático" /></div>
    <div class="field"><label>Máximo de dispositivos</label><input id="newMaxDev" class="input" type="number" min="1" max="10" value="1" /></div>
    <div class="switch-row">
      <div><span>Habilitar Zona Video</span><small>Apagado de fábrica si no lo activas</small></div>
      <button class="toggle" id="newVideo"></button>
    </div>
    <div class="field"><label>Nota privada (opcional)</label><input id="newNote" class="input" placeholder="Ej. Pagó por Pago Móvil" /></div>
    <div style="display:flex;gap:8px;justify-content:flex-end;margin-top:12px">
      <button class="btn" id="btnCancelNew">Cancelar</button>
      <button class="btn primary" id="btnCreateNew">Crear llave</button>
    </div>
  </div>
</div>

<div id="modalInstall" class="modal-bg">
  <div class="modal">
    <h2>Instalar Estación Sonora</h2>
    <p style="color:#b2b8cc;font-size:0.88rem;margin:0 0 12px;line-height:1.45">Puedes abrir la Estación como una app independiente en tu celular o PC:</p>
    <ul class="diff-list">
      <li><strong>Android / Chrome / Edge (PC)</strong>Abre el menú del navegador (⋮) y toca <b>«Instalar aplicación»</b> o <b>«Agregar a pantalla de inicio»</b>.</li>
      <li><strong>iPhone / iPad (Safari)</strong>Toca el botón <b>Compartir</b> y elige <b>«Agregar a inicio»</b>.</li>
    </ul>
    <div style="display:flex;justify-content:flex-end;margin-top:10px">
      <button class="btn primary" id="btnCloseInstall">Entendido</button>
    </div>
  </div>
</div>

<div id="toast" class="toast"></div>

<script>
(() => {
  const $ = (id) => document.getElementById(id);
  let state = {
    initialized: true,
    page: 1,
    totalPages: 1,
    status: "all",
    platform: "all",
    video: "all",
    q: "",
    config: {},
    newPlan: "monthly",
    newVideo: false,
  };

  function toast(msg) {
    const el = $("toast");
    el.textContent = msg;
    el.style.display = "block";
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { el.style.display = "none"; }, 2600);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      credentials: "same-origin",
      headers: { "Content-Type": "application/json", ...(opts.headers || {}) },
      ...opts,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.message || data.error || "Error");
    return data;
  }

  function makeDropdown(containerId, options, initial, onChange) {
    const el = $(containerId);
    let val = initial;
    function render() {
      const cur = options.find((o) => o.value === val) || options[0];
      el.innerHTML = \`
        <button type="button" class="dd-btn"><span>\${cur.label}</span><span>▾</span></button>
        <div class="dd-menu">
          \${options.map((o) => \`<button type="button" class="dd-item \${o.value === val ? "sel" : ""}" data-v="\${o.value}">\${o.label}</button>\`).join("")}
        </div>
      \`;
      el.querySelector(".dd-btn").onclick = (e) => {
        e.stopPropagation();
        document.querySelectorAll(".dd.open").forEach((d) => { if (d !== el) d.classList.remove("open"); });
        el.classList.toggle("open");
      };
      el.querySelectorAll(".dd-item").forEach((btn) => {
        btn.onclick = () => {
          val = btn.dataset.v;
          el.classList.remove("open");
          render();
          onChange(val);
        };
      });
    }
    render();
    return { set(v) { val = v; render(); }, get() { return val; } };
  }
  document.addEventListener("click", () => document.querySelectorAll(".dd.open").forEach((d) => d.classList.remove("open")));

  function bindToggle(id, initial, onChange) {
    const el = $(id);
    const set = (v) => { el.classList.toggle("on", Boolean(v)); el.dataset.on = v ? "1" : "0"; };
    set(initial);
    el.onclick = () => { const n = el.dataset.on !== "1"; set(n); if (onChange) onChange(n); };
    return { set, get: () => el.dataset.on === "1" };
  }

  function fmtDate(ms) {
    if (!ms) return "Sin vencimiento";
    return new Date(ms).toLocaleDateString("es-VE", { day: "2-digit", month: "short", year: "numeric" });
  }

  function fmtAgo(ms) {
    if (!ms) return "Nunca";
    const s = Math.max(0, Math.floor((Date.now() - ms) / 1000));
    if (s < 75) return "En línea ahora";
    if (s < 3600) return \`Hace \${Math.floor(s / 60)} min\`;
    if (s < 86400) return \`Hace \${Math.floor(s / 3600)} h\`;
    return \`Hace \${Math.floor(s / 86400)} d\`;
  }

  async function checkAuth() {
    const r = await api("/api/admin/auth/status");
    state.initialized = r.initialized;
    if (!r.authenticated) {
      $("appScreen").classList.add("hidden");
      $("authScreen").classList.remove("hidden");
      if (!r.initialized) {
        $("authSub").textContent = "Configuración inicial de seguridad";
        $("authDesc").textContent = "Crea tu clave privada de dueño para proteger la Estación Sonora.";
        $("authConfirmWrap").classList.remove("hidden");
        $("authSubmit").textContent = "Crear clave y entrar";
      } else {
        $("authSub").textContent = "Panel privado del dueño";
        $("authDesc").textContent = "Ingresa tu clave de administrador.";
        $("authConfirmWrap").classList.add("hidden");
        $("authSubmit").textContent = "Entrar";
      }
      return;
    }
    $("authScreen").classList.add("hidden");
    $("appScreen").classList.remove("hidden");
    await loadAll();
  }

  $("authSubmit").onclick = async () => {
    $("authErr").textContent = "";
    const password = $("authPass").value;
    try {
      if (!state.initialized) {
        if (password !== $("authPass2").value) { $("authErr").textContent = "Las claves no coinciden."; return; }
        await api("/api/admin/auth/setup", { method: "POST", body: JSON.stringify({ password }) });
      } else {
        await api("/api/admin/auth/login", { method: "POST", body: JSON.stringify({ password }) });
      }
      $("authPass").value = "";
      $("authPass2").value = "";
      await checkAuth();
    } catch (e) {
      $("authErr").textContent = e.message;
    }
  };
  $("authPass").addEventListener("keydown", (e) => { if (e.key === "Enter") $("authSubmit").click(); });

  $("btnLogout").onclick = async () => {
    await api("/api/admin/auth/logout", { method: "POST" });
    await checkAuth();
  };

  // Instalación PWA (botón Instalar en la barra superior)
  let deferredInstallPrompt = null;
  const isStandalone = window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("/sw.js").catch(() => {});
  }
  if (!isStandalone) {
    $("btnInstallApp").classList.remove("hidden");
  }
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    $("btnInstallApp").classList.remove("hidden");
  });
  window.addEventListener("appinstalled", () => {
    deferredInstallPrompt = null;
    $("btnInstallApp").classList.add("hidden");
    toast("Estación Sonora instalada");
  });
  $("btnInstallApp").onclick = async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const res = await deferredInstallPrompt.userChoice.catch(() => ({ outcome: "dismissed" }));
      if (res.outcome === "accepted") {
        deferredInstallPrompt = null;
        $("btnInstallApp").classList.add("hidden");
      }
      return;
    }
    $("modalInstall").classList.add("open");
  };
  $("btnCloseInstall").onclick = () => { $("modalInstall").classList.remove("open"); };

  // Tabs
  document.querySelectorAll("[data-tab]").forEach((btn) => {
    btn.onclick = () => {
      document.querySelectorAll("[data-tab]").forEach((b) => b.classList.remove("active-tab"));
      btn.classList.add("active-tab");
      const t = btn.dataset.tab;
      $("tabUsers").classList.toggle("hidden", t !== "users");
      $("tabConfig").classList.toggle("hidden", t !== "config");
    };
  });

  let usersReqSeq = 0;
  let isListBusy = false;
  let pendingCfgPayload = null;
  let createdKeyPlain = "";
  let createdKeyVisible = false;
  const revealedRowIds = new Set();

  function setListBusy(busy, label = "Actualizando lista…") {
    isListBusy = Boolean(busy);
    const list = $("userList");
    const status = $("listStatus");
    if (status) {
      if (isListBusy) {
        status.textContent = label;
        status.classList.add("show");
      } else {
        status.classList.remove("show");
      }
    }
    if (list) {
      list.classList.toggle("is-loading", isListBusy);
      list.setAttribute("aria-busy", String(isListBusy));
      list.querySelectorAll("button").forEach((b) => { b.disabled = isListBusy; });
    }
    if ($("btnPrev")) $("btnPrev").disabled = isListBusy || state.page <= 1;
    if ($("btnNext")) $("btnNext").disabled = isListBusy || state.page >= state.totalPages;
    if ($("btnRefresh")) $("btnRefresh").disabled = isListBusy;
  }

  function maskCode(code) {
    const s = String(code || "");
    if (!s || s === "SIN LLAVE") return "Sin llave";
    if (s.length <= 6) return "••••" + s.slice(-2);
    const parts = s.split("-");
    if (parts.length >= 2) {
      const last = parts[parts.length - 1];
      return parts[0] + "-••••-" + last.slice(-4);
    }
    return s.slice(0, 3) + "••••" + s.slice(-4);
  }

  function clearFilters() {
    state.q = "";
    state.status = "all";
    state.platform = "all";
    state.video = "all";
    state.page = 1;
    $("qSearch").value = "";
    ddStatus.set("all");
    ddPlatform.set("all");
    ddVideo.set("all");
    loadUsers();
  }

  // Filters
  const ddStatus = makeDropdown("ddStatus", [
    { value: "all", label: "Estado: Todos" },
    { value: "online", label: "En línea ahora" },
    { value: "demo", label: "En Auto-Demo" },
    { value: "monthly", label: "Mensual activo" },
    { value: "permanent", label: "Permanente (VIP)" },
    { value: "expired", label: "Vencido" },
    { value: "banned", label: "Baneado" },
  ], "all", (v) => { state.status = v; state.page = 1; loadUsers(); });

  const ddPlatform = makeDropdown("ddPlatform", [
    { value: "all", label: "Plataforma: Todas" },
    { value: "android", label: "Android APK" },
    { value: "windows", label: "Windows .exe" },
    { value: "web", label: "Web / PWA" },
  ], "all", (v) => { state.platform = v; state.page = 1; loadUsers(); });

  const ddVideo = makeDropdown("ddVideo", [
    { value: "all", label: "Video: Todos" },
    { value: "on", label: "Con Video ON" },
    { value: "off", label: "Solo Música" },
  ], "all", (v) => { state.video = v; state.page = 1; loadUsers(); });

  let searchTimer;
  $("qSearch").oninput = () => {
    clearTimeout(searchTimer);
    setListBusy(true, "Filtrando resultados…");
    searchTimer = setTimeout(() => { state.q = $("qSearch").value.trim(); state.page = 1; loadUsers(); }, 250);
  };
  $("btnRefresh").onclick = () => loadAll();
  $("btnPrev").onclick = () => { if (!isListBusy && state.page > 1) { state.page--; loadUsers(); } };
  $("btnNext").onclick = () => { if (!isListBusy && state.page < state.totalPages) { state.page++; loadUsers(); } };

  // Config controls
  const tAutoDemo = bindToggle("cfgAutoDemo", true);
  const tReqName = bindToggle("cfgRequireName", true);
  const tRepPlay = bindToggle("cfgReportPlaying", true);
  const tGlobVideo = bindToggle("cfgGlobalVideo", true);
  const tMaint = bindToggle("cfgMaint", false);
  const ddAccess = makeDropdown("ddAccessMode", [
    { value: "key_offline", label: "Llave + límite offline (Recomendado)" },
    { value: "key", label: "Llave sin límite offline" },
    { value: "open", label: "Abierta (solo baneo)" },
  ], "key_offline", () => {});
  const ddVideoMode = makeDropdown("ddVideoMode", [
    { value: "hidden", label: "Modo invisible (oculto)" },
    { value: "locked", label: "Modo candado (Video 🔒)" },
  ], "hidden", () => {});

  function fillConfig(c) {
    state.config = c;
    tAutoDemo.set(c.auto_demo_enabled);
    $("cfgDemoDays").value = c.demo_days;
    $("cfgDemoWarn").value = c.demo_warn_days;
    $("cfgDemoOffline").value = c.demo_offline_hours;
    ddAccess.set(c.access_mode);
    tReqName.set(c.require_name);
    tRepPlay.set(c.report_now_playing);
    $("cfgPrice").value = c.monthly_price_usd;
    $("cfgRateLabel").value = c.monthly_rate_label;
    $("cfgBillingDay").value = c.billing_day;
    $("cfgBillingWarn").value = c.billing_warn_days;
    $("cfgPaidOffline").value = c.paid_offline_hours;
    $("cfgWhatsapp").value = c.whatsapp_number;
    $("cfgPayInfo").value = c.payment_instructions;
    tGlobVideo.set(c.global_video_enabled);
    ddVideoMode.set(c.video_locked_mode);
    $("cfgVideoMsg").value = c.video_locked_message;
    tMaint.set(c.maintenance_mode);
    $("cfgMaintMsg").value = c.maintenance_message;
    $("cfgMinVer").value = c.min_version;
  }

  const CFG_META = {
    auto_demo_enabled: { label: "Auto-Demo activo", fmt: (v) => v ? "Sí" : "No" },
    demo_days: { label: "Días de Auto-Demo", fmt: (v) => v + " días" },
    demo_warn_days: { label: "Aviso antes de vencer demo", fmt: (v) => v + " días" },
    demo_offline_hours: { label: "Tolerancia offline en demo", fmt: (v) => v + " h" },
    access_mode: { label: "Modo de acceso", crit: true, fmt: (v) => ({ key_offline: "Llave + límite offline", key: "Llave sin límite offline", open: "Abierta (solo baneo)" }[v] || v) },
    require_name: { label: "Pedir nombre al entrar", fmt: (v) => v ? "Sí" : "No" },
    report_now_playing: { label: "Reportar qué suena en vivo", fmt: (v) => v ? "Sí" : "No" },
    monthly_price_usd: { label: "Monto mensual (USD)", fmt: (v) => "$" + v },
    monthly_rate_label: { label: "Etiqueta de tasa / moneda", fmt: (v) => v || "(vacío)" },
    billing_day: { label: "Día fijo de pago", fmt: (v) => "Día " + v },
    billing_warn_days: { label: "Días de aviso de cobro", fmt: (v) => v + " días" },
    paid_offline_hours: { label: "Tolerancia offline para pagos", fmt: (v) => v + " h" },
    whatsapp_number: { label: "WhatsApp de cobro", fmt: (v) => v || "(vacío)" },
    payment_instructions: { label: "Instrucciones de pago", fmt: (v) => v ? (v.length > 48 ? v.slice(0, 48) + "…" : v) : "(vacío)" },
    global_video_enabled: { label: "Video Global (maestro)", crit: true, fmt: (v) => v ? "Encendido" : "Apagado" },
    video_locked_mode: { label: "Cómo ven Video sin permiso", fmt: (v) => v === "locked" ? "Candado visible" : "Invisible (oculto)" },
    video_locked_message: { label: "Mensaje del candado de Video", fmt: (v) => v ? (v.length > 48 ? v.slice(0, 48) + "…" : v) : "(vacío)" },
    maintenance_mode: { label: "Modo mantenimiento global", crit: true, fmt: (v) => v ? "ACTIVO (bloquea a todos)" : "Desactivado" },
    maintenance_message: { label: "Mensaje de mantenimiento", fmt: (v) => v || "(vacío)" },
    min_version: { label: "Versión mínima obligatoria", crit: true, fmt: (v) => v || "Cualquiera" },
  };

  function openCfgConfirm(sectionTitle, payload) {
    const diffs = [];
    for (const [k, nextVal] of Object.entries(payload)) {
      const prevVal = state.config[k];
      if (String(prevVal ?? "") !== String(nextVal ?? "")) {
        const meta = CFG_META[k] || { label: k, fmt: (v) => String(v) };
        diffs.push({ key: k, label: meta.label, crit: Boolean(meta.crit), from: meta.fmt(prevVal), to: meta.fmt(nextVal) });
      }
    }
    if (!diffs.length) {
      toast("No hay cambios pendientes en esta sección");
      return;
    }
    const esc = (t) => String(t || "").replace(/[&<>"']/g, (m) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
    pendingCfgPayload = payload;
    $("confirmCfgTitle").textContent = "Confirmar: " + sectionTitle;
    $("confirmCfgList").innerHTML = diffs.map((d) =>
      \`<li class="\${d.crit ? "crit" : ""}"><strong>\${esc(d.label)}\${d.crit ? " · Cambio crítico" : ""}</strong>\${esc(d.from)} → <b>\${esc(d.to)}</b></li>\`
    ).join("");
    $("modalConfirmCfg").classList.add("open");
  }

  $("btnCancelCfg").onclick = () => { pendingCfgPayload = null; $("modalConfirmCfg").classList.remove("open"); };
  $("btnApplyCfg").onclick = async () => {
    if (!pendingCfgPayload) return;
    try {
      const r = await api("/api/admin/config", { method: "PUT", body: JSON.stringify(pendingCfgPayload) });
      pendingCfgPayload = null;
      $("modalConfirmCfg").classList.remove("open");
      fillConfig(r.config);
      toast("Cambios aplicados en vivo");
      loadOverview().catch(() => {});
    } catch (e) { toast(e.message); }
  };

  $("btnSaveAccess").onclick = () => openCfgConfirm("Auto-Demo y Acceso", {
    auto_demo_enabled: tAutoDemo.get(),
    demo_days: Number($("cfgDemoDays").value),
    demo_warn_days: Number($("cfgDemoWarn").value),
    demo_offline_hours: Number($("cfgDemoOffline").value),
    access_mode: ddAccess.get(),
    require_name: tReqName.get(),
    report_now_playing: tRepPlay.get(),
  });

  $("btnSaveBilling").onclick = () => openCfgConfirm("Mensualidad y Cobro", {
    monthly_price_usd: Number($("cfgPrice").value),
    monthly_rate_label: $("cfgRateLabel").value,
    billing_day: Number($("cfgBillingDay").value),
    billing_warn_days: Number($("cfgBillingWarn").value),
    paid_offline_hours: Number($("cfgPaidOffline").value),
    whatsapp_number: $("cfgWhatsapp").value,
    payment_instructions: $("cfgPayInfo").value,
  });

  $("btnSaveVideoMaint").onclick = () => openCfgConfirm("Zona Video y Emergencia", {
    global_video_enabled: tGlobVideo.get(),
    video_locked_mode: ddVideoMode.get(),
    video_locked_message: $("cfgVideoMsg").value,
    maintenance_mode: tMaint.get(),
    maintenance_message: $("cfgMaintMsg").value,
    min_version: $("cfgMinVer").value,
  });

  // New License modal
  const ddNewPlan = makeDropdown("ddNewPlan", [
    { value: "monthly", label: "Mensual (corte día 27 · $2 BCV)" },
    { value: "permanent", label: "Permanente (VIP · sin vencimiento)" },
    { value: "demo", label: "Llave Demo temporal" },
  ], "monthly", (v) => { state.newPlan = v; });
  const tNewVideo = bindToggle("newVideo", false, (v) => { state.newVideo = v; });

  function renderCreatedModal() {
    $("createdKeyBox").textContent = createdKeyVisible ? createdKeyPlain : maskCode(createdKeyPlain);
    $("btnToggleCreatedKey").textContent = createdKeyVisible ? "Ocultar" : "Mostrar";
  }

  $("btnToggleCreatedKey").onclick = () => {
    createdKeyVisible = !createdKeyVisible;
    renderCreatedModal();
  };
  $("btnCopyCreatedKey").onclick = async () => {
    try { await navigator.clipboard.writeText(createdKeyPlain); toast("Llave copiada al portapapeles"); }
    catch { toast("No se pudo copiar automáticamente; pulsa Mostrar para copiarla"); }
  };
  $("btnCloseCreated").onclick = () => {
    createdKeyPlain = "";
    createdKeyVisible = false;
    $("modalCreated").classList.remove("open");
  };

  $("btnNewLicense").onclick = () => { $("modalNew").classList.add("open"); $("newOwner").focus(); };
  $("btnCancelNew").onclick = () => { $("modalNew").classList.remove("open"); };
  $("btnCreateNew").onclick = async () => {
    try {
      const owner = $("newOwner").value;
      const plan = ddNewPlan.get();
      const r = await api("/api/admin/licenses", {
        method: "POST",
        body: JSON.stringify({
          owner_name: owner,
          plan,
          code: $("newCode").value,
          max_devices: Number($("newMaxDev").value) || 1,
          video_enabled: tNewVideo.get(),
          admin_note: $("newNote").value,
        }),
      });
      $("modalNew").classList.remove("open");
      $("newOwner").value = ""; $("newCode").value = ""; $("newNote").value = "";
      createdKeyPlain = r.license.code;
      createdKeyVisible = false;
      const planText = { monthly: "Plan Mensual", permanent: "Permanente (VIP)", demo: "Demo temporal" }[plan] || plan;
      $("createdMeta").textContent = \`Para: \${r.license.owner_name || owner || "Sin nombre"} · \${planText}\`;
      renderCreatedModal();
      $("modalCreated").classList.add("open");
      toast("Llave creada correctamente");
      await loadAll();
    } catch (e) { toast(e.message); }
  };

  async function doAction(kind, id, action, extra = {}, rowSeq = usersReqSeq) {
    if (isListBusy || rowSeq !== usersReqSeq) return;
    if (action === "ban") {
      const reason = prompt("Motivo del baneo (opcional):", "Acceso suspendido por el administrador.");
      if (reason === null) return;
      extra.reason = reason;
    }
    setListBusy(true, "Aplicando acción…");
    try {
      const url = kind === "license" ? \`/api/admin/licenses/\${id}/action\` : \`/api/admin/devices/\${encodeURIComponent(id)}/action\`;
      await api(url, { method: "POST", body: JSON.stringify({ action, ...extra }) });
      toast("Acción aplicada");
      await loadAll();
    } catch (e) {
      setListBusy(false);
      toast(e.message);
    }
  }

  async function renameItem(kind, id, currentName, rowSeq = usersReqSeq) {
    if (isListBusy || rowSeq !== usersReqSeq) return;
    const next = prompt("Nombre de esta persona:", currentName || "");
    if (next === null) return;
    setListBusy(true, "Guardando nombre…");
    try {
      if (kind === "license") {
        await api(\`/api/admin/licenses/\${id}\`, { method: "PATCH", body: JSON.stringify({ owner_name: next }) });
      } else {
        await api(\`/api/admin/devices/\${encodeURIComponent(id)}/action\`, { method: "POST", body: JSON.stringify({ action: "rename", user_name: next }) });
      }
      toast("Nombre actualizado");
      await loadUsers();
    } catch (e) {
      setListBusy(false);
      toast(e.message);
    }
  }

  async function loadOverview() {
    const r = await api("/api/admin/overview");
    fillConfig(r.config);
    const s = r.stats;
    $("statsGrid").innerHTML = \`
      <div class="stat"><div class="label">En línea ahora</div><div class="val green">\${s.online_now}</div></div>
      <div class="stat"><div class="label">Mensuales activos</div><div class="val cyan">\${s.active_monthly}</div></div>
      <div class="stat"><div class="label">Permanentes (VIP)</div><div class="val accent">\${s.active_permanent}</div></div>
      <div class="stat"><div class="label">En Auto-Demo</div><div class="val">\${s.active_demo}</div></div>
      <div class="stat"><div class="label">Con Video ON</div><div class="val">\${s.video_enabled}</div></div>
      <div class="stat"><div class="label">Vencidos / Baneados</div><div class="val red">\${s.expired} / \${s.banned}</div></div>
    \`;
    $("liveClock").textContent = \`Cloudflare · Corte día \${r.config.billing_day} ($\${r.config.monthly_price_usd} \${r.config.monthly_rate_label})\`;
  }

  async function loadUsers(silent = false) {
    const seq = ++usersReqSeq;
    if (!silent) {
      setListBusy(true, "Actualizando lista…");
    }
    const qs = new URLSearchParams({
      page: state.page, limit: 15, q: state.q, status: state.status, platform: state.platform, video: state.video
    });
    let r;
    try {
      r = await api("/api/admin/users?" + qs.toString());
    } catch (e) {
      if (seq === usersReqSeq) {
        setListBusy(false);
        if (!silent) toast("No se pudo actualizar la lista: " + e.message);
      }
      return;
    }
    if (seq !== usersReqSeq) return;
    state.totalPages = Math.max(1, Number(r.total_pages) || 1);
    state.page = Math.max(1, Math.min(Number(r.page) || 1, state.totalPages));
    setListBusy(false);
    $("pagerInfo").textContent = \`Página \${state.page} de \${state.totalPages} · \${r.total} registro(s)\`;
    $("btnPrev").disabled = state.page <= 1;
    $("btnNext").disabled = state.page >= state.totalPages;

    const hasFilters = Boolean(state.q || state.status !== "all" || state.platform !== "all" || state.video !== "all");
    if (!r.items.length) {
      if (hasFilters) {
        $("userList").innerHTML = \`
          <div class="card" style="text-align:center;color:#b2b8cc">
            <p style="margin:0 0 12px">No hay coincidencias con los filtros actuales.</p>
            <div style="display:flex;gap:8px;justify-content:center;flex-wrap:wrap">
              <button class="btn primary sm" id="btnEmptyClear">Limpiar filtros</button>
              <button class="btn sm" id="btnEmptyNew">+ Nueva Llave</button>
            </div>
          </div>\`;
        $("btnEmptyClear").onclick = clearFilters;
        $("btnEmptyNew").onclick = () => $("btnNewLicense").click();
      } else {
        $("userList").innerHTML = \`
          <div class="card" style="text-align:center;color:#b2b8cc">
            <p style="margin:0 0 12px">Todavía no hay usuarios ni llaves registradas.</p>
            <button class="btn primary sm" id="btnEmptyNew">+ Nueva Llave</button>
          </div>\`;
        $("btnEmptyNew").onclick = () => $("btnNewLicense").click();
      }
      return;
    }

    const esc = (t) => String(t || "").replace(/[&<>"']/g, (m) => ({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[m]));
    const planLabel = { demo: "Demo", monthly: "Mensual", permanent: "Permanente VIP", expired: "Vencido", banned: "Baneado", no_license: "Sin llave" };

    const fmtExpiry = (u) => {
      if (u.kind === "device" || u.plan === "none") return "Vencimiento: No aplica (sin llave)";
      if (u.plan === "permanent") return "Vencimiento: Permanente (VIP)";
      return "Vence: " + fmtDate(u.expires_at);
    };

    $("userList").innerHTML = r.items.map((u) => {
      const rowKeyId = \`\${u.kind}:\${u.id}\`;
      const isRev = revealedRowIds.has(rowKeyId);
      const keyBlock = u.kind === "license"
        ? \`<span class="key-group">
            <span class="code-chip" data-key-display="\${esc(rowKeyId)}">\${esc(isRev ? u.code : maskCode(u.code))}</span>
            <button type="button" class="key-btn" data-reveal="\${esc(rowKeyId)}" data-code="\${esc(u.code)}">\${isRev ? "Ocultar" : "Mostrar"}</button>
            <button type="button" class="key-btn" data-copy="\${esc(u.code)}">Copiar</button>
          </span>\`
        : \`<span class="code-chip">Sin llave</span>\`;
      return \`
      <div class="user-row">
        <div class="user-head">
          <div class="user-id">
            <span class="dot \${u.online ? "on" : ""}" title="\${u.online ? "Online" : "Desconectado"}"></span>
            <strong>\${esc(u.owner_name)}</strong>
            <span class="pill \${u.computed_state}">\${planLabel[u.computed_state] || u.computed_state}</span>
            \${u.video_enabled ? '<span class="pill video-on">Video ON</span>' : ''}
            \${keyBlock}
          </div>
          <span style="color:#b2b8cc;font-size:0.82rem">\${fmtAgo(u.last_seen_at)}</span>
        </div>
        <div class="meta">
          <span>📱 \${esc(u.platform)} \${u.app_version ? "v" + esc(u.app_version) : ""}</span>
          <span>📅 \${fmtExpiry(u)}</span>
          \${u.is_playing ? \`<span style="color:var(--green)">▶ \${esc(u.now_playing || "Reproduciendo")}</span>\` : ""}
          \${u.admin_note ? \`<span>📝 \${esc(u.admin_note)}</span>\` : ""}
        </div>
        <div class="actions">
          <button class="btn sm" data-act="rename" data-kind="\${u.kind}" data-id="\${esc(u.id)}" data-name="\${esc(u.owner_name)}">Nombre</button>
          \${u.kind === "license" ? \`
            <button class="btn sm good" data-act="pay_month" data-kind="license" data-id="\${esc(u.id)}">Pagar mes (→ \${state.config.billing_day || 27})</button>
            <button class="btn sm" data-act="extend_demo" data-kind="license" data-id="\${esc(u.id)}">+\${state.config.demo_days || 7}d Demo</button>
            <button class="btn sm" data-act="make_permanent" data-kind="license" data-id="\${esc(u.id)}">Permanente</button>
            <button class="btn sm" data-act="toggle_video" data-kind="license" data-id="\${esc(u.id)}">\${u.video_enabled ? "Apagar Video" : "Activar Video"}</button>
          \` : ""}
          \${u.status === "banned"
            ? \`<button class="btn sm good" data-act="unban" data-kind="\${u.kind}" data-id="\${esc(u.id)}">Desbanear</button>\`
            : \`<button class="btn sm danger" data-act="ban" data-kind="\${u.kind}" data-id="\${esc(u.id)}">Banear</button>\`
          }
        </div>
      </div>
    \`;
    }).join("");

    $("userList").querySelectorAll("[data-reveal]").forEach((btn) => {
      btn.onclick = () => {
        const k = btn.dataset.reveal;
        const code = btn.dataset.code;
        const disp = $("userList").querySelector(\`[data-key-display="\${CSS.escape(k)}"]\`);
        if (revealedRowIds.has(k)) {
          revealedRowIds.delete(k);
          if (disp) disp.textContent = maskCode(code);
          btn.textContent = "Mostrar";
        } else {
          revealedRowIds.add(k);
          if (disp) disp.textContent = code;
          btn.textContent = "Ocultar";
        }
      };
    });
    $("userList").querySelectorAll("[data-copy]").forEach((el) => {
      el.onclick = async () => {
        try { await navigator.clipboard.writeText(el.dataset.copy); toast("Llave copiada al portapapeles"); }
        catch { toast("No se pudo copiar; pulsa Mostrar para copiarla"); }
      };
    });
    $("userList").querySelectorAll("[data-act]").forEach((btn) => {
      btn.onclick = () => {
        if (isListBusy || seq !== usersReqSeq) return;
        const { act, kind, id, name } = btn.dataset;
        if (act === "rename") return renameItem(kind, id, name, seq);
        doAction(kind, id, act, {}, seq);
      };
    });
  }

  async function loadAll() {
    await loadOverview();
    await loadUsers();
  }

  checkAuth();
  setInterval(() => {
    if (!$("appScreen").classList.contains("hidden") && !$("tabUsers").classList.contains("hidden")) {
      loadOverview().catch(() => {});
      loadUsers(true).catch(() => {});
    }
  }, 15000);
})();
</script>
</body>
</html>`;
