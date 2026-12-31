// Sonora — constantes y configuración estática.

export const APP_NAME = "Sonora";
export const APP_VERSION = "1.1.12";
export const GITHUB_REPO = "luiggiberaldi/sonora";
export const RELEASES_MANIFEST_URL = `https://github.com/${GITHUB_REPO}/releases/latest/download/latest.json`;
export const RELEASES_API_URL = `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`;
export const RELEASES_PAGE_URL = `https://github.com/${GITHUB_REPO}/releases/latest`;
export const STORAGE_PREFIX = "sonora:v1:";

export const LRCLIB_BASE = "https://lrclib.net/api";
export const LYRICS_FALLBACK_BASE = "https://api.lyrics.ovh/v1";
export const STATION_API_URL = "https://sonora-station.luiggiberaldi94.workers.dev";

// Backend local (server/app.py): YouTube a traves de yt-dlp.
export const DEFAULT_BACKEND_PORT = 8787;
export const LOCAL_SOURCES = ["youtube"];
export const SEARCH_SOURCES = ["youtube"];

export function isLocalSource(source) {
  return source === "youtube";
}

// URL base del backend cuando no hay una URL personalizada en Ajustes.
// - Servido por el propio backend (puerto 8787) o tras un proxy sin puerto: mismo origen.
// - Servidor estatico de desarrollo (4173, 5500, Live Server...): mismo host, puerto 8787.
export function defaultBackendBase() {
  const { protocol, hostname, port, origin } = window.location;
  if (protocol === "file:") return `http://127.0.0.1:${DEFAULT_BACKEND_PORT}`;
  if (port === String(DEFAULT_BACKEND_PORT) || !port) return origin;
  const scheme = protocol === "https:" ? "https:" : "http:";
  return `${scheme}//${hostname || "127.0.0.1"}:${DEFAULT_BACKEND_PORT}`;
}

export const AUDIUS_GENRES = [
  { label: "Todo", value: "" },
  { label: "Electrónica", value: "Electronic" },
  { label: "Hip-Hop", value: "Hip-Hop/Rap" },
  { label: "Lo-Fi", value: "Lo-Fi" },
  { label: "House", value: "House" },
  { label: "Techno", value: "Techno" },
  { label: "Dubstep", value: "Dubstep" },
  { label: "Drum & Bass", value: "Drum & Bass" },
  { label: "Trap", value: "Trap" },
  { label: "Ambient", value: "Ambient" },
  { label: "Pop", value: "Pop" },
  { label: "Rock", value: "Rock" },
  { label: "Latino", value: "Latin" },
  { label: "R&B / Soul", value: "R&B/Soul" },
  { label: "Alternativa", value: "Alternative" },
  { label: "Metal", value: "Metal" },
  { label: "Folk", value: "Folk" },
  { label: "Experimental", value: "Experimental" },
  { label: "Soundtrack", value: "Soundtrack" },
];

export const AUDIUS_TIMES = [
  { label: "Semana", value: "week" },
  { label: "Mes", value: "month" },
  { label: "Todo", value: "allTime" },
];

export const YOUTUBE_GENRES = [
  { label: "Todo", value: "" },
  { label: "Latino", value: "Latin" },
  { label: "Pop", value: "Pop" },
  { label: "Electrónica", value: "Electronic" },
  { label: "Hip-Hop", value: "Hip-Hop/Rap" },
  { label: "Lo-Fi", value: "Lo-Fi" },
  { label: "Rock", value: "Rock" },
  { label: "House", value: "House" },
  { label: "Techno", value: "Techno" },
  { label: "Dubstep", value: "Dubstep" },
  { label: "Drum & Bass", value: "Drum & Bass" },
  { label: "Trap", value: "Trap" },
  { label: "R&B / Soul", value: "R&B/Soul" },
  { label: "Alternativa", value: "Alternative" },
  { label: "Metal", value: "Metal" },
  { label: "Ambient", value: "Ambient" },
  { label: "Folk", value: "Folk" },
  { label: "Soundtrack", value: "Soundtrack" },
];

