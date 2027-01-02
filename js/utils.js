// Sonora — utilidades generales.

import { STORAGE_PREFIX } from "./config.js";

export function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

export function fmtTime(totalSeconds) {
  let s = Math.max(0, Math.floor(Number(totalSeconds) || 0));
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  const sec = s % 60;
  const mm = h > 0 ? String(m).padStart(2, "0") : String(m);
  return h > 0 ? `${h}:${mm}:${String(sec).padStart(2, "0")}` : `${mm}:${String(sec).padStart(2, "0")}`;
}

let compactFormatter;
export function fmtCount(n) {
  const value = Number(n) || 0;
  if (value >= 1_000_000_000) {
    const num = (value / 1_000_000_000).toFixed(1).replace(/\.0$/, "").replace(".", ",");
    return `${num} MM`;
  }
  try {
    compactFormatter ||= new Intl.NumberFormat("es", { notation: "compact", maximumFractionDigits: 1 });
    return compactFormatter.format(value);
  } catch {
    return String(value);
  }
}

export function debounce(fn, wait = 350) {
  let timer;
  const debounced = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  debounced.cancel = () => clearTimeout(timer);
  return debounced;
}

export function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(STORAGE_PREFIX + key);
    if (raw == null) return fallback;
    return JSON.parse(raw);
  } catch {
    return fallback;
  }
}

export function writeJSON(key, value) {
  try {
    localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function removeKey(key) {
  try {
    localStorage.removeItem(STORAGE_PREFIX + key);
  } catch {
    /* sin almacenamiento disponible */
  }
}

export function timeAgo(timestamp) {
  const diff = Date.now() - Number(timestamp || 0);
  if (!Number.isFinite(diff) || diff < 0) return "ahora";
  const min = Math.floor(diff / 60000);
  if (min < 1) return "hace un momento";
  if (min < 60) return `hace ${min} min`;
  const hours = Math.floor(min / 60);
  if (hours < 24) return `hace ${hours} h`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `hace ${days} d`;
  try {
    return new Date(timestamp).toLocaleDateString("es", { day: "numeric", month: "short" });
  } catch {
    return "";
  }
}

export function sanitizeFilename(name) {
  return String(name || "sonora")
    .replace(/[\\/:*?"<>|]+/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120) || "sonora";
}

export function randomOf(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export function isTextInput(target) {
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest("input, textarea, select, [contenteditable='true']"));
}
