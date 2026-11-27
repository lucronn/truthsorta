import os
import socket

import pytest


def test_network_is_blocked():
    with socket.socket() as sock:
        with pytest.raises(AssertionError, match="Unexpected network"):
            sock.connect(("127.0.0.1", 443))


def test_real_credentials_are_not_loaded():
    assert os.environ["PYTHON_DOTENV_DISABLED"] == "1"
    assert os.environ["OPENAI_API_KEY"] == "offline-test-key"
    assert "TRUTH_PASSWORD" not in os.environ
