import pytest


@pytest.fixture(autouse=True)
def _api_key(monkeypatch):
    monkeypatch.setenv("TINYFISH_API_KEY", "test-key")
