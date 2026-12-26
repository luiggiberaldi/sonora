"""Sonora v1.0.0 — lanzador de escritorio portable para Windows (.exe).

Arranca el backend FastAPI en segundo plano (puerto 8787 o uno libre si está ocupado)
y abre Sonora en una ventana nativa usando Edge WebView2 (con persistencia en
%LOCALAPPDATA%/Sonora/webview para conservar algoritmo, listas y descargas offline).
Si WebView2 no estuviera disponible en una PC antigua, abre el navegador por defecto.
"""

from __future__ import annotations

import json
import logging
import os
import shutil
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from email.utils import parsedate_to_datetime
from pathlib import Path

import re
import uvicorn

from server.app import APP_VERSION as _SERVER_APP_VERSION, DATA_DIR, ROOT_DIR, app


def _resolve_runtime_version() -> str:
    try:
        cfg = (ROOT_DIR / "js" / "config.js").read_text(encoding="utf-8", errors="ignore")
        m = re.search(r'export\s+const\s+APP_VERSION\s*=\s*"([^"]+)"', cfg)
        if m and m.group(1):
            return m.group(1).strip()
    except OSError:
        pass
    return _SERVER_APP_VERSION


APP_VERSION = _resolve_runtime_version()


def _is_sonora_running(url: str) -> bool:
    try:
        with urllib.request.urlopen(f"{url}/api/health", timeout=0.8) as resp:
            if resp.status != 200:
                return False
            import json
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
            return bool(isinstance(data, dict) and data.get("ok") is True)
    except Exception:
        return False


def _pick_port(preferred: int = 8787) -> int:
    for port in (preferred, 0):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("0.0.0.0", port))
                return sock.getsockname()[1]
            except OSError:
                continue
    return preferred


def _wait_for_server(url: str, timeout: float = 8.0) -> bool:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with urllib.request.urlopen(f"{url}/api/health", timeout=0.6) as resp:
                if resp.status == 200:
                    return True
        except Exception:
            time.sleep(0.12)
    return False


def _configure_logging() -> None:
    if sys.stdout is None:
        sys.stdout = open(os.devnull, "w", encoding="utf-8")
    if sys.stderr is None:
        sys.stderr = open(os.devnull, "w", encoding="utf-8")
    log_dir = DATA_DIR / "logs"
    try:
        log_dir.mkdir(parents=True, exist_ok=True)
        logging.basicConfig(
            filename=str(log_dir / "sonora.log"),
            level=logging.WARNING,
            format="%(asctime)s %(levelname)s %(name)s: %(message)s",
        )
    except OSError:
        logging.basicConfig(level=logging.WARNING)
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("httpcore").setLevel(logging.WARNING)


def _purge_stale_webview_http_cache(storage_dir: Path) -> None:
    """Al cambiar de versión, limpia solo la caché HTTP/bytecode de WebView2.
    Nunca toca Local Storage, IndexedDB ni CacheStorage (favoritos, listas, gustos ni descargas offline).
    """
    marker = DATA_DIR / "last_app_version.txt"
    try:
        prev = marker.read_text(encoding="utf-8").strip() if marker.exists() else ""
    except OSError:
        prev = ""
    if prev == APP_VERSION:
        return
    default_profile = storage_dir / "EBWebView" / "Default"
    for rel in ("Cache", "Code Cache", "GPUCache"):
        target = default_profile / rel
        if target.exists():
            shutil.rmtree(target, ignore_errors=True)
    try:
        marker.write_text(APP_VERSION, encoding="utf-8")
    except OSError:
        pass


