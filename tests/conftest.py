"""Offline tests: never load project credentials or connect to external services."""
import os
import socket

import pytest

# Run before importing any application module during collection.
os.environ["PYTHON_DOTENV_DISABLED"] = "1"
for name in tuple(os.environ):
    if name.startswith(("TRUTH_", "VITE_OAUTH_", "AGENT_", "OPENAI_", "GEMINI_", "AI_GATEWAY_", "REVIEW_", "FACTCHECK_")) or name in {"CRON_SECRET", "CORS_ALLOW_ORIGINS"}:
        os.environ.pop(name, None)


@pytest.fixture(autouse=True)
def isolated_environment(monkeypatch, tmp_path):
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "1")
    monkeypatch.setenv("AGENT_CACHE_PATH", str(tmp_path / "cache" / "scores.sqlite3"))
    monkeypatch.setenv("OPENAI_API_KEY", "offline-test-key")
    monkeypatch.setenv("AGENT_PROVIDER", "openai")
    monkeypatch.setenv("AGENT_MODEL", "gpt-6.1-terra")

    original_connect = socket.socket.connect

    def offline_connect(sock, address):
        if sock.family in (socket.AF_INET, socket.AF_INET6):
            raise AssertionError("Unexpected network connection in offline test")
        return original_connect(sock, address)

    monkeypatch.setattr(socket.socket, "connect", offline_connect)
    import sys
    if "app.settings" in sys.modules:
        sys.modules["app.settings"].get_settings.cache_clear()
    if "app.session" in sys.modules:
        session = sys.modules["app.session"]
        for name, value in {"_access_token": None, "_obtained_at": None, "_last_error": None, "_retry_after": 0, "_bootstrap_used": False}.items():
            monkeypatch.setattr(session, name, value)
    yield
    if "app.settings" in sys.modules:
        sys.modules["app.settings"].get_settings.cache_clear()
