"""Search with page content (the Search API's ``fetch`` parameter).

These tests use the real SDK client with a mocked HTTP transport, so they check
the query string that goes out and that ``fetch`` / ``fetch_error`` survive
parsing. The fixture is one live search with ``fetch={}``, trimmed.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Callable, List
from unittest.mock import patch

import httpx
import pytest
from langchain_core.utils.function_calling import convert_to_openai_tool
from pydantic import SecretStr
from tinyfish import AsyncTinyFish, TinyFish

from langchain_tinyfish import TinyFishAPIWrapper, TinyFishSearch
from langchain_tinyfish._search_fetch import FETCH_MAX_LENGTH, encode_fetch

FIXTURE = json.loads(
    (Path(__file__).parent / "fixtures" / "search_with_fetch.json").read_text()
)
PLAIN = {
    "query": "example domain iana",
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


def _sync_client(handler: Handler, seen: List[httpx.Request]) -> TinyFish:
    client = TinyFish(api_key="sk-test")

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    # Keep the headers and timeout the SDK built; only the transport changes.
    client._client = httpx.Client(
        base_url=client._client.base_url,
        headers=client._client.headers,
        timeout=client._client.timeout,
        transport=httpx.MockTransport(record),
    )
    return client


def _async_client(handler: Handler, seen: List[httpx.Request]) -> AsyncTinyFish:
    client = AsyncTinyFish(api_key="sk-test")

    def record(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return handler(request)

    client._client = httpx.AsyncClient(
        base_url=client._client.base_url,
        headers=client._client.headers,
        timeout=client._client.timeout,
        transport=httpx.MockTransport(record),
    )
    return client


@pytest.fixture
def wrapper() -> TinyFishAPIWrapper:
    return TinyFishAPIWrapper(api_key=SecretStr("sk-test"))


class TestEncodeFetch:
    @pytest.mark.parametrize("off", [None, False])
    def test_off(self, off: Any) -> None:
        assert encode_fetch(off) is None

    def test_true_means_empty_object(self) -> None:
        assert encode_fetch(True) == "{}"

    def test_dict_is_compact_json(self) -> None:
        assert encode_fetch({"a": 1, "b": "é"}) == '{"a":1,"b":"é"}'

    @pytest.mark.parametrize("bad", ["{}", 1, ["x"]])
    def test_rejects_non_mapping(self, bad: Any) -> None:
        with pytest.raises(ValueError, match="fetch must be True or a dict"):
            encode_fetch(bad)

    @pytest.mark.parametrize("bad", [{"x": object()}, {"x": float("nan")}])
    def test_rejects_non_json(self, bad: Any) -> None:
        with pytest.raises(ValueError, match="JSON-serializable"):
            encode_fetch(bad)

    def test_rejects_too_long(self) -> None:
        exact = {"k": "x" * (FETCH_MAX_LENGTH - len('{"k":""}'))}
        assert len(encode_fetch(exact) or "") == FETCH_MAX_LENGTH
        with pytest.raises(ValueError, match="at most 256"):
            encode_fetch({"k": exact["k"] + "x"})


class TestWrapperSearchFetch:
    def test_fetch_true_sends_param_and_keeps_page_fields(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            out = json.loads(wrapper.search("example domain iana", fetch=True))

        (request,) = seen
        assert request.url.host == "api.search.tinyfish.ai"
        assert dict(request.url.params) == {
            "query": "example domain iana",
            "fetch": "{}",
        }
        assert out["results"][0]["fetch"] == FIXTURE["results"][0]["fetch"]
        assert out["results"][1]["fetch_error"] == {
            "error": "Content fetch temporarily unavailable",
            "status": 503,
        }
        assert "fetch" not in out["results"][1]

    def test_fetch_dict_and_other_params(self, wrapper: TinyFishAPIWrapper) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            wrapper.search("q", location="US", language="en", fetch={"a": 1})

        assert dict(seen[0].url.params) == {
            "query": "q",
            "location": "US",
            "language": "en",
            "fetch": '{"a":1}',
        }

    @pytest.mark.asyncio
    async def test_asearch_fetch(self, wrapper: TinyFishAPIWrapper) -> None:
        seen: List[httpx.Request] = []
        client = _async_client(_ok(FIXTURE), seen)
        with patch.object(wrapper, "_make_async_client", return_value=client):
            out = json.loads(await wrapper.asearch("q", fetch=True))

        assert seen[0].url.params["fetch"] == "{}"
        assert out["results"][1]["fetch_error"]["status"] == 503

    def test_without_fetch_request_is_unchanged(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(PLAIN), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            out = json.loads(wrapper.search("q", location="US"))

        assert dict(seen[0].url.params) == {"query": "q", "location": "US"}
        assert "fetch" not in out["results"][0]

    @pytest.mark.parametrize(
        "bad", ["{}", {"x": object()}, {"k": "x" * FETCH_MAX_LENGTH}]
    )
    def test_invalid_fetch_raises_before_any_request(
        self, wrapper: TinyFishAPIWrapper, bad: Any
    ) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            with pytest.raises(ValueError):
                wrapper.search("q", fetch=bad)
        assert seen == []

    def test_empty_query_checked_like_search_query(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            with pytest.raises(ValueError, match="query must be a non-empty"):
                wrapper.search("  ", fetch=True)
        assert seen == []

    def test_fetch_keeps_sdk_retries(self, wrapper: TinyFishAPIWrapper) -> None:
        responses = iter(
            [
                httpx.Response(503, json={"error": "busy"}),
                httpx.Response(200, json=FIXTURE),
            ]
        )
        seen: List[httpx.Request] = []
        client = _sync_client(lambda request: next(responses), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            out = json.loads(wrapper.search("q", fetch=True))

        assert len(seen) == 2
        assert out["results"][0]["fetch"]["title"] == "Example Domains"


class TestSearchToolFetch:
    def test_tool_passes_fetch_true(self, wrapper: TinyFishAPIWrapper) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        tool = TinyFishSearch(api_wrapper=wrapper)
        with patch.object(wrapper, "_make_client", return_value=client):
            out = json.loads(tool.invoke({"query": "q", "fetch": True}))

        assert seen[0].url.params["fetch"] == "{}"
        assert out["results"][1]["fetch_error"]["status"] == 503

    def test_tool_without_fetch_sends_no_fetch(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(PLAIN), seen)
        tool = TinyFishSearch(api_wrapper=wrapper)
        with patch.object(wrapper, "_make_client", return_value=client):
            tool.invoke({"query": "q"})

        assert "fetch" not in seen[0].url.params

    def test_schema_sent_to_the_model(self, wrapper: TinyFishAPIWrapper) -> None:
        spec = convert_to_openai_tool(TinyFishSearch(api_wrapper=wrapper))["function"]

        assert len(spec["description"]) <= 1024
        fetch = spec["parameters"]["properties"]["fetch"]
        assert fetch["type"] == "boolean"
        assert fetch["default"] is False
        assert "anyOf" not in fetch
        assert len(fetch["description"]) <= 1024
        assert spec["parameters"]["required"] == ["query"]
