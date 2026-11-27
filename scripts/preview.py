#!/usr/bin/env python3
"""Manage the macOS local reader preview independently of terminal sessions."""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import plistlib
import shutil
import socket
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.request import ProxyHandler, build_opener

ROOT = Path(__file__).resolve().parent.parent
RUNTIME = ROOT / "data" / "preview"
DOMAIN = f"gui/{os.getuid()}"
PORTS = {"api": 18787, "web": 5173}
URLS = {"api": "http://127.0.0.1:18787/health", "web": "http://127.0.0.1:5173/"}
OPENER = build_opener(ProxyHandler({}))


def label(name: str) -> str:
    return f"{DOMAIN}/local.truth-trump-feed.preview.{name}"


def launchctl(*args: str) -> subprocess.CompletedProcess:
    # Do not print launchd environments or raw service logs (may contain secrets).
    return subprocess.run(["/bin/launchctl", *args], capture_output=True, text=True)


def loaded(name: str) -> bool:
    return launchctl("print", label(name)).returncode == 0


def healthy(url: str) -> bool:
    try:
        with OPENER.open(url, timeout=2) as response:
            return response.status == 200
    except (URLError, OSError):
        return False


def status() -> bool:
    ready = True
    for name, url in URLS.items():
        running = loaded(name)
        ok = running and healthy(url)
        print(f"{name}: {'ready' if ok else 'starting/unavailable' if running else 'stopped'} ({url})")
        ready = ready and ok
    proxy = healthy("http://127.0.0.1:5173/api/health") if ready else False
    print(f"API proxy: {'ready' if proxy else 'unavailable'}")
    return ready and proxy


def start() -> None:
    python = ROOT / ".venv" / "bin" / "python"
    vite = ROOT / "web" / "node_modules" / "vite" / "bin" / "vite.js"
    node = shutil.which("node")
    if not python.is_file() or not vite.is_file() or not node:
        raise RuntimeError("Install the Python venv, web dependencies and Node before starting the preview.")
    if launchctl("print", DOMAIN).returncode:
        raise RuntimeError("A logged-in macOS desktop session is required for this preview manager.")
    # Check both ports before starting anything. Never kill an unrelated listener.
    for name, port in PORTS.items():
        if not loaded(name):
            with socket.socket() as probe:
                # Match the servers: recently closed connections may remain in
                # TIME_WAIT after a restart, but active listeners still conflict.
                probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
                try:
                    probe.bind(("127.0.0.1", port))
                except OSError:
                    raise RuntimeError(f"Port {port} is occupied outside the managed preview. Free it before starting.") from None
    RUNTIME.mkdir(parents=True, exist_ok=True, mode=0o700)
    RUNTIME.chmod(0o700)
    services = {
        "api": ([str(python), "-m", "uvicorn", "app.main:app", "--host", "127.0.0.1",
                 "--port", "18787", "--no-access-log"], ROOT, {}),
        "web": ([node, str(vite), "--host", "127.0.0.1", "--port", "5173", "--strictPort"],
                ROOT / "web", {"API_PROXY_TARGET": "http://127.0.0.1:18787"}),
    }
    for name, (args, cwd, env) in services.items():
        if loaded(name):
            continue
        log = RUNTIME / f"{name}.log"
        log.touch(mode=0o600)
        log.chmod(0o600)
        path = RUNTIME / f"{name}.plist"
        path.write_bytes(plistlib.dumps({
            "Label": label(name).split("/")[-1], "ProgramArguments": args,
            "WorkingDirectory": str(cwd), "EnvironmentVariables": env,
            "RunAtLoad": True, "KeepAlive": True, "ThrottleInterval": 5,
            "StandardOutPath": str(log), "StandardErrorPath": str(log), "Umask": 0o077,
        }))
        path.chmod(0o600)
        if launchctl("bootstrap", DOMAIN, str(path)).returncode:
            raise RuntimeError(f"Could not start the {name} preview job; inspect {RUNTIME} locally.")
    deadline = time.monotonic() + 20
    while time.monotonic() < deadline:
        if all(healthy(url) for url in URLS.values()) and healthy("http://127.0.0.1:5173/api/health"):
            status()
            print("Open http://127.0.0.1:5173 — services remain running after this command exits.")
            return
        time.sleep(0.5)
    status()
    raise RuntimeError(f"Preview did not become ready; inspect logs in {RUNTIME} locally.")


def stop() -> None:
    for name in ("web", "api"):
        if loaded(name):
            if launchctl("bootout", label(name)).returncode:
                raise RuntimeError(f"Could not stop the {name} preview job.")
            deadline = time.monotonic() + 10
            while loaded(name) and time.monotonic() < deadline:
                time.sleep(0.1)
            if loaded(name):
                raise RuntimeError(f"The {name} preview job is still stopping.")
        print(f"{name}: stopped")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=("start", "stop", "restart", "status"))
    args = parser.parse_args()
    if sys.platform != "darwin":
        parser.error("This manager uses macOS launchd; see web/README.md for manual startup elsewhere.")
    try:
        if args.action in {"stop", "restart"}:
            stop()
        if args.action in {"start", "restart"}:
            start()
        if args.action == "status":
            return 0 if status() else 1
    except (RuntimeError, OSError) as exc:
        print(str(exc), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
