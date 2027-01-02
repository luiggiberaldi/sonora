"""Sonora — backend local (FastAPI + yt-dlp).

Sirve la PWA (mismos archivos estáticos de `sonora/`) y añade la API que usa
yt-dlp para buscar y reproducir audio de YouTube:

    GET /api/health                          estado del backend y de yt-dlp
    GET /api/search?source=&q=&limit=        búsqueda normalizada en YouTube
    GET /api/related?source=&id=&limit=      mezcla relacionada (YouTube Mix)
    GET /api/prefetch?source=youtube&id=     pre-resuelve URL de audio en memoria (sin disco)
    GET /api/audio-info?source=youtube&id=   metadatos de códec, bitrate y sonoridad
    GET /api/stream?source=youtube&id=       proxy de audio con soporte de Range

Uso:
    python server/app.py
    uvicorn server.app:app --host 0.0.0.0 --port 8787
"""

from __future__ import annotations

import asyncio
import contextlib
import glob
import json
import logging
import os
import re
import secrets
import socket
import subprocess
import sys
import threading
import time
import unicodedata
import webbrowser
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Optional
from urllib.parse import parse_qs, urlsplit

import anyio
import httpx
import yt_dlp
from fastapi import FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, StreamingResponse
from fastapi.staticfiles import StaticFiles

IS_FROZEN = bool(getattr(sys, "frozen", False))
SERVER_DIR = Path(__file__).resolve().parent
ROOT_DIR = Path(getattr(sys, "_MEIPASS", SERVER_DIR.parent)).resolve() if IS_FROZEN else SERVER_DIR.parent


def _resolve_data_dir() -> Path:
    override = (os.environ.get("SONORA_DATA_DIR") or "").strip()
    if override:
        return Path(override).expanduser()
    if IS_FROZEN:
        base = os.environ.get("LOCALAPPDATA") or os.environ.get("APPDATA") or str(Path.home())
        return Path(base) / "Sonora"
    return SERVER_DIR


DATA_DIR = _resolve_data_dir()
CACHE_DIR = DATA_DIR / "cache"
AUDIO_CACHE_DIR = CACHE_DIR / "audio"
YTDLP_CACHE_DIR = CACHE_DIR / "ytdlp"


def _resolve_downloads_dir() -> Path:
    override = (os.environ.get("SONORA_DOWNLOADS_DIR") or "").strip()
    if override:
        return Path(override).expanduser()
    try:
        music_dir = Path.home() / "Music" / "Sonora"
        return music_dir
    except Exception:  # noqa: BLE001
        return DATA_DIR / "Descargas"


DOWNLOADS_DIR = _resolve_downloads_dir()

APP_VERSION = "1.1.19"
SOURCES = ("youtube",)
YT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{6,20}$")
ANSI_RE = re.compile(r"\x1b\[[0-9;]*[A-Za-z]")

RESOLVE_TTL = 3 * 3600.0
SEARCH_TTL = 900.0
SEARCH_CACHE_MAX = 200
DISCOVER_TTL = 4 * 3600.0
DISCOVER_CACHE_MAX = 80
RELATED_TTL = 3 * 3600.0
RELATED_CACHE_MAX = 150
BACKUP_TTL = 600.0
BACKUP_CACHE_MAX = 20
BACKUP_MAX_BYTES = 2 * 1024 * 1024
BACKUP_TOKEN_RE = re.compile(r"^[A-Za-z0-9_-]{6,24}$")
AUDIO_CACHE_MAX_BYTES = int(os.environ.get("SONORA_CACHE_MAX_MB", "1500")) * 1024 * 1024
STREAM_CHUNK = 64 * 1024
DEFAULT_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/145.0.0.0 Safari/537.36"
)

MIME_BY_EXT = {
    "m4a": "audio/mp4",
    "mp4": "audio/mp4",
    "mp3": "audio/mpeg",
    "webm": "audio/webm",
    "opus": "audio/ogg",
    "ogg": "audio/ogg",
    "aac": "audio/aac",
    "flac": "audio/flac",
    "wav": "audio/wav",
}

log = logging.getLogger("sonora.backend")


class ResolveError(RuntimeError):
    """Error controlado al resolver una pista (se devuelve como 502 con mensaje claro)."""


# --------------------------------------------------------------------------- #
# Caché en memoria y en disco
# --------------------------------------------------------------------------- #


@dataclass
class Resolved:
    kind: str  # "direct" (URL temporal de yt-dlp) | "file" (audio en caché)
    created: float
    expires: float = 0.0
    url: str = ""
    headers: dict[str, str] = field(default_factory=dict)
    mime: str = "audio/mp4"
    path: Optional[Path] = None
    codec: str = ""
    abr: int = 0
    asr: int = 0
    ext: str = ""
    loudness_db: Optional[float] = None
    resolve_ms: int = 0
    verification_retry: bool = False


RESOLVE_CACHE_MAX = 200
_BOT_CHECK_RE = re.compile(r"not a bot|sign in to confirm|confirm you.?re not a bot", re.IGNORECASE)
_RATE_LIMIT_RE = re.compile(r"\b429\b|too many requests|rate.?limit", re.IGNORECASE)

_yt_backoff_lock = threading.Lock()
_yt_rate_limit_until: float = 0.0
_yt_rate_limit_streak: int = 0
_yt_extract_failures: int = 0

_ytdlp_update_lock = threading.Lock()
_ytdlp_update_state: dict[str, Any] = {
    "status": "idle",  # idle | updating | updated | unsupported | error
    "message": "",
    "version": getattr(yt_dlp.version, "__version__", "desconocida"),
    "updatedAt": 0.0,
}


def _yt_retry_after_sec(now: Optional[float] = None) -> int:
    ts = time.time() if now is None else now
    with _yt_backoff_lock:
        rem = _yt_rate_limit_until - ts
    return max(0, int(round(rem))) if rem > 0 else 0


def _note_yt_error(detail: str) -> bool:
    """Registra errores de extracción/429 y activa backoff progresivo si YouTube limita la IP."""
    global _yt_rate_limit_until, _yt_rate_limit_streak, _yt_extract_failures
    text = str(detail or "")
    is_rate_limit = bool(_RATE_LIMIT_RE.search(text) or _BOT_CHECK_RE.search(text))
    with _yt_backoff_lock:
        _yt_extract_failures += 1
        if is_rate_limit:
            _yt_rate_limit_streak = min(_yt_rate_limit_streak + 1, 4)
            wait_sec = min(30 * (2 ** (_yt_rate_limit_streak - 1)), 180)
            _yt_rate_limit_until = max(_yt_rate_limit_until, time.time() + wait_sec)
    return is_rate_limit


def _clear_yt_backoff() -> None:
    global _yt_rate_limit_until, _yt_rate_limit_streak, _yt_extract_failures
    with _yt_backoff_lock:
        _yt_rate_limit_until = 0.0
        _yt_rate_limit_streak = 0
        _yt_extract_failures = 0

_search_cache: dict[tuple[str, str, str, int, str], tuple[float, dict[str, Any]]] = {}
_search_inflight: dict[tuple[str, str, str, int, str], asyncio.Task[dict[str, Any]]] = {}
_suggest_cache: dict[str, tuple[float, list[str]]] = {}
_collection_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_discover_cache: dict[tuple[str, str, str, int], tuple[float, list[dict[str, Any]]]] = {}
_related_cache: dict[tuple[str, str, int], tuple[float, list[dict[str, Any]]]] = {}
_backup_store: dict[str, tuple[float, dict[str, Any]]] = {}
_resolve_cache: dict[tuple[str, str, str], Resolved] = {}
_resolve_inflight: dict[tuple[str, str, str], asyncio.Task[Resolved]] = {}


def _is_fresh_resolved(entry: Optional[Resolved], now: Optional[float] = None) -> bool:
    if entry is None:
        return False
    ts = time.time() if now is None else now
    if entry.kind == "direct":
        return bool(entry.url) and entry.expires > ts
    return bool(entry.path and entry.path.is_file())


def _prune_resolve_cache(now: Optional[float] = None) -> None:
    ts = time.time() if now is None else now
    expired_keys = [k for k, v in _resolve_cache.items() if not _is_fresh_resolved(v, ts)]
    for k in expired_keys:
        _resolve_cache.pop(k, None)
    while len(_resolve_cache) > RESOLVE_CACHE_MAX:
        oldest_key = next(iter(_resolve_cache))
        _resolve_cache.pop(oldest_key, None)


def _touch_resolve_cache(key: tuple[str, str, str], entry: Resolved) -> None:
    # Mantiene orden LRU en O(1) (dict preserva orden de inserción en Python 3.7+).
    _resolve_cache.pop(key, None)
    _resolve_cache[key] = entry
    if len(_resolve_cache) > RESOLVE_CACHE_MAX:
        _prune_resolve_cache()


def _cache_key(source: str, ident: str) -> str:
    return f"{source}-{ident}"


def invalidate_resolve(source: str, ident: str, prefer: str = "") -> None:
    if prefer:
        _resolve_cache.pop((source, ident, prefer), None)
    else:
        for k in list(_resolve_cache.keys()):
            if k[0] == source and k[1] == ident:
                _resolve_cache.pop(k, None)


def _cache_stats() -> dict[str, Any]:
    files = 0
    size = 0
    if AUDIO_CACHE_DIR.is_dir():
        for entry in AUDIO_CACHE_DIR.iterdir():
            if entry.is_file():
                files += 1
                with contextlib.suppress(OSError):
                    size += entry.stat().st_size
    return {
        "resolved": len(_resolve_cache),
        "resolved_max": RESOLVE_CACHE_MAX,
        "resolved_inflight": len(_resolve_inflight),
        "search_entries": len(_search_cache),
        "discover_entries": len(_discover_cache),
        "related_entries": len(_related_cache),
        "audio_files": files,
        "audio_bytes": size,
    }


# --------------------------------------------------------------------------- #
# Utilidades de yt-dlp
# --------------------------------------------------------------------------- #


SUPPORTED_COOKIE_BROWSERS = ("firefox", "edge", "chrome", "brave", "opera", "vivaldi")
COOKIES_CONFIG_PATH = DATA_DIR / "cookies_config.json"
TASTE_PROFILE_PATH = DATA_DIR / "taste_profile.json"


def _cookies_file() -> Optional[str]:
    """Archivo cookies.txt opcional (SONORA_COOKIES_FILE, %LOCALAPPDATA%/Sonora o junto al .exe)."""
    env = (os.environ.get("SONORA_COOKIES_FILE") or "").strip()
    if env:
        candidate = Path(env).expanduser()
        if candidate.is_file():
            return str(candidate)
    candidates = [DATA_DIR / "cookies.txt", SERVER_DIR / "cookies.txt"]
    if IS_FROZEN:
        candidates.insert(0, Path(sys.executable).resolve().parent / "cookies.txt")
    for path in candidates:
        if path.is_file():
            return str(path)
    return None


def _read_cookies_browser() -> str:
    env = (os.environ.get("SONORA_COOKIES_BROWSER") or "").strip().lower()
    if env in SUPPORTED_COOKIE_BROWSERS:
        return env
    if COOKIES_CONFIG_PATH.is_file():
        with contextlib.suppress(OSError, ValueError, TypeError):
            data = json.loads(COOKIES_CONFIG_PATH.read_text(encoding="utf-8"))
            br = str(data.get("browser") or "").strip().lower()
            if br in SUPPORTED_COOKIE_BROWSERS:
                return br
    return ""


def _write_cookies_browser(browser: str) -> None:
    clean = (browser or "").strip().lower()
    if clean and clean not in SUPPORTED_COOKIE_BROWSERS:
        raise ValueError("Navegador no soportado.")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    COOKIES_CONFIG_PATH.write_text(
        json.dumps({"browser": clean, "updated_at": int(time.time() * 1000)}, ensure_ascii=False),
        encoding="utf-8",
    )


def _count_cookies_in_file(path: str) -> int:
    count = 0
    with contextlib.suppress(OSError):
        for line in Path(path).read_text(encoding="utf-8", errors="replace").splitlines():
            s = line.strip()
            if not s or (s.startswith("#") and not s.startswith("#HttpOnly_")):
                continue
            if len(s.split("\t")) >= 7:
                count += 1
    return count


def _cookies_status() -> dict[str, Any]:
    file_path = _cookies_file()
    browser = _read_cookies_browser()
    if file_path:
        return {
            "active": True,
            "mode": "file",
            "browser": browser,
            "cookie_count": _count_cookies_in_file(file_path),
            "file_exists": True,
        }
    if browser:
        return {
            "active": True,
            "mode": "browser",
            "browser": browser,
            "cookie_count": 0,
            "file_exists": False,
        }
    return {
        "active": False,
        "mode": "none",
        "browser": "",
        "cookie_count": 0,
        "file_exists": False,
    }


def _ydl_opts(**extra: Any) -> dict[str, Any]:
    with contextlib.suppress(OSError):
        YTDLP_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "color": "never",
        "cachedir": str(YTDLP_CACHE_DIR),
        "socket_timeout": 25,
        "noplaylist": True,
        "retries": 2,
    }
    cookies = _cookies_file()
    if cookies:
        opts["cookiefile"] = cookies
    else:
        browser = _read_cookies_browser()
        if browser:
            opts["cookiesfrombrowser"] = (browser,)
    opts.update(extra)
    return opts


def _clean_error(exc: BaseException, limit: int = 280) -> str:
    text = ANSI_RE.sub("", str(exc)).strip()
    text = re.sub(r"^(ERROR:\s*)+", "", text, flags=re.IGNORECASE)
    text = re.sub(r"\s+", " ", text)
    return (text[:limit] or exc.__class__.__name__)


def _ffmpeg_available() -> bool:
    from shutil import which

    return bool(which("ffmpeg"))


def _watch_url(_source: str, ident: str) -> str:
    return f"https://www.youtube.com/watch?v={ident}"


def _guess_mime(ext: str) -> str:
    return MIME_BY_EXT.get((ext or "").lower().lstrip("."), "application/octet-stream")


def _url_expiry(url: str) -> float:
    try:
        raw = parse_qs(urlsplit(url).query).get("expire", [""])[0]
        return float(raw) if raw else 0.0
    except (ValueError, TypeError):
        return 0.0


def _validate_source_id(source: str, ident: str) -> tuple[str, str]:
    src = (source or "youtube").strip().lower()
    if src not in SOURCES:
        raise HTTPException(status_code=400, detail="Fuente no válida. Sonora usa YouTube.")
    value = (ident or "").strip()
    if not YT_ID_RE.match(value):
        raise HTTPException(status_code=400, detail="Identificador de pista no válido.")
    return src, value


# --------------------------------------------------------------------------- #
# Búsqueda
# --------------------------------------------------------------------------- #


def _best_thumbnail(entry: dict[str, Any]) -> str:
    best_url = ""
    best_score = -1.0
    for thumb in entry.get("thumbnails") or []:
        if not isinstance(thumb, dict):
            continue
        url = thumb.get("url") or ""
        if not isinstance(url, str) or not url.startswith(("http://", "https://")):
            continue
        width = float(thumb.get("width") or 0)
        height = float(thumb.get("height") or 0)
        score = width * height or float(thumb.get("preference") or 0)
        if score >= best_score:
            best_url, best_score = url, score
    return best_url or str(entry.get("thumbnail") or entry.get("artwork_url") or "")


def _normalize_search_entry(source: str, entry: dict[str, Any], *, genre: str = "") -> Optional[dict[str, Any]]:
    raw_id = entry.get("id")
    ident = str(raw_id) if raw_id is not None else ""
    if not ident:
        return None

    title = re.sub(r"\s+", " ", str(entry.get("title") or "")).strip() or "Sin título"
    duration_raw = entry.get("duration")
    try:
        duration = max(0, int(round(float(duration_raw)))) if duration_raw is not None else 0
    except (TypeError, ValueError):
        duration = 0

    views_raw = entry.get("view_count")
    try:
        play_count = max(0, int(views_raw)) if views_raw is not None else 0
    except (TypeError, ValueError):
        play_count = 0

    if not YT_ID_RE.match(ident):
        return None
    # Los directos (radio 24 h) no se pueden reproducir como audio progresivo.
    if str(entry.get("live_status") or "") in ("is_live", "is_upcoming"):
        return None
    artist = str(entry.get("channel") or entry.get("uploader") or entry.get("creator") or "YouTube").strip()
    artwork = f"https://i.ytimg.com/vi/{ident}/hqdefault.jpg"
    page_url = f"https://www.youtube.com/watch?v={ident}"

    return {
        "source": "youtube",
        "id": ident,
        "title": title[:200],
        "artist": artist[:160] or "YouTube",
        "duration": duration,
        "artwork": artwork,
        "pageUrl": page_url,
        "playCount": play_count,
        "genre": genre,
    }


NON_MUSIC_TITLE_RE = re.compile(
    r"\b("
    r"podcast|entrevista|interview|reacci[oó]n|reaction|reacts?\s+to|"
    r"gameplay|walkthrough|let'?s\s+play|tutorial|how\s+to|unboxing|"
    r"review|rese[nñ]a|resumen|trailer|tr[aá]iler|teaser|vlog|"
    r"noticias|breaking\s+news|documental|documentary|behind\s+the\s+scenes|"
    r"making\s+of|bloopers|funny\s+moments|prank|challenge|top\s+\d+\s+worst|"
    r"explained|explicado|historia\s+de|biograf[ií]a|vs\.?\s+battle\s+rap\s+reaction|"
    r"storytime|curiosidades|iceberg|tier\s*list|exposed|pol[eé]mica|an[aá]lisis|"
    r"shady\s+cases|no\s+sea\s+de\s+fiar|linkedin"
    r")\b",
    flags=re.IGNORECASE,
)

MUSIC_HINT_RE = re.compile(
    r"\b(m[uú]sica|music|song|canci[oó]n|audio|remix|live|en\s+vivo|cover|album|[aá]lbum|"
    r"ost|beat|beats|lo-?fi|radio|mix|session|sesi[oó]n|bzrp|karaoke|instrumental|official)\b",
    flags=re.IGNORECASE,
)

LONG_QUERY_RE = re.compile(
    r"\b(mix|set|dj|session|sesi[oó]n|full\s+album|[aá]lbum\s+completo|concierto|concert|live|hour|hora|hours|horas|study|estudiar|sleep|dormir|podcast)\b",
    flags=re.IGNORECASE,
)


NON_LATIN_SCRIPT_RE = re.compile(
    r"[\u0400-\u04FF\u0600-\u06FF\u0900-\u0D7F\u0E00-\u0E7F\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF]"
)

NON_REGIONAL_CHANNEL_RE = re.compile(
    r"\b(t-?series|play\s*dmf|zee\s*music|saregama|tips\s*official|desi\s*music\s*factory|"
    r"aditya\s*music|wave\s*music|sony\s*music\s*india|speed\s*records|white\s*hill\s*music|"
    r"yrf|eros\s*now|lahari\s*music|junglee\s*music|think\s*music\s*india)\b",
    flags=re.IGNORECASE,
)


def _is_regional_music_ok(item: dict[str, Any]) -> bool:
    """Descarta escrituras ajenas (árabe, hindi, cirílico, CJK) y sellos de Bollywood."""
    title = str(item.get("title") or "")
    artist = str(item.get("artist") or "")
    if NON_LATIN_SCRIPT_RE.search(title) or NON_LATIN_SCRIPT_RE.search(artist):
        return False
    if NON_REGIONAL_CHANNEL_RE.search(artist) or NON_REGIONAL_CHANNEL_RE.search(title):
        return False
    return True


def _is_music_entry(
    item: dict[str, Any],
    *,
    query: str = "",
    min_duration: int = 45,
    max_duration: int = 900,
) -> bool:
    """Filtra Shorts, directos, podcasts, reacciones, gameplays y vídeos no musicales."""
    title = str(item.get("title") or "")
    dur = int(item.get("duration") or 0)

    # Si el usuario pidió explícitamente un mix/set/álbum/concierto, permitimos mayor duración.
    effective_max = 7200 if (query and LONG_QUERY_RE.search(query)) else max_duration
    if dur > 0 and (dur < min_duration or dur > effective_max):
        return False

    # Si el título parece vídeo no musical (entrevista, reacción, gameplay, tutorial...),
    # lo descartamos salvo que el usuario haya buscado esa palabra a propósito.
    match = NON_MUSIC_TITLE_RE.search(title)
    if match:
        if not query or match.group(0).casefold() not in query.casefold():
            return False
    return True


# --------------------------------------------------------------------------- #
# Motor de búsqueda YouTube Music (InnerTube) + Autocompletado + Colecciones
# --------------------------------------------------------------------------- #

YTM_API_BASE = "https://music.youtube.com/youtubei/v1"
YTM_CLIENT_CONTEXT = {
    "client": {
        "clientName": "WEB_REMIX",
        "clientVersion": "1.20250310.01.00",
        "hl": "es",
        "gl": "US",
    }
}
YTM_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36"
    ),
    "Origin": "https://music.youtube.com",
    "Referer": "https://music.youtube.com/",
    "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
}
YTM_SEARCH_FILTERS: dict[str, Optional[str]] = {
    "all": None,
    "songs": "EgWKAQIIAWoMEAMQBBAJEAoQBRAV",
    "videos": "EgWKAQIQAWoMEAMQBBAJEAoQBRAV",
    "albums": "EgWKAQIYAWoMEAMQBBAJEAoQBRAV",
    "playlists": "EgeKAQQoAEABagwQAxAEEAkQChAFEBU=",
}
SUGGEST_TTL = 600.0
SUGGEST_CACHE_MAX = 300
COLLECTION_TTL = 900.0
COLLECTION_CACHE_MAX = 80
_YTM_TIME_RE = re.compile(r"^\d{1,2}:\d{2}(?::\d{2})?$")
_YTM_YEAR_RE = re.compile(r"^(?:19|20)\d{2}$")
_YTM_THUMB_SIZE_RE = re.compile(r"=w\d+-h\d+[^&]*$")
_YTM_PLAYS_RE = re.compile(r"([\d.,]+)\s*([kKmMbB])?")
_YTM_KIND_LABELS = {
    "canción", "cancion", "song",
    "video", "vídeo", "video musical",
    "álbum", "album", "sencillo", "single", "ep",
    "playlist", "lista de reproducción", "lista", "playlist de la comunidad",
    "artista", "artist", "episodio", "podcast", "perfil",
}


def _ytm_post(endpoint: str, body: dict[str, Any], *, timeout: float = 9.0) -> dict[str, Any]:
    payload = dict(body)
    payload["context"] = YTM_CLIENT_CONTEXT
    with httpx.Client(timeout=timeout, follow_redirects=True) as client:
        resp = client.post(
            f"{YTM_API_BASE}/{endpoint}?prettyPrint=false",
            json=payload,
            headers=YTM_HEADERS,
        )
        resp.raise_for_status()
        data = resp.json()
        return data if isinstance(data, dict) else {}


