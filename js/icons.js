// Sonora — iconografia SVG en linea (sin dependencias externas).

const PATHS = {
  logo: {
    raw: `<rect width="64" height="64" rx="16" fill="#10131c"/><rect x=".75" y=".75" width="62.5" height="62.5" rx="15.25" fill="none" stroke="#ffffff" stroke-opacity=".14" stroke-width="1.2"/><path d="M50.9 19.2A22.8 22.8 0 0 1 54.8 32.8" fill="none" stroke="var(--accent, #ff7a4d)" stroke-opacity=".34" stroke-width="2" stroke-linecap="round"/><path d="M13.1 44.8A22.8 22.8 0 0 1 9.2 31.2" fill="none" stroke="var(--accent, #ff7a4d)" stroke-opacity=".34" stroke-width="2" stroke-linecap="round"/><path d="M42.5 17.8C39.5 13.6 33.2 12.6 27.4 14.4C20.8 16.4 18.6 21.8 22.2 25.4C25.2 28.4 31.2 28.6 37.2 29.6" fill="none" stroke="var(--accent, #ff7a4d)" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/><path d="M21.5 46.2C24.5 50.4 30.8 51.4 36.6 49.6C43.2 47.6 45.4 42.2 41.8 38.6C38.8 35.6 32.8 35.4 26.8 34.4" fill="none" stroke="var(--accent, #ff7a4d)" stroke-opacity=".82" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>`,
    viewBox: "0 0 64 64",
    plain: true,
  },
  play: { body: `<path d="M8 5.2v13.6a.8.8 0 0 0 1.2.7l11-6.8a.8.8 0 0 0 0-1.4l-11-6.8A.8.8 0 0 0 8 5.2Z" fill="currentColor" stroke="none"/>` },
  pause: { body: `<rect x="6.5" y="5" width="4" height="14" rx="1.3" fill="currentColor" stroke="none"/><rect x="13.5" y="5" width="4" height="14" rx="1.3" fill="currentColor" stroke="none"/>` },
  prev: { body: `<path d="M6 5v14"/><path d="M19 5.7 9.6 12 19 18.3V5.7Z" fill="currentColor" stroke="none"/>` },
  next: { body: `<path d="M18 5v14"/><path d="M5 5.7 14.4 12 5 18.3V5.7Z" fill="currentColor" stroke="none"/>` },
  shuffle: { body: `<path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.97a4 4 0 0 0 3.3-1.7l5.46-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.97a4 4 0 0 1 3.6 2.2"/><path d="M22 18h-6.04a4 4 0 0 1-3.3-1.8l-.36-.45"/>` },
  repeat: { body: `<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>` },
  heart: { body: `<path d="M12 20.3s-7.6-4.6-9.5-9.2C1 7.5 3.3 4 6.9 4c2 0 3.7 1 5.1 2.7C13.4 5 15.1 4 17.1 4c3.6 0 5.9 3.5 4.4 7.1-1.9 4.6-9.5 9.2-9.5 9.2Z"/>` },
  volume: { body: `<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/>` },
  volumeOff: { body: `<path d="M11 5 6 9H2v6h4l5 4V5Z"/><path d="m22 9-6 6"/><path d="m16 9 6 6"/>` },
  queue: { body: `<path d="M4 6h11"/><path d="M4 12h11"/><path d="M4 18h7"/><path d="M17 13.5v7l5-3.5-5-3.5Z" fill="currentColor" stroke="none"/>` },
  lyrics: { body: `<path d="M21 11.5a8.4 8.4 0 0 1-8.5 8.3 9 9 0 0 1-3.8-.8L3 21l1.7-4.6A7.9 7.9 0 0 1 4 11.5 8.4 8.4 0 0 1 12.5 3 8.4 8.4 0 0 1 21 11.5Z"/><path d="M8.5 10.5h8"/><path d="M8.5 14h5"/>` },
  plus: { body: `<path d="M12 5v14"/><path d="M5 12h14"/>` },
  playlistAdd: { body: `<path d="M3 6h11"/><path d="M3 12h8"/><path d="M3 18h6"/><path d="M17 11v8"/><path d="M13 15h8"/>` },
  download: { body: `<path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 20h16"/>` },
  folder: { body: `<path d="M3 6.5A2 2 0 0 1 5 4.5h4.2l2 2H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>` },
  search: { body: `<circle cx="11" cy="11" r="7"/><path d="m20 20-3.6-3.6"/>` },
  settings: { body: `<path d="M4 6h9"/><path d="M17 6h3"/><circle cx="15" cy="6" r="2"/><path d="M4 12h3"/><path d="M11 12h9"/><circle cx="9" cy="12" r="2"/><path d="M4 18h8"/><path d="M16 18h4"/><circle cx="14" cy="18" r="2"/>` },
  close: { body: `<path d="M6 6l12 12"/><path d="M18 6 6 18"/>` },
  chevronUp: { body: `<path d="m18 15-6-6-6 6"/>` },
  chevronDown: { body: `<path d="m6 9 6 6 6-6"/>` },
  grip: { body: `<path d="M5 9h14"/><path d="M5 15h14"/>` },
  chevronLeft: { body: `<path d="m15 6-6 6 6 6"/>` },
  chevronRight: { body: `<path d="m9 6 6 6-6 6"/>` },
  arrowUpLeft: { body: `<path d="M17 17 7 7"/><path d="M7 17V7h10"/>` },
  home: { body: `<path d="m3 10 9-7 9 7v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-9Z"/><path d="M9 21v-7h6v7"/>` },
  compass: { body: `<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z" fill="currentColor" stroke="none"/>` },
  sparkle: { body: `<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/>` },
  list: { body: `<path d="M4 6h10"/><path d="M4 11h10"/><path d="M4 16h6"/><circle cx="16.5" cy="16.5" r="2.6"/><path d="M19.1 16.5V7l2.4 1"/>` },
  history: { body: `<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3.5 2"/>` },
  trash: { body: `<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/>` },
  external: { body: `<path d="M14 4h6v6"/><path d="M20 4 10 14"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>` },
  expand: { body: `<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M16 3h3a2 2 0 0 1 2 2v3"/><path d="M8 21H5a2 2 0 0 1-2-2v-3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>` },
  music: { body: `<path d="M9 18V5l11-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="17" cy="16" r="3"/>` },
  disc: { body: `<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>` },
  check: { body: `<path d="m5 12.5 4.5 4.5L19 7.5"/>` },
  radio: { body: `<circle cx="12" cy="12" r="2"/><path d="M7.8 7.8a6 6 0 0 0 0 8.4"/><path d="M16.2 16.2a6 6 0 0 0 0-8.4"/><path d="M4.9 4.9a10 10 0 0 0 0 14.2"/><path d="M19.1 19.1a10 10 0 0 0 0-14.2"/>` },
  info: { body: `<circle cx="12" cy="12" r="9"/><path d="M12 11v5"/><path d="M12 7.6v.2"/>` },
  alert: { body: `<path d="M12 3.5 2.8 19.2a1 1 0 0 0 .9 1.5h16.6a1 1 0 0 0 .9-1.5L12 3.5Z"/><path d="M12 9.5v4.4"/><path d="M12 17.2v.2"/>` },
  clock: { body: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.3 2"/>` },
  wave: { body: `<path d="M3 12h2"/><path d="M7 8v8"/><path d="M11 5v14"/><path d="M15 9v6"/><path d="M19 7v10"/><path d="M21.5 12h.5"/>` },
  video: { body: `<rect x="3" y="5" width="18" height="14" rx="3.5"/><path d="m10 9.2 5 2.8-5 2.8V9.2Z" fill="currentColor" stroke="none"/>` },
  cloud: { body: `<path d="M7.2 18.5h9.6a3.7 3.7 0 0 0 .7-7.33A5.4 5.4 0 0 0 7.1 9.9a4.3 4.3 0 0 0 .1 8.6Z"/>` },
  more: { body: `<circle cx="12" cy="5.5" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none"/><circle cx="12" cy="18.5" r="1.4" fill="currentColor" stroke="none"/>` },
  playNext: { body: `<path d="M4 6h11"/><path d="M4 11h11"/><path d="M4 16h7"/><path d="M16 14.5v5l4-2.5-4-2.5Z" fill="currentColor" stroke="none"/>` },
  users: { body: `<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>` },
  copy: { body: `<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>` },
  qr: { body: `<rect x="3" y="3" width="7" height="7" rx="1.2"/><rect x="14" y="3" width="7" height="7" rx="1.2"/><rect x="3" y="14" width="7" height="7" rx="1.2"/><path d="M14 14h3v3h-3z"/><path d="M19 14h2v2"/><path d="M14 19h2v2"/><path d="M19 19h2v2"/>` },
  chat: { body: `<path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5Z"/><circle cx="9.2" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="12.5" cy="12" r="1.15" fill="currentColor" stroke="none"/><circle cx="15.8" cy="12" r="1.15" fill="currentColor" stroke="none"/>` },
  chatFilled: { body: `<path d="M20.5 11.5c0 4.55-3.8 8.25-8.5 8.25-1.36 0-2.64-.31-3.78-.86L3.5 20.5l1.38-4.24A7.96 7.96 0 0 1 3.5 11.5c0-4.55 3.8-8.25 8.5-8.25s8.5 3.7 8.5 8.25Z" fill="currentColor" stroke="none"/><circle cx="8.8" cy="11.5" r="1.2" fill="#12141a" stroke="none"/><circle cx="12" cy="11.5" r="1.2" fill="#12141a" stroke="none"/><circle cx="15.2" cy="11.5" r="1.2" fill="#12141a" stroke="none"/>` },
  send: { body: `<path d="M22 2 11 13"/><path d="m22 2-7 20-4-9-9-4 20-7Z"/>` },
  smile: { body: `<circle cx="12" cy="12" r="9"/><path d="M8.5 14.5s1.3 2 3.5 2 3.5-2 3.5-2"/><circle cx="9" cy="10" r=".9" fill="currentColor" stroke="none"/><circle cx="15" cy="10" r=".9" fill="currentColor" stroke="none"/>` },
  sticker: { body: `<path d="M15.5 3H6a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3h12a3 3 0 0 0 3-3v-9.5L15.5 3Z"/><path d="M15 3v4a2 2 0 0 0 2 2h4"/><path d="M8 14s1.5 2 4 2 4-2 4-2"/>` },
  bell: { body: `<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>` },
  bellOff: { body: `<path d="M8.7 3A6 6 0 0 1 18 8a21.3 21.3 0 0 0 .6 5"/><path d="M17 17H3s3-2 3-9a4.67 4.67 0 0 1 .3-1.7"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/><path d="m2 2 20 20"/>` },
  crown: { body: `<path d="m2 18 2-10 5 4 3-7 3 7 5-4 2 10H2Z"/>` },
  pip: { body: `<rect x="2" y="4" width="20" height="16" rx="2.5"/><rect x="12" y="11" width="8" height="6" rx="1.2" fill="currentColor" stroke="none"/>` },
  pin: { body: `<path d="M12 17v5"/><path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z"/>` },
  lock: { body: `<rect x="5" y="11" width="14" height="9" rx="2.2"/><path d="M8 11V7.5a4 4 0 0 1 8 0V11"/>` },
  unlock: { body: `<rect x="5" y="11" width="14" height="9" rx="2.2"/><path d="M8 11V7.5a4 4 0 0 1 7.6-1.7"/>` },
  headphones: { body: `<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1a2 2 0 0 1-2-2v-3a2 2 0 0 1 2-2h3zM3 19a2 2 0 0 0 2 2h1a2 2 0 0 0 2-2v-3a2 2 0 0 0-2-2H3z"/>` },
  tv: { body: `<rect x="2" y="4" width="20" height="14" rx="2.5"/><path d="M8 21h8"/><path d="M12 18v3"/>` },
  translate: { body: `<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>` },
};

export function icon(name, className = "") {
  const def = PATHS[name];
  if (!def) return "";
  const cls = `ic${className ? " " + className : ""}`;
  if (def.raw) {
    return `<svg class="${cls}" viewBox="${def.viewBox}" fill="none" aria-hidden="true" focusable="false">${def.raw}</svg>`;
  }
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${def.body}</svg>`;
}

export function hydrateIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((el) => {
    if (el.dataset.iconDone === "1") return;
    const name = el.dataset.icon;
    const cls = el.dataset.iconClass || "";
    el.innerHTML = icon(name, cls);
    el.dataset.iconDone = "1";
  });
}

export function setIcon(el, name, className = "") {
  if (!el) return;
  el.innerHTML = icon(name, className);
}

export const SOURCE_COLORS = {
  youtube: "#ff4d5e",
};
