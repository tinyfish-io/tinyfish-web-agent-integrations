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

from langchain_tinyfish import TinyFishAPIWrapper, TinyFishSearch, TinyFishSearchInput
from langchain_tinyfish._search_fetch import (
    FETCH_MAX_LENGTH,
    MAX_PAGE_CHARS,
    encode_fetch,
)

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
        with pytest.raises(
            ValueError, match="fetch_page_content must be True or a dict"
        ):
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
            out = json.loads(
                wrapper.search("example domain iana", fetch_page_content=True)
            )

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
            wrapper.search(
                "q", location="US", language="en", fetch_page_content={"a": 1}
            )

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
            out = json.loads(await wrapper.asearch("q", fetch_page_content=True))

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
                wrapper.search("q", fetch_page_content=bad)
        assert seen == []

    def test_empty_query_checked_like_search_query(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            with pytest.raises(ValueError, match="query must be a non-empty"):
                wrapper.search("  ", fetch_page_content=True)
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
            out = json.loads(wrapper.search("q", fetch_page_content=True))

        assert len(seen) == 2
        assert out["results"][0]["fetch"]["title"] == "Example Domains"


class TestSearchToolFetch:
    def test_tool_passes_fetch_true(self, wrapper: TinyFishAPIWrapper) -> None:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        tool = TinyFishSearch(api_wrapper=wrapper, fetch_page_content=True)
        with patch.object(wrapper, "_make_client", return_value=client):
            out = json.loads(tool.invoke({"query": "q", "fetch_page_content": True}))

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
        assert "fetch" not in spec["parameters"]["properties"]
        # Page content is opt-in: the default tool never shows the input.
        assert "fetch_page_content" not in spec["parameters"]["properties"]
        assert "page text" not in spec["description"]
        assert spec["parameters"]["required"] == ["query"]

        spec = convert_to_openai_tool(
            TinyFishSearch(api_wrapper=wrapper, fetch_page_content=True)
        )["function"]
        fetch = spec["parameters"]["properties"]["fetch_page_content"]
        assert fetch["type"] == "boolean"
        assert fetch["default"] is True
        assert "anyOf" not in fetch
        assert len(fetch["description"]) <= 1024
        assert spec["parameters"]["required"] == ["query"]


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


class TestPageTextCap:
    def test_default_cap_cuts_each_page(self, wrapper: TinyFishAPIWrapper) -> None:
        client = _sync_client(_ok(_long_pages()), [])
        with patch.object(wrapper, "_make_client", return_value=client):
            raw = wrapper.search("q", fetch_page_content=True)

        out = json.loads(raw)
        for result in out["results"]:
            text = result["fetch"]["text"]
            assert text == "x" * MAX_PAGE_CHARS + "\n\n[truncated]"
            assert result["fetch"]["final_url"].startswith("http")
        assert len(raw) < 10 * (MAX_PAGE_CHARS + 1_000)

    @pytest.mark.asyncio
    async def test_cap_is_configurable_and_short_pages_are_kept(self) -> None:
        wrapper = TinyFishAPIWrapper(api_key=SecretStr("sk-test"), max_page_chars=50)
        client = _async_client(_ok(FIXTURE), [])
        with patch.object(wrapper, "_make_async_client", return_value=client):
            out = json.loads(await wrapper.asearch("q", fetch_page_content=True))

        page = FIXTURE["results"][0]["fetch"]["text"]
        assert out["results"][0]["fetch"]["text"] == page[:50] + "\n\n[truncated]"
        assert out["results"][1]["fetch_error"]["status"] == 503

    @pytest.mark.parametrize("size", [10, 35_000])
    def test_cap_covers_json_page_content(
        self, wrapper: TinyFishAPIWrapper, size: int
    ) -> None:
        # {"format": "json"} returns the text as an object, not a string.
        text = {"type": "document", "children": [{"type": "text", "text": "é" * size}]}
        result = FIXTURE["results"][0]
        page = {**result, "fetch": {**result["fetch"], "text": text}}
        client = _sync_client(_ok({**FIXTURE, "results": [page]}), [])
        with patch.object(wrapper, "_make_client", return_value=client):
            raw = wrapper.search("q", fetch_page_content={"format": "json"})

        got = json.loads(raw)["results"][0]["fetch"]["text"]
        if size == 10:
            assert got == text
        else:
            encoded = json.dumps(text, ensure_ascii=False)
            assert got == encoded[:MAX_PAGE_CHARS] + "\n\n[truncated]"

    def test_cap_must_be_positive(self) -> None:
        with pytest.raises(ValueError):
            TinyFishAPIWrapper(api_key=SecretStr("sk-test"), max_page_chars=0)


def test_private_sdk_names_used_for_page_content_exist() -> None:
    # Search with page content relies on these SDK internals; CI runs against the
    # newest tinyfish release, so a rename fails here first.
    from tinyfish.search import _build_search_params

    client = TinyFish(api_key="sk-test")
    assert callable(_build_search_params)
    assert callable(client._get)
    assert client.product_url("search") == "https://api.search.tinyfish.ai/"
    assert callable(AsyncTinyFish(api_key="sk-test")._get)


class TestPageContentSetting:
    def _invoke(
        self, wrapper: TinyFishAPIWrapper, tool: TinyFishSearch, args: dict
    ) -> List[httpx.Request]:
        seen: List[httpx.Request] = []
        client = _sync_client(_ok(FIXTURE), seen)
        with patch.object(wrapper, "_make_client", return_value=client):
            tool.invoke(args)
        return seen

    def test_hard_off_removes_input_and_ignores_it(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        tool = TinyFishSearch(api_wrapper=wrapper, fetch_page_content=False)
        spec = convert_to_openai_tool(tool)["function"]

        assert "fetch_page_content" not in spec["parameters"]["properties"]
        assert "fetch_page_content" not in spec["description"]
        seen = self._invoke(wrapper, tool, {"query": "q", "fetch_page_content": True})
        assert "fetch" not in seen[0].url.params

    @pytest.mark.asyncio
    async def test_hard_off_ignores_async_call_too(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        tool = TinyFishSearch(api_wrapper=wrapper, fetch_page_content=False)
        seen: List[httpx.Request] = []
        client = _async_client(_ok(PLAIN), seen)
        with patch.object(wrapper, "_make_async_client", return_value=client):
            await tool._arun(query="q", fetch_page_content=True)
        assert "fetch" not in seen[0].url.params

    def test_on_by_default_and_model_may_turn_it_off(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        tool = TinyFishSearch(api_wrapper=wrapper, fetch_page_content=True)
        spec = convert_to_openai_tool(tool)["function"]

        assert spec["parameters"]["properties"]["fetch_page_content"]["default"]
        assert len(spec["description"]) <= 1024
        on = self._invoke(wrapper, tool, {"query": "q"})
        assert on[0].url.params["fetch"] == "{}"
        off = self._invoke(wrapper, tool, {"query": "q", "fetch_page_content": False})
        assert "fetch" not in off[0].url.params

    def test_dict_setting_is_sent(self, wrapper: TinyFishAPIWrapper) -> None:
        tool = TinyFishSearch(api_wrapper=wrapper, fetch_page_content={"a": 1})
        seen = self._invoke(wrapper, tool, {"query": "q"})
        assert seen[0].url.params["fetch"] == '{"a":1}'

    def test_default_setting_is_off(self, wrapper: TinyFishAPIWrapper) -> None:
        tool = TinyFishSearch(api_wrapper=wrapper)
        assert tool.args_schema is TinyFishSearchInput
        assert "fetch_page_content" not in TinyFishSearchInput.model_fields
        seen = self._invoke(wrapper, tool, {"query": "q", "fetch_page_content": True})
        assert "fetch" not in seen[0].url.params

    def test_bad_dict_setting_fails_at_construction(
        self, wrapper: TinyFishAPIWrapper
    ) -> None:
        with pytest.raises(ValueError, match="at most 256"):
            TinyFishSearch(api_wrapper=wrapper, fetch_page_content={"k": "x" * 300})