def _ytm_runs_text(obj: Any) -> str:
    if not isinstance(obj, dict):
        return ""
    if isinstance(obj.get("simpleText"), str):
        return obj["simpleText"].strip()
    runs = obj.get("runs")
    if isinstance(runs, list):
        return "".join(str(r.get("text") or "") for r in runs if isinstance(r, dict)).strip()
    return ""


def _parse_ytm_duration(text: str) -> int:
    s = (text or "").strip()
    if not _YTM_TIME_RE.match(s):
        return 0
    parts = [int(p) for p in s.split(":")]
    if len(parts) == 2:
        return parts[0] * 60 + parts[1]
    if len(parts) == 3:
        return parts[0] * 3600 + parts[1] * 60 + parts[2]
    return 0


def _parse_ytm_plays(text: str) -> int:
    s = (text or "").replace("\xa0", " ").strip()
    if not s or not re.search(r"reproduccion|vista|play|view", s, re.IGNORECASE):
        return 0
    m = _YTM_PLAYS_RE.search(s)
    if not m:
        return 0
    num_raw = m.group(1)
    suffix = (m.group(2) or "").upper()
    # Normaliza separadores locales ("1,5 M" -> 1.5, "1.234" -> 1234)
    if "," in num_raw and "." in num_raw:
        num_raw = num_raw.replace(".", "").replace(",", ".")
    elif "," in num_raw:
        if suffix or len(num_raw.split(",")[-1]) <= 2:
            num_raw = num_raw.replace(",", ".")
        else:
            num_raw = num_raw.replace(",", "")
    try:
        val = float(num_raw)
    except ValueError:
        return 0
    mult = {"K": 1_000, "M": 1_000_000, "B": 1_000_000_000}.get(suffix, 1)
    return int(val * mult)


def _best_ytm_thumbnail(thumbs: Any, video_id: str = "") -> str:
    best_url = ""
    best_w = -1
    if isinstance(thumbs, list):
        for t in thumbs:
            if not isinstance(t, dict):
                continue
            url = str(t.get("url") or "").strip()
            if not url:
                continue
            w = int(t.get("width") or 0)
            if w >= best_w:
                best_w = w
                best_url = url
    if best_url:
        if best_url.startswith("//"):
            best_url = "https:" + best_url
        if "googleusercontent.com" in best_url and _YTM_THUMB_SIZE_RE.search(best_url):
            best_url = _YTM_THUMB_SIZE_RE.sub("=w544-h544-l90-rj", best_url)
        return best_url
    if video_id:
        return f"https://i.ytimg.com/vi/{video_id}/hqdefault.jpg"
    return ""


def _ytm_extract_video_id(item: dict[str, Any]) -> str:
    pid = item.get("playlistItemData")
    if isinstance(pid, dict) and pid.get("videoId"):
        return str(pid["videoId"]).strip()
    overlay = item.get("overlay", {}).get("musicItemThumbnailOverlayRenderer", {})
    ep = (
        overlay.get("content", {})
        .get("musicPlayButtonRenderer", {})
        .get("playNavigationEndpoint", {})
        .get("watchEndpoint", {})
    )
    if isinstance(ep, dict) and ep.get("videoId"):
        return str(ep["videoId"]).strip()
    for col in item.get("flexColumns") or []:
        runs = (
            col.get("musicResponsiveListItemFlexColumnRenderer", {})
            .get("text", {})
            .get("runs", [])
        )
        for run in runs:
            vid = run.get("navigationEndpoint", {}).get("watchEndpoint", {}).get("videoId")
            if vid:
                return str(vid).strip()
    return ""


def _ytm_extract_browse_and_playlist(item: dict[str, Any]) -> tuple[str, str]:
    nav = item.get("navigationEndpoint") or {}
    browse_id = str(nav.get("browseEndpoint", {}).get("browseId") or "").strip()
    playlist_id = str(nav.get("watchPlaylistEndpoint", {}).get("playlistId") or "").strip()
    if not playlist_id:
        overlay = item.get("overlay", {}).get("musicItemThumbnailOverlayRenderer", {})
        play_ep = (
            overlay.get("content", {})
            .get("musicPlayButtonRenderer", {})
            .get("playNavigationEndpoint", {})
        )
        playlist_id = str(
            play_ep.get("watchPlaylistEndpoint", {}).get("playlistId")
            or play_ep.get("watchEndpoint", {}).get("playlistId")
            or ""
        ).strip()
    if not browse_id:
        for col in item.get("flexColumns") or []:
            runs = (
                col.get("musicResponsiveListItemFlexColumnRenderer", {})
                .get("text", {})
                .get("runs", [])
            )
            for run in runs:
                bid = run.get("navigationEndpoint", {}).get("browseEndpoint", {}).get("browseId")
                if bid and (bid.startswith("MPREb_") or bid.startswith("VL")):
                    browse_id = str(bid).strip()
                    break
            if browse_id:
                break
    return browse_id, playlist_id


def _ytm_split_meta_parts(runs: list[dict[str, Any]]) -> list[str]:
    parts: list[str] = []
    buf: list[str] = []
    for r in runs:
        if not isinstance(r, dict):
            continue
        txt = str(r.get("text") or "")
        if txt.strip() in ("•", "·", "|"):
            joined = "".join(buf).strip()
            if joined:
                parts.append(joined)
            buf = []
        else:
            buf.append(txt)
    joined = "".join(buf).strip()
    if joined:
        parts.append(joined)
    return parts


def _parse_ytm_list_item(
    renderer: dict[str, Any],
    *,
    default_kind: str = "",
    fallback_artist: str = "",
    fallback_album: str = "",
    fallback_album_id: str = "",
    fallback_artwork: str = "",
) -> Optional[dict[str, Any]]:
    cols = renderer.get("flexColumns") or []
    if not cols:
        return None
    title_runs = cols[0].get("musicResponsiveListItemFlexColumnRenderer", {}).get("text", {}).get("runs", [])
    title = "".join(str(r.get("text") or "") for r in title_runs if isinstance(r, dict)).strip()
    if not title:
        return None

    meta_runs = (
        cols[1].get("musicResponsiveListItemFlexColumnRenderer", {}).get("text", {}).get("runs", [])
        if len(cols) > 1
        else []
    )
    meta_parts = _ytm_split_meta_parts(meta_runs)
    extra_text = (
        _ytm_runs_text(cols[2].get("musicResponsiveListItemFlexColumnRenderer", {}).get("text"))
        if len(cols) > 2
        else ""
    )

    fixed_cols = renderer.get("fixedColumns") or []
    fixed_duration = 0
    for fc in fixed_cols:
        ft = _ytm_runs_text(fc.get("musicResponsiveListItemFixedColumnRenderer", {}).get("text"))
        d = _parse_ytm_duration(ft)
        if d > 0:
            fixed_duration = d
            break

    thumbs = (
        renderer.get("thumbnail", {})
        .get("musicThumbnailRenderer", {})
        .get("thumbnail", {})
        .get("thumbnails", [])
    )

    video_id = _ytm_extract_video_id(renderer)
    browse_id, playlist_id = _ytm_extract_browse_and_playlist(renderer)

    # Detectar si es álbum o playlist
    first_low = meta_parts[0].lower() if meta_parts else ""
    is_album = (
        default_kind == "album"
        or browse_id.startswith("MPREb_")
        or first_low in ("álbum", "album", "sencillo", "single", "ep")
    )
    is_playlist = (
        default_kind == "playlist"
        or browse_id.startswith("VL")
        or first_low in ("playlist", "lista de reproducción", "lista", "playlist de la comunidad")
    )

    if (is_album or is_playlist) and not video_id and (browse_id or playlist_id):
        col_id = browse_id or (f"VL{playlist_id}" if not playlist_id.startswith("VL") else playlist_id)
        year = ""
        artist_bits: list[str] = []
        for p in meta_parts:
            pl = p.lower()
            if pl in _YTM_KIND_LABELS:
                continue
            if _YTM_YEAR_RE.match(p):
                year = p
                continue
            artist_bits.append(p)
        return {
            "_type": "collection",
            "id": col_id,
            "browseId": browse_id or col_id,
            "playlistId": playlist_id,
            "kind": "album" if is_album else "playlist",
            "title": title,
            "artist": artist_bits[0] if artist_bits else "",
            "year": year,
            "subtitle": " · ".join(meta_parts) if meta_parts else ("Álbum" if is_album else "Playlist"),
            "artwork": _best_ytm_thumbnail(thumbs) or fallback_artwork,
        }

    if not video_id:
        return None

    # Es una pista reproducible (canción o video)
    duration = fixed_duration
    play_count = _parse_ytm_plays(extra_text)
    kind = default_kind if default_kind in ("song", "video") else "song"
    clean_parts: list[str] = []
    for p in meta_parts:
        pl = p.lower()
        if pl in ("video", "vídeo", "video musical"):
            kind = "video"
            continue
        if pl in ("canción", "cancion", "song"):
            kind = "song"
            continue
        d = _parse_ytm_duration(p)
        if d > 0:
            duration = d
            continue
        plays = _parse_ytm_plays(p)
        if plays > 0:
            play_count = max(play_count, plays)
            continue
        if pl in _YTM_KIND_LABELS:
            continue
        clean_parts.append(p)

    artist = clean_parts[0] if clean_parts else (fallback_artist or "Artista desconocido")
    album = clean_parts[1] if len(clean_parts) >= 2 and not _YTM_YEAR_RE.match(clean_parts[1]) else fallback_album
    album_id = browse_id if browse_id.startswith("MPREb_") else fallback_album_id
    artwork = _best_ytm_thumbnail(thumbs, video_id) or fallback_artwork

    return {
        "_type": "track",
        "id": video_id,
        "source": "youtube",
        "kind": kind,
        "title": title,
        "artist": artist,
        "album": album,
        "albumId": album_id,
        "duration": duration,
        "artwork": artwork,
        "pageUrl": f"https://www.youtube.com/watch?v={video_id}",
        "playCount": play_count,
        "genre": "",
    }


def _parse_ytm_card_shelf(renderer: dict[str, Any]) -> tuple[Optional[dict[str, Any]], list[dict[str, Any]]]:
    title = _ytm_runs_text(renderer.get("title"))
    if not title:
        return None, []
    sub_runs = renderer.get("subtitle", {}).get("runs", [])
    meta_parts = _ytm_split_meta_parts(sub_runs)
    thumbs = (
        renderer.get("thumbnail", {})
        .get("musicThumbnailRenderer", {})
        .get("thumbnail", {})
        .get("thumbnails", [])
    )

    # Extraer videoId o browseId del botón principal o del título
    title_nav = {}
    for r in renderer.get("title", {}).get("runs", []):
        if isinstance(r, dict) and r.get("navigationEndpoint"):
            title_nav = r["navigationEndpoint"]
            break
    on_tap = renderer.get("onTap") or {}
    video_id = str(
        title_nav.get("watchEndpoint", {}).get("videoId")
        or on_tap.get("watchEndpoint", {}).get("videoId")
        or ""
    ).strip()
    browse_id = str(
        title_nav.get("browseEndpoint", {}).get("browseId")
        or on_tap.get("browseEndpoint", {}).get("browseId")
        or ""
    ).strip()
    playlist_id = str(
        title_nav.get("watchPlaylistEndpoint", {}).get("playlistId")
        or on_tap.get("watchPlaylistEndpoint", {}).get("playlistId")
        or ""
    ).strip()

    if not video_id and not playlist_id:
        for btn in renderer.get("buttons") or []:
            b = btn.get("buttonRenderer") or {}
            nav = b.get("navigationEndpoint") or {}
            vid = nav.get("watchEndpoint", {}).get("videoId")
            pid = nav.get("watchPlaylistEndpoint", {}).get("playlistId") or nav.get("watchEndpoint", {}).get("playlistId")
            if vid:
                video_id = str(vid).strip()
                break
            if pid and not playlist_id:
                playlist_id = str(pid).strip()

    top_item: Optional[dict[str, Any]] = None
    first_low = meta_parts[0].lower() if meta_parts else ""

    if video_id:
        duration = 0
        play_count = 0
        kind = "video" if first_low in ("video", "vídeo") else "song"
        clean_parts: list[str] = []
        for p in meta_parts:
            pl = p.lower()
            if pl in _YTM_KIND_LABELS:
                continue
            d = _parse_ytm_duration(p)
            if d > 0:
                duration = d
                continue
            plays = _parse_ytm_plays(p)
            if plays > 0:
                play_count = max(play_count, plays)
                continue
            clean_parts.append(p)
        top_item = {
            "_type": "track",
            "id": video_id,
            "source": "youtube",
            "kind": kind,
            "title": title,
            "artist": clean_parts[0] if clean_parts else "YouTube Music",
            "album": clean_parts[1] if len(clean_parts) >= 2 else "",
            "duration": duration,
            "artwork": _best_ytm_thumbnail(thumbs, video_id),
            "pageUrl": f"https://www.youtube.com/watch?v={video_id}",
            "playCount": play_count,
            "genre": "",
        }
    elif browse_id.startswith("MPREb_") or browse_id.startswith("VL") or playlist_id:
        is_album = browse_id.startswith("MPREb_") or first_low in ("álbum", "album", "sencillo", "single", "ep")
        col_id = browse_id or (f"VL{playlist_id}" if not playlist_id.startswith("VL") else playlist_id)
        year = next((p for p in meta_parts if _YTM_YEAR_RE.match(p)), "")
        artist_bits = [p for p in meta_parts if p.lower() not in _YTM_KIND_LABELS and not _YTM_YEAR_RE.match(p)]
        top_item = {
            "_type": "collection",
            "id": col_id,
            "browseId": browse_id or col_id,
            "playlistId": playlist_id,
            "kind": "album" if is_album else "playlist",
            "title": title,
            "artist": artist_bits[0] if artist_bits else "",
            "year": year,
            "subtitle": " · ".join(meta_parts),
            "artwork": _best_ytm_thumbnail(thumbs),
        }

    # También recoger pistas secundarias que vienen dentro de musicCardShelfRenderer.contents
    extra_items: list[dict[str, Any]] = []
    for c in renderer.get("contents") or []:
        li = c.get("musicResponsiveListItemRenderer")
        if isinstance(li, dict):
            parsed = _parse_ytm_list_item(li)
            if parsed:
                extra_items.append(parsed)

    return top_item, extra_items


def _ytm_search(
    query: str,
    filter_name: str = "all",
    limit: int = 24,
    continuation: str = "",
) -> dict[str, Any]:
    filt = filter_name if filter_name in YTM_SEARCH_FILTERS else "all"
    body: dict[str, Any] = {}
    if continuation:
        body["continuation"] = continuation
    else:
        body["query"] = query
        params = YTM_SEARCH_FILTERS.get(filt)
        if params:
            body["params"] = params

    data = _ytm_post("search", body)
    tracks: list[dict[str, Any]] = []
    collections: list[dict[str, Any]] = []
    seen_tracks: set[str] = set()
    seen_cols: set[str] = set()
    top_result: Optional[dict[str, Any]] = None
    did_you_mean = ""
    next_cont = ""

    default_kind = {
        "songs": "song",
        "videos": "video",
        "albums": "album",
        "playlists": "playlist",
    }.get(filt, "")

    def _add_parsed(parsed: Optional[dict[str, Any]]) -> None:
        if not parsed:
            return
        if parsed.get("_type") == "collection":
            cid = parsed.get("id") or ""
            if cid and cid not in seen_cols:
                seen_cols.add(cid)
                item = {k: v for k, v in parsed.items() if k != "_type"}
                collections.append(item)
        elif parsed.get("_type") == "track":
            tid = parsed.get("id") or ""
            if tid and tid not in seen_tracks:
                seen_tracks.add(tid)
                item = {k: v for k, v in parsed.items() if k != "_type"}
                tracks.append(item)

    if continuation:
        cont_shelf = (
            data.get("continuationContents", {})
            .get("musicShelfContinuation", {})
        )
        for c in cont_shelf.get("contents") or []:
            li = c.get("musicResponsiveListItemRenderer")
            if isinstance(li, dict):
                _add_parsed(_parse_ytm_list_item(li, default_kind=default_kind))
        for cont_obj in cont_shelf.get("continuations") or []:
            tok = cont_obj.get("nextContinuationData", {}).get("continuation")
            if tok:
                next_cont = str(tok)
                break
    else:
        tabs = (
            data.get("contents", {})
            .get("tabbedSearchResultsRenderer", {})
            .get("tabs", [])
        )
        shelves: list[dict[str, Any]] = []
        if tabs:
            shelves = (
                tabs[0]
                .get("tabRenderer", {})
                .get("content", {})
                .get("sectionListRenderer", {})
                .get("contents", [])
            )

        for shelf in shelves:
            if not isinstance(shelf, dict):
                continue
            if "itemSectionRenderer" in shelf:
                for ic in shelf["itemSectionRenderer"].get("contents") or []:
                    if not isinstance(ic, dict):
                        continue
                    if "showingResultsForRenderer" in ic and not did_you_mean:
                        did_you_mean = _ytm_runs_text(ic["showingResultsForRenderer"].get("correctedQuery"))
                    elif "didYouMeanRenderer" in ic and not did_you_mean:
                        did_you_mean = _ytm_runs_text(ic["didYouMeanRenderer"].get("correctedQuery"))
                    elif "musicResponsiveListItemRenderer" in ic:
                        _add_parsed(_parse_ytm_list_item(ic["musicResponsiveListItemRenderer"], default_kind=default_kind))
            elif "musicCardShelfRenderer" in shelf:
                top_item, extras = _parse_ytm_card_shelf(shelf["musicCardShelfRenderer"])
                if top_item and top_result is None:
                    top_result = dict(top_item)
                _add_parsed(top_item)
                for ex in extras:
                    _add_parsed(ex)
            elif "musicShelfRenderer" in shelf:
                ms = shelf["musicShelfRenderer"]
                shelf_title = _ytm_runs_text(ms.get("title")).lower()
                shelf_kind = default_kind
                if not shelf_kind:
                    if "cancion" in shelf_title or "song" in shelf_title:
                        shelf_kind = "song"
                    elif "video" in shelf_title or "vídeo" in shelf_title:
                        shelf_kind = "video"
                    elif "álbum" in shelf_title or "album" in shelf_title:
                        shelf_kind = "album"
                    elif "playlist" in shelf_title or "lista" in shelf_title:
                        shelf_kind = "playlist"
                for c in ms.get("contents") or []:
                    li = c.get("musicResponsiveListItemRenderer")
                    if isinstance(li, dict):
                        _add_parsed(_parse_ytm_list_item(li, default_kind=shelf_kind))
                if not next_cont:
                    for cont_obj in ms.get("continuations") or []:
                        tok = cont_obj.get("nextContinuationData", {}).get("continuation")
                        if tok:
                            next_cont = str(tok)
                            break

    if did_you_mean and did_you_mean.casefold() == query.casefold():
        did_you_mean = ""

    return {
        "results": tracks[:limit],
        "collections": collections[:limit],
        "topResult": top_result,
        "didYouMean": did_you_mean,
        "continuation": next_cont,
        "engine": "ytmusic",
    }


def _fetch_yt_suggestions(query: str) -> list[str]:
    clean = " ".join((query or "").split())[:80]
    if not clean:
        return []
    with httpx.Client(timeout=4.0, follow_redirects=True) as client:
        resp = client.get(
            "https://suggestqueries.google.com/complete/search",
            params={"client": "firefox", "ds": "yt", "hl": "es", "q": clean},
            headers={"User-Agent": YTM_HEADERS["User-Agent"]},
        )
        resp.raise_for_status()
        data = resp.json()
    raw_list = data[1] if isinstance(data, list) and len(data) > 1 and isinstance(data[1], list) else []
    out: list[str] = []
    seen: set[str] = set()
    for item in raw_list:
        text = str(item or "").strip()
        if not text:
            continue
        low = text.casefold()
        if low in seen:
            continue
        seen.add(low)
        out.append(text)
        if len(out) >= 8:
            break
    return out


def _ytm_browse_collection(collection_id: str) -> dict[str, Any]:
    cid = (collection_id or "").strip()
    if not cid:
        raise ValueError("ID de colección vacío.")
    browse_id = cid if (cid.startswith("MPREb_") or cid.startswith("VL") or cid.startswith("UC")) else f"VL{cid}"
    data = _ytm_post("browse", {"browseId": browse_id}, timeout=10.0)

    tw = data.get("contents", {}).get("twoColumnBrowseResultsRenderer", {})
    # Cabecera (título, artista, año, portada)
    header_renderer: dict[str, Any] = {}
    tabs = tw.get("tabs") or []
    if tabs:
        sec_items = tabs[0].get("tabRenderer", {}).get("content", {}).get("sectionListRenderer", {}).get("contents", [])
        for it in sec_items:
            if isinstance(it, dict) and "musicResponsiveHeaderRenderer" in it:
                header_renderer = it["musicResponsiveHeaderRenderer"]
                break
    if not header_renderer:
        hdr = data.get("header") or {}
        header_renderer = (
            hdr.get("musicDetailHeaderRenderer")
            or hdr.get("musicImmersiveHeaderRenderer")
            or {}
        )

    title = _ytm_runs_text(header_renderer.get("title")) or "Colección"
    sub_parts = _ytm_split_meta_parts(header_renderer.get("subtitle", {}).get("runs", []))
    strapline = _ytm_runs_text(header_renderer.get("straplineTextOne"))
    second_sub = _ytm_runs_text(header_renderer.get("secondSubtitle"))
    thumbs = (
        header_renderer.get("thumbnail", {})
        .get("musicThumbnailRenderer", {})
        .get("thumbnail", {})
        .get("thumbnails", [])
    )
    artwork = _best_ytm_thumbnail(thumbs)
    year = next((p for p in sub_parts if _YTM_YEAR_RE.match(p)), "")
    artist = strapline or next(
        (p for p in sub_parts if p.lower() not in _YTM_KIND_LABELS and not _YTM_YEAR_RE.match(p)),
        "",
    )
    kind = "album" if browse_id.startswith("MPREb_") else "playlist"

    # Pistas
    tracks: list[dict[str, Any]] = []
    seen: set[str] = set()
    sec_contents = (
        tw.get("secondaryContents", {})
        .get("sectionListRenderer", {})
        .get("contents", [])
    )
    if not sec_contents:
        sec_contents = (
            data.get("contents", {})
            .get("singleColumnBrowseResultsRenderer", {})
            .get("tabs", [{}])[0]
            .get("tabRenderer", {})
            .get("content", {})
            .get("sectionListRenderer", {})
            .get("contents", [])
        )

    for block in sec_contents:
        if not isinstance(block, dict):
            continue
        shelf = block.get("musicShelfRenderer") or block.get("musicPlaylistShelfRenderer")
        if not isinstance(shelf, dict):
            continue
        for c in shelf.get("contents") or []:
            li = c.get("musicResponsiveListItemRenderer")
            if not isinstance(li, dict):
                continue
            parsed = _parse_ytm_list_item(
                li,
                default_kind="song",
                fallback_artist=artist,
                fallback_album=title if kind == "album" else "",
                fallback_album_id=browse_id if kind == "album" else "",
                fallback_artwork=artwork,
            )
            if parsed and parsed.get("_type") == "track" and parsed["id"] not in seen:
                seen.add(parsed["id"])
                tracks.append({k: v for k, v in parsed.items() if k != "_type"})
                if len(tracks) >= 60:
                    break

    return {
        "id": browse_id,
        "kind": kind,
        "title": title,
        "artist": artist,
        "year": year,
        "subtitle": second_sub or " · ".join(sub_parts),
        "artwork": artwork,
        "tracks": tracks,
    }


