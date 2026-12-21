#!/usr/bin/env python3
"""Sincroniza la versión de Sonora en package.json, js/config.js y android/app/build.gradle.kts."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SEMVER_RE = re.compile(r"^\d+\.\d+\.\d+$")


def main() -> int:
    if len(sys.argv) != 2 or not SEMVER_RE.match(sys.argv[1].lstrip("v")):
        print("Uso: python tools/bump_version.py <version>")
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

    # 2. js/config.js
    cfg_path = ROOT / "js" / "config.js"
    if cfg_path.exists():
        cfg = cfg_path.read_text(encoding="utf-8")
        new_cfg, count = re.subn(
            r'(export const APP_VERSION = ")[^"]+(";)',
            rf"\g<1>{version}\g<2>",
            cfg,
            count=1,
        )
        if count != 1:
            print("[warn] No se encontró APP_VERSION en js/config.js")
        else:
            cfg_path.write_text(new_cfg, encoding="utf-8")
            print(f"[ok] js/config.js -> {version}")

    # 3. android/app/build.gradle.kts (actualiza versionName e incrementa versionCode)
    gradle_path = ROOT / "android" / "app" / "build.gradle.kts"
    if gradle_path.exists():
        gradle = gradle_path.read_text(encoding="utf-8")
        code_match = re.search(r"versionCode\s*=\s*(\d+)", gradle)
        next_code = int(code_match.group(1)) + 1 if code_match else 1
        gradle = re.sub(r"versionCode\s*=\s*\d+", f"versionCode = {next_code}", gradle, count=1)
        gradle = re.sub(r'versionName\s*=\s*"[^"]+"', f'versionName = "{version}"', gradle, count=1)
        gradle_path.write_text(gradle, encoding="utf-8")
        print(f"[ok] android/app/build.gradle.kts -> versionName={version}, versionCode={next_code}")

    print("\nSiguientes comandos para publicar la nueva versión (APK + Electron):")
    print(f'  git add package.json js/config.js android/app/build.gradle.kts')
    print(f'  git commit -m "chore(release): v{version}"')
    print(f"  git tag v{version}")
    print("  git push origin main --tags")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
