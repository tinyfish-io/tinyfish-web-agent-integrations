"""tinyfish_search(fetch_page_content=True): page text in the same call.

The real SDK clients run with a mocked HTTP transport, so these tests check the
query string that goes out and that ``fetch`` / ``fetch_error`` survive parsing.
The fixture is one live search with ``fetch={}``, trimmed.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable, Dict, List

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
        "example domain iana", include_domains=["iana.org"], fetch_page_content=True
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
    docs = tool.tinyfish_search("example domain iana", fetch_page_content=True)

    assert docs[1].metadata["fetch_error"] == "Content fetch temporarily unavailable"
    assert docs[1].metadata["fetch_status"] == 503
    # Flat metadata only: vector stores often reject nested values.
    assert all(
        isinstance(v, (str, int, float)) for d in docs for v in d.metadata.values()
    )
    assert docs[1].text.endswith(
        "\n\nCould not fetch this page: Content fetch temporarily unavailable"
    )
    assert "final_url" not in docs[1].metadata


async def test_async_fetch(tool: TinyFishToolSpec) -> None:
    wire = Wire(tool, _ok(FIXTURE))
    docs = await tool.atinyfish_search("q", fetch_page_content=True)

    assert wire.requests[0].url.params["fetch"] == "{}"
    assert docs[1].metadata["fetch_status"] == 503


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
        tool.tinyfish_search("q", page=11, fetch_page_content=True)
    assert wire.requests == []


def test_fetch_keeps_sdk_retries(tool: TinyFishToolSpec) -> None:
    responses = iter(
        [httpx.Response(503, json={"error": "busy"}), httpx.Response(200, json=FIXTURE)]
    )
    wire = Wire(tool, lambda request: next(responses))
    docs = tool.tinyfish_search("q", fetch_page_content=True)

    assert len(wire.requests) == 2
    assert docs[0].metadata["final_url"].startswith("http")


def test_fetch_in_the_tool_schema(tool: TinyFishToolSpec) -> None:
    search = tool.to_tool_list()[0]
    assert len(search.metadata.description) <= 1024
    spec: Any = search.metadata.to_openai_tool()
    properties = spec["function"]["parameters"]["properties"]
    assert "fetch" not in properties
    assert properties["fetch_page_content"] == {
        "default": False,
        "title": "Fetch Page Content",
        "type": "boolean",
    }


def _long_pages(n: int = 10, size: int = 35_000) -> Dict[str, Any]:
    result = FIXTURE["results"][0]
    return {
        **FIXTURE,
        "results": [
            {**result, "fetch": {**result["fetch"], "text": "x" * size}}
            for _ in range(n)
        ],
        "total_results": n,
    }


def test_page_text_is_cut_by_default(tool: TinyFishToolSpec) -> None:
    Wire(tool, _ok(_long_pages()))
    docs = tool.tinyfish_search("q", fetch_page_content=True)

    for doc in docs:
        assert doc.text.endswith("\n\n" + "x" * 20_000 + "\n\n[truncated]")
    assert sum(len(d.text) for d in docs) < 10 * 21_000


def test_page_text_cap_is_configurable() -> None:
    tool = TinyFishToolSpec(api_key="test-key", max_page_chars=50)
    Wire(tool, _ok(FIXTURE))
    docs = tool.tinyfish_search("q", fetch_page_content=True)

    page = FIXTURE["results"][0]["fetch"]["text"]
    assert docs[0].text.endswith("\n\n" + page[:50] + "\n\n[truncated]")


def test_page_text_cap_must_be_positive() -> None:
    with pytest.raises(ValueError, match="max_page_chars"):
        TinyFishToolSpec(api_key="test-key", max_page_chars=0)


def test_private_sdk_names_used_for_page_content_exist(
    tool: TinyFishToolSpec,
) -> None:
    # Search with page content relies on these SDK internals (imported only on
    # that path); CI runs against the newest tinyfish release, so a rename fails
    # here first.
    from tinyfish.search import _build_search_params

    assert callable(_build_search_params)
    assert callable(tool.client._get)
    assert callable(tool.async_client._get)
    assert tool.client.product_url("search") == "https://api.search.tinyfish.ai/"


def test_package_imports_without_the_private_sdk_name() -> None:
    code = (
        "import tinyfish.search as s; del s._build_search_params; "
        "import llama_index.tools.tinyfish"
    )
    subprocess.run([sys.executable, "-c", code], check=True)