def _run_search(_source: str, query: str, limit: int) -> list[dict[str, Any]]:
    # Si la búsqueda es corta (1-2 palabras) y no menciona música, sesgamos hacia música
    # para evitar vídeos hablados ajenos (ej. "linkin" -> LinkedIn).
    words = query.split()
    search_term = f"{query} music" if (len(words) <= 2 and not MUSIC_HINT_RE.search(query)) else query
    # Pedimos un pequeño margen sin superar 1 página de YouTube (~20-22 ítems) para responder rápido.
    fetch_count = min(limit + 6, 22)
    opts = _ydl_opts(skip_download=True, extract_flat=True, playlistend=fetch_count)
    with yt_dlp.YoutubeDL(opts) as ydl:
        data = ydl.extract_info(f"ytsearch{fetch_count}:{search_term}", download=False)
    entries = data.get("entries") if isinstance(data, dict) else None
    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in entries or []:
        if not isinstance(entry, dict):
            continue
        item = _normalize_search_entry("youtube", entry)
        if not item or item["id"] in seen:
            continue
        if not _is_music_entry(item, query=query, min_duration=45, max_duration=660):
            continue
        seen.add(item["id"])
        results.append(item)
        if len(results) >= limit:
            break
    return results


# --------------------------------------------------------------------------- #
# Descubrir (tendencias de YouTube)
# --------------------------------------------------------------------------- #

YT_REGIONS = ("latam_intl", "latam", "us", "world")

# Playlists oficiales verificadas del canal YouTube Music Global Charts (UCrKZcyOJVWnJ60zM1XWllNw)
YT_REGIONAL_PLAYLISTS: dict[str, dict[str, list[str]]] = {
    "latam_intl": {
        "week": [
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6J8V3F1Nfgigbyrhd2fhgI",  # Top Colombia (Latam)
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn69On1f-8NAvX_CYlx7QyZc",  # Top Music Videos US
        ],
        "month": [
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn7fvWchioTU4Hr694rakoFq",  # Top Argentina (Latam)
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI",  # Top Songs US
        ],
        "allTime": [
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn70HL5aWGmCq6gQf2qUrh53",  # Top Spain (Español)
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI",  # Top Songs US
        ],
    },
    "latam": {
        "week": [
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6J8V3F1Nfgigbyrhd2fhgI",  # Colombia
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn7fvWchioTU4Hr694rakoFq",  # Argentina
        ],
        "month": [
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn70HL5aWGmCq6gQf2qUrh53",  # España
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6J8V3F1Nfgigbyrhd2fhgI",  # Colombia
        ],
        "allTime": [
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn6azVrDd92CNW7SGzJWulAE",  # Chile
            "https://www.youtube.com/playlist?list=PL4fGSI1pDJn4pUfp4kzYqLnPcm5uaXjzt",  # Perú
        ],
    },
    "us": {
        "week": ["https://www.youtube.com/playlist?list=PL4fGSI1pDJn69On1f-8NAvX_CYlx7QyZc"],
        "month": ["https://www.youtube.com/playlist?list=PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI"],
        "allTime": ["https://www.youtube.com/playlist?list=PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI"],
    },
    "world": {
        "week": ["https://www.youtube.com/playlist?list=PL4fGSI1pDJn6puJdseH2Rt9sMvt9E2M4i"],
        "month": ["https://www.youtube.com/playlist?list=PL4fGSI1pDJn5kI81J1fYWK5eZRl1zJ5kM"],
        "allTime": ["https://www.youtube.com/playlist?list=PL4fGSI1pDJn6O1LS0XSdF3RyO0Rq_LDeI"],
    },
}

YT_DISCOVER_GENRES: dict[str, tuple[str, str]] = {
    "Latin": ("Latino", "musica latina reggaeton"),
    "Pop": ("Pop", "pop music"),
    "Electronic": ("Electrónica", "electronic edm music"),
    "Hip-Hop/Rap": ("Hip-Hop", "hip hop rap"),
    "Lo-Fi": ("Lo-Fi", "lofi hip hop beats"),
    "Rock": ("Rock", "rock music"),
    "House": ("House", "house music"),
    "Techno": ("Techno", "techno music"),
    "Dubstep": ("Dubstep", "dubstep bass"),
    "Drum & Bass": ("Drum & Bass", "drum and bass dnb"),
    "Trap": ("Trap", "trap music"),
    "R&B/Soul": ("R&B / Soul", "r&b soul music"),
    "Alternative": ("Alternativa", "indie alternative rock"),
    "Metal": ("Metal", "heavy metal rock"),
    "Ambient": ("Ambient", "ambient chill music"),
    "Folk": ("Folk", "indie folk acoustic"),
    "Soundtrack": ("Soundtrack", "epic soundtrack score"),
}

YT_TIME_SUFFIX: dict[str, str] = {
    "week": "new hits official audio",
    "month": "top hits official music video",
    "allTime": "best songs official audio",
}


def _extract_yt_discover(
    target: str,
    limit: int,
    *,
    genre_label: str = "",
    max_duration: int = 900,
    regional_filter: bool = True,
) -> list[dict[str, Any]]:
    fetch_count = min(limit + 12, 42)
    opts = _ydl_opts(skip_download=True, extract_flat=True, noplaylist=False, playlistend=fetch_count)
    with yt_dlp.YoutubeDL(opts) as ydl:
        data = ydl.extract_info(target, download=False)
    entries = data.get("entries") if isinstance(data, dict) else None
    results: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in entries or []:
        if not isinstance(entry, dict):
            continue
        item = _normalize_search_entry("youtube", entry, genre=genre_label)
        if not item or item["id"] in seen:
            continue
        dur = item.get("duration") or 0
        # Descarta directos sin duración, Shorts (<45s), vídeos no musicales y recopilatorios largos.
        if dur < 45 or not _is_music_entry(item, min_duration=45, max_duration=max_duration):
            continue
        if regional_filter and not _is_regional_music_ok(item):
            continue
        seen.add(item["id"])
        results.append(item)
        if len(results) >= limit:
            break
    return results


def _interleave_unique(lists: list[list[dict[str, Any]]], limit: int) -> list[dict[str, Any]]:
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    max_len = max((len(lst) for lst in lists), default=0)
    for idx in range(max_len):
        for lst in lists:
            if idx >= len(lst):
                continue
            item = lst[idx]
            if item["id"] in seen:
                continue
            seen.add(item["id"])
            out.append(item)
            if len(out) >= limit:
                return out
    return out


def _run_youtube_discover(genre: str, period: str, limit: int, *, region: str = "latam_intl") -> list[dict[str, Any]]:
    clean_period = period if period in ("week", "month", "allTime") else "week"
    clean_genre = (genre or "").strip()
    clean_region = region if region in YT_REGIONS else "latam_intl"
    use_regional_filter = clean_region != "world"

    if not clean_genre:
        urls = YT_REGIONAL_PLAYLISTS.get(clean_region, YT_REGIONAL_PLAYLISTS["latam_intl"]).get(clean_period, [])
        if urls:
            per_list = max(limit, 18) if len(urls) == 1 else max((limit // len(urls)) + 6, 14)
            label = "Top Latino" if clean_region == "latam" else ("Top EE. UU." if clean_region == "us" else "Top YouTube")
            try:
                if len(urls) == 1:
                    items = _extract_yt_discover(urls[0], limit, genre_label=label, regional_filter=use_regional_filter)
                else:
                    with ThreadPoolExecutor(max_workers=len(urls)) as pool:
                        futs = [
                            pool.submit(_extract_yt_discover, u, per_list, genre_label=label, regional_filter=use_regional_filter)
                            for u in urls
                        ]
                        lists = []
                        for f in futs:
                            with contextlib.suppress(Exception):
                                lists.append(f.result())
                    items = _interleave_unique(lists, limit)
                if items:
                    return items
            except Exception as exc:  # noqa: BLE001
                log.warning("Playlist de tendencias YouTube (%s/%s) falló, usando búsqueda: %s", clean_region, clean_period, _clean_error(exc))
        fallback_q = f"top music {YT_TIME_SUFFIX[clean_period]}"
        return _extract_yt_discover(f"ytsearch{min(limit + 10, 35)}:{fallback_q}", limit, genre_label="Top YouTube")

    label, query_base = YT_DISCOVER_GENRES.get(clean_genre, (clean_genre, f"{clean_genre} music"))
    max_dur = 1800 if clean_genre in ("Lo-Fi", "Ambient") else 900
    query = f"{query_base} {YT_TIME_SUFFIX[clean_period]}"
    return _extract_yt_discover(f"ytsearch{min(limit + 10, 35)}:{query}", limit, genre_label=label, max_duration=max_dur)


def _run_related(_source: str, ident: str, limit: int) -> list[dict[str, Any]]:
    fetch_count = min(limit + 6, 35)
    url = f"https://www.youtube.com/watch?v={ident}&list=RD{ident}"
    opts = _ydl_opts(skip_download=True, extract_flat=True, noplaylist=False, playlistend=fetch_count)
    with yt_dlp.YoutubeDL(opts) as ydl:
        data = ydl.extract_info(url, download=False)
    entries = data.get("entries") if isinstance(data, dict) else None
    results: list[dict[str, Any]] = []
    seen: set[str] = {ident}
    for entry in entries or []:
        if not isinstance(entry, dict):
            continue
        item = _normalize_search_entry("youtube", entry)
        if not item or item["id"] in seen:
            continue
        if not _is_music_entry(item, min_duration=45, max_duration=900):
            continue
        seen.add(item["id"])
        results.append(item)
        if len(results) >= limit:
            break
    return results


# --------------------------------------------------------------------------- #
# Resolución de audio (yt-dlp)
# --------------------------------------------------------------------------- #


def _normalize_prefer(prefer: str) -> str:
    val = (prefer or "").strip().lower()
    return "aac" if val == "aac" else "opus"


def _normalize_codec(acodec: Any, ext: str = "") -> str:
    raw = str(acodec or "").strip().lower()
    if raw and raw != "none":
        if "opus" in raw:
            return "OPUS"
        if "mp4a" in raw or "aac" in raw:
            return "AAC"
        if "mp3" in raw or "mpeg" in raw:
            return "MP3"
        if "vorbis" in raw:
            return "VORBIS"
        if "flac" in raw:
            return "FLAC"
        if "pcm" in raw or "wav" in raw:
            return "WAV"
        return raw.split(".")[0].upper()[:10]
    ext_low = (ext or "").strip().lower().lstrip(".")
    return {
        "webm": "OPUS",
        "opus": "OPUS",
        "ogg": "OGG",
        "m4a": "AAC",
        "mp4": "AAC",
        "aac": "AAC",
        "mp3": "MP3",
        "flac": "FLAC",
        "wav": "WAV",
    }.get(ext_low, ext_low.upper()[:10] if ext_low else "")


def _extract_audio_meta(source_dict: dict[str, Any], ext: str = "", parent_info: Optional[dict[str, Any]] = None) -> dict[str, Any]:
    raw_abr = source_dict.get("abr") or source_dict.get("tbr") or 0
    try:
        abr = max(0, int(round(float(raw_abr))))
    except (TypeError, ValueError):
        abr = 0
    raw_asr = source_dict.get("asr") or 0
    try:
        asr = max(0, int(round(float(raw_asr))))
    except (TypeError, ValueError):
        asr = 0
    codec = _normalize_codec(source_dict.get("acodec"), ext)
    loudness_raw = source_dict.get("loudness")
    if loudness_raw is None and isinstance(parent_info, dict):
        loudness_raw = parent_info.get("loudness")
    loudness_db: Optional[float] = None
    if loudness_raw is not None:
        try:
            val = float(loudness_raw)
            if -30.0 <= val <= 30.0:
                loudness_db = round(val, 2)
        except (TypeError, ValueError):
            loudness_db = None
    return {
        "codec": codec,
        "abr": abr,
        "asr": asr,
        "ext": (ext or "").lower().lstrip("."),
        "loudness_db": loudness_db,
    }


def _audio_meta_headers(entry: Resolved) -> dict[str, str]:
    headers: dict[str, str] = {}
    if entry.codec:
        headers["X-Sonora-Codec"] = entry.codec
    if entry.abr > 0:
        headers["X-Sonora-Bitrate"] = str(entry.abr)
    if entry.asr > 0:
        headers["X-Sonora-SampleRate"] = str(entry.asr)
    if entry.loudness_db is not None:
        headers["X-Sonora-Loudness"] = str(entry.loudness_db)
    return headers


def _direct_resolved(
    stream_url: str,
    headers: dict[str, Any],
    ext: str,
    now: float,
    meta: Optional[dict[str, Any]] = None,
) -> Resolved:
    expires = now + RESOLVE_TTL
    url_exp = _url_expiry(stream_url)
    if url_exp > 0:
        expires = min(expires, max(now + 60.0, url_exp - 300.0))
    clean_headers = {str(k): str(v) for k, v in (headers or {}).items() if isinstance(v, (str, int, float))}
    m = meta or {}
    return Resolved(
        kind="direct",
        created=now,
        expires=expires,
        url=stream_url,
        headers=clean_headers,
        mime=_guess_mime(ext),
        codec=str(m.get("codec") or _normalize_codec("", ext)),
        abr=int(m.get("abr") or 0),
        asr=int(m.get("asr") or 0),
        ext=str(m.get("ext") or ext),
        loudness_db=m.get("loudness_db"),
    )


def _pick_progressive_format(info: dict[str, Any], now: float, prefer: str = "opus") -> Optional[Resolved]:
    """Elige el mejor formato progresivo HTTP (Opus 48 kHz por defecto o M4A/AAC en Safari)."""
    best: Optional[dict[str, Any]] = None
    best_score = -1.0
    prefer_opus = _normalize_prefer(prefer) == "opus"
    for fmt in info.get("formats") or []:
        if not isinstance(fmt, dict):
            continue
        if fmt.get("acodec") == "none" or not fmt.get("url"):
            continue
        if not str(fmt.get("protocol") or "").startswith("http"):
            continue
        ext = str(fmt.get("ext") or "").lower()
        acodec = str(fmt.get("acodec") or "").lower()
        try:
            abr = float(fmt.get("abr") or fmt.get("tbr") or 0)
        except (TypeError, ValueError):
            abr = 0.0
        score = abr
        if prefer_opus:
            if "opus" in acodec or ext in ("webm", "opus"):
                score += 45
            elif ext == "m4a" or "mp4a" in acodec or "aac" in acodec:
                score += 22
            elif ext == "mp3":
                score += 10
        else:
            if ext == "m4a" or "mp4a" in acodec or "aac" in acodec:
                score += 45
            elif ext == "mp3":
                score += 25
            elif "opus" in acodec or ext in ("webm", "opus", "ogg"):
                score += 5
        if score > best_score:
            best, best_score = fmt, score
    if not best:
        return None
    ext = str(best.get("ext") or ("webm" if prefer_opus else "m4a"))
    headers = best.get("http_headers") or info.get("http_headers") or {}
    meta = _extract_audio_meta(best, ext, info)
    return _direct_resolved(str(best["url"]), headers, ext, now, meta)


def _resolve_youtube_direct(ident: str, prefer: str = "opus", *, skip_fast_client: bool = False) -> Optional[Resolved]:
    pref = _normalize_prefer(prefer)
    if pref == "opus":
        selector = (
            "bestaudio[protocol^=http][acodec^=opus]/bestaudio[protocol^=http][ext=webm]/"
            "bestaudio[protocol^=http][ext=m4a]/bestaudio[protocol^=http][ext=mp3]/"
            "bestaudio[protocol^=http]/bestaudio/best"
        )
    else:
        selector = (
            "bestaudio[protocol^=http][ext=m4a]/bestaudio[protocol^=http][ext=mp3]/"
            "bestaudio[protocol^=http][ext=webm]/bestaudio[protocol^=http]/bestaudio/best"
        )
    # Intento rápido con 'android_music' (audio puro Opus/M4A sin video, ~40% más rápido que el modo default).
    # Si no devuelve audio-only directo —o si venimos de un Upstream 403— va directo al conjunto completo por defecto.
    info = None
    verification_retry = False
    if not skip_fast_client:
        fast_opts = _ydl_opts(
            skip_download=True,
            format=selector,
            extractor_args={"youtube": {"player_client": ["android_music"]}},
        )
        try:
            with yt_dlp.YoutubeDL(fast_opts) as ydl:
                cand = ydl.extract_info(_watch_url("youtube", ident), download=False)
                if isinstance(cand, dict) and cand.get("url") and str(cand.get("vcodec") or "none") == "none":
                    info = cand
        except yt_dlp.utils.DownloadError as exc:
            if _BOT_CHECK_RE.search(str(exc)):
                verification_retry = True
            info = None

    if not isinstance(info, dict) or not info.get("url"):
        opts = _ydl_opts(skip_download=True, format=selector)
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(_watch_url("youtube", ident), download=False)
    if not isinstance(info, dict):
        raise ResolveError("yt-dlp no devolvió información del audio.")
    if info.get("is_live") or str(info.get("live_status") or "") in ("is_live", "is_upcoming"):
        raise ResolveError("Es una emisión en directo de YouTube; Sonora no puede reproducir directos.")
    now = time.time()
    stream_url = str(info.get("url") or "")
    protocol = str(info.get("protocol") or "")
    headers = info.get("http_headers") or {}
    ext = str(info.get("ext") or ("webm" if pref == "opus" else "m4a"))
    if stream_url and protocol.startswith("http"):
        meta = _extract_audio_meta(info, ext, info)
        resolved = _direct_resolved(stream_url, headers, ext, now, meta)
        resolved.verification_retry = verification_retry
        return resolved
    # Algunos vídeos solo ofrecen HLS/DASH: probamos a mano entre sus formatos.
    return _pick_progressive_format(info, now, pref)


def _prune_audio_cache(keep: Path) -> None:
    try:
        files = sorted((p for p in AUDIO_CACHE_DIR.iterdir() if p.is_file()), key=lambda p: p.stat().st_mtime)
        total = sum(p.stat().st_size for p in files)
        keep_resolved = keep.resolve()
        for path in files:
            if total <= AUDIO_CACHE_MAX_BYTES:
                break
            if path.resolve() == keep_resolved:
                continue
            try:
                size = path.stat().st_size
                path.unlink()
                total -= size
            except OSError:
                continue
    except OSError:
        return


def _download_audio_file(source: str, ident: str) -> Resolved:
    """Descarga el audio a la caché local (respaldo si una pista solo ofrece HLS)."""
    AUDIO_CACHE_DIR.mkdir(parents=True, exist_ok=True)
    key = _cache_key(source, ident)
    outtmpl = str(AUDIO_CACHE_DIR / f"{key}.%(ext)s")
    # Limpia restos de intentos anteriores para no servir un archivo viejo o parcial.
    for old in glob.glob(str(AUDIO_CACHE_DIR / f"{key}.*")):
        with contextlib.suppress(OSError):
            Path(old).unlink()
    opts = _ydl_opts(
        format="bestaudio/best",
        outtmpl=outtmpl,
        noprogress=True,
        retries=3,
        fragment_retries=3,
        concurrent_fragment_downloads=4,
    )
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(_watch_url(source, ident), download=True)
    path: Optional[Path] = None
    if isinstance(info, dict):
        for item in info.get("requested_downloads") or []:
            if not isinstance(item, dict):
                continue
            candidate = item.get("filepath") or item.get("_filename")
            if candidate and Path(candidate).is_file():
                path = Path(candidate)
                break
    if path is None:
        matches = [Path(p) for p in glob.glob(str(AUDIO_CACHE_DIR / f"{key}.*"))]
        matches = [p for p in matches if p.is_file() and p.stat().st_size > 0 and not p.name.endswith(".part")]
        matches.sort(key=lambda p: p.stat().st_mtime, reverse=True)
        path = matches[0] if matches else None
    if path is None or not path.is_file() or path.stat().st_size == 0:
        raise RuntimeError("yt-dlp no generó el archivo de audio.")
    _prune_audio_cache(path)
    ext = path.suffix.lstrip(".")
    meta = _extract_audio_meta(info if isinstance(info, dict) else {}, ext, info if isinstance(info, dict) else None)
    return Resolved(
        kind="file",
        created=time.time(),
        expires=float("inf"),
        mime=_guess_mime(ext),
        path=path,
        codec=meta["codec"],
        abr=meta["abr"],
        asr=meta["asr"],
        ext=meta["ext"],
        loudness_db=meta["loudness_db"],
    )


def _find_cached_audio_file(source: str, ident: str) -> Optional[Resolved]:
    """Reutiliza un audio completo ya descargado en disco tras reiniciar el servidor."""
    if not AUDIO_CACHE_DIR.is_dir():
        return None
    key = _cache_key(source, ident)
    matches = [
        Path(p)
        for p in glob.glob(str(AUDIO_CACHE_DIR / f"{key}.*"))
        if not p.endswith((".part", ".ytdl")) and ".part-" not in Path(p).name
    ]
    valid = [p for p in matches if p.is_file() and p.stat().st_size > 1024]
    if not valid:
        return None
    valid.sort(key=lambda p: p.stat().st_mtime, reverse=True)
    path = valid[0]
    ext = path.suffix.lstrip(".")
    return Resolved(
        kind="file",
        created=time.time(),
        expires=float("inf"),
        mime=_guess_mime(ext),
        path=path,
        codec=_normalize_codec("", ext),
        ext=ext.lower(),
    )


def _resolve_sync(source: str, ident: str, prefer: str = "opus", *, skip_fast_client: bool = False) -> Resolved:
    started = time.perf_counter()
    if source == "youtube":
        direct = _resolve_youtube_direct(ident, prefer, skip_fast_client=skip_fast_client)
        if direct is not None:
            direct.resolve_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
            return direct
    cached_file = _find_cached_audio_file(source, ident)
    if cached_file is not None:
        cached_file.resolve_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
        return cached_file
    downloaded = _download_audio_file(source, ident)
    downloaded.resolve_ms = max(0, int(round((time.perf_counter() - started) * 1000)))
    return downloaded


async def _get_resolved_with_meta(
    source: str,
    ident: str,
    *,
    prefer: str = "opus",
    force_refresh: bool = False,
    skip_fast_client: bool = False,
) -> tuple[Resolved, str, int]:
    """Resuelve compartiendo tareas en vuelo (single-flight) sin cancelar el trabajo al abortar un cliente."""
    pref = _normalize_prefer(prefer) if source == "youtube" else "default"
    key = (source, ident, pref)
    now = time.time()

    if not force_refresh:
        entry = _resolve_cache.get(key)
        if _is_fresh_resolved(entry, now):
            _touch_resolve_cache(key, entry)  # type: ignore[arg-type]
            return entry, "hit", 0  # type: ignore[return-value]
        if entry is not None:
            _resolve_cache.pop(key, None)
    else:
        _resolve_cache.pop(key, None)

    wait_started = time.perf_counter()
    existing_task = None if force_refresh else _resolve_inflight.get(key)
    if existing_task is not None and not existing_task.done():
        entry = await asyncio.shield(existing_task)
        wait_ms = max(0, int(round((time.perf_counter() - wait_started) * 1000)))
        return entry, "inflight", wait_ms

    async def _run_and_cache() -> Resolved:
        fresh = await asyncio.to_thread(_resolve_sync, source, ident, pref, skip_fast_client=skip_fast_client)
        _touch_resolve_cache(key, fresh)
        return fresh

    task = asyncio.create_task(_run_and_cache())
    _resolve_inflight[key] = task

    def _cleanup_inflight(done_task: asyncio.Task[Resolved]) -> None:
        if _resolve_inflight.get(key) is done_task:
            _resolve_inflight.pop(key, None)
        with contextlib.suppress(BaseException):
            done_task.exception()

    task.add_done_callback(_cleanup_inflight)
    entry = await asyncio.shield(task)
    wait_ms = max(0, int(round((time.perf_counter() - wait_started) * 1000)))
    return entry, "miss", wait_ms


async def _get_resolved(
    source: str,
    ident: str,
    *,
    prefer: str = "opus",
    force_refresh: bool = False,
    skip_fast_client: bool = False,
) -> Resolved:
    entry, _cache_state, _wait_ms = await _get_resolved_with_meta(
        source, ident, prefer=prefer, force_refresh=force_refresh, skip_fast_client=skip_fast_client
    )
    return entry


# --------------------------------------------------------------------------- #
# Streaming (proxy directo y archivos en caché con Range)
# --------------------------------------------------------------------------- #


def _parse_range(value: str, size: int) -> Any:
    """Devuelve (start, end), "unsatisfiable" o None si no es un Range de un tramo."""
    match = re.match(r"^\s*bytes=(\d*)-(\d*)\s*$", value or "")
    if not match:
        return None
    first, last = match.group(1), match.group(2)
    if not first and not last:
        return None
    try:
        if not first:
            length = int(last)
            if length <= 0:
                return "unsatisfiable"
            return max(0, size - length), size - 1
        start = int(first)
        end = int(last) if last else size - 1
        if start >= size or end < start:
            return "unsatisfiable"
        return start, min(end, size - 1)
    except ValueError:
        return None


def _range_headers() -> dict[str, str]:
    return {"Accept-Ranges": "bytes", "Cache-Control": "no-store"}


def _serve_file(path: Path, request: Request, entry: Optional[Resolved] = None) -> Response:
    size = path.stat().st_size
    if size <= 0:
        raise HTTPException(status_code=502, detail="El archivo de audio está vacío.")
    media_type = _guess_mime(path.suffix)
    status = 200
    start, end = 0, size - 1
    range_header = request.headers.get("range")
    if range_header:
        parsed = _parse_range(range_header, size)
        if parsed == "unsatisfiable":
            return Response(
                status_code=416,
                headers={"Content-Range": f"bytes */{size}", "Accept-Ranges": "bytes"},
            )
        if isinstance(parsed, tuple):
            start, end = parsed
            status = 206
    length = end - start + 1
    headers = {
        **_range_headers(),
        **(_audio_meta_headers(entry) if entry else {}),
        "Content-Length": str(length),
    }
    if status == 206:
        headers["Content-Range"] = f"bytes {start}-{end}/{size}"
    if request.method == "HEAD":
        return Response(status_code=status, headers=headers, media_type=media_type)

    async def body():
        async with await anyio.open_file(path, "rb") as handle:
            await handle.seek(start)
            remaining = length
            while remaining > 0:
                chunk = await handle.read(min(STREAM_CHUNK, remaining))
                if not chunk:
                    break
                remaining -= len(chunk)
                yield chunk

    return StreamingResponse(body(), status_code=status, media_type=media_type, headers=headers)


_http_client: Optional[httpx.AsyncClient] = None


def _get_http_client() -> httpx.AsyncClient:
    global _http_client
    if _http_client is None or _http_client.is_closed:
        _http_client = httpx.AsyncClient(
            timeout=httpx.Timeout(connect=10.0, read=45.0, write=30.0, pool=10.0),
            limits=httpx.Limits(max_keepalive_connections=20, max_connections=40, keepalive_expiry=60.0),
            follow_redirects=True,
        )
    return _http_client


YT_RANGE_CHUNK = 1024 * 1024  # 1 MB: evita el throttle de ~20 KB/s de googlevideo.com
OPEN_RANGE_RE = re.compile(r"^\s*bytes=(\d+)-\s*$")


async def _proxy_direct_chunked(
    source: str,
    ident: str,
    entry: Resolved,
    request: Request,
    *,
    prefer: str = "opus",
    start: int = 0,
    as_partial: bool = False,
    retried: bool = False,
) -> Response:
    """Transmite YouTube en bloques Range de 1 MB para evitar el throttle de googlevideo."""
    base_headers: dict[str, str] = {}
    for key, value in (entry.headers or {}).items():
        if isinstance(value, str) and value:
            base_headers[key] = value
    base_headers.setdefault("User-Agent", DEFAULT_UA)
    base_headers["Accept-Encoding"] = "identity"

    client = _get_http_client()
    first_end = start + YT_RANGE_CHUNK - 1
    first_headers = {**base_headers, "Range": f"bytes={start}-{first_end}"}

    try:
        req = client.build_request("GET", entry.url, headers=first_headers)
        first_resp = await client.send(req, stream=True)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"No se pudo conectar con la fuente de audio ({exc.__class__.__name__}).",
        ) from exc

    if first_resp.status_code in (401, 403, 404, 410) and not retried:
        preview = b""
        with contextlib.suppress(Exception):
            preview = (await first_resp.aread())[:160]
        await first_resp.aclose()
        log.warning("Upstream %s para %s:%s; renovando URL (%s)", first_resp.status_code, source, ident, preview[:80])
        with contextlib.suppress(Exception):
            invalidate_resolve(source, ident, prefer)
            fresh = await _get_resolved(source, ident, prefer=prefer, force_refresh=True, skip_fast_client=True)
            if fresh.kind == "file" and fresh.path:
                return _serve_file(fresh.path, request, fresh)
            if fresh.kind == "direct":
                return await _proxy_direct_chunked(
                    source, ident, fresh, request, prefer=prefer, start=start, as_partial=as_partial, retried=True
                )
        raise HTTPException(status_code=502, detail=f"La fuente de audio respondió {first_resp.status_code}.")

    if first_resp.status_code >= 400:
        await first_resp.aclose()
        raise HTTPException(status_code=502, detail=f"La fuente de audio respondió {first_resp.status_code}.")

    media_type = first_resp.headers.get("content-type") or entry.mime
    cr = first_resp.headers.get("content-range") or ""
    cr_match = re.match(r"^bytes\s+(\d+)-(\d+)/(\d+)$", cr)

    if first_resp.status_code != 206 or not cr_match:
        out_headers = {**_range_headers(), **_audio_meta_headers(entry)}
        for name in ("content-range", "content-length"):
            val = first_resp.headers.get(name)
            if val:
                out_headers[name] = val

        async def single_body():
            try:
                async for chunk in first_resp.aiter_raw():
                    yield chunk
            finally:
                with contextlib.suppress(Exception):
                    await first_resp.aclose()

        return StreamingResponse(single_body(), status_code=first_resp.status_code, media_type=media_type, headers=out_headers)

    got_end = int(cr_match.group(2))
    total_size = int(cr_match.group(3))
    remaining_len = max(0, total_size - start)
    out_headers = {**_range_headers(), **_audio_meta_headers(entry), "Content-Length": str(remaining_len)}
    status_code = 200
    if as_partial:
        status_code = 206
        out_headers["Content-Range"] = f"bytes {start}-{total_size - 1}/{total_size}"

    if request.method == "HEAD":
        await first_resp.aclose()
        return Response(status_code=status_code, media_type=media_type, headers=out_headers)

    async def chunked_body():
        pos = got_end + 1
        try:
            async for data in first_resp.aiter_raw():
                yield data
        finally:
            with contextlib.suppress(Exception):
                await first_resp.aclose()

        active_url = entry.url
        active_headers = dict(base_headers)

        while pos < total_size:
            end = min(pos + YT_RANGE_CHUNK - 1, total_size - 1)
            delivered = False
            for attempt in range(2):
                next_headers = {**active_headers, "Range": f"bytes={pos}-{end}"}
                next_resp = None
                try:
                    next_req = client.build_request("GET", active_url, headers=next_headers)
                    next_resp = await client.send(next_req, stream=True)
                    if next_resp.status_code in (401, 403, 404, 410) and attempt == 0:
                        err_code = next_resp.status_code
                        await next_resp.aclose()
                        next_resp = None
                        log.warning(
                            "Upstream %s en bloque intermedio para %s:%s (pos=%d); renovando URL",
                            err_code,
                            source,
                            ident,
                            pos,
                        )
                        with contextlib.suppress(Exception):
                            invalidate_resolve(source, ident, prefer)
                            fresh = await _get_resolved(source, ident, prefer=prefer, force_refresh=True, skip_fast_client=True)
                            if fresh.kind == "direct" and fresh.url:
                                active_url = fresh.url
                                active_headers = {
                                    k: v
                                    for k, v in (fresh.headers or {}).items()
                                    if isinstance(v, str) and v
                                }
                                active_headers.setdefault("User-Agent", DEFAULT_UA)
                                active_headers["Accept-Encoding"] = "identity"
                                continue
                        break
                    if next_resp.status_code >= 400:
                        break
                    got_any = False
                    async for data in next_resp.aiter_raw():
                        if not data:
                            continue
                        got_any = True
                        pos += len(data)
                        yield data
                    if got_any:
                        delivered = True
                        break
                except httpx.HTTPError:
                    if attempt == 0:
                        continue
                    break
                finally:
                    if next_resp is not None:
                        with contextlib.suppress(Exception):
                            await next_resp.aclose()
            if not delivered:
                break

    return StreamingResponse(chunked_body(), status_code=status_code, media_type=media_type, headers=out_headers)


async def _proxy_direct(
    source: str,
    ident: str,
    entry: Resolved,
    request: Request,
    *,
    prefer: str = "opus",
    retried: bool = False,
) -> Response:
    range_header = request.headers.get("range")
    # En YouTube, pedir sin Range o con Range abierto (bytes=0-) dispara el throttle de ~20 KB/s.
    # Lo servimos en bloques Range de 1 MB a máxima velocidad.
    if source == "youtube":
        if not range_header:
            return await _proxy_direct_chunked(
                source, ident, entry, request, prefer=prefer, start=0, as_partial=False, retried=retried
            )
        open_match = OPEN_RANGE_RE.match(range_header)
        if open_match:
            return await _proxy_direct_chunked(
                source,
                ident,
                entry,
                request,
                prefer=prefer,
                start=int(open_match.group(1)),
                as_partial=True,
                retried=retried,
            )

    headers: dict[str, str] = {}
    for key, value in (entry.headers or {}).items():
        if isinstance(value, str) and value:
            headers[key] = value
    headers.setdefault("User-Agent", DEFAULT_UA)
    headers["Accept-Encoding"] = "identity"
    if range_header:
        headers["Range"] = range_header

    client = _get_http_client()
    try:
        req = client.build_request("GET", entry.url, headers=headers)
        upstream = await client.send(req, stream=True)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"No se pudo conectar con la fuente de audio ({exc.__class__.__name__}).",
        ) from exc

    # La URL de googlevideo puede caducar o ser revocada: reintenta una vez.
    if upstream.status_code in (401, 403, 404, 410) and not retried:
        preview = b""
        with contextlib.suppress(Exception):
            preview = (await upstream.aread())[:160]
        await upstream.aclose()
        log.warning("Upstream %s para %s:%s; renovando URL (%s)", upstream.status_code, source, ident, preview[:80])
        with contextlib.suppress(Exception):
            invalidate_resolve(source, ident, prefer)
            fresh = await _get_resolved(source, ident, prefer=prefer, force_refresh=True, skip_fast_client=True)
            if fresh.kind == "file" and fresh.path:
                return _serve_file(fresh.path, request, fresh)
            if fresh.kind == "direct":
                return await _proxy_direct(source, ident, fresh, request, prefer=prefer, retried=True)
        raise HTTPException(status_code=502, detail=f"La fuente de audio respondió {upstream.status_code}.")

    if upstream.status_code >= 400:
        await upstream.aclose()
        raise HTTPException(status_code=502, detail=f"La fuente de audio respondió {upstream.status_code}.")

    out_headers = {**_range_headers(), **_audio_meta_headers(entry)}
    for name in ("content-range", "content-length"):
        value = upstream.headers.get(name)
        if value:
            out_headers[name] = value
    media_type = upstream.headers.get("content-type") or entry.mime

    async def body():
        try:
            async for chunk in upstream.aiter_raw():
                yield chunk
        finally:
            with contextlib.suppress(Exception):
                await upstream.aclose()

    return StreamingResponse(body(), status_code=upstream.status_code, media_type=media_type, headers=out_headers)


