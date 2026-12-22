#!/usr/bin/env python3
"""Genera latest.json para GitHub Releases CDN (evita el límite de 60 req/h de api.github.com)."""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser(description="Genera latest.json para el auto-actualizador de Sonora.")
    parser.add_argument("--tag", required=True, help="Etiqueta del release, ej. v1.0.12")
    parser.add_argument("--repo", default="luiggiberaldi/sonora", help="Repositorio GitHub owner/name")
    parser.add_argument("--apk", default="", help="Nombre del archivo .apk publicado")
    parser.add_argument("--exe", default="", help="Nombre del archivo instalador .exe publicado")
    parser.add_argument("--notes", default="", help="Notas breves del release")
    parser.add_argument("--out", default="latest.json", help="Ruta de salida")
    args = parser.parse_args()

    tag = args.tag.strip()
    version = tag.lstrip("vV")
    base_dl = f"https://github.com/{args.repo}/releases/download/{tag}"

    assets: dict[str, str] = {}
    if args.apk:
        assets["apk"] = f"{base_dl}/{Path(args.apk).name}"
    if args.exe:
        assets["windowsExe"] = f"{base_dl}/{Path(args.exe).name}"

    payload = {
        "version": version,
        "tag": tag,
        "publishedAt": datetime.now(timezone.utc).isoformat(),
        "releaseUrl": f"https://github.com/{args.repo}/releases/tag/{tag}",
        "notes": args.notes.strip(),
        "assets": assets,
    }

    out_path = Path(args.out)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Generado {out_path} para {tag}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
