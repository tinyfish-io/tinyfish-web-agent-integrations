"""Live checks against the TinyFish API. Run with: make live_test"""

import os

import pytest

from gpt_researcher_tinyfish import TinyFishSearch, TinyFishSearchFetch

pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(
        not os.environ.get("TINYFISH_API_KEY"), reason="TINYFISH_API_KEY not set"
    ),
]


def test_live_search() -> None:
    out = TinyFishSearch("Frank Herbert Dune novel").search(max_results=3)
    assert out and all(o["href"].startswith("http") for o in out)


def test_live_search_fetch() -> None:
    out = TinyFishSearchFetch("Frank Herbert Dune novel").search(max_results=2)
    assert out and any(o.get("raw_content") for o in out)
