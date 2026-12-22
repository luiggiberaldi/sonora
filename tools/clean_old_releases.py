"""Limpia instaladores y APKs antiguos en dist/ (y opcionalmente en GitHub Releases),
conservando siempre solo la versión actual y la inmediatamente anterior (máx. 2).

Uso:
    python tools/clean_old_releases.py              # Limpia dist/ local (conserva 2)
    python tools/clean_old_releases.py --dry-run    # Muestra qué borraría sin borrar
    python tools/clean_old_releases.py --github     # También limpia GitHub Releases (conserva 2)
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DIST_DIR = ROOT / "dist"
KEEP_COUNT = 2

PATTERNS = [
    ("Windows Setup", re.compile(r"^Sonora-Setup-(\d+)\.(\d+)\.(\d+)\.exe$", re.IGNORECASE)),
    ("Android APK", re.compile(r"^Sonora-v(\d+)\.(\d+)\.(\d+)\.apk$", re.IGNORECASE)),
]


def parse_semver(match: re.Match[str]) -> tuple[int, int, int]:
    return (int(match.group(1)), int(match.group(2)), int(match.group(3)))


def clean_local_dist(keep: int = KEEP_COUNT, dry_run: bool = False) -> list[Path]:
    if not DIST_DIR.exists():
        return []
    removed: list[Path] = []
    for label, pattern in PATTERNS:
        matches: list[tuple[tuple[int, int, int], Path]] = []
        for entry in DIST_DIR.iterdir():
            if not entry.is_file():
                continue
            m = pattern.match(entry.name)
            if m:
                matches.append((parse_semver(m), entry))
        matches.sort(key=lambda item: item[0], reverse=True)
        to_keep = matches[:keep]
        to_delete = matches[keep:]
        print(f"[{label}] Conservados ({len(to_keep)}): {[p.name for _, p in to_keep]}")
        for _, path in to_delete:
            if dry_run:
                print(f"  [dry-run] Borraría: {path.name}")
            else:
                path.unlink(missing_ok=True)
                print(f"  [eliminado] {path.name}")
            removed.append(path)
    return removed


def clean_github_releases(keep: int = KEEP_COUNT, dry_run: bool = False) -> list[str]:
    proc = subprocess.run(
        ["gh", "release", "list", "--limit", "50", "--json", "tagName"],
        capture_output=True,
        text=True,
        check=False,
    )
    if proc.returncode != 0:
        print(f"[GitHub] No se pudieron listar releases: {proc.stderr.strip()}")
        return []
    items = json.loads(proc.stdout or "[]")
    semver_re = re.compile(r"^v(\d+)\.(\d+)\.(\d+)$")
    parsed: list[tuple[tuple[int, int, int], str]] = []
    for item in items:
        tag = str(item.get("tagName", ""))
        m = semver_re.match(tag)
        if m:
            parsed.append((parse_semver(m), tag))
    parsed.sort(key=lambda item: item[0], reverse=True)
    to_keep = [tag for _, tag in parsed[:keep]]
    to_delete = [tag for _, tag in parsed[keep:]]
    print(f"[GitHub] Conservados ({len(to_keep)}): {to_keep}")
    removed: list[str] = []
    for tag in to_delete:
        if dry_run:
            print(f"  [dry-run] Borraría release GitHub: {tag}")
        else:
            del_proc = subprocess.run(
                ["gh", "release", "delete", tag, "--yes"],
                capture_output=True,
                text=True,
                check=False,
            )
            if del_proc.returncode == 0:
                print(f"  [eliminado] Release GitHub {tag}")
            else:
                print(f"  [aviso] No se pudo borrar {tag}: {del_proc.stderr.strip()}")
                continue
        removed.append(tag)
    return removed


def main() -> int:
    parser = argparse.ArgumentParser(description="Conserva solo el release actual y el anterior.")
    parser.add_argument("--keep", type=int, default=KEEP_COUNT, help="Cantidad de versiones a conservar (default: 2)")
    parser.add_argument("--dry-run", action="store_true", help="Solo muestra qué se borraría")
    parser.add_argument("--github", action="store_true", help="Limpia también releases antiguos en GitHub")
    args = parser.parse_args()

    keep = max(2, args.keep)
    clean_local_dist(keep=keep, dry_run=args.dry_run)
    if args.github:
        clean_github_releases(keep=keep, dry_run=args.dry_run)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
