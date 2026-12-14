"""Unit tests for TinyFishToolSpec. The SDK is stubbed; no network calls."""

from __future__ import annotations

import json
import os
from typing import Any, Dict, List

import httpx
import pytest
from llama_index.core.schema import Document
from llama_index.core.tools import FunctionTool
from tinyfish import APIStatusError
from tinyfish.agent.types import AgentRunResponse
from tinyfish.fetch.types import FetchResponse
from tinyfish.search.types import SearchQueryResponse

from llama_index.tools.tinyfish import TinyFishToolSpec

SEARCH = SearchQueryResponse.model_validate(
    {
        "query": "who wrote dune",
        "results": [
            {
                "position": 1,
                "site_name": "en.wikipedia.org",
                "snippet": "Dune is a 1965 novel by Frank Herbert.",
                "title": "Dune (novel)",
                "url": "https://en.wikipedia.org/wiki/Dune_(novel)",
                "date": "2024-01-02",
            },
            {
                "position": 2,
                "site_name": "example.com",
                "snippet": "Second result.",
                "title": "Second",
                "url": "https://example.com/2",
            },
        ],
        "total_results": 2,
        "page": 0,
    }
)

FETCH = FetchResponse.model_validate(
    {
        "results": [
            {
                "url": "https://example.com",
                "final_url": "https://example.com/",
                "title": "Example Domain",
                "description": None,
                "language": "en",
                "text": "# Example Domain\n\nThis domain is for examples.",
                "format": "markdown",
            },
        ],
        "errors": [{"url": "https://example.com/missing", "error": "page_not_found"}],
    }
)

AGENT_OK = AgentRunResponse.model_validate(
    {
        "run_id": "run_1",
        "status": "COMPLETED",
        "num_of_steps": 4,
        "result": {"plan": "Pro", "price": "$20"},
        "error": None,
    }
)

AGENT_FAILED = AgentRunResponse.model_validate(
    {
        "run_id": "run_2",
        "status": "FAILED",
        "num_of_steps": 2,
        "result": None,
        "error": {"message": "Site blocked the browser", "category": "AGENT_FAILURE"},
    }
)


class Recorder:
    """Stands in for an SDK resource method and records its arguments."""

    def __init__(self, response: Any) -> None:
        self.response = response
        self.calls: List[Dict[str, Any]] = []

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        self.calls.append({"args": args, "kwargs": kwargs})
        return self.response


class AsyncRecorder(Recorder):
    async def __call__(self, *args: Any, **kwargs: Any) -> Any:  # type: ignore[override]
        return super().__call__(*args, **kwargs)


@pytest.fixture
def tool(monkeypatch: pytest.MonkeyPatch) -> TinyFishToolSpec:
    for name in ("TF_API_INTEGRATION", "TF_CLIENT_NAME", "TF_CLIENT_VERSION"):
        monkeypatch.delenv(name, raising=False)
    return TinyFishToolSpec(api_key="test-key")


def test_requires_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TINYFISH_API_KEY", raising=False)
    with pytest.raises(ValueError, match="TINYFISH_API_KEY"):
        TinyFishToolSpec()


def test_reads_api_key_from_env(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "env-key")
    assert TinyFishToolSpec().api_key == "env-key"


def test_tags_its_own_clients_without_touching_environ(tool: TinyFishToolSpec) -> None:
    from importlib.metadata import version

    expected = version("llama-index-tools-tinyfish")
    for client in (tool.client, tool.async_client, tool.agent_client):
        headers = client._build_default_headers()
        assert headers["X-TF-Client-Name"] == "llamaindex"
        assert headers["X-TF-Client-Version"] == expected
    body = tool.agent_client._inject_integration("/v1/automation/run", {})
    assert body == {"api_integration": "llamaindex"}
    assert tool.client._inject_integration("/v1/search", {}) == {}
    for name in ("TF_API_INTEGRATION", "TF_CLIENT_NAME", "TF_CLIENT_VERSION"):
        assert name not in os.environ


