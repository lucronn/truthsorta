import base64

import pytest
from pydantic import ValidationError

from app.images import MAX_INLINE_BYTES, image_identities, validate_images
from app.models import AnalyzeTextRequest

PNG = b"\x89PNG\r\n\x1a\nfixture"
PNG_URL = "data:image/png;base64," + base64.b64encode(PNG).decode()


def test_inline_and_https_inputs():
    result = AnalyzeTextRequest(post_text="", image_urls=[PNG_URL, "https://example.com/a.png#fragment"])
    assert result.image_urls[0] == PNG_URL
    assert result.image_urls[1] == "https://example.com/a.png"
    assert image_identities([PNG_URL])[0].startswith("image/png:")


@pytest.mark.parametrize("url", [
    "http://example.com/a.png", "https://user:secret@example.com/a.png",
    "https://127.0.0.1/a", "https://[::1]/a", "https://10.1.2.3/a",
    "https://localhost/a", "https://host.local/a", "https://127.1/a",
    "https://2130706433/a", "https://example.com/a b", "https://example.com/" + "x" * 2048,
    "data:image/gif;base64,R0lGODlh", "data:image/png;base64,broken!",
    "data:image/png;base64," + base64.b64encode(b"not png").decode(),
])
def test_rejects_invalid_images(url):
    with pytest.raises(ValidationError):
        AnalyzeTextRequest(post_text="", image_urls=[url])


def test_count_and_combined_decoded_limits():
    with pytest.raises(ValidationError):
        AnalyzeTextRequest(post_text="", image_urls=[PNG_URL] * 5)
    large = "data:image/png;base64," + base64.b64encode(b"\x89PNG\r\n\x1a\n" + b"0" * (MAX_INLINE_BYTES // 2)).decode()
    with pytest.raises(ValueError, match="Combined"):
        validate_images([large, large])


def test_inline_identity_uses_bytes():
    other = "data:image/png;base64," + base64.b64encode(PNG + b"changed").decode()
    assert image_identities([PNG_URL]) != image_identities([other])
