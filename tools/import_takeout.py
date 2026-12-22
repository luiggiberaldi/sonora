#!/usr/bin/env python3
"""
Sonora — Extractor de Google Takeout (YouTube + YouTube Music).

Genera:
  1. sonora-algoritmo-musica.json  -> Respaldo 100% importable hoy en Sonora
     (Ajustes -> Importar respaldo) con YouTube Music + música detectada en
     YouTube normal, biblioteca de favoritos, historial, playlists y perfil taste.
  2. sonora-algoritmo-videos.json  -> Perfil completo de YouTube normal
     (canales, videos, franjas horarias, búsquedas y suscripciones) listo para
     cuando se agregue la sección de videos normales en Sonora.

Uso:
  python tools/import_takeout.py "<ruta_a_YouTube_y_YouTube_Music>" --out "<carpeta_salida>"
"""

from __future__ import annotations

import argparse
import csv
import html
import json
import os
import re
import sys
import time
from collections import Counter, defaultdict
from datetime import datetime, timezone, timedelta
from urllib.parse import parse_qs, urlparse

DEFAULT_BACKEND = "http://127.0.0.1:8787"
SKIP_THRESHOLD_MS = 25_000  # < 25s entre temas consecutivos => skip estimado
MAX_TRACKS = 500
MAX_ARTISTS = 250
MAX_SLOT_ARTISTS = 80
HISTORY_LIMIT = 60

MONTHS_ES = {
    "ene": 1, "feb": 2, "mar": 3, "abr": 4, "may": 5, "jun": 6,
    "jul": 7, "ago": 8, "sep": 9, "sept": 9, "oct": 10, "nov": 11, "dic": 12,
    "jan": 1, "apr": 4, "aug": 8, "dec": 12,
}

DATE_RE = re.compile(
    r"(\d{1,2})\s+([a-záéíóú]+)\.?\s+(\d{4}),\s+(\d{1,2}):(\d{2}):(\d{2})(?:\s+GMT([+-]\d{2}):?(\d{2}))?",
    re.IGNORECASE,
)

CELL_RE = re.compile(r'<div class="outer-cell[^"]*">(.*?)</div></div></div>', re.S)
LINK_RE = re.compile(r'<a href="([^"]+)">([^<]+)</a>')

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

TITLE_TAGS = [
    ("live", re.compile(r"\b(live|en vivo|ao vivo|concierto|concert)\b", re.I)),
    ("acoustic", re.compile(r"\b(acoustic|ac[uú]stic[oa]|unplugged)\b", re.I)),
    ("remix", re.compile(r"\b(remix|bootleg|club mix|extended mix|mashup|edit)\b", re.I)),
    ("cover", re.compile(r"\b(cover|versi[oó]n)\b", re.I)),
    ("instrumental", re.compile(r"\b(instrumental|karaoke|beat)\b", re.I)),
    ("lofi", re.compile(r"\b(lo-?fi|chill|study|relax|ambient)\b", re.I)),
    ("session", re.compile(r"\b(session|bzrp|tiny desk|colors show)\b", re.I)),
]


def normalize_artist_key(artist: str) -> str:
    s = str(artist or "")
    s = re.sub(r"\s*[-–—]\s*topic$", "", s, flags=re.I)
    s = re.sub(r"\s*[-–—]?\s*(?:official|oficial)\s*(?:music|audio|video|channel|canal)?$", "", s, flags=re.I)
    s = re.sub(r"^(?:official|oficial)\s*", "", s, flags=re.I)
    s = re.sub(r"\s*(?:vevo|music)$", "", s, flags=re.I)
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


def parse_es_datetime(text: str) -> tuple[int, str]:
    """Devuelve (timestamp_ms, time_slot) desde una fecha de Google Takeout."""
    m = DATE_RE.search(text)
    if not m:
        return 0, "afternoon"
    day = int(m.group(1))
    mon_str = m.group(2).lower().rstrip(".")
    month = MONTHS_ES.get(mon_str) or MONTHS_ES.get(mon_str[:3], 1)
    year = int(m.group(3))
    hour = int(m.group(4))
    minute = int(m.group(5))
    second = int(m.group(6))
    tz_h = int(m.group(7)) if m.group(7) else -4
    tz_m = int(m.group(8)) if m.group(8) else 0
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