# --------------------------------------------------------------------------- #
# Aplicación FastAPI
# --------------------------------------------------------------------------- #


@contextlib.asynccontextmanager
async def _lifespan(_app: FastAPI):
    _get_http_client()
    try:
        yield
    finally:
        global _http_client
        if _http_client is not None and not _http_client.is_closed:
            await _http_client.aclose()
            _http_client = None


app = FastAPI(title="Sonora backend", version=APP_VERSION, docs_url=None, redoc_url=None, lifespan=_lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["GET", "POST", "HEAD", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=[
        "Content-Range",
        "Accept-Ranges",
        "Content-Length",
        "X-Sonora-Codec",
        "X-Sonora-Bitrate",
        "X-Sonora-SampleRate",
        "X-Sonora-Loudness",
        "X-Sonora-Cache",
        "X-Sonora-Resolve-Ms",
        "X-Sonora-Verification",
    ],
)


@app.get("/api/device-id")
async def api_device_id() -> dict[str, Any]:
    """Devuelve una huella SHA-256 irreversible del equipo Windows/PC (sin datos personales)."""
    import hashlib
    import platform as _plat
    import uuid as _uuid

    raw_id = ""
    if os.name == "nt":
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r"SOFTWARE\Microsoft\Cryptography") as key:
                val, _ = winreg.QueryValueEx(key, "MachineGuid")
                if val:
                    raw_id = str(val).strip()
        except Exception:
            raw_id = ""
    if not raw_id:
        raw_id = f"{_plat.node()}-{_uuid.getnode()}"
    device_hash = hashlib.sha256(f"sonora-pc:{raw_id}".encode("utf-8")).hexdigest()
    return {"ok": True, "device_hash": device_hash}


@app.get("/api/health")
async def api_health() -> dict[str, Any]:
    ck = _cookies_status()
    retry_after = _yt_retry_after_sec()
    with _yt_backoff_lock:
        failures = _yt_extract_failures
    return {
        "ok": True,
        "version": APP_VERSION,
        "yt_dlp": getattr(yt_dlp.version, "__version__", "desconocida"),
        "ffmpeg": _ffmpeg_available(),
        "cookies": ck["active"],
        "cookies_mode": ck["mode"],
        "cookies_browser": ck["browser"],
        "cookies_count": ck["cookie_count"],
        "sources": list(SOURCES),
        "cache": _cache_stats(),
        "yt_rate_limited": retry_after > 0,
        "yt_retry_after_sec": retry_after,
        "yt_extract_failures": failures,
    }


@app.get("/api/cookies/status")
async def api_cookies_status() -> dict[str, Any]:
    return {"ok": True, **_cookies_status()}


@app.post("/api/cookies/upload")
async def api_cookies_upload(request: Request) -> dict[str, Any]:
    raw = await request.body()
    if len(raw) > 2 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="El archivo cookies.txt supera el límite de 2 MB.")
    try:
        payload = json.loads(raw.decode("utf-8"))
        content = str(payload.get("content") or "")
    except Exception:
        content = raw.decode("utf-8", errors="replace")

    lines = [
        ln.strip()
        for ln in content.splitlines()
        if ln.strip() and (not ln.strip().startswith("#") or ln.strip().startswith("#HttpOnly_"))
    ]
    valid_rows = [ln for ln in lines if len(ln.split("\t")) >= 7]
    yt_rows = [ln for ln in valid_rows if "youtube.com" in ln.lower() or "google.com" in ln.lower()]
    if not valid_rows:
        raise HTTPException(
            status_code=422,
            detail="El archivo no parece un cookies.txt en formato Netscape válido.",
        )
    if not yt_rows:
        raise HTTPException(
            status_code=422,
            detail="El archivo no contiene cookies de youtube.com o google.com.",
        )

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    target = DATA_DIR / "cookies.txt"
    header = "# Netscape HTTP Cookie File\n"
    clean_text = content if content.lstrip().startswith("#") else header + content
    target.write_text(clean_text, encoding="utf-8")
    _resolve_cache.clear()
    return {"ok": True, **_cookies_status()}


@app.post("/api/cookies/browser")
async def api_cookies_browser(request: Request) -> dict[str, Any]:
    try:
        payload = json.loads((await request.body()).decode("utf-8"))
        browser = str(payload.get("browser") or "").strip().lower()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Petición JSON no válida.") from exc
    if browser and browser not in SUPPORTED_COOKIE_BROWSERS:
        raise HTTPException(status_code=422, detail=f"Navegador no soportado: {browser}")

    # Validar que yt-dlp realmente puede leer cookies de ese navegador en Windows
    # antes de activarlo (Chrome/Edge suelen bloquear su SQLite si están abiertos).
    if browser:
        def _probe_browser() -> None:
            from yt_dlp.cookies import extract_cookies_from_browser
            extract_cookies_from_browser(browser)

        try:
            await asyncio.to_thread(_probe_browser)
        except Exception as exc:
            msg = _clean_error(exc, 180)
            raise HTTPException(
                status_code=422,
                detail=f"No se pudieron leer cookies de {browser} (cierra {browser} o usa Firefox / sube cookies.txt). Detalle: {msg}",
            ) from exc

        with contextlib.suppress(OSError):
            (DATA_DIR / "cookies.txt").unlink(missing_ok=True)
    _write_cookies_browser(browser)
    _resolve_cache.clear()
    return {"ok": True, **_cookies_status()}


@app.post("/api/cookies/clear")
async def api_cookies_clear() -> dict[str, Any]:
    with contextlib.suppress(OSError):
        (DATA_DIR / "cookies.txt").unlink(missing_ok=True)
    with contextlib.suppress(OSError):
        (SERVER_DIR / "cookies.txt").unlink(missing_ok=True)
    _write_cookies_browser("")
    _resolve_cache.clear()
    return {"ok": True, **_cookies_status()}


@app.get("/api/taste")
async def api_taste_get() -> dict[str, Any]:
    if not TASTE_PROFILE_PATH.is_file():
        return {"ok": True, "taste": None}
    try:
        data = json.loads(TASTE_PROFILE_PATH.read_text(encoding="utf-8"))
        taste = data.get("taste") if isinstance(data, dict) else None
        return {"ok": True, "taste": taste if isinstance(taste, dict) else None}
    except Exception:
        return {"ok": True, "taste": None}


@app.post("/api/taste")
async def api_taste_save(request: Request) -> dict[str, Any]:
    raw = await request.body()
    if len(raw) > 5 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="El perfil de gustos supera el límite de 5 MB.")
    try:
        payload = json.loads(raw.decode("utf-8"))
        taste = payload.get("taste") if isinstance(payload, dict) else None
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Petición JSON no válida.") from exc
    if not isinstance(taste, dict):
        raise HTTPException(status_code=422, detail="Falta el objeto taste.")
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    tmp = TASTE_PROFILE_PATH.with_suffix(".json.tmp")
    tmp.write_text(
        json.dumps({"version": 1, "updatedAt": int(time.time() * 1000), "taste": taste}, ensure_ascii=False),
        encoding="utf-8",
    )
    os.replace(tmp, TASTE_PROFILE_PATH)
    return {
        "ok": True,
        "artists": len(taste.get("artists") or {}),
        "tracks": len(taste.get("tracks") or {}),
    }


@app.post("/api/taste/reset")
async def api_taste_reset() -> dict[str, Any]:
    with contextlib.suppress(OSError):
        TASTE_PROFILE_PATH.unlink(missing_ok=True)
    return {"ok": True}


@app.get("/api/suggest")
async def api_suggest(q: str = Query("")) -> dict[str, Any]:
    query = " ".join((q or "").split())[:80]
    if len(query) < 1:
        return {"query": "", "suggestions": []}
    key = query.casefold()
    now = time.time()
    cached = _suggest_cache.get(key)
    if cached and now - cached[0] < SUGGEST_TTL:
        return {"query": query, "cached": True, "suggestions": cached[1]}
    try:
        items = await asyncio.to_thread(_fetch_yt_suggestions, query)
    except Exception as exc:  # noqa: BLE001
        log.debug("Autocompletado fallido para %r: %s", query, exc)
        return {"query": query, "cached": False, "suggestions": []}
    if items:
        _suggest_cache[key] = (time.time(), items)
        if len(_suggest_cache) > SUGGEST_CACHE_MAX:
            oldest = sorted(_suggest_cache.items(), key=lambda item: item[1][0])[: len(_suggest_cache) - SUGGEST_CACHE_MAX]
            for k, _ in oldest:
                _suggest_cache.pop(k, None)
    return {"query": query, "cached": False, "suggestions": items}


@app.get("/api/collection")
async def api_collection(id: str = Query("")) -> dict[str, Any]:
    cid = (id or "").strip()[:120]
    if not cid:
        raise HTTPException(status_code=400, detail="Falta el identificador de álbum o playlist.")
    now = time.time()
    cached = _collection_cache.get(cid)
    if cached and now - cached[0] < COLLECTION_TTL:
        return {**cached[1], "cached": True}
    try:
        data = await asyncio.to_thread(_ytm_browse_collection, cid)
    except Exception as exc:  # noqa: BLE001
        log.warning("No se pudo abrir colección %r: %s", cid, exc)
        raise HTTPException(status_code=502, detail="No se pudo cargar este álbum o playlist.") from exc
    _collection_cache[cid] = (time.time(), data)
    if len(_collection_cache) > COLLECTION_CACHE_MAX:
        oldest = sorted(_collection_cache.items(), key=lambda item: item[1][0])[: len(_collection_cache) - COLLECTION_CACHE_MAX]
        for k, _ in oldest:
            _collection_cache.pop(k, None)
    return {**data, "cached": False}


