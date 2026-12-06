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


def seed_historical_result(store, claim, value, kind):
    """Install a pre-editor archive fixture through the underlying SQLite cache."""
    from app.cache import ResultCache
    return ResultCache.complete(store, claim, value, kind)


@pytest.fixture(autouse=True)
def offline_card_editor(monkeypatch):
    from app import card_review
    from app.evidence import EvidenceBundle
    blank = dict(queries=[], checked_limits=[], summary=None, explanation=None, claims=None, content_harm=None,
                 rhetorical_postures=None, screenshot_transcripts=None)
    def approve(payload, images):
        gaps = payload.get("gaps_to_research", {})
        if gaps and not payload.get("research_complete"):
            return card_review.EditorialDecision(action="research", **{**blank, "queries": ["Fixture archive records"]})
        limits = [dict(claim_index=int(i), query_index=0, reviewed_passages=[]) for i in gaps]
        return card_review.EditorialDecision(action="approve", **{**blank, "checked_limits": limits})
    monkeypatch.setattr(card_review, "_ask", approve)
    monkeypatch.setattr(card_review, "_research_sources", lambda q: EvidenceBundle())