export const YOUTUBE_TIMES = [
  { label: "Semana", value: "week" },
  { label: "Mes", value: "month" },
  { label: "Todo", value: "allTime" },
];

// Etiquetas de genero de Audius -> valor valido para la API (usado al ampliar la cola).
export const AUDIUS_GENRE_BY_LABEL = Object.fromEntries(
  AUDIUS_GENRES.filter((g) => g.value).map((g) => [g.label.toLowerCase(), g.value])
);

export const EQ_BANDS = [
  { freq: 32, label: "32 Hz", type: "lowshelf" },
  { freq: 64, label: "64 Hz", type: "peaking" },
  { freq: 125, label: "125 Hz", type: "peaking" },
  { freq: 250, label: "250 Hz", type: "peaking" },
  { freq: 500, label: "500 Hz", type: "peaking" },
  { freq: 1000, label: "1 kHz", type: "peaking" },
  { freq: 2000, label: "2 kHz", type: "peaking" },
  { freq: 4000, label: "4 kHz", type: "peaking" },
  { freq: 8000, label: "8 kHz", type: "peaking" },
  { freq: 16000, label: "16 kHz", type: "highshelf" },
];

export const EQ_PRESETS = [
  { id: "flat", label: "Plano", gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { id: "studio", label: "Estudio", gains: [1.5, 1, 0, -0.5, 0, 0, 0.5, 1.5, 2, 1.5] },
  { id: "rock", label: "Rock", gains: [3.5, 2.5, 1, -0.5, -1, 0, 1.5, 2.5, 3, 2.5] },
  { id: "pop", label: "Pop", gains: [-0.5, 1, 2.5, 3, 2, 0.5, 0, 1, 1.5, 1] },
  { id: "electronic", label: "Electrónica", gains: [4.5, 3.5, 1.5, 0, -1, 0, 1, 2.5, 3.5, 3] },
  { id: "hiphop", label: "Hip-Hop", gains: [5, 4, 2, 0.5, -1, -0.5, 1, 1.5, 2, 1.5] },
  { id: "jazz", label: "Jazz", gains: [2, 1.5, 1, 1.5, 0.5, 0, 1, 2, 2.5, 2] },
  { id: "vocal", label: "Voz", gains: [-2, -1.5, -0.5, 1, 2.5, 3.5, 3, 1.5, 0.5, 0] },
  { id: "bass", label: "Graves +", gains: [6, 5, 3, 1, 0, 0, 0, 0.5, 1, 0.5] },
  { id: "night", label: "Nocturno", gains: [2.5, 1.5, 0.5, 0, 0, 0.5, 1, 1.5, 1, 0.5] },
];

export const ACCENTS = [
  { id: "coral", label: "Coral", color: "#ff7a4d" },
  { id: "lime", label: "Lima", color: "#d8ff3e" },
  { id: "cyan", label: "Cian", color: "#5cd6ff" },
  { id: "orchid", label: "Orquídea", color: "#d9a2ff" },
];

export const HOME_MOODS = [
  { id: "relax", label: "Relajación", query: "chill relax music official audio" },
  { id: "energize", label: "Actívate", query: "upbeat energy hits music" },
  { id: "focus", label: "Concentración", query: "lofi focus study beats" },
  { id: "workout", label: "Entrenamiento", query: "workout gym motivation music" },
  { id: "party", label: "Fiesta", query: "party dance reggaeton hits" },
  { id: "romance", label: "Romance", query: "romantic love songs official audio" },
  { id: "sad", label: "Triste", query: "sad emotional songs official audio" },
  { id: "sleep", label: "Sueño", query: "ambient sleep calm music" },
];

export const SEARCH_SUGGESTIONS = ["Lo-Fi", "House", "Jazz", "Piano", "Hip-Hop", "Chill", "Rock", "Electrónica"];

export const VIEWS = ["discover", "search", "library", "favorites", "playlists"];

export const VIEW_TITLES = {
  discover: "Principal",
  search: "Buscar",
  library: "Biblioteca",
  favorites: "Favoritos",
  playlists: "Mis listas",
};

export const HISTORY_LIMIT = 60;