_artist_cache: dict[str, tuple[float, dict[str, Any]]] = {}
ARTIST_CACHE_TTL = 1800.0
ARTIST_CACHE_MAX = 80
_SINGLE_EP_RE = re.compile(r"\b(sencillo|single|ep)\b", re.IGNORECASE)
_NON_MUSIC_NOISE_RE = re.compile(
    r"\b(how\s+to\s+play|guitar\s+lesson|piano\s+lesson|drum\s+lesson|bass\s+lesson|"
    r"tutorial|lecci[oó]n|guitar\s+cover|drum\s+cover|bass\s+cover|piano\s+cover|"
    r"vocal\s+cover|fingerstyle\s+cover|karaoke|reaction|reacci[oó]n|tribute\s+band|"
    r"tributo|backing\s+track|playthrough|guitar\s+tabs?|chords?\s+lesson|acordes|c[oó]mo\s+tocar)\b",
    re.IGNORECASE,
)


def _norm_artist_token(text: str) -> str:
    raw = unicodedata.normalize("NFD", str(text or ""))
    no_acc = "".join(ch for ch in raw if unicodedata.category(ch) != "Mn")
    cleaned = re.sub(r"\s*[-–—]\s*topic$", "", no_acc, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*(?:vevo|official|oficial)$", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"[^a-z0-9\s&+]+", " ", cleaned.lower())
    return re.sub(r"\s+", " ", cleaned).strip()


def _ytm_browse_artist(artist_name: str) -> dict[str, Any]:
    clean = re.sub(r"\s*-\s*Topic$", "", (artist_name or "").strip(), flags=re.IGNORECASE).strip()[:120]
    if not clean:
        raise ValueError("Falta el nombre del artista.")
    needle = _norm_artist_token(clean)
    needle_re = re.compile(rf"(?:^|\s){re.escape(needle)}(?:\s|$)") if needle else None

    from concurrent.futures import ThreadPoolExecutor

    with ThreadPoolExecutor(max_workers=2) as pool:
        f_songs = pool.submit(_ytm_search, clean, filter_name="songs", limit=24)
        f_albums = pool.submit(_ytm_search, clean, filter_name="albums", limit=24)
        songs_data = f_songs.result()
        albums_data = f_albums.result()

    raw_songs = [t for t in (songs_data.get("results") or []) if isinstance(t, dict) and t.get("id")]
    raw_albums = [c for c in (albums_data.get("collections") or []) if isinstance(c, dict) and c.get("id")]

    def _is_noise(item: dict[str, Any]) -> bool:
        hay = f"{item.get('title') or ''} {item.get('artist') or ''}"
        return bool(_NON_MUSIC_NOISE_RE.search(hay)) and not bool(_NON_MUSIC_NOISE_RE.search(clean))

    # Puntuación estricta: 3 = exacto, 2 = frase completa en artista/subtítulo, 1 = parcial, 0 = ajeno.
    def _artist_match(item: dict[str, Any]) -> int:
        if _is_noise(item):
            return -1
        a = _norm_artist_token(str(item.get("artist") or item.get("subtitle") or ""))
        if not a or not needle:
            return 0
        if a == needle:
            return 3
        if needle_re and needle_re.search(a):
            return 2
        if len(needle) >= 5 and needle in a:
            return 2
        return 0

    strict_songs = [t for t in raw_songs if _artist_match(t) >= 2]
    pool_songs = strict_songs if strict_songs else [t for t in raw_songs if _artist_match(t) >= 0]
    pool_songs.sort(key=lambda t: (_artist_match(t), int(t.get("playCount") or 0)), reverse=True)

    strict_albums = [c for c in raw_albums if _artist_match(c) >= 2]
    pool_albums = strict_albums if strict_albums else [c for c in raw_albums if _artist_match(c) >= 0]
    pool_albums.sort(key=lambda c: _artist_match(c), reverse=True)

    seen_song: set[str] = set()
    songs: list[dict[str, Any]] = []
    for t in pool_songs:
        tid = str(t.get("id") or "")
        if tid and tid not in seen_song:
            seen_song.add(tid)
            songs.append(t)
            if len(songs) >= 18:
                break

    albums: list[dict[str, Any]] = []
    singles: list[dict[str, Any]] = []
    seen_col: set[str] = set()
    for c in pool_albums:
        cid = str(c.get("id") or "")
        if not cid or cid in seen_col:
            continue
        seen_col.add(cid)
        sub = str(c.get("subtitle") or "")
        if _SINGLE_EP_RE.search(sub):
            singles.append(c)
        else:
            albums.append(c)

    artwork = ""
    for pool in (albums, songs, singles):
        for it in pool:
            art = str(it.get("artwork") or "").strip()
            if art:
                artwork = art
                break
        if artwork:
            break

    return {
        "ok": True,
        "name": clean,
        "artwork": artwork,
        "songs": songs,
        "albums": albums[:18],
        "singles": singles[:16],
    }


@app.get("/api/artist")
async def api_artist(name: str = Query("")) -> dict[str, Any]:
    clean = re.sub(r"\s*-\s*Topic$", "", (name or "").strip(), flags=re.IGNORECASE).strip()[:120]
    if not clean:
        raise HTTPException(status_code=400, detail="Falta el nombre del artista.")
    key = clean.lower()
    now = time.time()
    cached = _artist_cache.get(key)
    if cached and now - cached[0] < ARTIST_CACHE_TTL:
        return {**cached[1], "cached": True}
    try:
        data = await asyncio.to_thread(_ytm_browse_artist, clean)
    except Exception as exc:  # noqa: BLE001
        log.warning("No se pudo cargar artista %r: %s", clean, exc)
        raise HTTPException(status_code=502, detail="No se pudo cargar la página del artista.") from exc
    _artist_cache[key] = (time.time(), data)
    if len(_artist_cache) > ARTIST_CACHE_MAX:
        oldest = sorted(_artist_cache.items(), key=lambda item: item[1][0])[: len(_artist_cache) - ARTIST_CACHE_MAX]
        for k, _ in oldest:
            _artist_cache.pop(k, None)
    return {**data, "cached": False}


@app.get("/api/search")
async def api_search(
    source: str = Query("youtube"),
    q: str = Query(""),
    limit: int = Query(20),
    filter: str = Query("all"),
    continuation: str = Query(""),
) -> dict[str, Any]:
    src = (source or "youtube").strip().lower()
    if src not in SOURCES:
        raise HTTPException(status_code=400, detail="Fuente no válida. Sonora usa YouTube.")
    query = " ".join((q or "").split())[:120]
    cont = (continuation or "").strip()[:400]
    if len(query) < 1 and not cont:
        raise HTTPException(status_code=400, detail="Escribe algo para buscar.")
    filt = (filter or "all").strip().lower()
    if filt not in YTM_SEARCH_FILTERS:
        filt = "all"
    count = max(1, min(int(limit or 20), 30))

    cache_key = (src, query.casefold(), filt, count, cont)
    now = time.time()
    cached = _search_cache.get(cache_key)
    if cached and now - cached[0] < SEARCH_TTL:
        return {"source": src, "query": query, "filter": filt, "cached": True, **cached[1]}

    existing_task = _search_inflight.get(cache_key)
    if existing_task is not None and not existing_task.done():
        try:
            payload = await asyncio.shield(existing_task)
            return {"source": src, "query": query, "filter": filt, "cached": True, **payload}
        except yt_dlp.utils.DownloadError as exc:
            detail = _clean_error(exc)
            log.warning("Búsqueda fallida (%s) %r: %s", src, query, detail)
            raise HTTPException(status_code=502, detail=f"yt-dlp no pudo buscar: {detail}") from exc
        except Exception as exc:  # noqa: BLE001
            log.exception("Error inesperado buscando %s %r", src, query)
            raise HTTPException(status_code=500, detail="Error interno del backend al buscar.") from exc

    def _run_hybrid_search() -> dict[str, Any]:
        # 1. Motor principal: YouTube Music InnerTube (rápido, oficial, con filtros y corrección)
        try:
            ytm_res = _ytm_search(query, filt, count, cont)
            if ytm_res["results"] or ytm_res["collections"] or cont or filt in ("albums", "playlists"):
                return ytm_res
        except Exception as exc:  # noqa: BLE001
            log.warning("InnerTube search falló para %r (%s), usando yt-dlp de respaldo: %s", query, filt, exc)
            if cont or filt in ("albums", "playlists"):
                return {
                    "results": [],
                    "collections": [],
                    "topResult": None,
                    "didYouMean": "",
                    "continuation": "",
                    "engine": "ytmusic",
                }
        # 2. Respaldo silencioso con yt-dlp para pistas
        fallback_items = _run_search(src, query, count)
        return {
            "results": fallback_items,
            "collections": [],
            "topResult": None,
            "didYouMean": "",
            "continuation": "",
            "engine": "yt-dlp",
        }

    async def _run_and_cache_search() -> dict[str, Any]:
        res = await asyncio.to_thread(_run_hybrid_search)
        _search_cache[cache_key] = (time.time(), res)
        if len(_search_cache) > SEARCH_CACHE_MAX:
            oldest = sorted(_search_cache.items(), key=lambda item: item[1][0])[: len(_search_cache) - SEARCH_CACHE_MAX]
            for key, _ in oldest:
                _search_cache.pop(key, None)
        return res

    task = asyncio.create_task(_run_and_cache_search())
    _search_inflight[cache_key] = task

    def _cleanup_search(done_task: asyncio.Task[dict[str, Any]]) -> None:
        if _search_inflight.get(cache_key) is done_task:
            _search_inflight.pop(cache_key, None)
        with contextlib.suppress(BaseException):
            done_task.exception()

    task.add_done_callback(_cleanup_search)

    try:
        payload = await asyncio.shield(task)
    except yt_dlp.utils.DownloadError as exc:
        detail = _clean_error(exc)
        log.warning("Búsqueda fallida (%s) %r: %s", src, query, detail)
        raise HTTPException(status_code=502, detail=f"yt-dlp no pudo buscar: {detail}") from exc
    except Exception as exc:  # noqa: BLE001
        log.exception("Error inesperado buscando %s %r", src, query)
        raise HTTPException(status_code=500, detail="Error interno del backend al buscar.") from exc

    return {"source": src, "query": query, "filter": filt, "cached": False, **payload}


@app.get("/api/discover")
async def api_discover(
    genre: str = Query(""),
    time_range: str = Query("week", alias="time"),
    region: str = Query("latam_intl"),
    limit: int = Query(26),
) -> dict[str, Any]:
    clean_genre = (genre or "").strip()[:60]
    clean_time = time_range if time_range in ("week", "month", "allTime") else "week"
    clean_region = region if region in YT_REGIONS else "latam_intl"
    count = max(1, min(int(limit or 26), 30))

    cache_key = (clean_region, clean_genre.casefold(), clean_time, count)
    now = time.time()
    cached = _discover_cache.get(cache_key)
    if cached and now - cached[0] < DISCOVER_TTL:
        return {"source": "youtube", "region": clean_region, "genre": clean_genre, "time": clean_time, "cached": True, "results": cached[1]}

    try:
        results = await asyncio.to_thread(_run_youtube_discover, clean_genre, clean_time, count, region=clean_region)
        _clear_yt_backoff()
    except yt_dlp.utils.DownloadError as exc:
        detail = _clean_error(exc)
        rate_limited = _note_yt_error(detail)
        log.warning("Descubrir YouTube falló (%s, %r, %s): %s", clean_region, clean_genre, clean_time, detail)
        if cached and cached[1]:
            return {
                "source": "youtube",
                "region": clean_region,
                "genre": clean_genre,
                "time": clean_time,
                "cached": True,
                "stale": True,
                "results": cached[1],
            }
        if rate_limited:
            retry_after = max(30, _yt_retry_after_sec())
            raise HTTPException(
                status_code=429,
                detail="YouTube limitó temporalmente esta red. Inténtalo en unos segundos.",
                headers={"Retry-After": str(retry_after)},
            ) from exc
        raise HTTPException(status_code=502, detail=f"yt-dlp no pudo cargar tendencias de YouTube: {detail}") from exc
    except Exception as exc:  # noqa: BLE001
        log.exception("Error inesperado en descubrir YouTube (%s, %r, %s)", clean_region, clean_genre, clean_time)
        if cached and cached[1]:
            return {
                "source": "youtube",
                "region": clean_region,
                "genre": clean_genre,
                "time": clean_time,
                "cached": True,
                "stale": True,
                "results": cached[1],
            }
        raise HTTPException(status_code=500, detail="Error interno del backend al cargar tendencias.") from exc

    _discover_cache[cache_key] = (now, results)
    if len(_discover_cache) > DISCOVER_CACHE_MAX:
        oldest = sorted(_discover_cache.items(), key=lambda item: item[1][0])[: len(_discover_cache) - DISCOVER_CACHE_MAX]
        for key, _ in oldest:
            _discover_cache.pop(key, None)
    return {"source": "youtube", "region": clean_region, "genre": clean_genre, "time": clean_time, "cached": False, "results": results}


@app.get("/api/related")
async def api_related(
    source: str = Query(""),
    id: str = Query(""),
    limit: int = Query(20),
) -> dict[str, Any]:
    src, track_id = _validate_source_id(source, id)
    count = max(1, min(int(limit or 20), 30))

    cache_key = (src, track_id, count)
    now = time.time()
    cached = _related_cache.get(cache_key)
    if cached and now - cached[0] < RELATED_TTL:
        return {"source": src, "id": track_id, "cached": True, "results": cached[1]}

    try:
        results = await asyncio.to_thread(_run_related, src, track_id, count)
        _clear_yt_backoff()
    except yt_dlp.utils.DownloadError as exc:
        detail = _clean_error(exc)
        rate_limited = _note_yt_error(detail)
        log.warning("Relacionadas fallidas (%s:%s): %s", src, track_id, detail)
        if cached and cached[1]:
            return {"source": src, "id": track_id, "cached": True, "stale": True, "results": cached[1]}
        if rate_limited:
            retry_after = max(30, _yt_retry_after_sec())
            raise HTTPException(
                status_code=429,
                detail="YouTube limitó temporalmente esta red. Inténtalo en unos segundos.",
                headers={"Retry-After": str(retry_after)},
            ) from exc
        raise HTTPException(status_code=502, detail=f"yt-dlp no pudo obtener relacionadas: {detail}") from exc
    except Exception as exc:  # noqa: BLE001
        log.exception("Error inesperado obteniendo relacionadas %s:%s", src, track_id)
        if cached and cached[1]:
            return {"source": src, "id": track_id, "cached": True, "stale": True, "results": cached[1]}
        raise HTTPException(status_code=500, detail="Error interno del backend al buscar relacionadas.") from exc

    _related_cache[cache_key] = (now, results)
    if len(_related_cache) > RELATED_CACHE_MAX:
        oldest = sorted(_related_cache.items(), key=lambda item: item[1][0])[: len(_related_cache) - RELATED_CACHE_MAX]
        for key, _ in oldest:
            _related_cache.pop(key, None)
    return {"source": src, "id": track_id, "cached": False, "results": results}


async def _handle_stream(source: str, ident: str, request: Request, prefer: str = "opus") -> Response:
    src, track_id = _validate_source_id(source, ident)
    pref = _normalize_prefer(prefer)
    try:
        entry, cache_state, wait_ms = await _get_resolved_with_meta(src, track_id, prefer=pref)
        _clear_yt_backoff()
    except ResolveError as exc:
        detail = str(exc)
        rate_limited = _note_yt_error(detail)
        log.info("Pista no reproducible %s:%s: %s", src, track_id, exc)
        if rate_limited:
            retry_after = max(30, _yt_retry_after_sec())
            raise HTTPException(status_code=429, detail=detail, headers={"Retry-After": str(retry_after)}) from exc
        raise HTTPException(status_code=502, detail=detail) from exc
    except yt_dlp.utils.DownloadError as exc:
        detail = _clean_error(exc)
        rate_limited = _note_yt_error(detail)
        log.warning("No se pudo resolver %s:%s: %s", src, track_id, detail)
        if rate_limited:
            retry_after = max(30, _yt_retry_after_sec())
            raise HTTPException(
                status_code=429,
                detail=f"YouTube limitó temporalmente esta red: {detail}",
                headers={"Retry-After": str(retry_after)},
            ) from exc
        raise HTTPException(status_code=502, detail=f"yt-dlp no pudo obtener el audio: {detail}") from exc
    except HTTPException:
        raise
    except Exception as exc:  # noqa: BLE001
        log.exception("Error inesperado resolviendo %s:%s", src, track_id)
        raise HTTPException(status_code=500, detail="Error interno del backend al preparar el audio.") from exc

    resp: Optional[Response] = None
    if entry.kind == "file" and entry.path and entry.path.is_file():
        resp = _serve_file(entry.path, request, entry)
    elif entry.kind == "direct" and entry.url:
        resp = await _proxy_direct(src, track_id, entry, request, prefer=pref)
    if resp is None:
        raise HTTPException(status_code=502, detail="El backend no pudo preparar el audio.")
    resp.headers["X-Sonora-Cache"] = cache_state
    resp.headers["X-Sonora-Resolve-Ms"] = str(wait_ms)
    if entry.verification_retry:
        resp.headers["X-Sonora-Verification"] = "1"
    return resp


def _audio_info_payload(entry: Resolved) -> dict[str, Any]:
    return {
        "codec": entry.codec or "",
        "abr": entry.abr or 0,
        "asr": entry.asr or 0,
        "ext": entry.ext or "",
        "loudnessDb": entry.loudness_db,
    }


@app.get("/api/prefetch")
async def api_prefetch(
    source: str = Query(""),
    id: str = Query(""),
    prefer: str = Query("opus"),
) -> dict[str, Any]:
    src, track_id = _validate_source_id(source, id)
    if src != "youtube":
        return {"ok": False, "skipped": True, "reason": "Solo se pre-resuelve YouTube en memoria."}
    retry_after = _yt_retry_after_sec()
    if retry_after > 0:
        return {
            "ok": False,
            "skipped": True,
            "rateLimited": True,
            "retryAfterSec": retry_after,
            "reason": "Prefetch pausado temporalmente por límite de YouTube.",
        }
    pref = _normalize_prefer(prefer)
    try:
        entry, cache_state, wait_ms = await _get_resolved_with_meta(src, track_id, prefer=pref)
        _clear_yt_backoff()
    except Exception as exc:  # noqa: BLE001
        rate_limited = _note_yt_error(_clean_error(exc))
        log.debug("Prefetch omitido %s:%s: %s", src, track_id, exc)
        return {
            "ok": False,
            "cached": False,
            **({"rateLimited": True, "retryAfterSec": _yt_retry_after_sec()} if rate_limited else {}),
        }
    return {
        "ok": True,
        "cached": cache_state == "hit",
        "cacheState": cache_state,
        "resolveMs": wait_ms,
        "verificationRetry": bool(entry.verification_retry),
        "audio": _audio_info_payload(entry),
    }


@app.get("/api/audio-info")
async def api_audio_info(
    source: str = Query(""),
    id: str = Query(""),
    prefer: str = Query("opus"),
) -> dict[str, Any]:
    src, track_id = _validate_source_id(source, id)
    pref = _normalize_prefer(prefer) if src == "youtube" else "default"
    try:
        entry, cache_state, wait_ms = await _get_resolved_with_meta(src, track_id, prefer=pref)
    except Exception as exc:  # noqa: BLE001
        log.debug("Audio-info no disponible %s:%s: %s", src, track_id, exc)
        return {"ok": False, "audio": None}
    return {
        "ok": True,
        "cached": cache_state == "hit",
        "cacheState": cache_state,
        "resolveMs": wait_ms,
        "verificationRetry": bool(entry.verification_retry),
        "audio": _audio_info_payload(entry),
    }


def _make_qr_svg(text: str) -> str:
    try:
        import segno

        qr = segno.make(text, error="m")
        return qr.svg_inline(scale=6, border=2, dark="#0a0b0e", light="#ffffff", omitsize=True)
    except Exception:  # noqa: BLE001
        return ""


@app.post("/api/backup")
async def api_backup_create(request: Request) -> dict[str, Any]:
    raw = await request.body()
    if not raw or len(raw) > BACKUP_MAX_BYTES:
        raise HTTPException(status_code=400, detail="El respaldo está vacío o supera el límite de 2 MB.")
    try:
        payload = await request.json()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="El respaldo no es un JSON válido.") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Formato de respaldo no válido.")

    now = time.time()
    for tok in [k for k, (ts, _) in _backup_store.items() if now - ts >= BACKUP_TTL]:
        _backup_store.pop(tok, None)
    if len(_backup_store) >= BACKUP_CACHE_MAX:
        oldest = sorted(_backup_store.items(), key=lambda item: item[1][0])[: len(_backup_store) - BACKUP_CACHE_MAX + 1]
        for tok, _ in oldest:
            _backup_store.pop(tok, None)

    token = secrets.token_urlsafe(6)
    _backup_store[token] = (now, payload)

    port = request.url.port or int(os.environ.get("SONORA_PORT", "8787"))
    lan = _lan_ip()
    if lan:
        base = f"http://{lan}:{port}"
    else:
        base = str(request.base_url).rstrip("/")
    share_url = f"{base}/?import={token}"
    return {
        "ok": True,
        "token": token,
        "url": share_url,
        "expiresIn": int(BACKUP_TTL),
        "qrSvg": _make_qr_svg(share_url),
    }


@app.get("/api/backup/{token}")
async def api_backup_get(token: str) -> dict[str, Any]:
    clean = (token or "").strip()
    if not BACKUP_TOKEN_RE.match(clean):
        raise HTTPException(status_code=400, detail="Código de respaldo no válido.")
    entry = _backup_store.get(clean)
    if not entry or time.time() - entry[0] >= BACKUP_TTL:
        _backup_store.pop(clean, None)
        raise HTTPException(status_code=404, detail="El respaldo expiró o no existe. Genera un nuevo código QR.")
    return {"ok": True, "backup": entry[1]}


TRANSLATE_ALLOWED_LANGS = {"es", "en", "pt", "fr", "it", "de", "ja", "ko", "zh-CN", "ru"}
TRANSLATE_CACHE_TTL = 24 * 3600.0
TRANSLATE_CACHE_MAX = 200
_translate_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_TRANSLATABLE_LINE_RE = re.compile(r"[\w\u00C0-\u024F\u0400-\u04FF\u3040-\u30FF\u3400-\u9FFF\uAC00-\uD7AF]")


def _lang_base(code: str) -> str:
    return (code or "").strip().lower().split("-")[0]


