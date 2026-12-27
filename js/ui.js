// Sonora — componentes de interfaz reutilizables (plantillas HTML y toasts).

import { icon } from "./icons.js";
import { escapeHtml, fmtTime } from "./utils.js";
import { extractArtistsFromTrack, isAppOffline, isFavorite, isOfflineBusy, isOfflineSaved, state } from "./store.js";

function resolveTrackDuration(track) {
  const direct = Number(track?.duration) || 0;
  if (Number.isFinite(direct) && direct >= 1) return direct;
  const uid = track?.uid;
  if (!uid) return 0;
  const offDur = Number(state.offline?.get?.(uid)?.duration) || 0;
  if (Number.isFinite(offDur) && offDur >= 1) return offDur;
  const histDur = Number(state.history?.find?.((t) => t?.uid === uid && Number(t.duration) >= 1)?.duration) || 0;
  if (Number.isFinite(histDur) && histDur >= 1) return histDur;
  const favDur = Number(state.favorites?.find?.((t) => t?.uid === uid && Number(t.duration) >= 1)?.duration) || 0;
  return Number.isFinite(favDur) && favDur >= 1 ? favDur : 0;
}

function fmtTrackDuration(duration, { empty = "No disp." } = {}) {
  const sec = Number(duration) || 0;
  return Number.isFinite(sec) && sec >= 1 ? fmtTime(sec) : empty;
}

function offlineSourcePill(track) {
  const codec = String(track?.audioInfo?.codec || state.offline.get(track?.uid)?.audioInfo?.codec || "")
    .trim()
    .toUpperCase();
  const label = codec && codec !== "OFFLINE" && codec !== "STREAM" ? `LOCAL · ${codec}` : "LOCAL";
  const originLabel = SOURCE_LABEL[track?.source] || "YouTube";
  const tip = `Disponible sin conexión en este dispositivo · Origen: ${originLabel}`;
  return `<span class="source-pill source-offline" title="${escapeHtml(tip)}"><span class="source-dot offline"></span>${escapeHtml(label)}</span>`;
}

export const SOURCE_LABEL = {
  youtube: "YouTube",
  local: "Archivo local",
};

// Micro-vibración táctil nativa en Android (respeta el ajuste de vibración del sistema).
export function haptic(kind = "light") {
  try {
    window.SonoraAndroid?.haptic?.(kind);
  } catch {
    /* noop */
  }
}

function getToastHost() {
  const openDialogs = [...document.querySelectorAll("dialog[open]")];
  const dialog = openDialogs[openDialogs.length - 1];
  if (dialog) {
    let host = [...dialog.children].find((child) => child.classList?.contains("toasts"));
    if (!host) {
      host = document.createElement("div");
      host.className = "toasts toasts--dialog";
      host.setAttribute("aria-live", "polite");
      host.setAttribute("aria-atomic", "false");
      dialog.appendChild(host);
      dialog.addEventListener(
        "close",
        () => {
          setTimeout(() => {
            if (!dialog.open) host.remove();
          }, 0);
        },
        { once: true }
      );
    }
    return host;
  }
  return document.getElementById("toasts");
}

export function toast(message, type = "info", duration = 3400, opts = null) {
  const host = getToastHost();
  if (!host) return;
  const iconName = type === "success" ? "check" : type === "error" ? "alert" : type === "chat" ? "chat" : "info";
  const node = document.createElement("div");
  const hasAction = Boolean(opts?.actionLabel && typeof opts?.onAction === "function");
  node.className = `toast toast--${type}${opts?.onClick ? " is-clickable" : ""}${hasAction ? " has-action" : ""}`;
  node.setAttribute("role", type === "error" ? "alert" : "status");
  node.innerHTML = `<span class="toast-icon">${icon(iconName)}</span><span class="toast-text"></span>${
    hasAction ? `<button class="toast-action" type="button"></button>` : ""
  }<button class="toast-close" type="button" aria-label="Cerrar aviso">${icon("close")}</button>`;
  node.querySelector(".toast-text").textContent = message;
  const remove = () => {
    node.classList.add("is-leaving");
    setTimeout(() => node.remove(), 220);
  };
  if (hasAction) {
    const actionBtn = node.querySelector(".toast-action");
    if (actionBtn) {
      actionBtn.textContent = String(opts.actionLabel);
      actionBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        remove();
        opts.onAction();
      });
    }
  }
  node.querySelector(".toast-close").addEventListener("click", (ev) => {
    ev.stopPropagation();
    remove();
  });
  if (typeof opts?.onClick === "function") {
    node.addEventListener("click", () => {
      remove();
      opts.onClick();
    });
  }
  host.appendChild(node);
  while (host.children.length > 3) host.firstElementChild?.remove();
  if (duration > 0) setTimeout(remove, duration);
}