def read_music_library(base: str) -> list[dict]:
    path = os.path.join(base, "music (library and uploads)", "music library songs.csv")
    if not os.path.exists(path):
        return []
    # Fecha neutra (hace 20 días) para que los favoritos del CSV no eclipsen lo escuchado hoy
    neutral_liked_ms = int(time.time() * 1000) - 20 * 86_400_000
    favorites = []
    seen = set()
    with open(path, encoding="utf-8", errors="replace") as f:
        reader = csv.DictReader(f)
        for idx, row in enumerate(reader):
            vid = (row.get("ID de vídeo") or row.get("Video ID") or "").strip()
            title = (row.get("Song Title") or "").strip()
            album = (row.get("Album Title") or "").strip()
            artist = (row.get("Artist Name 1") or "").strip()
            if not vid or not title or vid in seen:
                continue
            seen.add(vid)
            favorites.append(make_track(vid, title, artist, album=album, liked_at=neutral_liked_ms - idx * 1000))
    return favorites


def read_subscriptions(base: str) -> list[dict]:
    path = os.path.join(base, "suscripciones", "suscripciones.csv")
    if not os.path.exists(path):
        return []
    subs = []
    with open(path, encoding="utf-8", errors="replace") as f:
        reader = csv.reader(f)
        headers = next(reader, None)
        for row in reader:
            if len(row) >= 3 and row[2].strip():
                subs.append({
                    "channelId": row[0].strip(),
                    "url": row[1].strip(),
                    "name": row[2].strip(),
                    "key": normalize_artist_key(row[2].strip()),
                })
    return subs


def read_playlists_meta(base: str) -> dict[str, list[str]]:
    pl_dir = os.path.join(base, "listas de reproducción")
    if not os.path.isdir(pl_dir):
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
    path = os.path.join(base, "historial", "historial-de-búsqueda.html")
    if not os.path.exists(path):
        return [], []
    with open(path, encoding="utf-8", errors="replace") as f:
        txt = f.read()
    ytm_searches = []
    yt_searches = []
    for cell in CELL_RE.findall(txt):
        if "De los anuncios de Google" in cell or "Google Ads" in cell:
            continue
        if "Buscaste" not in cell and "Searched for" not in cell:
            continue
        links = LINK_RE.findall(cell)
        if not links:
            continue
        query = html.unescape(links[0][1]).strip()
        if not query:
            continue
        ts_ms, slot = parse_es_datetime(cell)
        item = {"query": query, "at": ts_ms, "slot": slot}
        if ">YouTube Music<" in cell or "music.youtube.com" in cell:
            ytm_searches.append(item)
        else:
            yt_searches.append(item)
    return ytm_searches, yt_searches


def parse_watch_history(base: str, known_music_artists: set[str]):
    path = os.path.join(base, "historial", "historial-de-reproducciones.html")
    if not os.path.exists(path):
        raise FileNotFoundError(f"No se encontró {path}")

    with open(path, encoding="utf-8", errors="replace") as f:
        txt = f.read()

    raw_cells = CELL_RE.findall(txt)
    ads_count = 0
    deleted_count = 0
    events = []

    # Paso 1: extraer todos los eventos válidos y recopilar artistas de YT Music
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
        artist_clean = clean_artist_name(raw_artist)
        artist_key = normalize_artist_key(raw_artist)
        ts_ms, slot = parse_es_datetime(cell)
        is_ytm = ">YouTube Music<" in cell or "music.youtube.com" in cell
        is_short = "/shorts/" in links[0][0]

        if is_ytm and artist_key:
            ytm_artists.add(artist_key)

        events.append({
            "id": vid,
            "uid": f"youtube:{vid}",
            "title": title,
            "raw_artist": raw_artist,
            "artist": artist_clean or "YouTube",
            "artist_key": artist_key,
            "ts": ts_ms,
            "slot": slot,
            "is_ytm": is_ytm,
            "is_short": is_short,
        })

    # Paso 2: fusionar claves de artista sin espacios (ej. BillieEilishVEVO -> Billie Eilish)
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

    # Paso 3: clasificar música vs video normal
    music_events = []
    video_events = []
    video_catalog: dict[str, dict] = {}

    for ev in events:
        if ev["id"] not in video_catalog:
            video_catalog[ev["id"]] = ev
        if ev["is_ytm"]:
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


