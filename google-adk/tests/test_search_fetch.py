"""tinyfish_search with fetch: page content in the same call.

The real SDK client runs with a mocked HTTP transport, so these tests check the
query string that goes out and that ``fetch`` / ``fetch_error`` survive parsing.
The fixture is one live search with ``fetch={}``, trimmed.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable, Iterator
from unittest.mock import patch

import httpx
import pytest
from google.adk.tools import FunctionTool
from tinyfish import TinyFish

from tinyfish_adk import tinyfish_search
from tinyfish_adk.tools import _MAX_PAGE_CHARS

FIXTURE = json.loads(
    (Path(__file__).parent / "fixtures" / "search_with_fetch.json").read_text()
)
PLAIN = {
    "query": FIXTURE["query"],
    "results": [
        {k: v for k, v in r.items() if k not in ("fetch", "fetch_error")}
        for r in FIXTURE["results"]
    ],
    "total_results": 2,
    "page": 0,
}

Handler = Callable[[httpx.Request], httpx.Response]


class Wire:
    def __init__(self, handler: Handler) -> None:
        self.handler = handler
        self.requests: list[httpx.Request] = []
        self.client = TinyFish(api_key="sk-test")
        # Keep the headers and timeout the SDK built; only the transport changes.
        self.client._client = httpx.Client(
            base_url=self.client._client.base_url,
            headers=self.client._client.headers,
            timeout=self.client._client.timeout,
            transport=httpx.MockTransport(self._record),
        )

    def _record(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.handler(request)


def _wire(handler: Handler) -> Iterator[Wire]:
    wire = Wire(handler)
    with patch("tinyfish_adk.tools._get_client", return_value=wire.client):
        yield wire


@pytest.fixture
def with_pages() -> Iterator[Wire]:
    yield from _wire(lambda request: httpx.Response(200, json=FIXTURE))


@pytest.fixture
def plain() -> Iterator[Wire]:
    yield from _wire(lambda request: httpx.Response(200, json=PLAIN))


def test_fetch_sends_param_and_keeps_page_fields(with_pages: Wire) -> None:
    out = json.loads(
        tinyfish_search("example domain iana", language="en", fetch_page_content=True)
    )

    (request,) = with_pages.requests
    assert request.url.host == "api.search.tinyfish.ai"
    assert dict(request.url.params) == {
        "query": "example domain iana",
        "language": "en",
        "fetch": "{}",
    }
    assert out["results"][0]["fetch"] == FIXTURE["results"][0]["fetch"]
    assert out["results"][1]["fetch_error"] == {
        "error": "Content fetch temporarily unavailable",
        "status": 503,
    }


def test_without_fetch_request_is_unchanged(plain: Wire) -> None:
    out = json.loads(tinyfish_search("q", location="US"))

    assert dict(plain.requests[0].url.params) == {"query": "q", "location": "US"}
    assert "fetch" not in out["results"][0]


def test_fetch_errors_become_tool_error_text(with_pages: Wire) -> None:
    with_pages.handler = lambda request: httpx.Response(
        400, json={"error": "bad fetch"}
    )
    out = tinyfish_search("q", fetch_page_content=True)

    assert out.startswith("Error:")


def test_fetch_checks_query_like_search_query(with_pages: Wire) -> None:
    out = tinyfish_search("   ", fetch_page_content=True)

    assert out == "Error: query must be a non-empty string"
    assert with_pages.requests == []


def test_fetch_keeps_sdk_retries(with_pages: Wire) -> None:
    responses = iter(
        [httpx.Response(503, json={"error": "busy"}), httpx.Response(200, json=FIXTURE)]
    )
    with_pages.handler = lambda request: next(responses)
    out = json.loads(tinyfish_search("q", fetch_page_content=True))

    assert len(with_pages.requests) == 2
    assert out["results"][0]["fetch"]["title"] == "Example Domains"


def test_declaration_sent_to_the_model() -> None:
    declaration: Any = FunctionTool(tinyfish_search)._get_declaration()

    assert len(declaration.description) <= 1024
    schema = declaration.parameters_json_schema
    assert "fetch" not in schema["properties"]
    assert schema["properties"]["fetch_page_content"] == {
        "default": False,
        "title": "Fetch Page Content",
        "type": "boolean",
    }
    assert schema["required"] == ["query"]


def _long_pages(n: int = 10, size: int = 35_000) -> dict:
    result = FIXTURE["results"][0]
    return {
        **FIXTURE,
        "results": [
            {**result, "fetch": {**result["fetch"], "text": "x" * size}}
            for _ in range(n)
        ],
        "total_results": n,
    }


def test_page_text_is_cut_by_default(
    with_pages: Wire, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.delenv("TINYFISH_MAX_PAGE_CHARS", raising=False)
    with_pages.handler = lambda request: httpx.Response(200, json=_long_pages())
    raw = tinyfish_search("q", fetch_page_content=True)

    for result in json.loads(raw)["results"]:
        assert result["fetch"]["text"] == "x" * _MAX_PAGE_CHARS + "\n\n[truncated]"
    assert len(raw) < 10 * (_MAX_PAGE_CHARS + 1_000)


def test_page_text_cap_from_env(
    with_pages: Wire, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("TINYFISH_MAX_PAGE_CHARS", "50")
    out = json.loads(tinyfish_search("q", fetch_page_content=True))

    page = FIXTURE["results"][0]["fetch"]["text"]
    assert out["results"][0]["fetch"]["text"] == page[:50] + "\n\n[truncated]"
    assert out["results"][1]["fetch_error"]["status"] == 503


@pytest.mark.parametrize("bad", ["0", "-5", "lots"])
def test_bad_page_text_cap_is_an_error(
    with_pages: Wire, monkeypatch: pytest.MonkeyPatch, bad: str
) -> None:
    monkeypatch.setenv("TINYFISH_MAX_PAGE_CHARS", bad)
    out = tinyfish_search("q", fetch_page_content=True)

    assert out.startswith("Error: TINYFISH_MAX_PAGE_CHARS must be")
    assert with_pages.requests == []


def test_private_sdk_names_used_for_page_content_exist() -> None:
    # Search with page content relies on these SDK internals; CI runs against the
    # newest tinyfish release, so a rename fails here first.
    from tinyfish.search import _build_search_params

    client = TinyFish(api_key="sk-test")
    assert callable(_build_search_params)
    assert callable(client._get)
    assert client.product_url("search") == "https://api.search.tinyfish.ai/"