def _extract_cookies_to_netscape(raw_cookies: list) -> tuple[str, int, set[str]]:
    """Convierte cookies de pywebview (SimpleCookie) a formato Netscape cookies.txt."""
    lines = ["# Netscape HTTP Cookie File"]
    names: set[str] = set()
    far_expiry = int(time.time()) + 365 * 24 * 3600
    for item in raw_cookies or []:
        try:
            entries = item.items() if hasattr(item, "items") else []
        except Exception:
            continue
        for name, morsel in entries:
            key = str(name or "").strip()
            val = str(getattr(morsel, "value", "") or "").strip()
            if not key or "\n" in val or "\r" in val:
                continue
            domain = str(morsel.get("domain") or ".youtube.com").strip() or ".youtube.com"
            if not domain.startswith("."):
                domain = "." + domain
            path = str(morsel.get("path") or "/").strip() or "/"
            secure = "TRUE" if morsel.get("secure") else "FALSE"
            exp_raw = str(morsel.get("expires") or "").strip()
            exp_ts = far_expiry
            if exp_raw:
                try:
                    dt = parsedate_to_datetime(exp_raw)
                    ts = int(dt.timestamp())
                    if ts > 0:
                        exp_ts = ts
                except Exception:
                    pass
            prefix = "#HttpOnly_" if morsel.get("httponly") else ""
            lines.append(f"{prefix}{domain}\tTRUE\t{path}\t{secure}\t{exp_ts}\t{key}\t{val}")
            names.add(key)
    return "\n".join(lines) + "\n", len(names), names


def _has_auth_youtube_cookies(names: set[str]) -> bool:
    has_auth = bool(names & {"SAPISID", "__Secure-3PAPISID", "SID"})
    has_login = bool(names & {"LOGIN_INFO", "HSID", "SSID"})
    return has_auth and has_login


_ES_CONTINUOUS = 0x80000000
_ES_SYSTEM_REQUIRED = 0x00000001


def _set_windows_system_awake(active: bool) -> bool:
    """Evita que Windows suspenda el equipo mientras suena música (permite apagar pantalla)."""
    if sys.platform != "win32":
        return False
    try:
        import ctypes

        flags = _ES_CONTINUOUS | (_ES_SYSTEM_REQUIRED if active else 0)
        return bool(ctypes.windll.kernel32.SetThreadExecutionState(flags))
    except Exception as exc:
        logging.debug("No se pudo actualizar SetThreadExecutionState: %s", exc)
        return False


def _configure_webview2_anti_throttle() -> None:
    """Desactiva el ahorro agresivo de Edge WebView2 cuando la ventana se minimiza u oculta."""
    env_key = "WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"
    required_flags = (
        "--disable-background-timer-throttling",
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
    )
    current = os.environ.get(env_key, "").strip()
    parts = current.split() if current else []
    for flag in required_flags:
        if flag not in parts:
            parts.append(flag)
    os.environ[env_key] = " ".join(parts)


class _DesktopBridge:
    """Puente nativo entre la interfaz web y WebView2 en Windows (.exe)."""

    def __init__(self, main_win_ref: list) -> None:
        self._main_win_ref = main_win_ref
        self._login_lock = threading.Lock()
        self._login_win = None
        self._prev_size: tuple[int, int] | None = None

    def set_playback_active(self, active: bool) -> dict:
        flag = bool(active)
        ok = _set_windows_system_awake(flag)
        return {"ok": ok, "active": flag}

    def set_always_on_top(self, enabled: bool, compact: bool = False) -> dict:
        win = self._main_win_ref[0] if self._main_win_ref else None
        if win is None:
            return {"ok": False}
        flag = bool(enabled)
        try:
            win.on_top = flag
            if flag and compact:
                try:
                    self._prev_size = (int(win.width), int(win.height))
                except Exception:
                    self._prev_size = (1240, 800)
                win.resize(480, 320)
            elif not flag and self._prev_size:
                w, h = self._prev_size
                self._prev_size = None
                win.resize(max(900, w), max(640, h))
            return {"ok": True, "on_top": flag}
        except Exception as exc:
            logging.warning("No se pudo cambiar modo siempre encima: %s", exc)
            return {"ok": False, "error": str(exc)}

    def _notify_cookies(self, ok: bool, count: int, message: str = "") -> None:
        win = self._main_win_ref[0] if self._main_win_ref else None
        if win is None:
            return
        payload = json.dumps({"ok": ok, "cookie_count": count, "message": message}, ensure_ascii=False)
        try:
            win.evaluate_js(
                f"window.dispatchEvent(new CustomEvent('sonora:cookies-changed', {{ detail: {payload} }}));"
            )
        except Exception:
            pass

    def open_youtube_login(self) -> dict:
        import webview

        with self._login_lock:
            if self._login_win is not None:
                try:
                    self._login_win.show()
                    return {"ok": True, "already_open": True}
                except Exception:
                    self._login_win = None

            captured = {"done": False}
            login_win = webview.create_window(
                title="Iniciar sesión en YouTube — Sonora",
                url="https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
                width=520,
                height=680,
                min_size=(400, 520),
                background_color="#0a0b0e",
                on_top=True,
            )
            self._login_win = login_win

            def _try_capture(require_auth: bool = True) -> bool:
                if captured["done"]:
                    return True
                try:
                    cur_url = str(login_win.get_current_url() or "")
                except Exception:
                    cur_url = ""
                if require_auth and ("youtube.com" not in cur_url or "accounts.google.com" in cur_url):
                    return False
                try:
                    raw = login_win.get_cookies() or []
                except Exception:
                    return False
                content, count, names = _extract_cookies_to_netscape(raw)
                if count == 0 or (require_auth and not _has_auth_youtube_cookies(names)):
                    return False
                try:
                    DATA_DIR.mkdir(parents=True, exist_ok=True)
                    (DATA_DIR / "cookies.txt").write_text(content, encoding="utf-8")
                    captured["done"] = True
                    self._notify_cookies(True, count, f"Sesión de YouTube conectada ({count} cookies).")
                    try:
                        login_win.destroy()
                    except Exception:
                        pass
                    return True
                except Exception as exc:
                    logging.warning("No se pudo guardar cookies.txt desde WebView2: %s", exc)
                    return False

            def _on_loaded() -> None:
                threading.Thread(target=_try_capture, args=(True,), daemon=True).start()

            def _on_closed() -> None:
                with self._login_lock:
                    self._login_win = None

            login_win.events.loaded += _on_loaded
            login_win.events.closed += _on_closed
            return {"ok": True}