async def _google_translate_text(
    client: httpx.AsyncClient,
    text: str,
    target: str,
) -> tuple[str, str]:
    headers = {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        "Accept": "application/json, text/plain, */*",
    }
    # 1) Endpoint rápido dict-chrome-ex (devuelve [["texto traducido", "idioma_detectado"]])
    try:
        resp = await client.post(
            "https://clients5.google.com/translate_a/t",
            params={"client": "dict-chrome-ex", "sl": "auto", "tl": target},
            data={"q": text},
            headers=headers,
            timeout=12.0,
        )
        if resp.status_code == 200:
            data = resp.json()
            if isinstance(data, list) and data:
                first = data[0]
                if isinstance(first, list) and first and isinstance(first[0], str):
                    detected = str(first[1]).strip() if len(first) > 1 and isinstance(first[1], str) else ""
                    return first[0], detected
                if isinstance(first, str):
                    return first, ""
    except Exception:  # noqa: BLE001
        pass

    # 2) Respaldo translate_a/single (gtx)
    resp = await client.post(
        "https://translate.googleapis.com/translate_a/single",
        params={"client": "gtx", "sl": "auto", "tl": target, "dt": "t"},
        data={"q": text},
        headers=headers,
        timeout=12.0,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"Google Translate HTTP {resp.status_code}")
    data = resp.json()
    if not isinstance(data, list) or not data or not isinstance(data[0], list):
        raise RuntimeError("Respuesta inesperada de Google Translate")
    translated = "".join(
        str(seg[0]) for seg in data[0] if isinstance(seg, list) and seg and seg[0] is not None
    )
    detected = str(data[2]).strip() if len(data) > 2 and isinstance(data[2], str) else ""
    return translated, detected


async def _mymemory_translate_line(
    client: httpx.AsyncClient,
    text: str,
    target: str,
) -> str:
    resp = await client.get(
        "https://api.mymemory.translated.net/get",
        params={"q": text[:450], "langpair": f"autodetect|{target}"},
        timeout=10.0,
    )
    if resp.status_code >= 400:
        raise RuntimeError(f"MyMemory HTTP {resp.status_code}")
    data = resp.json()
    out = ((data.get("responseData") or {}).get("translatedText") or "").strip()
    if not out or out.upper().startswith("MYMEMORY WARNING"):
        raise RuntimeError("MyMemory sin traducción")
    return out


async def _translate_chunk_aligned(
    client: httpx.AsyncClient,
    chunk: list[str],
    target: str,
    detected_counts: dict[str, int],
) -> tuple[list[str], str]:
    joined = "\n".join(chunk)
    try:
        translated, detected = await _google_translate_text(client, joined, target)
        if detected:
            detected_counts[detected] = detected_counts.get(detected, 0) + len(chunk)
        parts = [p.strip() for p in translated.replace("\r\n", "\n").split("\n")]
        if len(parts) == len(chunk):
            return parts, "google"
        if len(chunk) == 1:
            return [" ".join(p for p in parts if p).strip()], "google"
        mid = len(chunk) // 2
        (left, prov_l), (right, prov_r) = await asyncio.gather(
            _translate_chunk_aligned(client, chunk[:mid], target, detected_counts),
            _translate_chunk_aligned(client, chunk[mid:], target, detected_counts),
        )
        return left + right, prov_l or prov_r
    except Exception:  # noqa: BLE001
        # Respaldo MyMemory por línea si Google Translate falla o limita
        fallback_out: list[str] = []
        for line in chunk:
            fallback_out.append(await _mymemory_translate_line(client, line, target))
        return fallback_out, "mymemory"


@app.post("/api/translate-lyrics")
async def api_translate_lyrics(request: Request) -> dict[str, Any]:
    import hashlib

    try:
        payload = await request.json()
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=400, detail="Solicitud de traducción no válida.") from exc
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="Formato de traducción no válido.")

    target = str(payload.get("target") or "es").strip()
    if target not in TRANSLATE_ALLOWED_LANGS:
        raise HTTPException(status_code=400, detail="Idioma de destino no soportado.")

    raw_lines = payload.get("lines")
    if not isinstance(raw_lines, list) or not raw_lines:
        raise HTTPException(status_code=400, detail="No hay líneas de letra para traducir.")
    if len(raw_lines) > 400:
        raw_lines = raw_lines[:400]

    lines = [str(line or "").replace("\r", " ").replace("\n", " ").strip()[:500] for line in raw_lines]
    cache_key = hashlib.sha1(f"{target}\n" .encode("utf-8") + "\n".join(lines).encode("utf-8")).hexdigest()
    now = time.time()
    cached = _translate_cache.get(cache_key)
    if cached and now - cached[0] < TRANSLATE_CACHE_TTL:
        return cached[1]

    # Seleccionar índices traducibles (saltar líneas vacías o solo símbolos musicales)
    work_indices: list[int] = [i for i, line in enumerate(lines) if line and _TRANSLATABLE_LINE_RE.search(line)]
    translations = [""] * len(lines)
    if not work_indices:
        return {
            "ok": True,
            "target": target,
            "detectedLang": "",
            "sameLanguage": False,
            "provider": "none",
            "translations": translations,
        }

    # Agrupar en bloques de ~1100 caracteres para mantener contexto natural por estrofa
    chunks: list[list[int]] = []
    current_chunk: list[int] = []
    current_len = 0
    for idx in work_indices:
        line_len = len(lines[idx]) + 1
        if current_chunk and (current_len + line_len > 1100 or len(current_chunk) >= 28):
            chunks.append(current_chunk)
            current_chunk = []
            current_len = 0
        current_chunk.append(idx)
        current_len += line_len
    if current_chunk:
        chunks.append(current_chunk)

    client = _get_http_client()
    detected_counts: dict[str, int] = {}
    provider = "google"
    sem = asyncio.Semaphore(4)

    async def _run_chunk(chunk_indices: list[int]) -> tuple[list[int], list[str], str]:
        async with sem:
            chunk_texts = [lines[i] for i in chunk_indices]
            chunk_out, prov = await _translate_chunk_aligned(client, chunk_texts, target, detected_counts)
            return chunk_indices, chunk_out, prov

    try:
        chunk_results = await asyncio.gather(*(_run_chunk(ci) for ci in chunks))
        for chunk_indices, chunk_out, prov in chunk_results:
            provider = prov
            for idx, tr in zip(chunk_indices, chunk_out):
                translations[idx] = tr
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail="No se pudo traducir la letra en este momento. Comprueba tu conexión a internet.",
        ) from exc

    detected_lang = max(detected_counts.items(), key=lambda kv: kv[1])[0] if detected_counts else ""
    same_language = bool(detected_lang and _lang_base(detected_lang) == _lang_base(target))
    result = {
        "ok": True,
        "target": target,
        "detectedLang": detected_lang,
        "sameLanguage": same_language,
        "provider": provider,
        "translations": translations,
    }
    if len(_translate_cache) >= TRANSLATE_CACHE_MAX:
        oldest = sorted(_translate_cache.items(), key=lambda item: item[1][0])[: len(_translate_cache) - TRANSLATE_CACHE_MAX + 1]
        for k, _ in oldest:
            _translate_cache.pop(k, None)
    _translate_cache[cache_key] = (now, result)
    return result


TRANSFER_TOPIC_RE = re.compile(r"^sonora-bk-[a-f0-9]{18}$")
TRANSFER_MAX_BYTES = 4 * 1024 * 1024
TRANSFER_RELAY_BASE = "https://ntfy.sh"


@app.post("/api/transfer/relay/{topic}")
async def api_transfer_relay_upload(topic: str, request: Request) -> dict[str, Any]:
    clean = (topic or "").strip()
    if not TRANSFER_TOPIC_RE.match(clean):
        raise HTTPException(status_code=400, detail="Identificador de transferencia no válido.")
    raw = await request.body()
    if not raw or len(raw) > TRANSFER_MAX_BYTES:
        raise HTTPException(status_code=400, detail="El respaldo cifrado está vacío o supera el límite de 4 MB.")
    client = _get_http_client()
    try:
        resp = await client.put(
            f"{TRANSFER_RELAY_BASE}/{clean}",
            content=raw,
            headers={
                "Filename": "sonora-backup.enc",
                "Content-Type": "text/plain; charset=utf-8",
            },
            timeout=15.0,
        )
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(
            status_code=502,
            detail="No se pudo subir el respaldo cifrado. Comprueba tu conexión a internet.",
        ) from exc
    if resp.status_code >= 400:
        raise HTTPException(
            status_code=502,
            detail=f"El servidor de transferencia respondió {resp.status_code}.",
        )
    return {"ok": True}


@app.get("/api/transfer/relay/{topic}")
async def api_transfer_relay_download(topic: str) -> Response:
    clean = (topic or "").strip()
    if not TRANSFER_TOPIC_RE.match(clean):
        raise HTTPException(status_code=400, detail="Identificador de transferencia no válido.")
    client = _get_http_client()
    attachment_url = ""
    inline_message = ""
    for attempt in range(2):
        try:
            poll_resp = await client.get(
                f"{TRANSFER_RELAY_BASE}/{clean}/json?poll=1&since=1h",
                timeout=15.0,
            )
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=502,
                detail="No se pudo conectar para descargar el respaldo. Comprueba tu conexión a internet.",
            ) from exc
        if poll_resp.status_code >= 400:
            raise HTTPException(status_code=404, detail="No se encontró ningún respaldo con ese código.")
        lines = [line.strip() for line in poll_resp.text.splitlines() if line.strip()]
        for line in reversed(lines):
            try:
                msg = json.loads(line)
            except Exception:  # noqa: BLE001
                continue
            att = msg.get("attachment") if isinstance(msg, dict) else None
            if isinstance(att, dict) and isinstance(att.get("url"), str) and att["url"].startswith(f"{TRANSFER_RELAY_BASE}/file/"):
                attachment_url = att["url"]
                break
            body_msg = msg.get("message") if isinstance(msg, dict) else None
            if isinstance(body_msg, str) and body_msg.startswith('{"v":2'):
                inline_message = body_msg
                break
        if attachment_url or inline_message:
            break
        if attempt == 0:
            await asyncio.sleep(0.8)

    if not attachment_url and not inline_message:
        raise HTTPException(
            status_code=404,
            detail="Código no encontrado o expirado. Verifica las 6 letras o genera un código nuevo.",
        )

    envelope_text = inline_message
    if attachment_url:
        try:
            dl_resp = await client.get(attachment_url, timeout=15.0)
        except Exception as exc:  # noqa: BLE001
            raise HTTPException(
                status_code=502,
                detail="Se interrumpió la descarga del respaldo. Intenta de nuevo.",
            ) from exc
        if dl_resp.status_code >= 400:
            raise HTTPException(
                status_code=404,
                detail="El respaldo expiró o ya no está disponible. Genera un código nuevo.",
            )
        envelope_text = dl_resp.text

    return Response(content=envelope_text, media_type="text/plain; charset=utf-8")


@app.api_route("/api/stream", methods=["GET", "HEAD"])
async def api_stream(
    request: Request,
    source: str = Query(""),
    id: str = Query(""),
    prefer: str = Query("opus"),
) -> Response:
    return await _handle_stream(source, id, request, prefer=prefer)


# --------------------------------------------------------------------------- #
# Zona Video — API exclusiva /api/video/* (sin tocar audio ni caché en disco)
# --------------------------------------------------------------------------- #

VIDEO_CATEGORIES: dict[str, tuple[str, str]] = {
    "all": ("Todo", "tendencias youtube español podcast tecnologia documental"),
    "podcasts": ("Podcasts", "podcast completo español entrevista"),
    "tech": ("Tecnología", "tecnologia inteligencia artificial review español"),
    "gaming": ("Gaming", "videojuegos gameplay analisis español"),
    "sports": ("Deportes", "deportes futbol resumen mejores jugadas"),
    "science": ("Ciencia", "ciencia espacio universo explicacion español"),
    "docs": ("Documentales", "documental completo español historia naturaleza"),
    "comedy": ("Comedia", "stand up comedia humor español"),
    "education": ("Educación", "documental educativo aprende curso explicacion español"),
}

VIDEO_DISCOVER_TTL = 1800.0
VIDEO_SEARCH_TTL = 600.0
VIDEO_RELATED_TTL = 1800.0
VIDEO_RESOLVE_TTL = 2 * 3600.0
VIDEO_RESOLVE_CACHE_MAX = 100


@dataclass
class VideoQualityStream:
    quality: str  # ej. "2160p", "1440p", "1080p", "720p", "480p", "360p"
    height: int
    url: str
    mime: str
    ext: str
    video_only: bool = False
    headers: dict[str, str] = field(default_factory=dict)


@dataclass
class ResolvedVideo:
    id: str
    title: str
    channel: str
    channel_id: str
    duration: int
    views: int
    description: str
    thumbnail: str
    uploaded: str
    created: float
    expires: float
    streams: list[VideoQualityStream] = field(default_factory=list)


_video_discover_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_video_search_cache: dict[tuple[str, str], tuple[float, list[dict[str, Any]]]] = {}
_video_related_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_video_comments_cache: dict[str, tuple[float, list[dict[str, Any]]]] = {}
_video_channel_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_video_channel_page_cache: dict[str, tuple[float, dict[str, Any]]] = {}
_video_channel_id_map: dict[str, str] = {}
_video_resolve_cache: dict[str, ResolvedVideo] = {}
_video_resolve_inflight: dict[str, asyncio.Task[ResolvedVideo]] = {}


def _is_fresh_video(entry: Optional[ResolvedVideo], now: Optional[float] = None) -> bool:
    if entry is None or not entry.streams:
        return False
    ts = time.time() if now is None else now
    return entry.expires > ts


def _prune_video_resolve_cache(now: Optional[float] = None) -> None:
    ts = time.time() if now is None else now
    expired = [k for k, v in _video_resolve_cache.items() if not _is_fresh_video(v, ts)]
    for k in expired:
        _video_resolve_cache.pop(k, None)
    while len(_video_resolve_cache) > VIDEO_RESOLVE_CACHE_MAX:
        oldest = next(iter(_video_resolve_cache), None)
        if oldest is None:
            break
        _video_resolve_cache.pop(oldest, None)


def _normalize_video_entry(entry: dict[str, Any]) -> Optional[dict[str, Any]]:
    raw_id = str(entry.get("id") or "").strip()
    if not raw_id or not YT_ID_RE.match(raw_id):
        return None
    if entry.get("is_live") or str(entry.get("live_status") or "") in ("is_live", "is_upcoming"):
        return None
    title = re.sub(r"\s+", " ", str(entry.get("title") or "")).strip()
    if not title or title.lower() in ("[deleted video]", "[private video]"):
        return None
    channel = (
        str(entry.get("channel") or entry.get("uploader") or "YouTube").strip() or "YouTube"
    )
    channel_id = str(entry.get("channel_id") or entry.get("uploader_id") or "").strip()
    try:
        duration = int(float(entry.get("duration") or 0))
    except (TypeError, ValueError):
        duration = 0
    if duration <= 0:
        return None
    try:
        views = int(entry.get("view_count") or 0)
    except (TypeError, ValueError):
        views = 0
    thumb = f"https://i.ytimg.com/vi/{raw_id}/hqdefault.jpg"
    for t in reversed(entry.get("thumbnails") or []):
        if isinstance(t, dict) and t.get("url"):
            cand = str(t["url"]).strip()
            if cand.startswith("http"):
                thumb = cand
                break
    uploaded = str(entry.get("upload_date") or "").strip()
    if len(uploaded) == 8 and uploaded.isdigit():
        uploaded = f"{uploaded[:4]}-{uploaded[4:6]}-{uploaded[6:8]}"
    published_at = ""
    raw_ts = entry.get("timestamp") or entry.get("release_timestamp")
    if raw_ts:
        try:
            ts_val = int(float(raw_ts))
            if ts_val > 0:
                published_at = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime(ts_val))
                if not uploaded:
                    uploaded = published_at[:10]
        except (TypeError, ValueError):
            pass
    return {
        "id": raw_id,
        "source": "youtube",
        "title": title[:200],
        "channel": channel[:120],
        "channelId": channel_id[:80],
        "duration": duration,
        "views": max(0, views),
        "thumbnail": thumb,
        "uploaded": uploaded,
        "publishedAt": published_at,
        "pageUrl": f"https://www.youtube.com/watch?v={raw_id}",
    }


def _filter_video_duration(items: list[dict[str, Any]], duration_filter: str) -> list[dict[str, Any]]:
    f = (duration_filter or "all").strip().lower()
    if f == "short":
        return [it for it in items if 0 < int(it.get("duration") or 0) < 240]
    if f == "medium":
        return [it for it in items if 240 <= int(it.get("duration") or 0) <= 1200]
    if f == "long":
        return [it for it in items if int(it.get("duration") or 0) > 1200]
    return items


def _youtubei_video_search_sync(query: str, count: int = 36) -> list[dict[str, Any]]:
    """Consulta directa rápida a youtubei/v1/search en español: devuelve fechas (publishedTimeText),
    vistas, duración y channelId UC... en <0.5 s sin abrir cada video."""
    payload = {
        "context": {
            "client": {
                "clientName": "WEB",
                "clientVersion": "2.20250214.01.00",
                "hl": "es",
                "gl": "ES",
            }
        },
        "query": query,
    }
    headers = {
        "User-Agent": DEFAULT_UA,
        "Accept-Language": "es-419,es;q=0.9",
        "Content-Type": "application/json",
        "Origin": "https://www.youtube.com",
        "Referer": "https://www.youtube.com/",
    }
    with httpx.Client(timeout=8.0, follow_redirects=True) as client:
        resp = client.post(
            "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
            json=payload,
            headers=headers,
        )
    if resp.status_code != 200:
        return []
    data = resp.json()

    out: list[dict[str, Any]] = []
    seen: set[str] = set()

    def _runs_text(obj: Any) -> str:
        if not isinstance(obj, dict):
            return ""
        if obj.get("simpleText"):
            return str(obj["simpleText"]).strip()
        runs = obj.get("runs")
        if isinstance(runs, list):
            return "".join(str(r.get("text") or "") for r in runs if isinstance(r, dict)).strip()
        return ""

    def _walk(node: Any) -> None:
        if len(out) >= count:
            return
        if isinstance(node, list):
            for el in node:
                _walk(el)
            return
        if not isinstance(node, dict):
            return
        vr = node.get("videoRenderer")
        if isinstance(vr, dict):
            vid = str(vr.get("videoId") or "").strip()
            if vid and YT_ID_RE.match(vid) and vid not in seen:
                len_txt = _runs_text(vr.get("lengthText"))
                dur = _parse_ytm_duration(len_txt)
                # Descarta directos (sin duración)
                if dur > 0:
                    title = re.sub(r"\s+", " ", _runs_text(vr.get("title"))).strip()
                    if title:
                        ch_runs = (vr.get("ownerText") or vr.get("longBylineText") or {}).get("runs") or []
                        channel = _runs_text(vr.get("ownerText") or vr.get("longBylineText")) or "YouTube"
                        channel_id = ""
                        for r in ch_runs:
                            if isinstance(r, dict):
                                bid = r.get("navigationEndpoint", {}).get("browseEndpoint", {}).get("browseId")
                                if bid:
                                    channel_id = str(bid).strip()
                                    break
                        views_txt = _runs_text(vr.get("viewCountText"))
                        views = _parse_ytm_plays(views_txt)
                        if views == 0:
                            digits = re.sub(r"[^0-9]", "", views_txt)
                            if digits:
                                with contextlib.suppress(ValueError):
                                    views = int(digits)
                        pub_txt = _runs_text(vr.get("publishedTimeText"))
                        thumbs = (vr.get("thumbnail") or {}).get("thumbnails") or []
                        thumb = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
                        for t in reversed(thumbs):
                            if isinstance(t, dict) and str(t.get("url") or "").startswith("http"):
                                thumb = str(t["url"]).strip()
                                break
                        seen.add(vid)
                        out.append({
                            "id": vid,
                            "source": "youtube",
                            "title": title[:200],
                            "channel": channel[:120],
                            "channelId": channel_id[:80],
                            "duration": dur,
                            "views": max(0, views),
                            "thumbnail": thumb,
                            "uploaded": pub_txt[:60],
                            "publishedAt": "",
                            "pageUrl": f"https://www.youtube.com/watch?v={vid}",
                        })
            return
        for val in node.values():
            if isinstance(val, (dict, list)):
                _walk(val)

    _walk(data)
    return out


def _fetch_video_list_sync(query: str, count: int = 36) -> list[dict[str, Any]]:
    fetch_count = max(12, min(count, 48))
    # 1) Intento ultrarrápido vía youtubei/v1/search en español (incluye "hace X días" y channelId real)
    try:
        fast_items = _youtubei_video_search_sync(query, fetch_count)
        if len(fast_items) >= 4:
            return fast_items
    except Exception as exc:  # noqa: BLE001
        log.debug("youtubei search fallback a yt-dlp: %s", exc)

    # 2) Respaldo seguro con yt-dlp
    opts = _ydl_opts(
        skip_download=True,
        extract_flat=True,
        playlistend=fetch_count,
        extractor_args={"youtube": {"lang": ["es"]}},
        http_headers={"Accept-Language": "es-419,es;q=0.9"},
    )
    with yt_dlp.YoutubeDL(opts) as ydl:
        data = ydl.extract_info(f"ytsearch{fetch_count}:{query}", download=False)
    entries = data.get("entries") if isinstance(data, dict) else None
    out: list[dict[str, Any]] = []
    seen: set[str] = set()
    for entry in entries or []:
        if not isinstance(entry, dict):
            continue
        item = _normalize_video_entry(entry)
        if not item or item["id"] in seen:
            continue
        seen.add(item["id"])
        out.append(item)
    return out