def test_tags_reach_the_wire(tool: TinyFishToolSpec) -> None:
    # The tags rely on private SDK hooks; if a tinyfish release stops calling
    # them, the requests go out untagged with no error, so check the real request.
    seen: List[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        if request.url.path.startswith("/v1/automation/"):
            return httpx.Response(200, json=AGENT_OK.model_dump(mode="json"))
        return httpx.Response(200, json=SEARCH.model_dump(mode="json"))

    for client in (tool.client, tool.agent_client):
        # Keep the headers and base URL the SDK built; only the transport changes.
        client._client = httpx.Client(
            base_url=client._client.base_url,
            headers=client._client.headers,
            transport=httpx.MockTransport(handler),
        )
    tool.tinyfish_search("dune")
    tool.tinyfish_web_agent("https://example.com", "find the price")
    search, agent = seen
    for request in seen:
        assert request.headers["X-TF-Client-Name"] == "llamaindex"
    assert "api_integration" not in json.loads(search.content or b"{}")
    assert json.loads(agent.content)["api_integration"] == "llamaindex"


def _wire_agent(tool: TinyFishToolSpec, handler: Any) -> List[httpx.Request]:
    calls: List[httpx.Request] = []

    def record(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        return handler(request)  # type: ignore[no-any-return]

    tool.agent_client._client = httpx.Client(
        base_url=tool.agent_client._client.base_url,
        headers=tool.agent_client._client.headers,
        transport=httpx.MockTransport(record),
    )
    return calls


def _timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("timed out", request=request)


@pytest.mark.parametrize(
    "handler",
    [
        lambda r: httpx.Response(503, json={"error": {"message": "unavailable"}}),
        _timeout,
        lambda r: httpx.Response(200, content=b"not json"),
        lambda r: httpx.Response(200, json={"status": 42}),
    ],
    ids=["503", "timeout", "invalid-json", "schema-mismatch"],
)
def test_web_agent_failure_after_send_is_reported_once(
    tool: TinyFishToolSpec, handler: Any
) -> None:
    # The model sees this text instead of an exception, so it is told not to
    # start the same run again.
    calls = _wire_agent(tool, handler)
    text = tool.tinyfish_web_agent("https://example.com", "find the price")
    assert "may have started" in text
    assert len(calls) == 1


def test_web_agent_refused_request_raises(tool: TinyFishToolSpec) -> None:
    calls = _wire_agent(
        tool, lambda r: httpx.Response(402, json={"error": {"message": "no credit"}})
    )
    with pytest.raises(APIStatusError):
        tool.tinyfish_web_agent("https://example.com", "find the price")
    assert len(calls) == 1


def test_agent_clients_never_retry(tool: TinyFishToolSpec) -> None:
    assert tool.agent_client._max_retries == 0
    assert tool.async_agent_client._max_retries == 0
    assert tool.client._max_retries == 2


def test_tool_list_names_and_descriptions(tool: TinyFishToolSpec) -> None:
    tools = tool.to_tool_list()
    names = [t.metadata.name for t in tools]
    assert names == ["tinyfish_search", "tinyfish_fetch", "tinyfish_web_agent"]
    descriptions = {t.metadata.name: t.metadata.description for t in tools}
    assert "Search the web" in descriptions["tinyfish_search"]
    assert "Read up to 10 web pages" in descriptions["tinyfish_fetch"]
    assert "real browser" in descriptions["tinyfish_web_agent"]
    # ToolMetadata.to_openai_tool() raises above 1024 characters; the description
    # includes the signature and the docstring with its indentation (kept on
    # Python 3.11 and 3.12, stripped by 3.13).
    for t in tools:
        assert len(t.metadata.description) <= 1024, t.metadata.name
        t.metadata.to_openai_tool()
    schema = tools[0].metadata.get_parameters_dict()
    assert schema["required"] == ["query"]
    assert "include_domains" in schema["properties"]


def test_search_maps_results_and_filters(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = Recorder(SEARCH)
    monkeypatch.setattr(tool.client.search, "query", rec)
    docs = tool.tinyfish_search(
        "who wrote dune",
        location="US",
        include_domains=["wikipedia.org", " britannica.com "],
        recency_minutes=60,
        domain_type="web",
        page=0,
    )
    assert rec.calls[0]["args"] == ("who wrote dune",)
    assert rec.calls[0]["kwargs"] == {
        "location": "US",
        "include_domains": "wikipedia.org,britannica.com",
        "recency_minutes": 60,
        "domain_type": "web",
        "page": 0,
    }
    assert [type(d) for d in docs] == [Document, Document]
    assert docs[0].text == (
        "Dune (novel)\nhttps://en.wikipedia.org/wiki/Dune_(novel)\n2024-01-02\n"
        "Dune is a 1965 novel by Frank Herbert."
    )
    assert docs[1].text == "Second\nhttps://example.com/2\nSecond result."
    assert docs[0].metadata == {
        "url": "https://en.wikipedia.org/wiki/Dune_(novel)",
        "title": "Dune (novel)",
        "site_name": "en.wikipedia.org",
        "position": 1,
        "date": "2024-01-02",
    }
    assert "date" not in docs[1].metadata


def test_search_sends_no_empty_filters(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = Recorder(SEARCH)
    monkeypatch.setattr(tool.client.search, "query", rec)
    tool.tinyfish_search("q", include_domains=[], exclude_domains=["  "])
    assert rec.calls[0]["kwargs"] == {}


async def test_async_search(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = AsyncRecorder(SEARCH)
    monkeypatch.setattr(tool.async_client.search, "query", rec)
    docs = await tool.atinyfish_search("who wrote dune", exclude_domains=["a.com"])
    assert rec.calls[0]["kwargs"] == {"exclude_domains": "a.com"}
    assert len(docs) == 2


def test_fetch_maps_results_and_errors(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = Recorder(FETCH)
    monkeypatch.setattr(tool.client.fetch, "get_contents", rec)
    urls = [
        "https://example.com",
        "https://example.com/missing",
    ]
    docs = tool.tinyfish_fetch(urls)
    assert rec.calls[0]["args"] == (urls,)
    assert rec.calls[0]["kwargs"] == {"format": "markdown"}
    assert docs[0].text.startswith(
        "URL: https://example.com\nTitle: Example Domain\n\n# Example Domain"
    )
    assert docs[0].metadata["final_url"] == "https://example.com/"
    assert docs[0].metadata["title"] == "Example Domain"
    assert "description" not in docs[0].metadata
    assert docs[1].text == "Could not fetch https://example.com/missing: page_not_found"
    assert docs[1].metadata == {
        "url": "https://example.com/missing",
        "error": "page_not_found",
    }


def test_fetch_validates_input(tool: TinyFishToolSpec) -> None:
    with pytest.raises(ValueError, match="at least one URL"):
        tool.tinyfish_fetch([])
    with pytest.raises(ValueError, match="at most 10"):
        tool.tinyfish_fetch([f"https://example.com/{i}" for i in range(11)])


async def test_async_fetch(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = AsyncRecorder(FETCH)
    monkeypatch.setattr(tool.async_client.fetch, "get_contents", rec)
    docs = await tool.atinyfish_fetch(["https://example.com"], format="html")
    assert rec.calls[0]["kwargs"] == {"format": "html"}
    assert len(docs) == 2


def test_web_agent_completed(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = Recorder(AGENT_OK)
    monkeypatch.setattr(tool.agent_client.agent, "run", rec)
    schema = {"type": "object", "properties": {"plan": {"type": "string"}}}
    out = tool.tinyfish_web_agent(
        url="https://example.com/pricing",
        goal="Return the cheapest plan",
        output_schema=schema,
    )
    assert json.loads(out) == {"plan": "Pro", "price": "$20"}
    kwargs = rec.calls[0]["kwargs"]
    assert kwargs["url"] == "https://example.com/pricing"
    assert kwargs["goal"] == "Return the cheapest plan"
    assert kwargs["output_schema"] == schema
    assert kwargs["browser_profile"] == "lite"


def test_web_agent_failed_returns_reason(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tool.agent_client.agent, "run", Recorder(AGENT_FAILED))
    out = tool.tinyfish_web_agent(url="https://example.com", goal="do it")
    assert out == "TinyFish Web Agent run FAILED: Site blocked the browser"


def test_stealth_profile_and_agent_timeout(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in ("TF_API_INTEGRATION", "TF_CLIENT_NAME", "TF_CLIENT_VERSION"):
        monkeypatch.delenv(name, raising=False)
    tool = TinyFishToolSpec(api_key="k", browser_profile="stealth", agent_timeout=900)
    assert tool.browser_profile == "stealth"
    assert tool.agent_timeout == 900


async def test_web_agent_async_through_function_tool(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    rec = AsyncRecorder(AGENT_OK)
    monkeypatch.setattr(tool.async_agent_client.agent, "run", rec)
    agent_tool: FunctionTool = tool.to_tool_list()[2]
    output = await agent_tool.acall(url="https://example.com", goal="Return the plan")
    assert json.loads(output.content) == {"plan": "Pro", "price": "$20"}


def test_search_sync_through_function_tool(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tool.client.search, "query", Recorder(SEARCH))
    search_tool: FunctionTool = tool.to_tool_list()[0]
    output = search_tool.call(query="who wrote dune")
    assert "Frank Herbert" in output.content
    # The model must see URLs to cite them or pass them to tinyfish_fetch.
    assert "https://en.wikipedia.org/wiki/Dune_(novel)" in output.content
    assert "https://example.com/2" in output.content


def test_fetch_output_seen_by_model_names_each_page(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(tool.client.fetch, "get_contents", Recorder(FETCH))
    fetch_tool: FunctionTool = tool.to_tool_list()[1]
    output = fetch_tool.call(urls=["https://example.com"])
    assert "URL: https://example.com\nTitle: Example Domain" in output.content
    assert "Could not fetch https://example.com/missing" in output.content


async def test_function_agent_calls_search(
    tool: TinyFishToolSpec, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A FunctionAgent picks tinyfish_search and answers from its result."""
    types = pytest.importorskip("llama_index.core.base.llms.types")
    mock = pytest.importorskip("llama_index.core.llms.mock")
    if not hasattr(types, "ToolCallBlock") or not hasattr(
        mock, "MockFunctionCallingLLM"
    ):
        pytest.skip("the mock tool-calling LLM needs llama-index-core 0.14.12+")
    from llama_index.core.agent.workflow import FunctionAgent

    MockFunctionCallingLLM = mock.MockFunctionCallingLLM

    ChatMessage, MessageRole = types.ChatMessage, types.MessageRole
    ToolCallBlock = types.ToolCallBlock

    def respond(messages: Any, **kwargs: Any) -> ChatMessage:
        tool_messages = [m for m in messages if m.role == MessageRole.TOOL]
        if tool_messages:
            return ChatMessage(
                role=MessageRole.ASSISTANT,
                content=f"Answer: {tool_messages[-1].content}",
            )
        return ChatMessage(
            role=MessageRole.ASSISTANT,
            blocks=[
                ToolCallBlock(
                    tool_call_id="call-1",
                    tool_name="tinyfish_search",
                    tool_kwargs={"query": "who wrote dune"},
                )
            ],
        )

    rec = AsyncRecorder(SEARCH)
    monkeypatch.setattr(tool.async_client.search, "query", rec)
    agent = FunctionAgent(
        tools=tool.to_tool_list(),
        llm=MockFunctionCallingLLM(response_generator=respond),
    )
    response = await agent.run("Who wrote Dune?")
    assert rec.calls[0]["args"] == ("who wrote dune",)
    assert "Frank Herbert" in str(response)


async def test_async_web_agent_timeout_is_reported_once(
    tool: TinyFishToolSpec,
) -> None:
    calls: List[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        calls.append(request)
        raise httpx.ReadTimeout("timed out", request=request)

    tool.async_agent_client._client = httpx.AsyncClient(
        base_url=tool.async_agent_client._client.base_url,
        headers=tool.async_agent_client._client.headers,
        transport=httpx.MockTransport(handler),
    )
    text = await tool.atinyfish_web_agent("https://example.com", "find the price")
    assert "may have started" in text
    assert len(calls) == 1
