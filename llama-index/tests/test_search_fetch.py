"""tinyfish_search(fetch=True): page text in the same call.

The real SDK clients run with a mocked HTTP transport, so these tests check the
query string that goes out and that ``fetch`` / ``fetch_error`` survive parsing.
The fixture is one live search with ``fetch={}``, trimmed.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable, List

import httpx
import pytest

from llama_index.tools.tinyfish import TinyFishToolSpec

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


def _ok(body: Any) -> Handler:
    return lambda request: httpx.Response(200, json=body)


class Wire:
    def __init__(self, tool: TinyFishToolSpec, handler: Handler) -> None:
        self.handler = handler
        self.requests: List[httpx.Request] = []
        # Keep the headers and timeout the SDK built; only the transport changes.
        tool.client._client = httpx.Client(
            base_url=tool.client._client.base_url,
            headers=tool.client._client.headers,
            timeout=tool.client._client.timeout,
            transport=httpx.MockTransport(self._record),
        )
        tool.async_client._client = httpx.AsyncClient(
            base_url=tool.async_client._client.base_url,
            headers=tool.async_client._client.headers,
            timeout=tool.async_client._client.timeout,
            transport=httpx.MockTransport(self._record),
        )

    def _record(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.handler(request)


@pytest.fixture
def tool(monkeypatch: pytest.MonkeyPatch) -> TinyFishToolSpec:
    for name in ("TF_API_INTEGRATION", "TF_CLIENT_NAME", "TF_CLIENT_VERSION"):
        monkeypatch.delenv(name, raising=False)
    return TinyFishToolSpec(api_key="test-key")


def test_fetch_sends_param_and_adds_page_text(tool: TinyFishToolSpec) -> None:
    wire = Wire(tool, _ok(FIXTURE))
    docs = tool.tinyfish_search(
        "example domain iana", include_domains=["iana.org"], fetch=True
    )

    (request,) = wire.requests
    assert request.url.host == "api.search.tinyfish.ai"
    assert request.headers["X-TF-Client-Name"] == "llamaindex"
    assert dict(request.url.params) == {
        "query": "example domain iana",
        "include_domains": "iana.org",
        "fetch": "{}",
    }
    page = FIXTURE["results"][0]["fetch"]
    assert docs[0].text.endswith("\n\n" + page["text"])
    assert docs[0].metadata["final_url"] == page["final_url"]
    assert docs[0].metadata["published_date"] == page["published_date"]
    assert docs[0].metadata["title"] == "Example Domains"
    assert "fetch_error" not in docs[0].metadata


def test_fetch_error_is_passed_through(tool: TinyFishToolSpec) -> None:
    Wire(tool, _ok(FIXTURE))
    docs = tool.tinyfish_search("example domain iana", fetch=True)

    assert docs[1].metadata["fetch_error"] == {
        "error": "Content fetch temporarily unavailable",
        "status": 503,
    }
    assert docs[1].text.endswith(
        "\n\nCould not fetch this page: Content fetch temporarily unavailable"
    )
    assert "final_url" not in docs[1].metadata


async def test_async_fetch(tool: TinyFishToolSpec) -> None:
    wire = Wire(tool, _ok(FIXTURE))
    docs = await tool.atinyfish_search("q", fetch=True)

    assert wire.requests[0].url.params["fetch"] == "{}"
    assert docs[1].metadata["fetch_error"]["status"] == 503


def test_without_fetch_request_is_unchanged(tool: TinyFishToolSpec) -> None:
    wire = Wire(tool, _ok(PLAIN))
    docs = tool.tinyfish_search("q", location="US")

    assert dict(wire.requests[0].url.params) == {"query": "q", "location": "US"}
    assert docs[0].text == (
        "Example Domains\nhttps://iana.org/domains/example\n2026-09-27T00:00:00Z\n"
        + FIXTURE["results"][0]["snippet"]
    )
    assert "final_url" not in docs[0].metadata


def test_fetch_checks_params_like_search_query(tool: TinyFishToolSpec) -> None:
    wire = Wire(tool, _ok(FIXTURE))
    with pytest.raises(ValueError, match="page must be between 0 and 10"):
        tool.tinyfish_search("q", page=11, fetch=True)
    assert wire.requests == []


def test_fetch_keeps_sdk_retries(tool: TinyFishToolSpec) -> None:
    responses = iter(
        [httpx.Response(503, json={"error": "busy"}), httpx.Response(200, json=FIXTURE)]
    )
    wire = Wire(tool, lambda request: next(responses))
    docs = tool.tinyfish_search("q", fetch=True)

    assert len(wire.requests) == 2
    assert docs[0].metadata["final_url"].startswith("http")


def test_fetch_in_the_tool_schema(tool: TinyFishToolSpec) -> None:
    search = tool.to_tool_list()[0]
    assert len(search.metadata.description) <= 1024
    spec: Any = search.metadata.to_openai_tool()
    assert spec["function"]["parameters"]["properties"]["fetch"] == {
        "default": False,
        "title": "Fetch",
        "type": "boolean",
    }
