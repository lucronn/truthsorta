import os

import pytest

from app.errors import ServiceError
from app.settings import get_settings, load_environment


def test_openai_default_even_with_gemini(monkeypatch):
    monkeypatch.delenv("AGENT_PROVIDER")
    monkeypatch.delenv("AGENT_MODEL")
    monkeypatch.setenv("GEMINI_API_KEY", "other-test-key")
    settings = get_settings()
    assert (settings.provider, settings.model) == ("openai", "gpt-6.1-terra")
    assert settings.reasoning == "none"
    assert settings.api_key == "offline-test-key"
    assert "offline-test-key" not in repr(settings)


def test_missing_key_does_not_change_provider(monkeypatch):
    monkeypatch.delenv("OPENAI_API_KEY")
    monkeypatch.setenv("GEMINI_API_KEY", "other-test-key")
    settings = get_settings()
    assert not settings.configured
    assert settings.provider == "openai"
    assert settings.model == "gpt-6.1-terra"


def test_explicit_gemini(monkeypatch):
    monkeypatch.setenv("AGENT_PROVIDER", "gemini")
    monkeypatch.delenv("AGENT_MODEL")
    monkeypatch.setenv("GEMINI_API_KEY", "other-test-key")
    assert get_settings().model == "gemini-2.5-flash-lite"
    assert get_settings().api_key == "other-test-key"


def test_local_environment_precedence(monkeypatch, tmp_path):
    env = tmp_path / "fixture.env"
    env.write_text("AGENT_MODEL=file-model\nAGENT_MAX_COMMENTS=7\n")
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "0")
    monkeypatch.delenv("AGENT_MAX_COMMENTS", raising=False)
    load_environment(env)
    assert get_settings().model == "gpt-6.1-terra"
    assert get_settings().max_comments == 7
    # dotenv wrote this field; ensure it is removed after this test.
    os.environ.pop("AGENT_MAX_COMMENTS", None)


@pytest.mark.parametrize("field,value", [("AGENT_TIMEOUT_SEC", "nan"), ("AGENT_HARM_BATCH", "0"), ("AGENT_PROVIDER", "secret-invalid-value"), ("AGENT_BASE_URL", "https://user:secret@example.com")])
def test_invalid_settings_are_redacted(monkeypatch, field, value):
    monkeypatch.setenv(field, value)
    with pytest.raises(ServiceError) as exc:
        get_settings()
    assert exc.value.code == "configuration_error"
    assert value not in str(exc.value)