def _resolve_video_sync(ident: str) -> ResolvedVideo:
    opts = _ydl_opts(
        skip_download=True,
        noplaylist=True,
        extractor_args={"youtube": {"lang": ["es"]}},
        http_headers={"Accept-Language": "es-419,es;q=0.9"},
    )
    with yt_dlp.YoutubeDL(opts) as ydl:
        info = ydl.extract_info(_watch_url("youtube", ident), download=False)
    if not isinstance(info, dict):
        raise ResolveError("yt-dlp no devolvió información del video.")
    if info.get("is_live") or str(info.get("live_status") or "") in ("is_live", "is_upcoming"):
        raise ResolveError("Es una emisión en directo; Sonora reproduce videos grabados.")

    now = time.time()
    # Aprovecha la misma consulta de yt-dlp para poblar la caché de audio (/api/stream)
    # y evitar una segunda extracción de 3–4 s al reproducir en 1080p/2K/4K.
    for pref_fmt in ("opus", "aac"):
        audio_cand = _pick_progressive_format(info, now, prefer=pref_fmt)
        if audio_cand is not None:
            _touch_resolve_cache(("youtube", ident, pref_fmt), audio_cand)
    best_by_bucket: dict[int, tuple[float, VideoQualityStream]] = {}
    min_exp = now + VIDEO_RESOLVE_TTL

    for fmt in info.get("formats") or []:
        if not isinstance(fmt, dict):
            continue
        url = str(fmt.get("url") or "")
        if not url or not str(fmt.get("protocol") or "").startswith("http"):
            continue
        vcodec = str(fmt.get("vcodec") or "none").lower()
        acodec = str(fmt.get("acodec") or "none").lower()
        if vcodec == "none":
            continue
        is_video_only = acodec == "none"
        try:
            height = int(fmt.get("height") or 0)
        except (TypeError, ValueError):
            height = 0
        if height < 240:
            continue
        ext = str(fmt.get("ext") or "mp4").lower()
        # Evitar AV1 si no es necesario; preferir H.264 (avc1) o VP9 por compatibilidad universal en Web/Windows/Android
        is_av1 = "av01" in vcodec
        mime = "video/mp4" if ext == "mp4" else ("video/webm" if ext == "webm" else f"video/{ext}")
        raw_headers = fmt.get("http_headers") or info.get("http_headers") or {}
        clean_headers = {str(k): str(v) for k, v in raw_headers.items() if isinstance(v, (str, int, float))}
        try:
            tbr = float(fmt.get("tbr") or fmt.get("vbr") or 0)
        except (TypeError, ValueError):
            tbr = 0.0
        try:
            fps = float(fmt.get("fps") or 30)
        except (TypeError, ValueError):
            fps = 30.0

        if height >= 3800:
            bucket = 4320
        elif height >= 2000:
            bucket = 2160
        elif height >= 1350:
            bucket = 1440
        elif height >= 1000:
            bucket = 1080
        elif height >= 680:
            bucket = 720
        elif height >= 440:
            bucket = 480
        elif height >= 320:
            bucket = 360
        else:
            continue

        # En 360p y 720p preferir muxed (con audio integrado) si existe; en 480p/1080p/1440p/2160p usar video_only
        score = tbr * 0.1 + (fps * 0.5)
        if not is_video_only:
            score += 500.0
        if "avc1" in vcodec or ext == "mp4":
            score += 180.0
        elif "vp9" in vcodec or ext == "webm":
            score += 110.0
        if is_av1:
            score -= 220.0

        cand = VideoQualityStream(
            quality=f"{bucket}p",
            height=height,
            url=url,
            mime=mime,
            ext=ext,
            video_only=is_video_only,
            headers=clean_headers,
        )
        prev = best_by_bucket.get(bucket)
        if prev is None or score > prev[0]:
            best_by_bucket[bucket] = (score, cand)
            url_exp = _url_expiry(url)
            if url_exp > 0:
                min_exp = min(min_exp, max(now + 60.0, url_exp - 300.0))

    streams = [pair[1] for _, pair in sorted(best_by_bucket.items(), key=lambda kv: kv[0], reverse=True)]
    if not streams:
        raise ResolveError("No se encontró un formato de video reproducible para este video.")

    title = re.sub(r"\s+", " ", str(info.get("title") or "Video")).strip() or "Video"
    channel = str(info.get("channel") or info.get("uploader") or "YouTube").strip() or "YouTube"
    channel_id = str(info.get("channel_id") or info.get("uploader_id") or "").strip()
    try:
        duration = int(float(info.get("duration") or 0))
    except (TypeError, ValueError):
        duration = 0
    try:
        views = int(info.get("view_count") or 0)
    except (TypeError, ValueError):
        views = 0
    description = str(info.get("description") or "").strip()[:3000]
    thumbnail = str(info.get("thumbnail") or f"https://i.ytimg.com/vi/{ident}/hqdefault.jpg").strip()
    uploaded = str(info.get("upload_date") or "").strip()
    if len(uploaded) == 8 and uploaded.isdigit():
        uploaded = f"{uploaded[:4]}-{uploaded[4:6]}-{uploaded[6:8]}"

    return ResolvedVideo(
        id=ident,
        title=title[:200],
        channel=channel[:120],
        channel_id=channel_id[:80],
        duration=max(0, duration),
        views=max(0, views),
        description=description,
        thumbnail=thumbnail,
        uploaded=uploaded,
        created=now,
        expires=min_exp,
        streams=streams,
    )


async def _get_resolved_video(ident: str, *, force_refresh: bool = False) -> ResolvedVideo:
    now = time.time()
    if not force_refresh:
        cached = _video_resolve_cache.get(ident)
        if _is_fresh_video(cached, now):
            return cached  # type: ignore[return-value]
        if cached is not None:
            _video_resolve_cache.pop(ident, None)
    else:
        _video_resolve_cache.pop(ident, None)

    existing = None if force_refresh else _video_resolve_inflight.get(ident)
    if existing is not None and not existing.done():
        return await asyncio.shield(existing)

    async def _run() -> ResolvedVideo:
        fresh = await asyncio.to_thread(_resolve_video_sync, ident)
        _video_resolve_cache[ident] = fresh
        _prune_video_resolve_cache()
        return fresh

    task = asyncio.create_task(_run())
    _video_resolve_inflight[ident] = task

    def _cleanup(done_task: asyncio.Task[ResolvedVideo]) -> None:
        if _video_resolve_inflight.get(ident) is done_task:
            _video_resolve_inflight.pop(ident, None)
        with contextlib.suppress(BaseException):
            done_task.exception()

    task.add_done_callback(_cleanup)
    return await asyncio.shield(task)


def _pick_video_stream(resolved: ResolvedVideo, quality: str) -> VideoQualityStream:
    q = (quality or "recommended").strip().lower()
    if q in ("recommended", "auto"):
        # Recomendada: 1080p si existe (equilibrio ideal Full HD), sino 720p, sino la mejor disponible
        for target in ("1080p", "720p", "480p", "360p"):
            for s in resolved.streams:
                if s.quality == target:
                    return s
        return resolved.streams[0]
    if q == "muxed":
        for s in resolved.streams:
            if not s.video_only:
                return s
        return resolved.streams[-1]
    clean_q = q if q.endswith("p") else f"{q}p"
    for s in resolved.streams:
        if s.quality == clean_q:
            return s
    # Respaldo más cercano por altura
    try:
        want_h = int(re.sub(r"[^0-9]", "", clean_q) or "720")
    except ValueError:
        want_h = 720
    return min(resolved.streams, key=lambda s: abs(s.height - want_h))


VIDEO_FIRST_CHUNK = 512 * 1024  # 512 KB en el primer tramo para primer cuadro ultrarrápido
VIDEO_RANGE_CHUNK = 4 * 1024 * 1024  # 4 MB en tramos siguientes: máxima velocidad sin throttle


async def _proxy_video_chunked(
    ident: str,
    quality: str,
    stream: VideoQualityStream,
    request: Request,
    *,
    start: int = 0,
    end_limit: Optional[int] = None,
    as_partial: bool = False,
    retried: bool = False,
) -> Response:
    base_headers: dict[str, str] = {k: v for k, v in (stream.headers or {}).items() if isinstance(v, str) and v}
    base_headers.setdefault("User-Agent", DEFAULT_UA)
    base_headers["Accept-Encoding"] = "identity"

    client = _get_http_client()
    first_chunk_size = VIDEO_FIRST_CHUNK if start == 0 else VIDEO_RANGE_CHUNK
    first_end = start + first_chunk_size - 1
    if end_limit is not None:
        first_end = min(first_end, end_limit)
    first_headers = {**base_headers, "Range": f"bytes={start}-{first_end}"}

    try:
        req = client.build_request("GET", stream.url, headers=first_headers)
        first_resp = await client.send(req, stream=True)
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=502,
            detail=f"No se pudo conectar con la fuente de video ({exc.__class__.__name__}).",
        ) from exc

    if first_resp.status_code in (401, 403, 404, 410) and not retried:
        await first_resp.aclose()
        with contextlib.suppress(Exception):
            _video_resolve_cache.pop(ident, None)
            fresh = await _get_resolved_video(ident, force_refresh=True)
            picked = _pick_video_stream(fresh, quality)
            return await _proxy_video_chunked(
                ident, quality, picked, request, start=start, end_limit=end_limit, as_partial=as_partial, retried=True
            )
        raise HTTPException(status_code=502, detail=f"La fuente de video respondió {first_resp.status_code}.")

    if first_resp.status_code >= 400:
        await first_resp.aclose()
        raise HTTPException(status_code=502, detail=f"La fuente de video respondió {first_resp.status_code}.")

    media_type = first_resp.headers.get("content-type") or stream.mime
    cr = first_resp.headers.get("content-range") or ""
    cr_match = re.match(r"^bytes\s+(\d+)-(\d+)/(\d+)$", cr)

    if first_resp.status_code != 206 or not cr_match:
        out_headers = {**_range_headers(), "X-Sonora-Video-Quality": stream.quality}
        for name in ("content-range", "content-length"):
            val = first_resp.headers.get(name)
            if val:
                out_headers[name] = val

        async def single_body():
            try:
                async for chunk in first_resp.aiter_raw():
                    yield chunk
            finally:
                with contextlib.suppress(Exception):
                    await first_resp.aclose()

        return StreamingResponse(single_body(), status_code=first_resp.status_code, media_type=media_type, headers=out_headers)

    got_end = int(cr_match.group(2))
    total_size = int(cr_match.group(3))
    target_end = min(end_limit, total_size - 1) if end_limit is not None else (total_size - 1)
    remaining_len = max(0, target_end - start + 1)
    out_headers = {
        **_range_headers(),
        "X-Sonora-Video-Quality": stream.quality,
        "Content-Length": str(remaining_len),
    }
    status_code = 200
    if as_partial:
        status_code = 206
        out_headers["Content-Range"] = f"bytes {start}-{target_end}/{total_size}"

    if request.method == "HEAD":
        await first_resp.aclose()
        return Response(status_code=status_code, media_type=media_type, headers=out_headers)

    async def chunked_body():
        pos = got_end + 1

        async def _open_chunk(c_start: int, c_end: int):
            hdrs = {**base_headers, "Range": f"bytes={c_start}-{c_end}"}
            r = client.build_request("GET", stream.url, headers=hdrs)
            return await client.send(r, stream=True)

        next_task = None
        if pos <= target_end:
            c_end = min(pos + VIDEO_RANGE_CHUNK - 1, target_end)
            next_task = asyncio.create_task(_open_chunk(pos, c_end))
            pos = c_end + 1

        try:
            async for data in first_resp.aiter_raw():
                yield data
        finally:
            with contextlib.suppress(Exception):
                await first_resp.aclose()

        while next_task is not None:
            cur_task = next_task
            next_task = None
            if pos <= target_end:
                c_end = min(pos + VIDEO_RANGE_CHUNK - 1, target_end)
                next_task = asyncio.create_task(_open_chunk(pos, c_end))
                pos = c_end + 1
            next_resp = None
            try:
                next_resp = await cur_task
                if next_resp.status_code >= 400:
                    break
                async for data in next_resp.aiter_raw():
                    yield data
            except httpx.HTTPError:
                break
            finally:
                if next_resp is not None:
                    with contextlib.suppress(Exception):
                        await next_resp.aclose()
        if next_task is not None:
            next_task.cancel()
            with contextlib.suppress(BaseException):
                orphan = await next_task
                await orphan.aclose()

    return StreamingResponse(chunked_body(), status_code=status_code, media_type=media_type, headers=out_headers)


@app.get("/api/video/discover")
async def api_video_discover(
    category: str = Query("all"),
    limit: int = Query(12, ge=4, le=30),
    page: int = Query(1, ge=1, le=5),
) -> dict[str, Any]:
    cat = category.strip().lower()
    if cat not in VIDEO_CATEGORIES:
        cat = "all"
    now = time.time()
    cached = _video_discover_cache.get(cat)
    is_cached = False
    if cached and (now - cached[0]) < VIDEO_DISCOVER_TTL and cached[1]:
        pool = cached[1]
        is_cached = True
    else:
        _label, query = VIDEO_CATEGORIES[cat]
        try:
            pool = await asyncio.to_thread(_fetch_video_list_sync, query, 36)
        except Exception as exc:  # noqa: BLE001
            _note_yt_error(str(exc))
            if cached and cached[1]:
                pool = cached[1]
                is_cached = True
            else:
                raise HTTPException(status_code=502, detail=f"No se pudieron cargar videos: {_clean_error(exc)}") from exc
        if pool:
            _video_discover_cache[cat] = (now, pool)
            _clear_yt_backoff()

    start = (page - 1) * limit
    slice_items = pool[start : start + limit]
    return {
        "ok": True,
        "category": cat,
        "categories": [{"id": k, "label": v[0]} for k, v in VIDEO_CATEGORIES.items()],
        "items": slice_items,
        "page": page,
        "hasMore": (start + limit) < len(pool),
        "total": len(pool),
        "cached": is_cached,
    }


@app.get("/api/video/search")
async def api_video_search(
    q: str = Query(""),
    duration: str = Query("all"),
    limit: int = Query(15, ge=4, le=30),
    page: int = Query(1, ge=1, le=5),
) -> dict[str, Any]:
    clean_q = re.sub(r"\s+", " ", q or "").strip()[:140]
    if not clean_q:
        return {"ok": True, "query": "", "duration": duration, "items": [], "page": page, "hasMore": False, "cached": False}
    dur = (duration or "all").strip().lower()
    if dur not in ("all", "short", "medium", "long"):
        dur = "all"
    cache_key = (clean_q.lower(), dur)
    now = time.time()
    cached = _video_search_cache.get(cache_key)
    is_cached = False
    if cached and (now - cached[0]) < VIDEO_SEARCH_TTL:
        pool = cached[1]
        is_cached = True
    else:
        try:
            raw_pool = await asyncio.to_thread(_fetch_video_list_sync, clean_q, 40)
            pool = _filter_video_duration(raw_pool, dur)
        except Exception as exc:  # noqa: BLE001
            _note_yt_error(str(exc))
            raise HTTPException(status_code=502, detail=f"Error al buscar videos: {_clean_error(exc)}") from exc
        _video_search_cache[cache_key] = (now, pool)
        if len(_video_search_cache) > 120:
            oldest = next(iter(_video_search_cache), None)
            if oldest is not None:
                _video_search_cache.pop(oldest, None)
        _clear_yt_backoff()

    start = (page - 1) * limit
    slice_items = pool[start : start + limit]
    return {
        "ok": True,
        "query": clean_q,
        "duration": dur,
        "items": slice_items,
        "page": page,
        "hasMore": (start + limit) < len(pool),
        "total": len(pool),
        "cached": is_cached,
    }


@app.get("/api/video/related")
async def api_video_related(
    id: str = Query(""),
    title: str = Query(""),
    channel: str = Query(""),
    limit: int = Query(12, ge=4, le=25),
) -> dict[str, Any]:
    ident = id.strip()
    if not YT_ID_RE.match(ident):
        raise HTTPException(status_code=400, detail="ID de video no válido.")
    now = time.time()
    cached = _video_related_cache.get(ident)
    if cached and (now - cached[0]) < VIDEO_RELATED_TTL:
        return {"ok": True, "id": ident, "items": cached[1][:limit], "cached": True}

    seed_title = re.sub(r"\s+", " ", title or "").strip()
    seed_channel = re.sub(r"\s+", " ", channel or "").strip()
    if not seed_title:
        resolved = _video_resolve_cache.get(ident)
        if resolved:
            seed_title = resolved.title
            seed_channel = resolved.channel
    query = f"{seed_channel} {seed_title}".strip() or ident
    try:
        pool = await asyncio.to_thread(_fetch_video_list_sync, query[:110], limit + 6)
        items = [it for it in pool if it["id"] != ident][:limit]
    except Exception as exc:  # noqa: BLE001
        log.warning("video/related falló para %s: %s", ident, exc)
        items = []

    if items:
        _video_related_cache[ident] = (now, items)
        if len(_video_related_cache) > 120:
            oldest = next(iter(_video_related_cache), None)
            if oldest is not None:
                _video_related_cache.pop(oldest, None)
    return {"ok": True, "id": ident, "items": items, "cached": False}


def _parse_yt_channel_feed_xml(xml_text: str, channel_id: str) -> list[dict[str, Any]]:
    ns = {
        "atom": "http://www.w3.org/2005/Atom",
        "yt": "http://www.youtube.com/xml/schemas/2015",
        "media": "http://search.yahoo.com/mrss/",
    }
    try:
        root = ET.fromstring(xml_text)
    except ET.ParseError:
        return []
    ch_name = (root.findtext("atom:title", default="", namespaces=ns) or "YouTube").strip()
    out: list[dict[str, Any]] = []
    for entry in root.findall("atom:entry", ns):
        vid = (entry.findtext("yt:videoId", default="", namespaces=ns) or "").strip()
        if not vid or not YT_ID_RE.match(vid):
            continue
        title = re.sub(r"\s+", " ", (entry.findtext("atom:title", default="", namespaces=ns) or "")).strip()
        if not title:
            continue
        published = (entry.findtext("atom:published", default="", namespaces=ns) or "").strip()
        uploaded = published[:10] if len(published) >= 10 else ""
        views = 0
        stat = entry.find(".//media:statistics", ns)
        if stat is not None:
            try:
                views = int(stat.attrib.get("views") or 0)
            except (TypeError, ValueError):
                views = 0
        thumb = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
        th_el = entry.find(".//media:thumbnail", ns)
        if th_el is not None and th_el.attrib.get("url"):
            thumb = th_el.attrib["url"].strip()
        out.append({
            "id": vid,
            "source": "youtube",
            "title": title[:200],
            "channel": ch_name[:120],
            "channelId": channel_id[:80],
            "duration": 0,
            "views": max(0, views),
            "thumbnail": thumb,
            "uploaded": uploaded,
            "publishedAt": published,
            "pageUrl": f"https://www.youtube.com/watch?v={vid}",
        })
        if len(out) >= 15:
            break
    return out


def _resolve_channel_id_sync(channel_name: str) -> str:
    key = channel_name.strip().lower()
    if not key:
        return ""
    cached = _video_channel_id_map.get(key)
    if cached:
        return cached
    try:
        items = _fetch_video_list_sync(channel_name, 8)
        for it in items:
            cid = str(it.get("channelId") or "").strip()
            if cid.startswith("UC") and len(cid) >= 12:
                if it.get("channel", "").strip().lower() == key:
                    _video_channel_id_map[key] = cid
                    return cid
        for it in items:
            cid = str(it.get("channelId") or "").strip()
            if cid.startswith("UC") and len(cid) >= 12:
                _video_channel_id_map[key] = cid
                return cid
    except Exception:
        return ""
    return ""


@app.get("/api/video/channel")
async def api_video_channel(
    channelId: str = Query(""),
    channel: str = Query(""),
    sort: str = Query("recent"),
    limit: int = Query(18, ge=6, le=30),
    page: int = Query(1, ge=1, le=4),
) -> dict[str, Any]:
    cid = channelId.strip()
    cname = re.sub(r"\s+", " ", channel or "").strip()[:120]
    if not cid.startswith("UC") and cname:
        cid = await asyncio.to_thread(_resolve_channel_id_sync, cname)
    if not cid.startswith("UC") or len(cid) < 12:
        if cname:
            items = await asyncio.to_thread(_fetch_video_list_sync, cname, limit)
            return {
                "ok": True,
                "channelId": "",
                "channel": cname,
                "avatar": "",
                "banner": "",
                "subscribers": 0,
                "description": "",
                "items": items[:limit],
                "page": 1,
                "hasMore": False,
                "cached": False,
            }
        raise HTTPException(status_code=400, detail="Canal no válido.")

    now = time.time()
    cached = _video_channel_page_cache.get(cid)
    is_cached = False
    if cached and (now - cached[0]) < 1200.0:
        profile = cached[1]
        is_cached = True
    else:
        def _fetch_channel_profile() -> dict[str, Any]:
            opts = _ydl_opts(
                skip_download=True,
                extract_flat=True,
                playlistend=36,
                extractor_args={"youtube": {"lang": ["es"]}},
                http_headers={"Accept-Language": "es-419,es;q=0.9"},
            )
            url = f"https://www.youtube.com/channel/{cid}/videos"
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(url, download=False)
            if not isinstance(info, dict):
                return {"channel": cname or "YouTube", "avatar": "", "banner": "", "subscribers": 0, "description": "", "items": []}
            ch_title = str(info.get("channel") or info.get("uploader") or info.get("title") or cname or "YouTube").strip()
            ch_title = re.sub(r"\s*-\s*Videos\s*$", "", ch_title, flags=re.IGNORECASE).strip() or cname or "YouTube"
            thumbs = info.get("thumbnails") or []
            avatar = ""
            banner = ""
            for t in thumbs:
                if not isinstance(t, dict) or not t.get("url"):
                    continue
                tid = str(t.get("id") or "").lower()
                u = str(t["url"]).strip()
                w = int(t.get("width") or 0)
                h = int(t.get("height") or 0)
                if "avatar" in tid or (w > 0 and h > 0 and abs(w - h) <= 40):
                    avatar = re.sub(r"=s0$", "=s176-c-k-c0x00ffffff-no-rj", u)
                elif "banner" in tid or (w > h * 2 and w >= 800):
                    banner = re.sub(r"=s0$", "=w1280-fcrop64=1,00005a57ffffa5a8-k-c0xffffffff-no-nd-rj", u)
            subs = int(info.get("channel_follower_count") or 0)
            desc = str(info.get("description") or "").strip()[:2000]
            items: list[dict[str, Any]] = []
            seen: set[str] = set()
            for entry in info.get("entries") or []:
                if not isinstance(entry, dict):
                    continue
                if not entry.get("channel"):
                    entry = {**entry, "channel": ch_title, "channel_id": cid}
                norm = _normalize_video_entry(entry)
                if norm and norm["id"] not in seen:
                    seen.add(norm["id"])
                    items.append(norm)
            return {
                "channel": ch_title[:120],
                "avatar": avatar,
                "banner": banner,
                "subscribers": max(0, subs),
                "description": desc,
                "items": items,
            }

        try:
            profile = await asyncio.to_thread(_fetch_channel_profile)
            # Enriquecer con las fechas exactas (publishedAt) del feed XML oficial (<0.3s)
            with contextlib.suppress(Exception):
                client = _get_http_client()
                xml_resp = await client.get(
                    f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}",
                    headers={"User-Agent": DEFAULT_UA},
                    timeout=5.0,
                )
                if xml_resp.status_code == 200 and xml_resp.text:
                    xml_by_id = {x["id"]: x for x in _parse_yt_channel_feed_xml(xml_resp.text, cid)}
                    for item in profile.get("items") or []:
                        hit = xml_by_id.get(item.get("id"))
                        if hit:
                            if hit.get("publishedAt"):
                                item["publishedAt"] = hit["publishedAt"]
                            if hit.get("uploaded"):
                                item["uploaded"] = hit["uploaded"]
        except Exception as exc:  # noqa: BLE001
            log.warning("video/channel falló para %s: %s", cid, exc)
            # Respaldo rápido con feed XML
            client = _get_http_client()
            xml_items: list[dict[str, Any]] = []
            with contextlib.suppress(Exception):
                resp = await client.get(f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}", headers={"User-Agent": DEFAULT_UA}, timeout=8.0)
                if resp.status_code == 200 and resp.text:
                    xml_items = _parse_yt_channel_feed_xml(resp.text, cid)
            profile = {
                "channel": xml_items[0]["channel"] if xml_items else (cname or "YouTube"),
                "avatar": "",
                "banner": "",
                "subscribers": 0,
                "description": "",
                "items": xml_items,
            }
        _video_channel_page_cache[cid] = (now, profile)
        if len(_video_channel_page_cache) > 60:
            oldest = next(iter(_video_channel_page_cache), None)
            if oldest is not None:
                _video_channel_page_cache.pop(oldest, None)

    pool = list(profile.get("items") or [])
    if sort.strip().lower() == "popular":
        pool.sort(key=lambda x: int(x.get("views") or 0), reverse=True)
    start = (page - 1) * limit
    slice_items = pool[start : start + limit]
    return {
        "ok": True,
        "channelId": cid,
        "channel": profile.get("channel") or cname or "YouTube",
        "avatar": profile.get("avatar") or "",
        "banner": profile.get("banner") or "",
        "subscribers": int(profile.get("subscribers") or 0),
        "description": profile.get("description") or "",
        "items": slice_items,
        "total": len(pool),
        "page": page,
        "hasMore": (start + limit) < len(pool),
        "cached": is_cached,
    }