def recency_boost(ts_ms: int, now_ms: int) -> float:
    if not ts_ms:
        return 0.5
    age_days = max(0.0, (now_ms - ts_ms) / 86_400_000)
    if age_days <= 30:
        return 2.0
    if age_days <= 180:
        return 1.5
    if age_days <= 365:
        return 1.2
    if age_days <= 730:
        return 0.9
    return 0.65


def aggregate_events(events: list[dict], now_ms: int, max_tracks: int, max_artists: int):
    # Ordenar cronológicamente ascendente para detectar skips consecutivos
    ordered = sorted(events, key=lambda e: e["ts"])
    tracks_acc: dict[str, dict] = {}
    artists_acc: dict[str, dict] = {}
    tags_acc: dict[str, dict] = {}
    slots_acc: dict[str, Counter] = {"morning": Counter(), "afternoon": Counter(), "night": Counter()}

    skips_detected = 0
    plays_counted = 0

    for i, ev in enumerate(ordered):
        is_skip = False
        if i + 1 < len(ordered) and ev["ts"] > 0 and ordered[i + 1]["ts"] > 0:
            delta = ordered[i + 1]["ts"] - ev["ts"]
            if 0 < delta < SKIP_THRESHOLD_MS and ordered[i + 1]["uid"] != ev["uid"]:
                is_skip = True

        if is_skip:
            skips_detected += 1
        else:
            plays_counted += 1

        uid = ev["uid"]
        t_entry = tracks_acc.get(uid)
        if not t_entry:
            t_entry = {
                "plays": 0,
                "skips": 0,
                "lastAt": ev["ts"],
                "track": make_track(ev["id"], ev["title"], ev["artist"]),
            }
            tracks_acc[uid] = t_entry
        if is_skip:
            t_entry["skips"] += 1
        else:
            t_entry["plays"] += 1
        if ev["ts"] > t_entry["lastAt"]:
            t_entry["lastAt"] = ev["ts"]

        akey = ev["artist_key"]
        if akey and akey not in ("youtube", "artista desconocido"):
            a_entry = artists_acc.get(akey)
            if not a_entry:
                a_entry = {"name": ev["artist"], "plays": 0, "skips": 0, "lastAt": ev["ts"]}
                artists_acc[akey] = a_entry
            if is_skip:
                a_entry["skips"] += 1
            else:
                a_entry["plays"] += 1
                slots_acc[ev["slot"]][akey] += 1
            if ev["ts"] > a_entry["lastAt"]:
                a_entry["lastAt"] = ev["ts"]

        for tag in extract_title_tags(ev["title"]):
            tg = tags_acc.setdefault(tag, {"plays": 0, "skips": 0, "lastAt": 0})
            if is_skip:
                tg["skips"] += 1
            else:
                tg["plays"] += 1
            if ev["ts"] > tg["lastAt"]:
                tg["lastAt"] = ev["ts"]

    # Seleccionar top tracks y top artists combinando frecuencia + recencia
    def rank_track(item):
        v = item[1]
        net = max(0, v["plays"] - v["skips"] * 0.5)
        return (net + 0.5) * recency_boost(v["lastAt"], now_ms)

    def rank_artist(item):
        v = item[1]
        net = max(0, v["plays"] - v["skips"] * 0.4)
        return (net + 0.5) * recency_boost(v["lastAt"], now_ms)

    top_tracks = dict(sorted(tracks_acc.items(), key=rank_track, reverse=True)[:max_tracks])
    top_artists = dict(sorted(artists_acc.items(), key=rank_artist, reverse=True)[:max_artists])
    top_slots = {
        slot: dict(counter.most_common(MAX_SLOT_ARTISTS))
        for slot, counter in slots_acc.items()
    }

    # Historial reciente (más recientes primero, deduplicados)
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
        },
        "history": recent_history,
        "stats": {
            "total_events": len(events),
            "plays": plays_counted,
            "skips_detected": skips_detected,
            "unique_tracks": len(tracks_acc),
            "unique_artists": len(artists_acc),
        },
    }


