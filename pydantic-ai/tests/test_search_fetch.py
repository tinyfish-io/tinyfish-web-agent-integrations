"""tinyfish_search(fetch_page_content=True): page text in the same call.

The real SDK client runs with a mocked HTTP transport, so these tests check the
query string that goes out and that `fetch` / `fetch_error` survive parsing.
The fixture is one live search with `fetch={}`, trimmed.
"""

from __future__ import annotations

import asyncio
import json
import subprocess
import sys
from pathlib import Path
from typing import Any, Callable

import httpx
import pytest
from pydantic_ai import Agent, ModelRetry
from pydantic_ai.messages import ModelMessage, ModelResponse, TextPart, ToolCallPart
from pydantic_ai.models.function import AgentInfo, FunctionModel
from pydantic_ai.models.test import TestModel

from pydantic_ai_tinyfish import TinyFish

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
    def __init__(self, handler: Handler, **options: Any) -> None:
        self.handler = handler
        self.requests: list[httpx.Request] = []
        self.capability: TinyFish[Any] = TinyFish(api_key="k", **options)
        client = self.capability._clients[0]
        # Keep the headers and timeout the SDK built; only the transport changes.
        client._client = httpx.AsyncClient(
            base_url=client._client.base_url,
            headers=client._client.headers,
            timeout=client._client.timeout,
            transport=httpx.MockTransport(self._record),
        )
        self.search: Any = (
            self.capability.get_toolset().tools["tinyfish_search"].function
        )

    def _record(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return self.handler(request)


def test_fetch_sends_param_and_returns_page() -> None:
    wire = Wire(_ok(FIXTURE), include_domains=["iana.org"], fetch_page_content=True)
    results = asyncio.run(wire.search("example domain iana", fetch_page_content=True))

    (request,) = wire.requests
    assert request.url.host == "api.search.tinyfish.ai"
    assert request.headers["X-TF-Client-Name"] == "pydantic-ai"
    assert dict(request.url.params) == {
        "query": "example domain iana",
        "include_domains": "iana.org",
        "fetch": "{}",
    }
    assert results[0]["fetch"] == FIXTURE["results"][0]["fetch"]
    assert "fetch_error" not in results[0]
    assert results[1]["fetch_error"] == {
        "error": "Content fetch temporarily unavailable",
        "status": 503,
    }
    assert "fetch" not in results[1]


def test_page_text_is_cut_to_max_page_chars() -> None:
    wire = Wire(_ok(FIXTURE), max_page_chars=20, fetch_page_content=True)
    results = asyncio.run(wire.search("q", fetch_page_content=True))

    page = FIXTURE["results"][0]["fetch"]
    assert results[0]["fetch"]["text"] == page["text"][:20] + "\n\n[truncated]"
    assert results[0]["fetch"]["final_url"] == page["final_url"]


@pytest.mark.parametrize("size", [10, 35_000])
def test_cap_covers_json_page_content(size: int) -> None:
    # {"format": "json"} returns the text as an object, not a string.
    text = {"type": "document", "children": [{"type": "text", "text": "é" * size}]}
    result = FIXTURE["results"][0]
    page = {**result, "fetch": {**result["fetch"], "text": text}}
    wire = Wire(
        _ok({**FIXTURE, "results": [page]}), fetch_page_content={"format": "json"}
    )
    results = asyncio.run(wire.search("q"))

    got = results[0]["fetch"]["text"]
    if size == 10:
        assert got == text
    else:
        encoded = json.dumps(text, ensure_ascii=False)
        assert got == encoded[:20_000] + "\n\n[truncated]"


def test_without_fetch_request_and_results_are_unchanged() -> None:
    wire = Wire(_ok(PLAIN))
    results = asyncio.run(wire.search("q", location="US"))

    assert dict(wire.requests[0].url.params) == {"query": "q", "location": "US"}
    assert results[0] == {
        "title": "Example Domains",
        "url": "https://iana.org/domains/example",
        "snippet": FIXTURE["results"][0]["snippet"],
        "site_name": "iana.org",
        "date": "2026-09-27T00:00:00Z",
    }


def test_fetch_checks_params_like_search_query() -> None:
    wire = Wire(_ok(FIXTURE), fetch_page_content=True)
    with pytest.raises(ModelRetry, match="page must be between 0 and 10"):
        asyncio.run(wire.search("q", page=11, fetch_page_content=True))
    assert wire.requests == []


def test_fetch_api_error_becomes_model_retry() -> None:
    wire = Wire(
        lambda request: httpx.Response(400, json={"error": "bad fetch"}),
        fetch_page_content=True,
    )
    with pytest.raises(ModelRetry, match="TinyFish request failed"):
        asyncio.run(wire.search("q", fetch_page_content=True))


def test_fetch_keeps_sdk_retries() -> None:
    responses = iter(
        [httpx.Response(503, json={"error": "busy"}), httpx.Response(200, json=FIXTURE)]
    )
    wire = Wire(lambda request: next(responses), fetch_page_content=True)
    results = asyncio.run(wire.search("q", fetch_page_content=True))

    assert len(wire.requests) == 2
    assert results[0]["fetch"]["title"] == "Example Domains"


def test_fetch_in_the_tool_definition() -> None:
    model = TestModel(call_tools=[])
    capability = TinyFish(api_key="k", fetch_page_content=True)
    Agent(model, capabilities=[capability]).run_sync("hi")
    params = model.last_model_request_parameters
    assert params is not None
    search = next(t for t in params.function_tools if t.name == "tinyfish_search")
    assert len(search.description or "") <= 1024
    assert "fetch" not in search.parameters_json_schema["properties"]
    fetch = search.parameters_json_schema["properties"]["fetch_page_content"]
    assert fetch["type"] == "boolean"
    assert fetch["default"] is True
    assert len(fetch.get("description", "")) <= 1024
    assert search.parameters_json_schema["required"] == ["query"]


def test_private_sdk_names_used_for_page_content_exist() -> None:
    # Search with page content relies on these SDK internals (imported only on
    # that path); CI runs against the newest tinyfish release, so a rename fails
    # here first.
    from tinyfish.search import _build_search_params

    client = TinyFish(api_key="k")._clients[0]
    assert callable(_build_search_params)
    assert callable(client._get)
    assert client.product_url("search") == "https://api.search.tinyfish.ai/"


def test_package_imports_without_the_private_sdk_name() -> None:
    code = (
        "import tinyfish.search as s; del s._build_search_params; "
        "import pydantic_ai_tinyfish"
    )
    subprocess.run([sys.executable, "-c", code], check=True)


def _run_with_model_args(wire: Wire, args: dict[str, Any]) -> Any:
    """Run an agent whose model calls tinyfish_search once with `args`."""
    seen: dict[str, Any] = {}

    def model(messages: list[ModelMessage], info: AgentInfo) -> ModelResponse:
        seen["tools"] = {t.name: t for t in info.function_tools}
        if len(messages) == 1:
            return ModelResponse(parts=[ToolCallPart("tinyfish_search", args)])
        return ModelResponse(parts=[TextPart("done")])

    Agent(FunctionModel(model), capabilities=[wire.capability]).run_sync("hi")
    return seen["tools"]["tinyfish_search"]


def test_hard_off_removes_input_and_ignores_it() -> None:
    wire = Wire(_ok(PLAIN), fetch_page_content=False)
    tool = _run_with_model_args(wire, {"query": "q", "fetch_page_content": True})

    assert "fetch_page_content" not in tool.parameters_json_schema["properties"]
    assert "fetch_page_content" not in (tool.description or "")
    (request,) = wire.requests
    assert "fetch" not in request.url.params


@pytest.mark.parametrize("setting, sent", [(True, "{}"), ({"a": 1}, '{"a":1}')])
def test_on_by_default_and_model_may_turn_it_off(setting: Any, sent: str) -> None:
    wire = Wire(_ok(FIXTURE), fetch_page_content=setting)
    tool = _run_with_model_args(wire, {"query": "q"})
    _run_with_model_args(wire, {"query": "q", "fetch_page_content": False})

    prop = tool.parameters_json_schema["properties"]["fetch_page_content"]
    assert prop["default"] is True
    assert "on by default" in prop["description"]
    on, off = wire.requests
    assert on.url.params["fetch"] == sent
    assert "fetch" not in off.url.params


def test_page_content_is_off_by_default() -> None:
    wire = Wire(_ok(PLAIN))
    tool = _run_with_model_args(wire, {"query": "q", "fetch_page_content": True})

    assert "fetch_page_content" not in tool.parameters_json_schema["properties"]
    assert "fetch" not in wire.requests[0].url.params


@pytest.mark.parametrize(
    "bad, match",
    [
        ("yes", "must be None, True"),
        ({"x": object()}, "JSON-serializable"),
        ({"k": "x" * 300}, "at most 256"),
    ],
)
def test_bad_setting_fails_at_construction(bad: Any, match: str) -> None:
    with pytest.raises(ValueError, match=match):
        TinyFish(api_key="k", fetch_page_content=bad)


def test_from_spec_takes_the_setting(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "k")
    assert TinyFish.from_spec(fetch_page_content=False).fetch_page_content is False
