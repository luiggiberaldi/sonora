#!/usr/bin/env python3
"""
Sonora — Extractor completo de Google Takeout (YouTube + YouTube Music) para Algoritmo v2.

Soporta carpetas de Takeout en inglés ("history", "subscriptions", "playlists")
y en español ("historial", "suscripciones", "listas de reproducción").

Genera:
  1. sonora-algoritmo-musica.json  -> Respaldo 100% importable en Sonora
     (Ajustes -> Datos -> Importar respaldo) con:
     - Retención estimada (completionAvg), replays, fast_skip (<8s) y affinity continua
     - Grafo de co-escucha entre artistas (coPlays) desde sesiones reales + playlists
     - Intención de búsqueda (searchIntents) desde search-history.html
     - Limpieza inteligente de sellos discográficos y colaboradores (feat./ft.)
     - Franjas horarias (mañana / tarde / noche), tags de formato, favoritos, historial y playlists
  2. sonora-algoritmo-videos.json  -> Perfil completo de YouTube normal
     (canales, videos, franjas horarias, búsquedas y suscripciones).

Uso:
  python tools/import_takeout.py "<ruta_a_YouTube_and_YouTube_Music>" --out "<carpeta_salida>"
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import math
import os
import re
import time
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime, timedelta, timezone
from urllib.parse import parse_qs, urlparse

DEFAULT_BACKEND = "http://127.0.0.1:8787"
FAST_SKIP_MS = 8_000       # < 8s => fast_skip (-1.0)
SKIP_THRESHOLD_MS = 25_000 # 8-25s => skip (-0.5)
PARTIAL_MS = 90_000        # 25-90s => escucha parcial (0.55), >=90s => completa (0.95)
SESSION_GAP_MS = 12 * 60 * 1000  # <= 12 min entre canciones => misma sesión (para grafo coPlays)

MAX_TRACKS = 500
MAX_ARTISTS = 250
MAX_SLOT_ARTISTS = 80
MAX_COPLAY_ARTISTS = 120
MAX_COPLAY_NEIGHBORS = 12
MAX_SEARCH_INTENTS = 80
HISTORY_LIMIT = 60

MONTHS = {
    "ene": 1, "feb": 2, "mar": 3, "abr": 4, "may": 5, "jun": 6,
    "jul": 7, "ago": 8, "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dic": 12,
    "jan": 1, "apr": 4, "aug": 8, "dec": 12,
}

# Formato español: "22 dic 2026, 19:39:39 GMT-04:00"
DATE_ES_RE = re.compile(
    r"(\d{1,2})\s+([a-záéíóú]+)\.?\s+(\d{4}),\s+(\d{1,2}):(\d{2}):(\d{2})(?:\s+GMT([+-]\d{2}):?(\d{2}))?",
    re.IGNORECASE,
)

# Formato inglés: "Dec 22, 2026, 7:39:39 PM GMT-04:00" (espacio normal o \u202f antes de AM/PM)
DATE_EN_RE = re.compile(
    r"([A-Za-z]+)\.?\s+(\d{1,2}),\s+(\d{4}),\s+(\d{1,2}):(\d{2}):(\d{2})[\s\u202f\u00a0]*(AM|PM)?(?:\s+GMT([+-]\d{2}):?(\d{2}))?",
    re.IGNORECASE,
)

CELL_RE = re.compile(r'<div class="outer-cell[^"]*">(.*?)</div></div></div>', re.S)
LINK_RE = re.compile(r'<a href="([^"]+)">([^<]+)</a>')

LABEL_CHANNEL_RE = re.compile(
    r"\b(records|recordings|music\s*(?:group|entertainment|spain|mexico|latino|latin|brasil|uk|india)|"
    r"vevo|topic|warner\s*music|sony\s*music|universal\s*music|roadrunner|atlantic\s*records|"
    r"interscope|republic\s*records|fueled\s*by\s*ramen|epitaph|sub\s*pop|nuclear\s*blast|"
    r"spinnin|monstercat|trap\s*nation|proximity|ultra\s*music|del\s*records|rimas\s*music|"
    r"colors|npr\s*music|bbc\s*radio|triple\s*j|kexp)\b",
    re.IGNORECASE,
)

MUSIC_TITLE_RE = re.compile(
    r"\b("
    r"official\s+(?:music\s+)?video|official\s+audio|video\s+oficial|audio\s+oficial|"
    r"lyric\s+video|lyrics|letra|visualizer|visualiser|en\s+vivo|live\s+session|"
    r"tiny\s+desk|bzrp\s+music\s+sessions|colors\s+show|unplugged|ac[uú]stic[oa]|"
    r"acoustic\s+version|full\s+album|álbum\s+completo|music\s+video|mv\b|m/v|"
    r"prod\.?\s+by|feat\.|ft\.|remix|cover\s+by"
    r")\b",
    re.IGNORECASE,
)

MUSIC_CHANNEL_RE = re.compile(
    r"(?:\s*[-–—]\s*topic$|vevo$|official\s+music$|music\s+channel$|records$|recordings$)",
    re.IGNORECASE,
)

MUSIC_PLAYLIST_NAME_RE = re.compile(
    r"\b(music|m[uú]sica|pop|rock|indie|chill|mix|mtv|top\s*\d+|hits|songs|canciones|playlist|vibes|acoustic|latino|salsa|reggaeton|jazz|lofi|lo-fi|workout|gym|party|fiesta)\b",
    re.IGNORECASE,
)

PODCAST_OR_TALK_RE = re.compile(
    r"\b(podcast|ep\.?\s*#?\d+|episodio\s*#?\d+|cap[ií]tulo\s*#?\d+|temporada\s*\d+|"
    r"entrevista\s+completa|entregrados|el\s+cuartico|nojoda\s+chica|showcast|"
    r"escuela\s+de\s+nada|en\s+defensa\s+propia|the\s+wild\s+project|jordi\s+wild|"
    r"stand\s*up\s+comedy|mon[oó]logo)\b",
    re.IGNORECASE,
)

TITLE_TAGS = [
    ("live", re.compile(r"\b(live|en vivo|ao vivo|concierto|concert)\b", re.I)),
    ("acoustic", re.compile(r"\b(acoustic|ac[uú]stic[oa]|unplugged)\b", re.I)),
    ("remix", re.compile(r"\b(remix|bootleg|club mix|extended mix|mashup|edit)\b", re.I)),
    ("cover", re.compile(r"\b(cover|versi[oó]n)\b", re.I)),
    ("instrumental", re.compile(r"\b(instrumental|karaoke|beat)\b", re.I)),
    ("lofi", re.compile(r"\b(lo-?fi|chill|study|relax|ambient)\b", re.I)),
    ("session", re.compile(r"\b(session|bzrp|tiny desk|colors show)\b", re.I)),
]


def strip_accents(text: str) -> str:
    nfd = unicodedata.normalize("NFD", str(text or ""))
    return "".join(ch for ch in nfd if unicodedata.category(ch) != "Mn")


def normalize_artist_key(artist: str) -> str:
    s = strip_accents(artist)
    s = re.sub(r"\s*[-–—]\s*topic$", "", s, flags=re.I)
    s = re.sub(r"\s*[-–—]?\s*(?:official|oficial)\s*(?:music|audio|video|channel|canal)?$", "", s, flags=re.I)
    s = re.sub(r"^(?:official|oficial)\s*", "", s, flags=re.I)
    s = re.sub(r"\s*(?:vevo|music|musica)$", "", s, flags=re.I)
    s = re.sub(r"^(?:the|el|la|los|las)\s+", "", s, flags=re.I)
    s = re.sub(r"[^a-z0-9\s&+]", " ", s, flags=re.I)
    s = re.sub(r"\s+", " ", s).strip().lower()
    return s


def clean_artist_name(artist: str) -> str:
    s = str(artist or "")
    s = re.sub(r"\s*[-–—]\s*topic$", "", s, flags=re.I)
    s = re.sub(r"\s*[-–—]?\s*(?:official|oficial)\s*(?:music|audio|video|channel|canal)?$", "", s, flags=re.I)
    s = re.sub(r"^(?:official|oficial)\s*", "", s, flags=re.I)
    s = re.sub(r"\s*(?:vevo)$", "", s, flags=re.I)
    s = re.sub(r"\s+", " ", s).strip()
    return s or str(artist or "").strip()


def extract_artists_from_track(title: str, raw_artist: str, extra_artists: list[str] | None = None):
    """Devuelve (primary_key, primary_name, [(sec_key, sec_name), ...])."""
    title_s = str(title or "").strip()
    raw_a = str(raw_artist or "").strip()
    secondary_names: list[str] = list(extra_artists or [])

    primary = clean_artist_name(raw_a)
    looks_like_label = (
        not primary
        or primary.lower() in ("youtube", "artista desconocido")
        or bool(LABEL_CHANNEL_RE.search(raw_a))
    )

    dash_m = re.match(r"^([^–—\-|]{2,48})\s+[-–—]\s+(.+)$", title_s)
    if looks_like_label and dash_m:
        cand = clean_artist_name(dash_m.group(1))
        if 2 <= len(cand) <= 45:
            primary = cand

    for m in re.finditer(r"(?:\b(?:feat\.?|ft\.?|featuring|with)\s+)([^()\[\]|–—\-]+)", title_s, re.I):
        chunk = re.sub(r"\b(official|video|audio|hd|4k|lyric|lyrics|remix|live)\b.*$", "", m.group(1), flags=re.I).strip()
        for part in re.split(r"\s*(?:,|&|\bx\b|\by\b|\band\b)\s*", chunk, flags=re.I):
            c = clean_artist_name(part)
            if 2 <= len(c) <= 40:
                secondary_names.append(c)

    primary_parts = [
        clean_artist_name(p)
        for p in re.split(r"\s*(?:,|&|\bx\b|\bfeat\.?\b|\bft\.?\b)\s*", primary, flags=re.I)
        if clean_artist_name(p)
    ]
    if len(primary_parts) > 1:
        primary = primary_parts[0]
        secondary_names.extend(p for p in primary_parts[1:] if len(p) >= 2)

    primary_key = normalize_artist_key(primary)
    seen = {primary_key} if primary_key else set()
    secondary_list: list[tuple[str, str]] = []
    for name in secondary_names:
        c = clean_artist_name(name)
        k = normalize_artist_key(c)
        if k and k not in seen and k not in ("youtube", "artista desconocido"):
            seen.add(k)
            secondary_list.append((k, c))

    return primary_key, (primary or "YouTube"), secondary_list


def extract_title_tags(title: str) -> list[str]:
    text = str(title or "")
    if not text:
        return []
    return [name for name, rx in TITLE_TAGS if rx.search(text)]


def extract_video_id(url: str) -> str:
    if not url:
        return ""
    u = html.unescape(url).strip()
    parsed = urlparse(u)
    if "youtube.com" in parsed.netloc:
        qs = parse_qs(parsed.query)
        if "v" in qs and qs["v"]:
            return qs["v"][0].strip()
        m = re.match(r"^/(?:shorts|embed|live)/([A-Za-z0-9_-]{11})", parsed.path)
        if m:
            return m.group(1)
    elif "youtu.be" in parsed.netloc:
        seg = parsed.path.strip("/").split("/")[0]
        if len(seg) == 11:
            return seg
    return ""


def parse_takeout_datetime(text: str) -> tuple[int, str]:
    """Devuelve (timestamp_ms, time_slot) soportando fechas en inglés y español."""
    m_en = DATE_EN_RE.search(text)
    if m_en:
        mon_str = m_en.group(1).lower().rstrip(".")
        month = MONTHS.get(mon_str) or MONTHS.get(mon_str[:3], 1)
        day = int(m_en.group(2))
        year = int(m_en.group(3))
        hour = int(m_en.group(4))
        minute = int(m_en.group(5))
        second = int(m_en.group(6))
        ampm = (m_en.group(7) or "").upper()
        if ampm == "PM" and hour < 12:
            hour += 12
        elif ampm == "AM" and hour == 12:
            hour = 0
        tz_h = int(m_en.group(8)) if m_en.group(8) else -4
        tz_m = int(m_en.group(9)) if m_en.group(9) else 0
    else:
        m_es = DATE_ES_RE.search(text)
        if not m_es:
            return 0, "afternoon"
        day = int(m_es.group(1))
        mon_str = m_es.group(2).lower().rstrip(".")
        month = MONTHS.get(mon_str) or MONTHS.get(mon_str[:3], 1)
        year = int(m_es.group(3))
        hour = int(m_es.group(4))
        minute = int(m_es.group(5))
        second = int(m_es.group(6))
        tz_h = int(m_es.group(7)) if m_es.group(7) else -4
        tz_m = int(m_es.group(8)) if m_es.group(8) else 0

    offset = timedelta(hours=tz_h, minutes=tz_m if tz_h >= 0 else -tz_m)
    tz = timezone(offset)
    try:
        dt = datetime(year, month, day, hour, minute, second, tzinfo=tz)
        ts_ms = int(dt.timestamp() * 1000)
    except ValueError:
        ts_ms = 0

    if 6 <= hour < 12:
        slot = "morning"
    elif 12 <= hour < 19:
        slot = "afternoon"
    else:
        slot = "night"
    return ts_ms, slot


def first_existing(base: str, candidates: list[tuple[str, ...]]) -> str:
    for parts in candidates:
        p = os.path.join(base, *parts)
        if os.path.exists(p):
            return p
    return ""


def make_track(video_id: str, title: str, artist: str, album: str = "", liked_at: int | None = None) -> dict:
    vid = video_id.strip()
    clean_title = re.sub(r"\s+", " ", (title or "Sin título")).strip() or "Sin título"
    clean_artist = clean_artist_name(artist) or "YouTube"
    thumb = f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg"
    obj = {
        "uid": f"youtube:{vid}",
        "source": "youtube",
        "id": vid,
        "title": clean_title,
        "artist": clean_artist,
        "artistHandle": "",
        "album": album.strip(),
        "artwork": thumb,
        "artworkLarge": thumb,
        "duration": 0,
        "genre": "",
        "mood": "",
        "playCount": 0,
        "streamUrl": f"{DEFAULT_BACKEND}/api/stream?source=youtube&id={vid}",
        "pageUrl": f"https://www.youtube.com/watch?v={vid}",
        "downloadUrl": "",
        "licenseUrl": "",
    }
    if liked_at is not None:
        obj["likedAt"] = liked_at
    return obj


def read_music_library(base: str) -> tuple[list[dict], list[tuple[str, str, list[tuple[str, str]]]]]:
    path = first_existing(base, [
        ("music (library and uploads)", "music library songs.csv"),
        ("música (biblioteca y archivos subidos)", "canciones de la biblioteca de música.csv"),
    ])
    if not path:
        return [], []
    neutral_liked_ms = int(time.time() * 1000) - 20 * 86_400_000
    favorites: list[dict] = []
    artist_records: list[tuple[str, str, list[tuple[str, str]]]] = []
    seen: set[str] = set()
    with open(path, encoding="utf-8", errors="replace") as f:
        reader = csv.DictReader(f)
        for idx, row in enumerate(reader):
            vid = (row.get("Video ID") or row.get("ID de vídeo") or "").strip()
            title = (row.get("Song Title") or "").strip()
            album = (row.get("Album Title") or "").strip()
            artist1 = (row.get("Artist Name 1") or "").strip()
            extras = [
                (row.get(f"Artist Name {n}") or "").strip()
                for n in range(2, 13)
                if (row.get(f"Artist Name {n}") or "").strip()
            ]
            if not vid or not title or vid in seen:
                continue
            seen.add(vid)
            pkey, pname, sec = extract_artists_from_track(title, artist1, extras[:3])
            favorites.append(make_track(vid, title, pname, album=album, liked_at=neutral_liked_ms - idx * 1000))
            if pkey:
                artist_records.append((pkey, pname, sec))
    return favorites, artist_records


def read_subscriptions(base: str) -> list[dict]:
    path = first_existing(base, [
        ("subscriptions", "subscriptions.csv"),
        ("suscripciones", "suscripciones.csv"),
    ])
    if not path:
        return []
    subs = []
    with open(path, encoding="utf-8", errors="replace") as f:
        reader = csv.reader(f)
        next(reader, None)
        for row in reader:
            if len(row) >= 3 and row[2].strip():
                name = clean_artist_name(row[2].strip())
                subs.append({
                    "channelId": row[0].strip(),
                    "url": row[1].strip(),
                    "name": name,
                    "key": normalize_artist_key(name),
                })
    return subs


def read_playlists_meta(base: str) -> dict[str, list[str]]:
    pl_dir = first_existing(base, [("playlists",), ("listas de reproducción",)])
    if not pl_dir or not os.path.isdir(pl_dir):
        return {}
    result: dict[str, list[str]] = {}
    for fn in sorted(os.listdir(pl_dir)):
        if not fn.endswith("-vídeos.csv") and not fn.endswith("-videos.csv"):
            continue
        name = re.sub(r"-v[ií]deos\.csv$", "", fn, flags=re.I)
        vids = []
        with open(os.path.join(pl_dir, fn), encoding="utf-8", errors="replace") as f:
            reader = csv.reader(f)
            next(reader, None)
            for row in reader:
                if row and row[0].strip():
                    vids.append(row[0].strip())
        if vids:
            result[name] = vids
    return result


def read_search_history(base: str) -> tuple[list[dict], list[dict]]:
    path = first_existing(base, [
        ("history", "search-history.html"),
        ("historial", "historial-de-búsqueda.html"),
    ])
    if not path:
        return [], []
    with open(path, encoding="utf-8", errors="replace") as f:
        txt = f.read()
    ytm_searches = []
    yt_searches = []
    for cell in CELL_RE.findall(txt):
        if "De los anuncios de Google" in cell or "From Google Ads" in cell or "Google Ads" in cell:
            continue
        if "Buscaste" not in cell and "Searched for" not in cell:
            continue
        links = LINK_RE.findall(cell)
        if not links:
            continue
        query = html.unescape(links[0][1]).strip()
        if not query:
            continue
        ts_ms, slot = parse_takeout_datetime(cell)
        item = {"query": query, "at": ts_ms, "slot": slot}
        if ">YouTube Music<" in cell or "YouTube Music<br>" in cell or "music.youtube.com" in cell:
            ytm_searches.append(item)
        else:
            yt_searches.append(item)
    return ytm_searches, yt_searches


def parse_watch_history(base: str, known_music_artists: set[str]):
    path = first_existing(base, [
        ("history", "watch-history.html"),
        ("historial", "historial-de-reproducciones.html"),
    ])
    if not path:
        raise FileNotFoundError(f"No se encontró watch-history.html ni historial-de-reproducciones.html en {base}")

    with open(path, encoding="utf-8", errors="replace") as f:
        txt = f.read()

    raw_cells = CELL_RE.findall(txt)
    ads_count = 0
    deleted_count = 0
    events = []
    ytm_artists = set(known_music_artists)

    for cell in raw_cells:
        if "De los anuncios de Google" in cell or "From Google Ads" in cell:
            ads_count += 1
            continue
        links = LINK_RE.findall(cell)
        if not links:
            deleted_count += 1
            continue
        vid = extract_video_id(links[0][0])
        if not vid:
            deleted_count += 1
            continue
        title = html.unescape(links[0][1]).strip()
        if not title or title.startswith("https://"):
            deleted_count += 1
            continue
        raw_artist = html.unescape(links[1][1]).strip() if len(links) > 1 else ""
        primary_key, primary_name, secondary = extract_artists_from_track(title, raw_artist)
        ts_ms, slot = parse_takeout_datetime(cell)
        is_ytm = ">YouTube Music<" in cell or "YouTube Music<br>" in cell or "music.youtube.com" in cell
        is_short = "/shorts/" in links[0][0]

        if is_ytm and primary_key:
            ytm_artists.add(primary_key)
            for sk, _ in secondary:
                ytm_artists.add(sk)

        events.append({
            "id": vid,
            "uid": f"youtube:{vid}",
            "title": title,
            "raw_artist": raw_artist,
            "artist": primary_name or "YouTube",
            "artist_key": primary_key,
            "secondary": secondary,
            "ts": ts_ms,
            "slot": slot,
            "is_ytm": is_ytm,
            "is_short": is_short,
        })

    # Fusionar claves compactas sin espacios (ej. BillieEilishVEVO -> Billie Eilish)
    spaced_by_compact: dict[str, tuple[str, str]] = {}
    for ev in events:
        k = ev["artist_key"]
        if k and " " in k:
            compact = k.replace(" ", "")
            if compact not in spaced_by_compact or ev["is_ytm"]:
                spaced_by_compact[compact] = (k, ev["artist"])

    for ev in events:
        k = ev["artist_key"]
        if k and " " not in k and k in spaced_by_compact:
            canonical_key, canonical_name = spaced_by_compact[k]
            ev["artist_key"] = canonical_key
            ev["artist"] = canonical_name
            if ev["is_ytm"]:
                ytm_artists.add(canonical_key)

    music_events = []
    video_events = []
    video_catalog: dict[str, dict] = {}

    for ev in events:
        if ev["id"] not in video_catalog:
            video_catalog[ev["id"]] = ev
        is_podcast = bool(PODCAST_OR_TALK_RE.search(f"{ev['title']} {ev['raw_artist']}"))
        if is_podcast:
            ev["origin"] = "yt_podcast"
            video_events.append(ev)
        elif ev["is_ytm"]:
            ev["origin"] = "ytm"
            music_events.append(ev)
        else:
            is_music_normal = (
                bool(MUSIC_CHANNEL_RE.search(ev["raw_artist"]))
                or (ev["artist_key"] and ev["artist_key"] in ytm_artists)
                or bool(MUSIC_TITLE_RE.search(ev["title"]))
            )
            if is_music_normal and not ev["is_short"]:
                ev["origin"] = "yt_music_video"
                music_events.append(ev)
            else:
                ev["origin"] = "yt_video"
                video_events.append(ev)

    return music_events, video_events, video_catalog, {
        "total_cells": len(raw_cells),
        "ads_filtered": ads_count,
        "deleted_filtered": deleted_count,
    }


def exp_recency(ts_ms: int, now_ms: int, half_life_days: float = 120.0, floor: float = 0.25) -> float:
    if not ts_ms:
        return 0.5
    age_days = max(0.0, (now_ms - ts_ms) / 86_400_000)
    decay = math.exp((-math.log(2) * age_days) / max(1.0, half_life_days))
    return floor + (1.0 - floor) * decay


def prune_coplays(coplays: dict[str, dict[str, float]]) -> dict[str, dict[str, float]]:
    if len(coplays) > MAX_COPLAY_ARTISTS:
        ranked_keys = sorted(
            coplays.keys(),
            key=lambda k: sum(coplays[k].values()),
            reverse=True,
        )[:MAX_COPLAY_ARTISTS]
        coplays = {k: coplays[k] for k in ranked_keys}
    pruned: dict[str, dict[str, float]] = {}
    for a, neighbors in coplays.items():
        top_n = sorted(neighbors.items(), key=lambda x: x[1], reverse=True)[:MAX_COPLAY_NEIGHBORS]
        if top_n:
            pruned[a] = {b: round(w, 2) for b, w in top_n}
    return pruned


def aggregate_events(events: list[dict], now_ms: int, max_tracks: int, max_artists: int):
    ordered = sorted(events, key=lambda e: e["ts"])
    tracks_acc: dict[str, dict] = {}
    artists_acc: dict[str, dict] = {}
    tags_acc: dict[str, dict] = {}
    slots_acc: dict[str, Counter] = {"morning": Counter(), "afternoon": Counter(), "night": Counter()}
    coplays_acc: dict[str, dict[str, float]] = defaultdict(lambda: defaultdict(float))

    fast_skips = 0
    skips_detected = 0
    plays_counted = 0
    replays_detected = 0

    prev_good_ev = None

    for i, ev in enumerate(ordered):
        signal = "complete"
        completion = 0.95
        delta_aff = 1.0

        if i + 1 < len(ordered) and ev["ts"] > 0 and ordered[i + 1]["ts"] > 0:
            nxt = ordered[i + 1]
            delta = nxt["ts"] - ev["ts"]
            if nxt["uid"] == ev["uid"] and 0 <= delta < 25 * 60 * 1000:
                signal = "replay"
                completion = 1.25
                delta_aff = 1.5
                replays_detected += 1
            elif 0 < delta < FAST_SKIP_MS:
                signal = "fast_skip"
                completion = 0.05
                delta_aff = -1.0
                fast_skips += 1
            elif FAST_SKIP_MS <= delta < SKIP_THRESHOLD_MS:
                signal = "skip"
                completion = 0.15
                delta_aff = -0.5
                skips_detected += 1
            elif SKIP_THRESHOLD_MS <= delta < PARTIAL_MS:
                signal = "play"
                completion = 0.55
                delta_aff = 0.55
                plays_counted += 1
            else:
                plays_counted += 1
        else:
            plays_counted += 1

        is_skip = signal in ("fast_skip", "skip")

        # Grafo de co-escucha (coPlays) dentro de la misma sesión (<= 12 min)
        if not is_skip:
            if (
                prev_good_ev
                and prev_good_ev["ts"] > 0
                and ev["ts"] > 0
                and 0 <= (ev["ts"] - prev_good_ev["ts"]) <= SESSION_GAP_MS
            ):
                a = prev_good_ev["artist_key"]
                b = ev["artist_key"]
                if a and b and a != b and a != "youtube" and b != "youtube":
                    w = 1.0 * exp_recency(ev["ts"], now_ms, half_life_days=180.0, floor=0.35)
                    coplays_acc[a][b] += w
                    coplays_acc[b][a] += w * 0.6
            prev_good_ev = ev

        uid = ev["uid"]
        t_entry = tracks_acc.get(uid)
        if not t_entry:
            t_entry = {
                "plays": 0,
                "skips": 0,
                "lastAt": ev["ts"],
                "completionSum": 0.0,
                "completionN": 0,
                "replays": 0,
                "track": make_track(ev["id"], ev["title"], ev["artist"]),
            }
            tracks_acc[uid] = t_entry

        if signal == "fast_skip":
            t_entry["skips"] += 1.5
        elif signal == "skip":
            t_entry["skips"] += 1
        else:
            t_entry["plays"] += 1
            if signal == "replay":
                t_entry["replays"] += 1
        t_entry["completionSum"] += completion
        t_entry["completionN"] += 1
        if ev["ts"] > t_entry["lastAt"]:
            t_entry["lastAt"] = ev["ts"]

        def apply_artist(akey: str, aname: str, factor: float):
            if not akey or akey in ("youtube", "artista desconocido"):
                return
            a_entry = artists_acc.get(akey)
            if not a_entry:
                a_entry = {
                    "name": aname,
                    "plays": 0.0,
                    "skips": 0.0,
                    "lastAt": ev["ts"],
                    "completionSum": 0.0,
                    "completionN": 0,
                    "affinity": 0.0,
                }
                artists_acc[akey] = a_entry
            if signal == "fast_skip":
                a_entry["skips"] += 1.4 * factor
            elif signal == "skip":
                a_entry["skips"] += 1.0 * factor
            else:
                a_entry["plays"] += 1.0 * factor
                if factor == 1.0:
                    slots_acc[ev["slot"]][akey] += 1
            a_entry["completionSum"] += completion * factor
            a_entry["completionN"] += factor
            a_entry["affinity"] += delta_aff * factor * exp_recency(ev["ts"], now_ms, half_life_days=150.0, floor=0.35)
            if ev["ts"] > a_entry["lastAt"]:
                a_entry["lastAt"] = ev["ts"]

        apply_artist(ev["artist_key"], ev["artist"], 1.0)
        for sk, sname in ev.get("secondary", []):
            apply_artist(sk, sname, 0.45)

        for tag in extract_title_tags(ev["title"]):
            tg = tags_acc.setdefault(tag, {"plays": 0, "skips": 0, "lastAt": 0})
            if is_skip:
                tg["skips"] += 1
            else:
                tg["plays"] += 1
            if ev["ts"] > tg["lastAt"]:
                tg["lastAt"] = ev["ts"]

    # Finalizar promedios de retención
    final_tracks: dict[str, dict] = {}
    for uid, v in tracks_acc.items():
        comp_avg = round(min(1.5, v["completionSum"] / max(1, v["completionN"])), 2)
        final_tracks[uid] = {
            "plays": int(round(v["plays"])),
            "skips": round(v["skips"], 1),
            "lastAt": v["lastAt"],
            "completionAvg": comp_avg,
            "replays": v["replays"],
            "track": v["track"],
        }

    final_artists: dict[str, dict] = {}
    for akey, v in artists_acc.items():
        comp_avg = round(min(1.5, v["completionSum"] / max(0.1, v["completionN"])), 2)
        final_artists[akey] = {
            "name": v["name"],
            "plays": round(v["plays"], 2),
            "skips": round(v["skips"], 2),
            "lastAt": v["lastAt"],
            "completionAvg": comp_avg,
            "affinity": round(max(-20.0, min(120.0, v["affinity"])), 2),
        }

    def rank_track(item):
        v = item[1]
        net = max(0.0, v["plays"] - v["skips"] * 0.5)
        return (net * (0.6 + v["completionAvg"] * 0.5) + v["replays"] * 1.5 + 0.5) * exp_recency(v["lastAt"], now_ms, 120.0, 0.3)

    def rank_artist(item):
        v = item[1]
        net = max(0.0, v["plays"] - v["skips"] * 0.4)
        return (net * (0.6 + v["completionAvg"] * 0.5) + max(0.0, v["affinity"]) * 0.3 + 0.5) * exp_recency(v["lastAt"], now_ms, 120.0, 0.3)

    top_tracks = dict(sorted(final_tracks.items(), key=rank_track, reverse=True)[:max_tracks])
    top_artists = dict(sorted(final_artists.items(), key=rank_artist, reverse=True)[:max_artists])
    top_slots = {
        slot: dict(counter.most_common(MAX_SLOT_ARTISTS))
        for slot, counter in slots_acc.items()
    }
    top_coplays = prune_coplays({k: dict(v) for k, v in coplays_acc.items()})

    recent_history = []
    seen_hist = set()
    for ev in reversed(ordered):
        if ev["uid"] in seen_hist:
            continue
        seen_hist.add(ev["uid"])
        recent_history.append({
            "track": make_track(ev["id"], ev["title"], ev["artist"]),
            "at": ev["ts"] or now_ms,
        })
        if len(recent_history) >= HISTORY_LIMIT:
            break

    return {
        "taste": {
            "tracks": top_tracks,
            "artists": top_artists,
            "genres": {},
            "tags": tags_acc,
            "timeSlots": top_slots,
            "dismissed": {},
            "coPlays": top_coplays,
            "impressions": {},
            "searchIntents": {},
        },
        "history": recent_history,
        "stats": {
            "total_events": len(events),
            "plays": plays_counted,
            "replays": replays_detected,
            "fast_skips": fast_skips,
            "skips_detected": skips_detected,
            "unique_tracks": len(tracks_acc),
            "unique_artists": len(artists_acc),
            "coplay_nodes": len(top_coplays),
        },
    }


def main():
    parser = argparse.ArgumentParser(description="Importa Google Takeout (YouTube + YT Music) a Sonora Algoritmo v2.")
    parser.add_argument("takeout_dir", help="Carpeta 'YouTube and YouTube Music' del Takeout")
    parser.add_argument("--out", default=None, help="Carpeta de salida para los JSON generados")
    args = parser.parse_args()

    base = os.path.abspath(args.takeout_dir)
    out_dir = os.path.abspath(args.out) if args.out else os.path.dirname(base)
    os.makedirs(out_dir, exist_ok=True)
    now_ms = int(time.time() * 1000)

    favorites, fav_artist_records = read_music_library(base)
    subs = read_subscriptions(base)
    playlists_raw = read_playlists_meta(base)
    ytm_searches, yt_searches = read_search_history(base)

    known_music_artists = {pk for pk, _, _ in fav_artist_records if pk}
    for _, _, sec in fav_artist_records:
        for sk, _ in sec:
            known_music_artists.add(sk)

    music_events, video_events, video_catalog, parse_stats = parse_watch_history(base, known_music_artists)

    music_agg = aggregate_events(music_events, now_ms, MAX_TRACKS, MAX_ARTISTS)
    video_agg = aggregate_events(video_events, now_ms, MAX_TRACKS, MAX_ARTISTS)

    m_taste = music_agg["taste"]

    # 1. Reforzar taste musical con favoritos de music library songs.csv (primarios + colaboradores)
    for pkey, pname, sec in fav_artist_records:
        a = m_taste["artists"].setdefault(
            pkey,
            {"name": pname, "plays": 0.0, "skips": 0.0, "lastAt": now_ms, "completionAvg": 0.9, "affinity": 0.0},
        )
        a["plays"] = round(a["plays"] + 3.0, 2)
        a["affinity"] = round(min(120.0, a["affinity"] + 3.5), 2)
        a["lastAt"] = max(a["lastAt"], now_ms)
        for sk, sname in sec:
            sa = m_taste["artists"].setdefault(
                sk,
                {"name": sname, "plays": 0.0, "skips": 0.0, "lastAt": now_ms, "completionAvg": 0.85, "affinity": 0.0},
            )
            sa["plays"] = round(sa["plays"] + 1.0, 2)
            sa["affinity"] = round(min(120.0, sa["affinity"] + 1.2), 2)
            # Colaboraciones en biblioteca refuerzan coPlays
            m_taste["coPlays"].setdefault(pkey, {})
            m_taste["coPlays"][pkey][sk] = round(m_taste["coPlays"][pkey].get(sk, 0.0) + 1.2, 2)

    # 2. Reforzar artistas suscritos en subscriptions.csv
    sub_music_matches = 0
    for sub in subs:
        k = sub["key"]
        if k and k in m_taste["artists"]:
            m_taste["artists"][k]["plays"] = round(m_taste["artists"][k]["plays"] + 3.0, 2)
            m_taste["artists"][k]["affinity"] = round(min(120.0, m_taste["artists"][k]["affinity"] + 4.0), 2)
            sub_music_matches += 1

    # 3. Intención de búsqueda (searchIntents) desde YT Music + búsquedas musicales en YouTube
    search_intents_acc: dict[str, dict] = {}
    all_music_searches = list(ytm_searches)
    for s in yt_searches:
        sk = normalize_artist_key(s["query"])
        if sk in m_taste["artists"] or MUSIC_TITLE_RE.search(s["query"]):
            all_music_searches.append(s)

    for s in all_music_searches:
        q = s["query"].strip()
        k = normalize_artist_key(q)
        if not k or len(k) < 2:
            continue
        prev = search_intents_acc.get(k) or {"term": q[:60], "count": 0, "lastAt": 0}
        prev["count"] += 1
        prev["lastAt"] = max(prev["lastAt"], s["at"] or now_ms)
        search_intents_acc[k] = prev
        # Si la búsqueda coincide con un artista conocido, sumar señal ligera de afinidad
        if k in m_taste["artists"]:
            m_taste["artists"][k]["affinity"] = round(min(120.0, m_taste["artists"][k]["affinity"] + 0.8), 2)
        for tag in extract_title_tags(q):
            tg = m_taste["tags"].setdefault(tag, {"plays": 0, "skips": 0, "lastAt": 0})
            tg["plays"] += 1
            tg["lastAt"] = max(tg["lastAt"], s["at"] or 0)

    top_search_intents = dict(
        sorted(
            search_intents_acc.items(),
            key=lambda item: item[1]["count"] * exp_recency(item[1]["lastAt"], now_ms, 60.0, 0.2),
            reverse=True,
        )[:MAX_SEARCH_INTENTS]
    )
    m_taste["searchIntents"] = top_search_intents

    # 4. Reconstruir playlists (musicales vs videos) y alimentar coPlays entre canciones de la misma playlist
    music_uids = {ev["id"] for ev in music_events} | {f["id"] for f in favorites}
    music_playlists = []
    video_playlists = []

    for pl_name, vids in playlists_raw.items():
        music_hits = sum(1 for v in vids if v in music_uids)
        is_music_pl = bool(MUSIC_PLAYLIST_NAME_RE.search(pl_name)) or (len(vids) > 0 and music_hits / len(vids) >= 0.45)
        if pl_name.lower() in ("watch later", "ver más tarde"):
            is_music_pl = False

        tracks = []
        for vid in vids:
            ev = video_catalog.get(vid)
            if ev:
                tracks.append(make_track(vid, ev["title"], ev["artist"]))
            elif is_music_pl:
                tracks.append(make_track(vid, f"Video {vid}", "YouTube"))
        if not tracks:
            continue
        pl_obj = {
            "id": f"takeout-{re.sub(r'[^a-z0-9]+', '-', pl_name.lower()).strip('-')}",
            "name": pl_name[:60],
            "createdAt": now_ms,
            "tracks": tracks,
        }
        if is_music_pl:
            music_playlists.append(pl_obj)
            # Co-ocurrencia en playlist musical
            for idx in range(len(tracks) - 1):
                a = normalize_artist_key(tracks[idx]["artist"])
                b = normalize_artist_key(tracks[idx + 1]["artist"])
                if a and b and a != b and a != "youtube" and b != "youtube":
                    m_taste["coPlays"].setdefault(a, {})
                    m_taste["coPlays"][a][b] = round(m_taste["coPlays"][a].get(b, 0.0) + 0.8, 2)
        else:
            video_playlists.append(pl_obj)

    m_taste["coPlays"] = prune_coplays(m_taste["coPlays"])

    # Recortar artistas al límite de store.js
    if len(m_taste["artists"]) > MAX_ARTISTS:
        m_taste["artists"] = dict(
            sorted(
                m_taste["artists"].items(),
                key=lambda item: (
                    max(0.0, item[1]["plays"] - item[1]["skips"] * 0.4) * (0.6 + item[1].get("completionAvg", 0.75) * 0.5)
                    + max(0.0, item[1].get("affinity", 0.0)) * 0.3
                    + 0.5
                ) * exp_recency(item[1]["lastAt"], now_ms, 120.0, 0.3),
                reverse=True,
            )[:MAX_ARTISTS]
        )

    # Construir bloque nativo para Zona Video de Sonora (sonora:video:v1:)
    video_watch_later = []
    video_custom_playlists = []
    for pl in video_playlists:
        pl_videos = [
            {
                "id": t["id"],
                "source": "youtube",
                "title": t["title"],
                "channel": t["artist"],
                "channelId": "",
                "duration": int(t.get("duration") or 0),
                "views": 0,
                "thumbnail": t.get("artwork") or f"https://i.ytimg.com/vi/{t['id']}/hqdefault.jpg",
                "uploaded": "",
                "pageUrl": t.get("pageUrl") or f"https://www.youtube.com/watch?v={t['id']}",
            }
            for t in (pl.get("tracks") or [])
            if t.get("id")
        ]
        if pl["name"].lower() in ("watch later", "ver más tarde"):
            video_watch_later.extend(pl_videos[:200])
        elif pl_videos:
            video_custom_playlists.append({
                "id": pl["id"],
                "name": pl["name"],
                "createdAt": pl.get("createdAt", now_ms),
                "videos": pl_videos[:200],
            })

    video_channels_list = []
    seen_ch_names: set[str] = set()
    # Puntaje de afinidad por canal para ordenar primero los canales que el usuario realmente ve más
    video_artist_scores: dict[str, float] = {}
    for _k, a in video_agg["taste"]["artists"].items():
        aname = str(a.get("name") or "").strip().lower()
        if aname:
            video_artist_scores[aname] = float(a.get("plays", 0)) * 2.2 - float(a.get("skips", 0)) * 0.8

    for s in subs:
        cname = str(s.get("name") or s.get("title") or "").strip()
        cid = str(s.get("channelId") or "").strip()
        if not cname or cname.lower() in seen_ch_names:
            continue
        seen_ch_names.add(cname.lower())
        affinity = video_artist_scores.get(cname.lower(), 0.0)
        video_channels_list.append({
            "channel": cname[:120],
            "channelId": cid[:80],
            "thumbnail": "",
            "avatar": "",
            "followedAt": now_ms,
            "latestVideoId": "",
            "hasNew": False,
            "notify": True,
            "_affinity": affinity,
        })
    video_channels_list.sort(key=lambda item: (-item["_affinity"], item["channel"].lower()))
    for item in video_channels_list:
        item.pop("_affinity", None)

    video_history_items = []
    for h in (video_agg["history"] or [])[:100]:
        tr = h.get("track") or {}
        vid = str(tr.get("id") or "").strip()
        if not vid:
            continue
        video_history_items.append({
            "id": vid,
            "source": "youtube",
            "title": str(tr.get("title") or "Video")[:200],
            "channel": str(tr.get("artist") or "YouTube")[:120],
            "channelId": "",
            "duration": int(tr.get("duration") or 0),
            "views": 0,
            "thumbnail": tr.get("artwork") or f"https://i.ytimg.com/vi/{vid}/hqdefault.jpg",
            "uploaded": "",
            "pageUrl": tr.get("pageUrl") or f"https://www.youtube.com/watch?v={vid}",
            "progressSec": 0,
            "watchedAt": int(h.get("at") or now_ms),
            "watchCount": 1,
        })

    video_taste_channels: dict[str, float] = {}
    for _k, a in sorted(
        video_agg["taste"]["artists"].items(),
        key=lambda kv: kv[1].get("plays", 0),
        reverse=True,
    )[:60]:
        ch_name = str(a.get("name") or "").strip()
        if ch_name and ch_name.lower() != "youtube":
            score = min(60.0, round(float(a.get("plays", 0)) * 2.2 - float(a.get("skips", 0)) * 0.8, 2))
            if score > 0:
                video_taste_channels[ch_name] = score

    video_topic_counts: Counter = Counter()
    stop_topic_words = {
        "para", "como", "esta", "este", "esto", "todo", "toda", "todos", "pero", "porque",
        "cuando", "donde", "video", "oficial", "completo", "parte", "with", "from", "that",
        "this", "have", "what", "sobre", "entre", "desde", "hasta", "contra", "mejor", "peor",
        "youtube", "shorts", "short", "directo", "capitulo", "episodio", "nuevo", "nueva",
    }
    for ev in video_events[:1500]:
        for w in re.findall(r"[a-z0-9áéíóúñü]{4,}", str(ev.get("title") or "").lower()):
            if w not in stop_topic_words and not w.isdigit():
                video_topic_counts[w] += 1
    for s in yt_searches[:300]:
        for w in re.findall(r"[a-z0-9áéíóúñü]{4,}", str(s.get("query") or "").lower()):
            if w not in stop_topic_words and not w.isdigit():
                video_topic_counts[w] += 3
    video_taste_topics = {w: min(40.0, round(float(c) * 1.2, 2)) for w, c in video_topic_counts.most_common(80)}

    sonora_video_slice = {
        "channels": video_channels_list[:600],
        "history": video_history_items[:100],
        "watchLater": video_watch_later[:200],
        "playlists": video_custom_playlists[:50],
        "recentSearches": [s["query"] for s in yt_searches[:12] if s.get("query")],
        "taste": {
            "channels": video_taste_channels,
            "topics": video_taste_topics,
        },
    }

    offline_list = [{**fav, "savedAt": fav.get("likedAt", now_ms)} for fav in favorites]
    sonora_music_backup = {
        "app": "Sonora",
        "version": 2,
        "exportedAt": now_ms,
        "source": "google-takeout-ytm+yt-music+video-v2",
        "taste": m_taste,
        "favorites": favorites,
        "playlists": music_playlists,
        "history": music_agg["history"],
        "recentSearches": [s["query"] for s in ytm_searches[:25]],
        "offlineList": offline_list,
        "video": sonora_video_slice,
    }

    sonora_video_profile = {
        "app": "Sonora",
        "profileType": "youtube-videos",
        "version": 2,
        "exportedAt": now_ms,
        "taste": video_agg["taste"],
        "history": video_agg["history"],
        "playlists": video_playlists,
        "subscriptions": subs,
        "topSearches": [
            {"query": q, "count": c}
            for q, c in Counter(s["query"].lower() for s in yt_searches).most_common(100)
        ],
        "recentSearches": yt_searches[:100],
    }

    music_out = os.path.join(out_dir, "sonora-algoritmo-completo.json")
    video_out = os.path.join(out_dir, "sonora-algoritmo-videos.json")

    with open(music_out, "w", encoding="utf-8") as f:
        json.dump(sonora_music_backup, f, ensure_ascii=False, indent=2)

    with open(video_out, "w", encoding="utf-8") as f:
        json.dump(sonora_video_profile, f, ensure_ascii=False, indent=2)

    ytm_only = sum(1 for e in music_events if e["origin"] == "ytm")
    yt_mus_only = sum(1 for e in music_events if e["origin"] == "yt_music_video")

    top_m_artists = sorted(m_taste["artists"].values(), key=lambda x: x["plays"], reverse=True)[:10]
    top_v_channels = sorted(video_agg["taste"]["artists"].values(), key=lambda x: x["plays"], reverse=True)[:10]

    print("=== EXTRACCIÓN ALGORITMO v2 COMPLETADA ===")
    print(f"Entradas totales HTML: {parse_stats['total_cells']}")
    print(f"Anuncios filtrados:    {parse_stats['ads_filtered']}")
    print(f"Eliminados/sin ID:     {parse_stats['deleted_filtered']}")
    print()
    print(f"[MÚSICA] -> {music_out}")
    print(f"  Eventos: {music_agg['stats']['total_events']} (YT Music: {ytm_only} | Música en YT normal: {yt_mus_only})")
    print(
        f"  Plays: {music_agg['stats']['plays']} | Replays: {music_agg['stats']['replays']} | "
        f"Fast skips (<8s): {music_agg['stats']['fast_skips']} | Skips (8-25s): {music_agg['stats']['skips_detected']}"
    )
    print(
        f"  Perfil guardado: {len(m_taste['tracks'])} canciones | {len(m_taste['artists'])} artistas | "
        f"{len(m_taste['coPlays'])} nodos co-escucha | {len(m_taste['searchIntents'])} intenciones de búsqueda"
    )
    print(f"  Favoritos (YT Music Library): {len(favorites)} | Playlists: {len(music_playlists)} | Subs musicales cruzadas: {sub_music_matches}")
    print(f"  Tags detectados: { {k: v['plays'] for k, v in m_taste['tags'].items()} }")
    print("  Top 10 artistas musicales:", [(a["name"], a["plays"], f"ret={a['completionAvg']}") for a in top_m_artists])
    print()
    print(f"[VIDEOS NORMALES] -> {video_out}")
    print(f"  Eventos: {video_agg['stats']['total_events']} | Plays: {video_agg['stats']['plays']} | Skips: {video_agg['stats']['skips_detected'] + video_agg['stats']['fast_skips']}")
    print(f"  Guardados en perfil: {len(video_agg['taste']['tracks'])} videos, {len(video_agg['taste']['artists'])} canales")
    print(f"  Suscripciones: {len(subs)} | Búsquedas YT: {len(yt_searches)} | Playlists: {len(video_playlists)}")
    print("  Top 10 canales de video:", [(c["name"], c["plays"]) for c in top_v_channels])


if __name__ == "__main__":
    main()