export function sourcePill(source, extraClass = "") {
  const label = SOURCE_LABEL[source] || source;
  return `<span class="source-pill source-${source}${extraClass ? " " + extraClass : ""}"><span class="source-dot ${source}"></span>${escapeHtml(label)}</span>`;
}

export function resolveArtworkUrl(url, uid = "") {
  const safeUrl = typeof url === "string" ? url.trim() : "";
  if (safeUrl) return safeUrl;
  const rawUid = typeof uid === "string" ? uid.trim() : "";
  if (rawUid.startsWith("youtube:")) {
    const ytId = rawUid.slice("youtube:".length).trim();
    if (ytId) return `https://i.ytimg.com/vi/${encodeURIComponent(ytId)}/hqdefault.jpg`;
  }
  return "";
}

export function artBox(url, className = "", alt = "", uid = "") {
  const safeUrl = resolveArtworkUrl(url, uid);
  const uidAttr = uid ? ` data-offline-art-uid="${escapeHtml(uid)}"` : "";
  const img = safeUrl
    ? `<img src="${escapeHtml(safeUrl)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" referrerpolicy="no-referrer"${uidAttr}>`
    : "";
  return `<span class="art-box${className ? " " + className : ""}${safeUrl ? "" : " no-art"}">${img}</span>`;
}

function playStateIcons() {
  return `<span class="ic-play">${icon("play")}</span><span class="ic-pause">${icon("pause")}</span>`;
}

function likeButton(track, extraClass = "") {
  const liked = isFavorite(track.uid);
  return `<button class="icon-btn like-btn${extraClass ? " " + extraClass : ""}" type="button" data-action="like" data-uid="${escapeHtml(track.uid)}" data-like-uid="${escapeHtml(track.uid)}" aria-label="${liked ? "Quitar de favoritos" : "Añadir a favoritos"}" aria-pressed="${liked}" title="${liked ? "Quitar de favoritos" : "Añadir a favoritos"}">${icon("heart")}</button>`;
}

function offlineButton(track, extraClass = "") {
  const uid = escapeHtml(track.uid);
  const saved = isOfflineSaved(track.uid);
  const busy = isOfflineBusy(track.uid);
  const label = busy
    ? "Descargando para escuchar sin conexión…"
    : saved
      ? "Guardada sin conexión (pulsar para quitar)"
      : "Descargar para escuchar sin conexión";
  return `<button class="icon-btn offline-btn${saved ? " is-saved" : ""}${busy ? " is-busy" : ""}${extraClass ? " " + extraClass : ""}" type="button" data-action="offline-toggle" data-uid="${uid}" data-offline-uid="${uid}" aria-label="${label}" aria-pressed="${saved}" title="${label}"${busy ? " disabled" : ""}><span class="ic-dl">${icon("download")}</span><span class="ic-saved">${icon("check")}</span><span class="spinner spinner--xs" aria-hidden="true"></span></button>`;
}

export function trackCard(track, { dismissible = false } = {}) {
  const uid = escapeHtml(track.uid);
  const title = escapeHtml(track.title);
  const cleanArtist = extractArtistsFromTrack(track).primaryName || track.artist;
  const artist = escapeHtml(cleanArtist);
  const dismissBtn = dismissible
    ? `<button class="card-dismiss" type="button" data-action="dismiss-rec" data-uid="${uid}" aria-label="No me interesa ${title}" title="No me interesa">${icon("close")}</button>`
    : "";
  return `
  <article class="track-card${isAppOffline() && !isOfflineSaved(track.uid) ? " is-offline-unavailable" : ""}" data-card-uid="${uid}">
    <div class="card-art-wrap">
      ${artBox(track.artwork, "card-art", "", track.uid)}
      <button class="card-play" type="button" data-action="play" data-uid="${uid}" aria-label="Reproducir ${title}" aria-pressed="false">${playStateIcons()}</button>
      ${sourcePill(track.source)}
      ${dismissBtn}
    </div>
    <div class="card-meta">
      <div class="card-text">
        <h3 class="card-title" title="${title}">${title}</h3>
        <p class="card-artist" title="${artist}">${artist}</p>
      </div>
      <div class="card-actions">
        ${offlineButton(track)}
        ${likeButton(track)}
      </div>
    </div>
  </article>`;
}

