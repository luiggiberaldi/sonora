"""Sonora v1.0.0 — lanzador de escritorio portable para Windows (.exe).

Arranca el backend FastAPI en segundo plano (puerto 8787 o uno libre si está ocupado)
y abre Sonora en una ventana nativa usando Edge WebView2 (con persistencia en
%LOCALAPPDATA%/Sonora/webview para conservar algoritmo, listas y descargas offline).
Si WebView2 no estuviera disponible en una PC antigua, abre el navegador por defecto.
"""

from __future__ import annotations

import logging
import os
import shutil
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

import uvicorn

from server.app import APP_VERSION, DATA_DIR, app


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
        import webview

        webview.create_window(
            title=f"Sonora v{APP_VERSION}",
            url=local_url,
            width=1240,
            height=800,
            min_size=(400, 600),
            background_color="#0a0b0e",
            text_select=False,
        )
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
        if server is not None:
            server.should_exit = True
        if server_thread is not None:
            server_thread.join(timeout=2.5)


if __name__ == "__main__":
    main()
