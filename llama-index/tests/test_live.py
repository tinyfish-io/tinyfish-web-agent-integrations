"""Live checks against the TinyFish API. Run with: make live_test"""

import os

import pytest

from llama_index.tools.tinyfish import TinyFishToolSpec

pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(
        not os.environ.get("TINYFISH_API_KEY"), reason="TINYFISH_API_KEY not set"
    ),
]


def test_live_search() -> None:
    docs = TinyFishToolSpec().tinyfish_search(
        "Frank Herbert Dune first published", include_domains=["wikipedia.org"]
    )
    assert docs
    assert all("wikipedia.org" in d.metadata["url"] for d in docs)
    assert any("1965" in d.text for d in docs)


async def test_live_search_async() -> None:
    docs = await TinyFishToolSpec().atinyfish_search("python 3.13 release notes")
    assert docs and docs[0].metadata["url"].startswith("http")


def test_live_fetch() -> None:
    docs = TinyFishToolSpec().tinyfish_fetch(["https://example.com"])
    assert "documentation examples" in docs[0].text
    assert docs[0].metadata["title"] == "Example Domain"