export function trackRow(track, opts = {}) {
  const {
    removePlaylistId = "",
    hideAdd = false,
    subSuffix = "",
    queueMode = false,
    offlineBadge = false,
    index = 0,
    total = 0,
    queueOffset = 0,
  } = opts;
  const uid = escapeHtml(track.uid);
  const title = escapeHtml(track.title);
  const artist = escapeHtml(track.artist);
  const album = track.album ? `<span class="dot-sep">·</span><span class="row-album">${escapeHtml(track.album)}</span>` : "";
  const rawGenre = String(track.genre || "").trim();
  const sourceLabel = String(SOURCE_LABEL[track.source] || "").trim();
  const genre = rawGenre && rawGenre.toLowerCase() !== sourceLabel.toLowerCase() ? escapeHtml(rawGenre) : "";
  const subSuffixHtml = subSuffix ? `<span class="dot-sep">·</span><span class="row-extra">${escapeHtml(subSuffix)}</span>` : "";
  const offlineNow = isAppOffline();
  const savedOffline = isOfflineSaved(track.uid);
  const unavailableOffline = offlineNow && !savedOffline;
  const offlineNoteHtml = unavailableOffline
    ? `<span class="dot-sep">·</span><span class="row-offline-note">Requiere conexión</span>`
    : "";

  if (queueMode) {
    const realIndex = queueOffset + index;
    const isFirst = realIndex <= 0;
    const isLast = total > 0 && realIndex >= total - 1;
    const durStr = fmtTrackDuration(track.duration, { empty: "" });
    const durHtml = durStr ? `<span class="row-dur">${durStr}</span>` : "";
    return `
  <li class="track-row track-row--queue${unavailableOffline ? " is-offline-unavailable" : ""}" data-row-uid="${uid}" data-queue-index="${realIndex}">
    <button class="queue-handle" type="button" data-queue-drag="${realIndex}" aria-label="Arrastrar para cambiar posición de ${title}" title="Arrastrar para reordenar">${icon("grip")}</button>
    <button class="row-art art-box${track.artwork ? "" : " no-art"}" type="button" data-action="play" data-uid="${uid}" aria-label="Reproducir ${title}" aria-pressed="false">
      ${track.artwork ? `<img src="${escapeHtml(track.artwork)}" data-offline-art-uid="${uid}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
      <span class="row-art-overlay">${playStateIcons()}</span>
    </button>
    <button class="row-text" type="button" data-action="play" data-uid="${uid}">
      <span class="row-title" title="${title}">${title}</span>
      <span class="row-sub"><span class="row-artist">${artist}</span>${album}${subSuffixHtml}${offlineNoteHtml}</span>
    </button>
    ${durHtml}
    <div class="row-actions row-actions--queue">
      <button class="icon-btn queue-move-btn" type="button" data-action="queue-move-up" data-queue-index="${realIndex}" aria-label="Subir en la cola" title="Subir"${isFirst ? " disabled" : ""}>${icon("chevronUp")}</button>
      <button class="icon-btn queue-move-btn" type="button" data-action="queue-move-down" data-queue-index="${realIndex}" aria-label="Bajar en la cola" title="Bajar"${isLast ? " disabled" : ""}>${icon("chevronDown")}</button>
      <button class="icon-btn row-remove" type="button" data-action="queue-remove" data-queue-index="${realIndex}" aria-label="Quitar de la cola" title="Quitar de la cola">${icon("close")}</button>
    </div>
  </li>`;
  }

  const addBtn = hideAdd
    ? ""
    : `<button class="icon-btn" type="button" data-action="add-to-playlist" data-uid="${uid}" aria-label="Añadir a una lista" title="Añadir a una lista">${icon("playlistAdd")}</button>`;
  const reorderPlaylistId = opts.reorderPlaylistId || "";
  const playlistAbsIdx = (Number(opts.indexOffset) || 0) + (Number(opts.index) || 0);
  const playlistTotal = Number(opts.totalCount) || Number(opts.total) || 0;
  const reorderBtns = reorderPlaylistId
    ? `<button class="icon-btn queue-move-btn" type="button" data-action="playlist-move-up" data-playlist-id="${escapeHtml(reorderPlaylistId)}" data-playlist-index="${playlistAbsIdx}" aria-label="Subir canción en la lista" title="Subir"${playlistAbsIdx <= 0 ? " disabled" : ""}>${icon("chevronUp")}</button><button class="icon-btn queue-move-btn" type="button" data-action="playlist-move-down" data-playlist-id="${escapeHtml(reorderPlaylistId)}" data-playlist-index="${playlistAbsIdx}" aria-label="Bajar canción en la lista" title="Bajar"${playlistTotal > 0 && playlistAbsIdx >= playlistTotal - 1 ? " disabled" : ""}>${icon("chevronDown")}</button>`
    : "";
  const removeBtn = removePlaylistId
    ? `<button class="icon-btn row-remove" type="button" data-action="remove-from-playlist" data-playlist-id="${escapeHtml(removePlaylistId)}" data-uid="${uid}" aria-label="Quitar de la lista" title="Quitar de la lista">${icon("close")}</button>`
    : "";
  const downloadBtn = offlineButton(track);
  const pillHtml = savedOffline ? offlineSourcePill(track) : sourcePill(track.source);
  const resolvedDur = resolveTrackDuration(track);
  const durHtml =
    resolvedDur >= 1
      ? `<span class="row-dur">${fmtTrackDuration(resolvedDur)}</span>`
      : `<span class="row-dur is-unknown" title="Duración no disponible" aria-label="Duración no disponible">No disp.</span>`;
  return `
  <li class="track-row${unavailableOffline ? " is-offline-unavailable" : ""}" data-row-uid="${uid}">
    <button class="row-art art-box${track.artwork ? "" : " no-art"}" type="button" data-action="play" data-uid="${uid}" aria-label="Reproducir ${title}" aria-pressed="false">
      ${track.artwork ? `<img src="${escapeHtml(track.artwork)}" data-offline-art-uid="${uid}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">` : ""}
      <span class="row-art-overlay">${playStateIcons()}</span>
    </button>
    <button class="row-text" type="button" data-action="play" data-uid="${uid}">
      <span class="row-title" title="${title}">${title}</span>
      <span class="row-sub"><span class="row-artist">${artist}</span>${album}${subSuffixHtml}${offlineNoteHtml}</span>
    </button>
    <span class="row-genre">${genre}</span>
    <span class="row-source-cell">${pillHtml}</span>
    ${durHtml}
    <div class="row-actions">
      ${reorderBtns}
      ${likeButton(track)}
      ${removeBtn}
      ${addBtn}
      ${downloadBtn}
      <button class="icon-btn row-more" type="button" data-action="track-menu" data-uid="${uid}" aria-label="Más opciones para ${title}" title="Más opciones">${icon("more")}</button>
    </div>
  </li>`;
}

export function trackList(tracks, opts = {}) {
  const total = Number(opts.totalCount) || tracks.length;
  return `<ul class="track-list${opts.queueMode ? " track-list--queue" : ""}" role="list">${tracks.map((t, index) => trackRow(t, { ...opts, index, total })).join("")}</ul>`;
}

export function skeletonCards(count = 8) {
  return Array.from({ length: count }, () => `
    <div class="track-card skeleton-card" aria-hidden="true">
      <div class="skeleton skeleton-art"></div>
      <div class="skeleton skeleton-line skeleton-line--title"></div>
      <div class="skeleton skeleton-line skeleton-line--sub"></div>
    </div>`).join("");
}

export function skeletonRows(count = 6) {
  return `<ul class="track-list" aria-hidden="true">${Array.from({ length: count }, () => `
    <li class="track-row skeleton-row">
      <div class="skeleton skeleton-art-sm"></div>
      <div class="skeleton-row-text">
        <div class="skeleton skeleton-line skeleton-line--title"></div>
        <div class="skeleton skeleton-line skeleton-line--sub"></div>
      </div>
    </li>`).join("")}</ul>`;
}

export function emptyState({ iconName = "music", title = "", text = "", actionHtml = "", extraClass = "" }) {
  return `
  <div class="empty-state${extraClass ? " " + extraClass : ""}">
    <div class="empty-icon">${icon(iconName)}</div>
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(text)}</p>
    ${actionHtml ? `<div class="empty-actions">${actionHtml}</div>` : ""}
  </div>`;
}

export function errorState(message, { retryAction = "", retryLabel = "Reintentar" } = {}) {
  return `
  <div class="error-state" role="alert">
    <div class="empty-icon empty-icon--error">${icon("alert")}</div>
    <div class="error-text">
      <h3>Algo no ha ido bien</h3>
      <p>${escapeHtml(message)}</p>
    </div>
    ${retryAction ? `<button class="btn btn-ghost btn-sm" type="button" data-action="${escapeHtml(retryAction)}">${icon("radio")} ${escapeHtml(retryLabel)}</button>` : ""}
  </div>`;
}

export function notice(message, type = "info", actionHtml = "") {
  return `<div class="notice notice--${type}"><span class="notice-icon">${icon(type === "error" ? "alert" : "info")}</span><p>${escapeHtml(message)}</p>${actionHtml}</div>`;
}

/* ------------------ Modales propios de confirmación / entrada ------------------ */

function openSonoraDialog({
  eyebrow = "Sonora",
  title = "Confirmar",
  message = "",
  confirmText = "Aceptar",
  cancelText = "Cancelar",
  danger = false,
  withInput = false,
  placeholder = "",
  defaultValue = "",
  maxLength = 80,
} = {}) {
  const dialog = typeof document !== "undefined" ? document.getElementById("sonoraPromptDialog") : null;
  if (!dialog) {
    if (withInput) return Promise.resolve(typeof window !== "undefined" ? window.prompt(message || title, defaultValue) : null);
    return Promise.resolve(typeof window !== "undefined" ? window.confirm(message || title) : false);
  }
  const eyebrowEl = dialog.querySelector("#sonoraPromptEyebrow");
  const titleEl = dialog.querySelector("#sonoraPromptTitle");
  const msgEl = dialog.querySelector("#sonoraPromptMessage");
  const inputWrap = dialog.querySelector("#sonoraPromptInputWrap");
  const inputEl = dialog.querySelector("#sonoraPromptInput");
  const formEl = dialog.querySelector("#sonoraPromptForm");
  const cancelBtn = dialog.querySelector("#sonoraPromptCancelBtn");
  const confirmBtn = dialog.querySelector("#sonoraPromptConfirmBtn");

  if (eyebrowEl) eyebrowEl.textContent = eyebrow;
  if (titleEl) titleEl.textContent = title;
  if (msgEl) {
    msgEl.textContent = message;
    msgEl.hidden = !message;
  }
  if (inputWrap) inputWrap.hidden = !withInput;
  if (inputEl instanceof HTMLInputElement) {
    inputEl.value = withInput ? String(defaultValue || "") : "";
    inputEl.placeholder = placeholder;
    inputEl.maxLength = maxLength;
    inputEl.required = withInput;
  }
  if (cancelBtn) {
    cancelBtn.textContent = cancelText;
    cancelBtn.hidden = !cancelText;
  }
  if (confirmBtn) {
    confirmBtn.textContent = confirmText;
    confirmBtn.classList.toggle("btn-danger", Boolean(danger));
    confirmBtn.classList.toggle("btn-primary", !danger);
  }

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      formEl?.removeEventListener("submit", onSubmit);
      cancelBtn?.removeEventListener("click", onCancel);
      dialog.removeEventListener("cancel", onCancel);
      dialog.removeEventListener("click", onBackdrop);
      if (dialog.open) dialog.close();
      resolve(val);
    };
    const onSubmit = (e) => {
      e.preventDefault();
      if (withInput && inputEl instanceof HTMLInputElement) {
        finish(inputEl.value);
      } else {
        finish(true);
      }
    };
    const onCancel = (e) => {
      if (e) e.preventDefault();
      finish(withInput ? null : false);
    };
    const onBackdrop = (e) => {
      if (e.target === dialog) onCancel(e);
    };

    formEl?.addEventListener("submit", onSubmit);
    cancelBtn?.addEventListener("click", onCancel);
    dialog.addEventListener("cancel", onCancel);
    dialog.addEventListener("click", onBackdrop);

    if (!dialog.open) dialog.showModal();
    requestAnimationFrame(() => {
      if (withInput && inputEl instanceof HTMLInputElement) {
        inputEl.focus();
        inputEl.select();
      } else {
        confirmBtn?.focus();
      }
    });
  });
}

export function sonoraConfirm(opts) {
  if (typeof opts === "string") {
    return openSonoraDialog({ title: "Confirmar acción", message: opts, withInput: false });
  }
  return openSonoraDialog({ ...opts, withInput: false });
}

export function sonoraPrompt(opts) {
  if (typeof opts === "string") {
    return openSonoraDialog({ title: opts, withInput: true });
  }
  return openSonoraDialog({ ...opts, withInput: true });
}

export { playStateIcons, likeButton, offlineButton };