def main():
    parser = argparse.ArgumentParser(description="Importa Google Takeout (YouTube + YT Music) a Sonora.")
    parser.add_argument("takeout_dir", help="Carpeta 'YouTube y YouTube Music' del Takeout")
    parser.add_argument("--out", default=None, help="Carpeta de salida para los JSON generados")
    args = parser.parse_args()

    base = os.path.abspath(args.takeout_dir)
    out_dir = os.path.abspath(args.out) if args.out else os.path.dirname(base)
    os.makedirs(out_dir, exist_ok=True)
    now_ms = int(time.time() * 1000)

    favorites = read_music_library(base)
    subs = read_subscriptions(base)
    playlists_raw = read_playlists_meta(base)
    ytm_searches, yt_searches = read_search_history(base)

    known_music_artists = {normalize_artist_key(f["artist"]) for f in favorites if f.get("artist")}
    music_events, video_events, video_catalog, parse_stats = parse_watch_history(base, known_music_artists)

    music_agg = aggregate_events(music_events, now_ms, MAX_TRACKS, MAX_ARTISTS)
    video_agg = aggregate_events(video_events, now_ms, MAX_TRACKS, MAX_ARTISTS)

    # Reforzar taste musical con favoritos de music library songs.csv
    m_taste = music_agg["taste"]
    for fav in favorites:
        akey = normalize_artist_key(fav["artist"])
        if akey:
            a = m_taste["artists"].setdefault(akey, {"name": fav["artist"], "plays": 0, "skips": 0, "lastAt": now_ms})
            a["plays"] += 3
            a["lastAt"] = max(a["lastAt"], now_ms)

    # Bono ligero por suscripciones a artistas musicales ya presentes en el perfil
    sub_music_matches = 0
    for sub in subs:
        k = sub["key"]
        if k and k in m_taste["artists"]:
            m_taste["artists"][k]["plays"] += 2
            sub_music_matches += 1

    # Mantener dentro de MAX_ARTISTS para que store.js no recorte al importar
    if len(m_taste["artists"]) > MAX_ARTISTS:
        m_taste["artists"] = dict(
            sorted(
                m_taste["artists"].items(),
                key=lambda item: (max(0, item[1]["plays"] - item[1]["skips"] * 0.4) + 0.5) * recency_boost(item[1]["lastAt"], now_ms),
                reverse=True,
            )[:MAX_ARTISTS]
        )

    # Reforzar tags con búsquedas explícitas en YT Music
    for s in ytm_searches:
        for tag in extract_title_tags(s["query"]):
            tg = m_taste["tags"].setdefault(tag, {"plays": 0, "skips": 0, "lastAt": 0})
            tg["plays"] += 1
            tg["lastAt"] = max(tg["lastAt"], s["at"])

    # Reconstruir playlists (musicales vs videos) usando metadatos del historial si existen
    music_playlists = []
    video_playlists = []
    music_pl_names = {"mtv"}

    for pl_name, vids in playlists_raw.items():
        tracks = []
        for vid in vids:
            ev = video_catalog.get(vid)
            if ev:
                tracks.append(make_track(vid, ev["title"], ev["artist"]))
            elif pl_name.lower() in music_pl_names:
                tracks.append(make_track(vid, f"Video {vid}", "YouTube"))
        if not tracks:
            continue
        pl_obj = {
            "id": f"takeout-{re.sub(r'[^a-z0-9]+', '-', pl_name.lower()).strip('-')}",
            "name": pl_name[:60],
            "createdAt": now_ms,
            "tracks": tracks,
        }
        if pl_name.lower() in music_pl_names:
            music_playlists.append(pl_obj)
        else:
            video_playlists.append(pl_obj)

    # 1) Respaldo importable directamente en Sonora hoy
    # Incluimos los favoritos de YT Music en offlineList para que al importar
    # Sonora ofrezca descargarlos sin conexión en el dispositivo (opcional).
    offline_list = [{**fav, "savedAt": fav.get("likedAt", now_ms)} for fav in favorites]
    sonora_music_backup = {
        "app": "Sonora",
        "version": 1,
        "exportedAt": now_ms,
        "source": "google-takeout-ytm+yt-music",
        "taste": m_taste,
        "favorites": favorites,
        "playlists": music_playlists,
        "history": music_agg["history"],
        "recentSearches": [s["query"] for s in ytm_searches[:25]],
        "offlineList": offline_list,
    }

    # 2) Perfil de YouTube normal (listo para el futuro módulo de videos)
    sonora_video_profile = {
        "app": "Sonora",
        "profileType": "youtube-videos",
        "version": 1,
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

    music_out = os.path.join(out_dir, "sonora-algoritmo-musica.json")
    video_out = os.path.join(out_dir, "sonora-algoritmo-videos.json")

    with open(music_out, "w", encoding="utf-8") as f:
        json.dump(sonora_music_backup, f, ensure_ascii=False, indent=2)

    with open(video_out, "w", encoding="utf-8") as f:
        json.dump(sonora_video_profile, f, ensure_ascii=False, indent=2)

    # Resumen legible
    ytm_only = sum(1 for e in music_events if e["origin"] == "ytm")
    yt_mus_only = sum(1 for e in music_events if e["origin"] == "yt_music_video")

    top_m_artists = sorted(m_taste["artists"].values(), key=lambda x: x["plays"], reverse=True)[:10]
    top_v_channels = sorted(video_agg["taste"]["artists"].values(), key=lambda x: x["plays"], reverse=True)[:10]

    print("=== EXTRACCIÓN COMPLETADA ===")
    print(f"Entradas totales HTML: {parse_stats['total_cells']}")
    print(f"Anuncios filtrados:    {parse_stats['ads_filtered']}")
    print(f"Eliminados/sin ID:     {parse_stats['deleted_filtered']}")
    print()
    print(f"[MÚSICA] -> {music_out}")
    print(f"  Eventos: {music_agg['stats']['total_events']} (YT Music: {ytm_only} | Música en YT normal: {yt_mus_only})")
    print(f"  Plays reales: {music_agg['stats']['plays']} | Skips detectados (<25s): {music_agg['stats']['skips_detected']}")
    print(f"  Guardados en perfil: {len(m_taste['tracks'])} canciones, {len(m_taste['artists'])} artistas")
    print(f"  Favoritos (YT Music Library): {len(favorites)} | Playlists: {len(music_playlists)} | Subs musicales cruzadas: {sub_music_matches}")
    print(f"  Tags detectados: { {k: v['plays'] for k, v in m_taste['tags'].items()} }")
    print("  Top 10 artistas musicales:", [(a["name"], a["plays"]) for a in top_m_artists])
    print()
    print(f"[VIDEOS NORMALES] -> {video_out}")
    print(f"  Eventos: {video_agg['stats']['total_events']} | Plays: {video_agg['stats']['plays']} | Skips (<25s): {video_agg['stats']['skips_detected']}")
    print(f"  Guardados en perfil: {len(video_agg['taste']['tracks'])} videos, {len(video_agg['taste']['artists'])} canales")
    print(f"  Suscripciones: {len(subs)} | Búsquedas YT: {len(yt_searches)} | Playlists: {len(video_playlists)}")
    print("  Top 10 canales de video:", [(c["name"], c["plays"]) for c in top_v_channels])


if __name__ == "__main__":
    main()
