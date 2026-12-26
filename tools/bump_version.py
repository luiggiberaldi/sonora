#!/usr/bin/env python3
"""Sincroniza la versión de Sonora en package.json, js/config.js, server/app.py y android/app/build.gradle.kts."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")


def read_versions() -> dict[str, str]:
    versions: dict[str, str] = {}
    pkg_path = ROOT / "package.json"
    if pkg_path.exists():
        versions["package.json"] = str(json.loads(pkg_path.read_text(encoding="utf-8")).get("version") or "")
    for rel in ("js/config.js", "android/app/src/main/assets/www/js/config.js"):
        p = ROOT / rel
        if p.exists():
            m = re.search(r'export const APP_VERSION = "([^"]+)";', p.read_text(encoding="utf-8"))
            versions[rel] = m.group(1) if m else ""
    srv_path = ROOT / "server" / "app.py"
    if srv_path.exists():
        m = re.search(r'APP_VERSION\s*=\s*"([^"]+)"', srv_path.read_text(encoding="utf-8"))
        versions["server/app.py"] = m.group(1) if m else ""
    gradle_path = ROOT / "android" / "app" / "build.gradle.kts"
    if gradle_path.exists():
        m = re.search(r'versionName\s*=\s*"([^"]+)"', gradle_path.read_text(encoding="utf-8"))
        versions["android/app/build.gradle.kts"] = m.group(1) if m else ""
    iss_path = ROOT / "instalador-windows.iss"
    if iss_path.exists():
        m = re.search(r'#define\s+MyAppVersion\s+"([^"]+)"', iss_path.read_text(encoding="utf-8"))
        versions["instalador-windows.iss"] = m.group(1) if m else ""
    return versions


def check_versions() -> int:
    versions = read_versions()
    unique = set(versions.values())
    for k, v in versions.items():
        print(f"  {k}: {v or '(sin versión)'}")
    if len(unique) == 1 and next(iter(unique)):
        print(f"[ok] Todas las versiones están alineadas en {next(iter(unique))}.")
        return 0
    print("[error] Discrepancia de versiones detectada.")
    return 1


def main() -> int:
    if len(sys.argv) == 2 and sys.argv[1] == "--check":
        return check_versions()
    if len(sys.argv) != 2 or not SEMVER_RE.match(sys.argv[1].lstrip("v")):
        print("Uso: python tools/bump_version.py <version> | --check")
        print("Ejemplo: python tools/bump_version.py 1.4.2")
        return 1

    version = sys.argv[1].lstrip("v")

    # 1. package.json
    pkg_path = ROOT / "package.json"
    if pkg_path.exists():
        pkg = json.loads(pkg_path.read_text(encoding="utf-8"))
        pkg["version"] = version
        pkg_path.write_text(json.dumps(pkg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"[ok] package.json -> {version}")

    # 2. js/config.js y su copia embebida en Android
    for rel in ("js/config.js", "android/app/src/main/assets/www/js/config.js"):
        cfg_path = ROOT / rel
        if cfg_path.exists():
            cfg = cfg_path.read_text(encoding="utf-8")
            new_cfg, count = re.subn(
                r'(export const APP_VERSION = ")[^"]+(";)',
                rf"\g<1>{version}\g<2>",
                cfg,
                count=1,
            )
            if count != 1:
                print(f"[warn] No se encontró APP_VERSION en {rel}")
            else:
                cfg_path.write_text(new_cfg, encoding="utf-8")
                print(f"[ok] {rel} -> {version}")

    # 3. server/app.py
    srv_path = ROOT / "server" / "app.py"
    if srv_path.exists():
        srv = srv_path.read_text(encoding="utf-8")
        new_srv, count = re.subn(
            r'(APP_VERSION\s*=\s*")[^"]+(")',
            rf"\g<1>{version}\g<2>",
            srv,
            count=1,
        )
        if count != 1:
            print("[warn] No se encontró APP_VERSION en server/app.py")
        else:
            srv_path.write_text(new_srv, encoding="utf-8")
            print(f"[ok] server/app.py -> {version}")

    # 4. android/app/build.gradle.kts (actualiza versionName y garantiza versionCode estrictamente creciente)
    gradle_path = ROOT / "android" / "app" / "build.gradle.kts"
    if gradle_path.exists():
        gradle = gradle_path.read_text(encoding="utf-8")
        code_match = re.search(r"versionCode\s*=\s*(\d+)", gradle)
        old_code = int(code_match.group(1)) if code_match else 0
        major, minor, patch = (int(part) for part in version.split("."))
        semver_code = major * 10000 + minor * 100 + patch
        next_code = max(old_code + 1, semver_code)
        gradle = re.sub(r"versionCode\s*=\s*\d+", f"versionCode = {next_code}", gradle, count=1)
        gradle = re.sub(r'versionName\s*=\s*"[^"]+"', f'versionName = "{version}"', gradle, count=1)
        gradle_path.write_text(gradle, encoding="utf-8")
        print(f"[ok] android/app/build.gradle.kts -> versionName={version}, versionCode={next_code}")

    # 5. instalador-windows.iss
    iss_path = ROOT / "instalador-windows.iss"
    if iss_path.exists():
        iss = iss_path.read_text(encoding="utf-8")
        new_iss, count = re.subn(
            r'(#define\s+MyAppVersion\s+")[^"]+(")',
            rf"\g<1>{version}\g<2>",
            iss,
            count=1,
        )
        if count != 1:
            print("[warn] No se encontró MyAppVersion en instalador-windows.iss")
        else:
            iss_path.write_text(new_iss, encoding="utf-8")
            print(f"[ok] instalador-windows.iss -> {version}")

    print("\nSiguientes comandos para publicar la nueva versión (APK + Windows):")
    print("  git add package.json js/config.js server/app.py android/app/build.gradle.kts instalador-windows.iss")
    print(f'  git commit -m "chore(release): v{version}"')
    print(f"  git tag v{version}")
    print("  git push origin main --tags")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
