"""Unit tests for the retrievers. The SDK client is faked; no network calls."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from gpt_researcher.actions.retriever import get_retriever
from tinyfish.fetch.types import FetchResponse
from tinyfish.search.types import SearchQueryResponse

from gpt_researcher_tinyfish import TinyFishSearch, TinyFishSearchFetch
from gpt_researcher_tinyfish import retriever as mod


def search_response(n: int) -> SearchQueryResponse:
    return SearchQueryResponse.model_validate(
        {
            "query": "q",
            "results": [
                {
                    "position": i + 1,
                    "site_name": "example.com",
                    "snippet": f"snippet {i}",
                    "title": f"title {i}",
                    "url": f"https://example.com/{i}",
                }
                for i in range(n)
            ],
            "total_results": n,
            "page": 0,
        }
    )


FETCH = FetchResponse.model_validate(
    {
        "results": [
            {
                "url": "https://example.com/0",
                "title": "title 0",
                "text": "page zero",
                "format": "markdown",
            }
        ],
        "errors": [{"url": "https://example.com/1", "error": "page_not_found"}],
    }
)


class FakeClient:
    def __init__(self, n: int = 3, fail_search: bool = False, fail_fetch: bool = False):
        self.calls: list[tuple[str, Any, dict[str, Any]]] = []

        def query(query: str, **kwargs: Any) -> SearchQueryResponse:
            self.calls.append(("search", query, kwargs))
            if fail_search:
                raise RuntimeError("boom")
            return search_response(n)

        def get_contents(urls: list[str], **kwargs: Any) -> FetchResponse:
            self.calls.append(("fetch", urls, kwargs))
            if fail_fetch:
                raise RuntimeError("boom")
            return FETCH

        self.search = SimpleNamespace(query=query)
        self.fetch = SimpleNamespace(get_contents=get_contents)
        self.closed = False

    def __enter__(self) -> "FakeClient":
        return self

    def __exit__(self, *args: Any) -> None:
        self.closed = True


@pytest.fixture(autouse=True)
def _env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "test-key")
    monkeypatch.delenv("TINYFISH_LOCATION", raising=False)
    monkeypatch.delenv("TINYFISH_LANGUAGE", raising=False)


def use(monkeypatch: pytest.MonkeyPatch, client: FakeClient) -> None:
    monkeypatch.setattr(mod, "_TaggedTinyFish", lambda **kwargs: client)


def test_entry_points_resolve_through_gpt_researcher() -> None:
    assert get_retriever("tinyfish") is TinyFishSearch
    assert get_retriever("tinyfish_fetch") is TinyFishSearchFetch


def test_client_is_tagged() -> None:
    with mod._TaggedTinyFish(api_key="test-key") as client:
        headers = client._build_default_headers()
    assert headers["X-TF-Client-Name"] == "gpt-researcher"


@pytest.mark.parametrize("retriever", [TinyFishSearch, TinyFishSearchFetch])
@pytest.mark.parametrize("fail_search", [False, True])
def test_client_is_closed(
    monkeypatch: pytest.MonkeyPatch, retriever: type, fail_search: bool
) -> None:
    client = FakeClient(fail_search=fail_search)
    use(monkeypatch, client)
    retriever("q").search()
    assert client.closed


def test_search_maps_results(monkeypatch: pytest.MonkeyPatch) -> None:
    client = FakeClient(n=3)
    use(monkeypatch, client)
    out = TinyFishSearch("q").search(max_results=2)
    assert out == [
        {"href": "https://example.com/0", "title": "title 0", "body": "snippet 0"},
        {"href": "https://example.com/1", "title": "title 1", "body": "snippet 1"},
    ]
    assert client.calls == [("search", "q", {})]
    assert TinyFishSearch.requires_scraping is True


def test_search_passes_domains_and_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TINYFISH_LOCATION", "US")
    monkeypatch.setenv("TINYFISH_LANGUAGE", "en")
    client = FakeClient()
    use(monkeypatch, client)
    TinyFishSearch("q", query_domains=[" a.com ", "", "b.org"]).search()
    assert client.calls[0][2] == {
        "include_domains": "a.com,b.org",
        "location": "US",
        "language": "en",
    }


def test_accepts_gpt_researcher_kwargs(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TINYFISH_API_KEY")
    client = FakeClient()
    use(monkeypatch, client)
    r = TinyFishSearch(
        "q",
        query_domains=None,
        headers={"tinyfish_api_key": "from-headers"},
        websocket=None,
        researcher=object(),
    )
    assert r.api_key == "from-headers"
    assert len(r.search()) == 3


def test_missing_key_returns_empty(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TINYFISH_API_KEY")
    assert TinyFishSearch("q").search() == []
    assert TinyFishSearchFetch("q").search() == []


def test_search_error_returns_empty(monkeypatch: pytest.MonkeyPatch) -> None:
    use(monkeypatch, FakeClient(fail_search=True))
    assert TinyFishSearch("q").search() == []
    assert TinyFishSearchFetch("q").search() == []


def test_results_are_capped(monkeypatch: pytest.MonkeyPatch) -> None:
    use(monkeypatch, FakeClient(n=15))
    assert len(TinyFishSearch("q").search(max_results=50)) == mod.MAX_SEARCH_RESULTS
    assert TinyFishSearch("q").search(max_results=0) == []


def test_fetch_adds_raw_content_for_read_pages(monkeypatch: pytest.MonkeyPatch) -> None:
    client = FakeClient(n=2)
    use(monkeypatch, client)
    out = TinyFishSearchFetch("q").search()
    assert out[0]["raw_content"] == "page zero"
    assert "raw_content" not in out[1]
    assert client.calls[1] == (
        "fetch",
        ["https://example.com/0", "https://example.com/1"],
        {"format": "markdown"},
    )
    assert TinyFishSearchFetch.requires_scraping is False


def test_fetch_failure_falls_back_to_links(monkeypatch: pytest.MonkeyPatch) -> None:
    use(monkeypatch, FakeClient(n=2, fail_fetch=True))
    out = TinyFishSearchFetch("q").search()
    assert [o["href"] for o in out] == [
        "https://example.com/0",
        "https://example.com/1",
    ]
    assert all("raw_content" not in o for o in out)