@app.get("/api/video/channel-feed")
async def api_video_channel_feed(
    channelId: str = Query(""),
    channel: str = Query(""),
    limit: int = Query(12, ge=1, le=15),
) -> dict[str, Any]:
    cid = channelId.strip()
    cname = re.sub(r"\s+", " ", channel or "").strip()[:120]
    if not cid.startswith("UC") and cname:
        cid = await asyncio.to_thread(_resolve_channel_id_sync, cname)
    if not cid.startswith("UC") or len(cid) < 12:
        # Respaldo limpio por búsqueda si el canal no expone UC...
        if cname:
            items = await asyncio.to_thread(_fetch_video_list_sync, cname, limit)
            return {"ok": True, "channelId": "", "channel": cname, "items": items[:limit], "cached": False}
        raise HTTPException(status_code=400, detail="Canal no válido.")

    now = time.time()
    cached = _video_channel_cache.get(cid)
    if cached and (now - cached[0]) < 600.0:
        data = cached[1]
        return {"ok": True, "channelId": cid, "channel": data["channel"], "items": data["items"][:limit], "cached": True}

    client = _get_http_client()
    feed_url = f"https://www.youtube.com/feeds/videos.xml?channel_id={cid}"
    items: list[dict[str, Any]] = []
    try:
        resp = await client.get(feed_url, headers={"User-Agent": DEFAULT_UA}, timeout=8.0)
        if resp.status_code == 200 and resp.text:
            items = _parse_yt_channel_feed_xml(resp.text, cid)
    except Exception as exc:  # noqa: BLE001
        log.warning("channel-feed XML falló para %s: %s", cid, exc)

    resolved_name = items[0]["channel"] if items else (cname or "YouTube")
    if items:
        _video_channel_cache[cid] = (now, {"channel": resolved_name, "items": items})
        if len(_video_channel_cache) > 120:
            oldest = next(iter(_video_channel_cache), None)
            if oldest is not None:
                _video_channel_cache.pop(oldest, None)

    return {
        "ok": True,
        "channelId": cid,
        "channel": resolved_name,
        "items": items[:limit],
        "cached": False,
    }


@app.get("/api/video/comments")
async def api_video_comments(
    id: str = Query(""),
    limit: int = Query(15, ge=5, le=40),
    page: int = Query(1, ge=1, le=5),
) -> dict[str, Any]:
    ident = id.strip()
    if not YT_ID_RE.match(ident):
        raise HTTPException(status_code=400, detail="ID de video no válido.")
    now = time.time()
    cached = _video_comments_cache.get(ident)
    is_cached = False
    if cached and (now - cached[0]) < VIDEO_RELATED_TTL:
        pool = cached[1]
        is_cached = True
    else:
        def _fetch_comments() -> list[dict[str, Any]]:
            opts = _ydl_opts(
                skip_download=True,
                getcomments=True,
                extractor_args={"youtube": {"max_comments": ["45", "45", "0", "0"], "comment_sort": ["top"]}},
            )
            with yt_dlp.YoutubeDL(opts) as ydl:
                info = ydl.extract_info(_watch_url("youtube", ident), download=False)
            raw_list = info.get("comments") if isinstance(info, dict) else None
            out: list[dict[str, Any]] = []
            for c in raw_list or []:
                if not isinstance(c, dict):
                    continue
                text = str(c.get("text") or "").strip()
                if not text:
                    continue
                out.append({
                    "id": str(c.get("id") or ""),
                    "author": str(c.get("author") or "Usuario").strip()[:80],
                    "text": text[:1200],
                    "likes": int(c.get("like_count") or 0),
                    "timeText": str(c.get("_time_text") or "").strip()[:40],
                })
                if len(out) >= 45:
                    break
            return out

        try:
            pool = await asyncio.to_thread(_fetch_comments)
        except Exception as exc:  # noqa: BLE001
            log.warning("video/comments falló para %s: %s", ident, exc)
            pool = []
        if pool:
            _video_comments_cache[ident] = (now, pool)
            if len(_video_comments_cache) > 80:
                oldest = next(iter(_video_comments_cache), None)
                if oldest is not None:
                    _video_comments_cache.pop(oldest, None)

    start = (page - 1) * limit
    slice_items = pool[start : start + limit]
    return {
        "ok": True,
        "id": ident,
        "items": slice_items,
        "total": len(pool),
        "page": page,
        "hasMore": (start + limit) < len(pool),
        "cached": is_cached,
    }


@app.get("/api/video/info")
async def api_video_info(id: str = Query("")) -> dict[str, Any]:
    ident = id.strip()
    if not YT_ID_RE.match(ident):
        raise HTTPException(status_code=400, detail="ID de video no válido.")
    try:
        resolved = await _get_resolved_video(ident)
        _clear_yt_backoff()
    except ResolveError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _note_yt_error(str(exc))
        raise HTTPException(status_code=502, detail=f"No se pudo cargar el video: {_clean_error(exc)}") from exc

    return {
        "ok": True,
        "id": resolved.id,
        "title": resolved.title,
        "channel": resolved.channel,
        "channelId": resolved.channel_id,
        "duration": resolved.duration,
        "views": resolved.views,
        "description": resolved.description,
        "thumbnail": resolved.thumbnail,
        "uploaded": resolved.uploaded,
        "qualities": [
            {
                "quality": s.quality,
                "height": s.height,
                "ext": s.ext,
                "mime": s.mime,
                "videoOnly": s.video_only,
            }
            for s in resolved.streams
        ],
    }


@app.api_route("/api/video/stream", methods=["GET", "HEAD"])
async def api_video_stream(
    request: Request,
    id: str = Query(""),
    quality: str = Query("auto"),
) -> Response:
    ident = id.strip()
    if not YT_ID_RE.match(ident):
        raise HTTPException(status_code=400, detail="ID de video no válido.")
    try:
        resolved = await _get_resolved_video(ident)
        _clear_yt_backoff()
    except ResolveError as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        _note_yt_error(str(exc))
        raise HTTPException(status_code=502, detail=f"No se pudo reproducir el video: {_clean_error(exc)}") from exc

    stream = _pick_video_stream(resolved, quality)
    range_header = request.headers.get("range")
    if not range_header:
        return await _proxy_video_chunked(ident, quality, stream, request, start=0, as_partial=False)

    open_match = OPEN_RANGE_RE.match(range_header)
    if open_match:
        return await _proxy_video_chunked(
            ident, quality, stream, request, start=int(open_match.group(1)), as_partial=True
        )

    closed_match = re.match(r"^\s*bytes=(\d+)-(\d+)\s*$", range_header)
    if closed_match:
        return await _proxy_video_chunked(
            ident,
            quality,
            stream,
            request,
            start=int(closed_match.group(1)),
            end_limit=int(closed_match.group(2)),
            as_partial=True,
        )

    return await _proxy_video_chunked(ident, quality, stream, request, start=0, as_partial=False)


# --------------------------------------------------------------------------- #
# Actualizador nativo para Windows (descarga con progreso y lanza instalador)
# --------------------------------------------------------------------------- #

_UPDATER_ALLOWED_PREFIX = "https://github.com/luiggiberaldi/sonora/releases/download/"
_updater_lock = threading.Lock()
_updater_state: dict[str, Any] = {
    "status": "idle",  # idle | downloading | installing | error
    "percent": 0,
    "message": "",
    "desktop": IS_FROZEN,
    "canSelfUpdate": sys.platform == "win32",
}


def _set_updater_state(**kwargs: Any) -> None:
    with _updater_lock:
        _updater_state.update(kwargs)


def _download_and_launch_windows_installer(url: str, version: str) -> None:
    try:
        updates_dir = DATA_DIR / "updates"
        updates_dir.mkdir(parents=True, exist_ok=True)
        safe_ver = re.sub(r"[^A-Za-z0-9._-]", "", version or "latest") or "latest"
        target = updates_dir / f"Sonora-Setup-{safe_ver}.exe"
        tmp_target = updates_dir / f"Sonora-Setup-{safe_ver}.exe.part"
        with contextlib.suppress(OSError):
            tmp_target.unlink()

        with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(20.0, read=60.0)) as client:
            with client.stream("GET", url, headers={"User-Agent": DEFAULT_UA}) as resp:
                if resp.status_code >= 400:
                    raise RuntimeError(f"El servidor respondió {resp.status_code}.")
                total = int(resp.headers.get("content-length") or 0)
                downloaded = 0
                last_pct = -1
                with open(tmp_target, "wb") as fh:
                    for chunk in resp.iter_bytes(65536):
                        if not chunk:
                            continue
                        fh.write(chunk)
                        downloaded += len(chunk)
                        if total > 0:
                            pct = max(0, min(100, int((downloaded * 100) / total)))
                            if pct != last_pct:
                                last_pct = pct
                                _set_updater_state(status="downloading", percent=pct, message="")

        if not tmp_target.exists() or tmp_target.stat().st_size < 1_000_000:
            with contextlib.suppress(OSError):
                tmp_target.unlink()
            raise RuntimeError("El instalador descargado está incompleto.")

        with contextlib.suppress(OSError):
            if target.exists():
                target.unlink()
        tmp_target.replace(target)

        _set_updater_state(status="installing", percent=100, message="Abriendo el instalador de Sonora…")
        if hasattr(os, "startfile"):
            os.startfile(str(target))  # type: ignore[attr-defined]
        else:
            raise RuntimeError("Este sistema no soporta abrir instaladores .exe automáticamente.")
    except Exception as exc:  # noqa: BLE001
        log.warning("Actualización Windows fallida: %s", exc)
        _set_updater_state(status="error", percent=0, message=f"No se pudo instalar la actualización: {exc}")


@app.get("/api/updater/status")
async def api_updater_status() -> dict[str, Any]:
    with _updater_lock:
        return {"ok": True, "version": APP_VERSION, **_updater_state}


@app.post("/api/updater/install")
async def api_updater_install(request: Request) -> dict[str, Any]:
    if sys.platform != "win32":
        raise HTTPException(status_code=400, detail="La instalación directa solo está disponible en Windows.")
    try:
        payload = await request.json()
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Petición no válida.") from exc
    url = str((payload or {}).get("url") or "").strip()
    version = str((payload or {}).get("version") or "").strip()
    if not url.startswith(_UPDATER_ALLOWED_PREFIX) or not url.lower().endswith(".exe"):
        raise HTTPException(status_code=400, detail="Dirección de instalador no autorizada.")

    with _updater_lock:
        if _updater_state.get("status") == "downloading":
            return {"ok": True, **_updater_state}
        _updater_state.update(status="downloading", percent=0, message="")

    threading.Thread(
        target=_download_and_launch_windows_installer,
        args=(url, version),
        name="sonora-win-updater",
        daemon=True,
    ).start()
    return {"ok": True, "status": "downloading", "percent": 0}


_WIN_BAD_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]+')
_EXT_FROM_MIME = {
    "audio/webm": "webm",
    "audio/mp4": "m4a",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/mpeg": "mp3",
    "audio/mp3": "mp3",
    "audio/flac": "flac",
    "audio/ogg": "ogg",
    "audio/opus": "opus",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/aac": "aac",
}


def _safe_download_filename(title: str, artist: str, mime: str = "", ext: str = "") -> str:
    clean_artist = _WIN_BAD_CHARS_RE.sub(" ", str(artist or "").replace(" - Topic", "")).strip(" .")
    clean_title = _WIN_BAD_CHARS_RE.sub(" ", str(title or "")).strip(" .")
    if clean_artist and clean_title and clean_artist.lower() not in clean_title.lower():
        base = f"{clean_artist} - {clean_title}"
    else:
        base = clean_title or clean_artist or "cancion"
    base = re.sub(r"\s+", " ", base).strip()[:120] or "cancion"
    raw_ext = re.sub(r"[^a-z0-9]", "", str(ext or "").lower())
    if not raw_ext:
        mime_clean = str(mime or "").split(";")[0].strip().lower()
        raw_ext = _EXT_FROM_MIME.get(mime_clean, "m4a")
    return f"{base}.{raw_ext}"


@app.post("/api/offline/save-file")
async def api_offline_save_file(
    request: Request,
    title: str = Query(""),
    artist: str = Query(""),
    mime: str = Query(""),
    ext: str = Query(""),
) -> dict[str, Any]:
    body = await request.body()
    if not body or len(body) < 1024:
        raise HTTPException(status_code=400, detail="Archivo de audio vacío o incompleto.")
    if len(body) > 200 * 1024 * 1024:
        raise HTTPException(status_code=413, detail="Archivo demasiado grande.")
    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
    filename = _safe_download_filename(title, artist, mime or request.headers.get("content-type", ""), ext)
    target = (DOWNLOADS_DIR / filename).resolve()
    if target.parent != DOWNLOADS_DIR.resolve():
        raise HTTPException(status_code=400, detail="Nombre de archivo no válido.")
    tmp = target.with_suffix(target.suffix + ".tmp")
    try:
        tmp.write_bytes(body)
        tmp.replace(target)
    except OSError as exc:
        with contextlib.suppress(OSError):
            if tmp.exists():
                tmp.unlink()
        raise HTTPException(status_code=500, detail=f"No se pudo guardar el archivo: {exc}") from exc
    return {"ok": True, "filename": target.name, "path": str(target), "dir": str(DOWNLOADS_DIR)}


@app.post("/api/open-downloads")
async def api_open_downloads(request: Request) -> dict[str, Any]:
    filename = ""
    try:
        payload = await request.json()
        if isinstance(payload, dict):
            filename = str(payload.get("filename") or "").strip()
    except Exception:  # noqa: BLE001
        filename = ""

    DOWNLOADS_DIR.mkdir(parents=True, exist_ok=True)
    base_resolved = DOWNLOADS_DIR.resolve()
    selected_file: Optional[Path] = None
    if filename:
        candidate = (base_resolved / Path(filename).name).resolve()
        if candidate.parent == base_resolved and candidate.is_file():
            selected_file = candidate

    try:
        if sys.platform == "win32":
            if selected_file is not None:
                subprocess.Popen(["explorer", f"/select,{selected_file}"])  # noqa: S603,S607
            elif hasattr(os, "startfile"):
                os.startfile(str(base_resolved))  # type: ignore[attr-defined]
            else:
                subprocess.Popen(["explorer", str(base_resolved)])  # noqa: S603,S607
        elif sys.platform == "darwin":
            cmd = ["open", "-R", str(selected_file)] if selected_file is not None else ["open", str(base_resolved)]
            subprocess.Popen(cmd)  # noqa: S603
        else:
            subprocess.Popen(["xdg-open", str(base_resolved)])  # noqa: S603,S607
    except Exception as exc:  # noqa: BLE001
        log.warning("No se pudo abrir la carpeta de descargas %s: %s", base_resolved, exc)
        raise HTTPException(status_code=500, detail=f"No se pudo abrir la carpeta de descargas: {exc}") from exc

    return {
        "ok": True,
        "dir": str(base_resolved),
        "selected": selected_file.name if selected_file else "",
    }


def _run_ytdlp_self_update() -> None:
    try:
        proc = subprocess.run(
            [sys.executable, "-m", "pip", "install", "-U", "--quiet", "yt-dlp"],
            capture_output=True,
            text=True,
            timeout=120,
            check=False,
        )
        if proc.returncode != 0:
            err_msg = (proc.stderr or proc.stdout or "pip devolvió error").strip()[:220]
            with _ytdlp_update_lock:
                _ytdlp_update_state.update(
                    status="error",
                    message=f"No se pudo actualizar yt-dlp: {err_msg}",
                )
            return
        ver_proc = subprocess.run(
            [sys.executable, "-c", "import yt_dlp; print(yt_dlp.version.__version__)"],
            capture_output=True,
            text=True,
            timeout=15,
            check=False,
        )
        new_ver = (ver_proc.stdout or "").strip() or getattr(yt_dlp.version, "__version__", "desconocida")
        with _ytdlp_update_lock:
            _ytdlp_update_state.update(
                status="updated",
                version=new_ver,
                updatedAt=time.time(),
                message=f"yt-dlp actualizado a {new_ver}. Reinicia el servidor local para aplicar cambios.",
            )
    except Exception as exc:  # noqa: BLE001
        with _ytdlp_update_lock:
            _ytdlp_update_state.update(
                status="error",
                message=f"No se pudo actualizar yt-dlp: {_clean_error(exc)}",
            )


@app.get("/api/ytdlp/status")
async def api_ytdlp_status() -> dict[str, Any]:
    with _ytdlp_update_lock:
        payload = dict(_ytdlp_update_state)
    with _yt_backoff_lock:
        failures = _yt_extract_failures
    return {
        "ok": True,
        "canSelfUpdate": not IS_FROZEN,
        "extractFailures": failures,
        "rateLimited": _yt_retry_after_sec() > 0,
        "retryAfterSec": _yt_retry_after_sec(),
        **payload,
    }


@app.post("/api/ytdlp/update")
async def api_ytdlp_update() -> dict[str, Any]:
    if IS_FROZEN:
        return {
            "ok": False,
            "status": "unsupported",
            "canSelfUpdate": False,
            "message": "En la versión portable (.exe), actualiza Sonora completo desde Ajustes.",
        }
    with _ytdlp_update_lock:
        if _ytdlp_update_state.get("status") == "updating":
            return {"ok": True, "canSelfUpdate": True, **_ytdlp_update_state}
        _ytdlp_update_state.update(status="updating", message="Actualizando motor yt-dlp…")
    threading.Thread(
        target=_run_ytdlp_self_update,
        name="sonora-ytdlp-updater",
        daemon=True,
    ).start()
    return {"ok": True, "status": "updating", "canSelfUpdate": True}


# --------------------------------------------------------------------------- #
# Archivos estáticos de la PWA (mismo origen que la API)
# --------------------------------------------------------------------------- #

if (ROOT_DIR / "css").is_dir():
    app.mount("/css", StaticFiles(directory=ROOT_DIR / "css"), name="css")
if (ROOT_DIR / "js").is_dir():
    app.mount("/js", StaticFiles(directory=ROOT_DIR / "js"), name="js")
if (ROOT_DIR / "icons").is_dir():
    app.mount("/icons", StaticFiles(directory=ROOT_DIR / "icons"), name="icons")


@app.middleware("http")
async def _no_cache_app_shell(request: Request, call_next: Any) -> Response:
    response = await call_next(request)
    path = request.url.path or ""
    if path.startswith("/js/") or path.startswith("/css/") or path in ("/", "/index.html", "/sw.js", "/manifest.webmanifest"):
        response.headers["Cache-Control"] = "no-store, no-cache, must-revalidate, max-age=0"
        response.headers["Pragma"] = "no-cache"
    return response


@app.get("/", include_in_schema=False)
async def static_index() -> FileResponse:
    return FileResponse(ROOT_DIR / "index.html", media_type="text/html", headers={"Cache-Control": "no-cache"})


@app.get("/index.html", include_in_schema=False)
async def static_index_file() -> FileResponse:
    return FileResponse(ROOT_DIR / "index.html", media_type="text/html", headers={"Cache-Control": "no-cache"})


@app.get("/manifest.webmanifest", include_in_schema=False)
async def static_manifest() -> FileResponse:
    return FileResponse(
        ROOT_DIR / "manifest.webmanifest",
        media_type="application/manifest+json",
        headers={"Cache-Control": "no-cache"},
    )


@app.get("/sw.js", include_in_schema=False)
async def static_service_worker() -> FileResponse:
    return FileResponse(
        ROOT_DIR / "sw.js",
        media_type="application/javascript",
        headers={"Cache-Control": "no-cache", "Service-Worker-Allowed": "/"},
    )


@app.get("/favicon.ico", include_in_schema=False)
async def favicon() -> Response:
    return Response(status_code=204)


# --------------------------------------------------------------------------- #
# Arranque directo: python server/app.py
# --------------------------------------------------------------------------- #


def _lan_ip() -> str:
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as sock:
            sock.settimeout(0.5)
            sock.connect(("8.8.8.8", 80))
            return sock.getsockname()[0]
    except OSError:
        return ""


def main() -> None:
    import uvicorn

    logging.basicConfig(level=logging.INFO, format="%(asctime)s  %(levelname)s  %(message)s", datefmt="%H:%M:%S")
    # Evita que httpx inunde la consola con las URLs firmadas de googlevideo.
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)
    host = os.environ.get("SONORA_HOST", "0.0.0.0")
    try:
        port = int(os.environ.get("SONORA_PORT", "8787"))
    except ValueError:
        port = 8787
    local_url = f"http://127.0.0.1:{port}/"
    lan_ip = _lan_ip()

    print("")
    print("  Sonora backend local")
    print(f"  yt-dlp {getattr(yt_dlp.version, '__version__', '?')}  ·  ffmpeg {'sí' if _ffmpeg_available() else 'NO detectado'}")
    print(f"  Abre Sonora en:   {local_url}")
    if host in ("0.0.0.0", "::") and lan_ip:
        print(f"  Desde tu móvil:   http://{lan_ip}:{port}/  (misma Wi-Fi)")
    print("  Pulsa Ctrl+C para detener el servidor.")
    print("")

    open_browser = os.environ.get("SONORA_NO_BROWSER") != "1" and "--no-browser" not in sys.argv
    if open_browser:
        threading.Timer(1.3, lambda: webbrowser.open(local_url)).start()

    uvicorn.run(app, host=host, port=port, log_level="info", access_log=False)


if __name__ == "__main__":
    main()