def main() -> None:
    _configure_logging()
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    storage_dir = DATA_DIR / "webview"
    storage_dir.mkdir(parents=True, exist_ok=True)
    _purge_stale_webview_http_cache(storage_dir)

    preferred = int(os.environ.get("SONORA_PORT", "8787") or 8787)
    preferred_url = f"http://127.0.0.1:{preferred}"
    server = None
    server_thread = None

    if _is_sonora_running(preferred_url):
        # Ya hay una instancia de Sonora en el puerto habitual: reutilizamos el mismo
        # origen para que el WebView vea siempre la misma biblioteca, listas y descargas.
        port = preferred
        local_url = preferred_url
    else:
        port = _pick_port(preferred)
        os.environ["SONORA_PORT"] = str(port)
        local_url = f"http://127.0.0.1:{port}"

        config = uvicorn.Config(
            app,
            host="0.0.0.0",
            port=port,
            loop="asyncio",
            http="h11",
            ws="none",
            log_level="warning",
            log_config=None,
            access_log=False,
        )
        server = uvicorn.Server(config)

        def _run_server() -> None:
            try:
                server.run()
            except Exception:
                logging.exception("Error fatal arrancando uvicorn")

        server_thread = threading.Thread(target=_run_server, name="sonora-api", daemon=True)
        server_thread.start()

        _wait_for_server(local_url, timeout=8.0)

    opened_native = False
    try:
        _configure_webview2_anti_throttle()
        import webview

        main_win_ref: list = []
        bridge = _DesktopBridge(main_win_ref)
        main_win = webview.create_window(
            title=f"Sonora v{APP_VERSION}",
            url=local_url,
            js_api=bridge,
            width=1240,
            height=800,
            min_size=(360, 260),
            background_color="#0a0b0e",
            text_select=False,
        )
        main_win_ref.append(main_win)
        opened_native = True
        webview.start(
            gui="edgechromium",
            private_mode=False,
            storage_path=str(storage_dir),
        )
    except Exception as exc:
        logging.warning("WebView2 no disponible (%s); abriendo en navegador.", exc)
        if not opened_native:
            webbrowser.open(local_url)
            if server_thread is not None:
                try:
                    while server_thread.is_alive():
                        time.sleep(0.5)
                except KeyboardInterrupt:
                    pass
    finally:
        _set_windows_system_awake(False)
        if server is not None:
            server.should_exit = True
        if server_thread is not None:
            server_thread.join(timeout=2.5)


if __name__ == "__main__":
    main()
