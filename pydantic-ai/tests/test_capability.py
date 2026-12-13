"""Unit tests for the TinyFish capability. The SDK client is faked; no network calls."""

from __future__ import annotations

import asyncio
import os
from types import SimpleNamespace
from typing import Any

import pytest
from pydantic_ai import Agent, ModelRetry
from pydantic_ai.messages import ToolReturnPart
from pydantic_ai.models.test import TestModel
from tinyfish.agent.types import AgentRunResponse
from tinyfish.fetch.types import FetchResponse
from tinyfish.search.types import SearchQueryResponse

from pydantic_ai_tinyfish import TinyFish

SEARCH = SearchQueryResponse.model_validate(
    {
        "query": "a",
        "results": [
            {
                "position": 1,
                "site_name": "en.wikipedia.org",
                "snippet": "Dune is a 1965 novel by Frank Herbert.",
                "title": "Dune (novel)",
                "url": "https://en.wikipedia.org/wiki/Dune_(novel)",
                "date": "2024-01-02",
            }
        ],
        "total_results": 1,
        "page": 0,
    }
)

FETCH = FetchResponse.model_validate(
    {
        "results": [
            {
                "url": "https://example.com",
                "title": "Example Domain",
                "text": "x" * 50,
                "format": "markdown",
            }
        ],
        "errors": [{"url": "https://example.com/missing", "error": "page_not_found"}],
    }
)

AGENT_OK = AgentRunResponse.model_validate(
    {
        "run_id": "r1",
        "status": "COMPLETED",
        "num_of_steps": 3,
        "result": {"plan": "Pro"},
        "error": None,
    }
)

AGENT_FAILED = AgentRunResponse.model_validate(
    {
        "run_id": "r2",
        "status": "FAILED",
        "num_of_steps": 1,
        "result": None,
        "error": {"message": "Site blocked the browser", "category": "AGENT_FAILURE"},
    }
)


class FakeClient:
    """Stands in for AsyncTinyFish and records every call."""

    def __init__(self, agent_response: AgentRunResponse = AGENT_OK) -> None:
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

        async def query(*args: Any, **kwargs: Any) -> SearchQueryResponse:
            self.calls.append(("search", args, kwargs))
            return SEARCH

        async def get_contents(*args: Any, **kwargs: Any) -> FetchResponse:
            self.calls.append(("fetch", args, kwargs))
            return FETCH

        async def run(*args: Any, **kwargs: Any) -> AgentRunResponse:
            self.calls.append(("agent", args, kwargs))
            return agent_response

        self.search = SimpleNamespace(query=query)
        self.fetch = SimpleNamespace(get_contents=get_contents)
        self.agent = SimpleNamespace(run=run)


def tool_returns(result: Any) -> dict[str, Any]:
    returns: dict[str, Any] = {}
    for message in result.all_messages():
        for part in message.parts:
            if isinstance(part, ToolReturnPart):
                returns[part.tool_name] = part.content
    return returns


def tool_defs(capability: TinyFish[Any]) -> dict[str, Any]:
    model = TestModel(call_tools=[])
    Agent(model, capabilities=[capability]).run_sync("hi")
    params = model.last_model_request_parameters
    assert params is not None
    return {t.name: t for t in params.function_tools}


def test_tool_names_and_schemas() -> None:
    tools = tool_defs(TinyFish(client=FakeClient()))  # type: ignore[arg-type]
    assert sorted(tools) == ["tinyfish_fetch", "tinyfish_search", "tinyfish_web_agent"]
    search = tools["tinyfish_search"]
    assert "Search the web with TinyFish" in (search.description or "")
    assert search.parameters_json_schema["required"] == ["query"]
    assert "include_domains" not in search.parameters_json_schema["properties"]
    assert "real browser" in (tools["tinyfish_web_agent"].description or "")


def test_read_only_mode_drops_web_agent() -> None:
    capability = TinyFish(client=FakeClient(), include_web_agent=False)  # type: ignore[arg-type]
    assert sorted(tool_defs(capability)) == ["tinyfish_fetch", "tinyfish_search"]
    assert "tinyfish_web_agent" not in (capability.get_instructions() or "")


def test_instructions_and_guidance() -> None:
    assert "tinyfish_web_agent" in (
        TinyFish(client=FakeClient()).get_instructions() or ""
    )  # type: ignore[arg-type]
    assert TinyFish(client=FakeClient(), guidance="").get_instructions() is None  # type: ignore[arg-type]
    custom = TinyFish(client=FakeClient(), guidance="Only cite .gov sites.")  # type: ignore[arg-type]
    assert custom.get_instructions() == "Only cite .gov sites."


def test_agent_run_calls_all_tools_and_maps_results() -> None:
    client = FakeClient()
    capability = TinyFish(  # type: ignore[arg-type]
        client=client, include_domains=["wikipedia.org", " britannica.com "]
    )
    agent = Agent(TestModel(), capabilities=[capability])
    result = agent.run_sync("Who wrote Dune?")
    returns = tool_returns(result)

    search_call = next(c for c in client.calls if c[0] == "search")
    assert search_call[2]["include_domains"] == "wikipedia.org,britannica.com"
    assert "exclude_domains" not in search_call[2]
    assert returns["tinyfish_search"] == [
        {
            "title": "Dune (novel)",
            "url": "https://en.wikipedia.org/wiki/Dune_(novel)",
            "snippet": "Dune is a 1965 novel by Frank Herbert.",
            "site_name": "en.wikipedia.org",
            "date": "2024-01-02",
        }
    ]
    assert returns["tinyfish_fetch"][1] == {
        "url": "https://example.com/missing",
        "title": None,
        "text": None,
        "error": "page_not_found",
    }
    assert returns["tinyfish_web_agent"] == {
        "status": "COMPLETED",
        "result": {"plan": "Pro"},
        "error": None,
    }
    agent_call = next(c for c in client.calls if c[0] == "agent")
    assert agent_call[2]["browser_profile"] == "lite"


def test_fetch_truncates_pages() -> None:
    client = FakeClient()
    agent = Agent(
        TestModel(call_tools=["tinyfish_fetch"]),
        capabilities=[TinyFish(client=client, max_page_chars=10)],  # type: ignore[arg-type]
    )
    page = tool_returns(agent.run_sync("read it"))["tinyfish_fetch"][0]
    assert page["text"] == "x" * 10 + "\n\n[truncated]"


def test_fetch_asks_model_to_retry_on_too_many_urls() -> None:
    client = FakeClient()
    capability = TinyFish(client=client)  # type: ignore[arg-type]
    toolset = capability.get_toolset()
    fetch = toolset.tools["tinyfish_fetch"].function

    with pytest.raises(ModelRetry, match="at most 10"):
        asyncio.run(fetch([f"https://e.com/{i}" for i in range(11)]))  # type: ignore[misc]
    with pytest.raises(ModelRetry, match="at least one"):
        asyncio.run(fetch([]))  # type: ignore[misc]
    assert client.calls == []


def test_failed_web_agent_run_is_reported_not_raised() -> None:
    agent = Agent(
        TestModel(call_tools=["tinyfish_web_agent"]),
        capabilities=[TinyFish(client=FakeClient(AGENT_FAILED))],  # type: ignore[arg-type]
    )
    out = tool_returns(agent.run_sync("do it"))["tinyfish_web_agent"]
    assert out == {
        "status": "FAILED",
        "result": None,
        "error": "Site blocked the browser",
    }


def test_validation() -> None:
    with pytest.raises(ValueError, match="not both"):
        TinyFish(include_domains=["a.com"], exclude_domains=["b.com"])
    with pytest.raises(ValueError, match="at least 1"):
        TinyFish(max_page_chars=0)


def test_requires_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TINYFISH_API_KEY", raising=False)
    with pytest.raises(ValueError, match="TINYFISH_API_KEY"):
        TinyFish().get_toolset()


def test_tags_its_own_clients_without_touching_environ(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from importlib.metadata import version

    for name in ("TF_API_INTEGRATION", "TF_CLIENT_NAME", "TF_CLIENT_VERSION"):
        monkeypatch.delenv(name, raising=False)
    client, agent_client = TinyFish(api_key="k")._clients
    headers = client._build_default_headers()
    assert headers["X-TF-Client-Name"] == "pydantic-ai"
    assert headers["X-TF-Client-Version"] == version("pydantic-ai-tinyfish")
    body = agent_client._inject_integration("/v1/automation/run", {})
    assert body == {"api_integration": "pydantic-ai"}
    assert agent_client._inject_integration("/v1/search", {}) == {}
    for name in ("TF_API_INTEGRATION", "TF_CLIENT_NAME", "TF_CLIENT_VERSION"):
        assert name not in os.environ


def test_agent_client_never_retries() -> None:
    client, agent_client = TinyFish(api_key="k", agent_timeout=123)._clients
    assert agent_client._max_retries == 0
    assert agent_client._client.timeout.read == 123
    assert client._max_retries == 2


def test_api_key_not_in_repr() -> None:
    assert "secret-key" not in repr(TinyFish(api_key="secret-key"))


def test_from_spec(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "k")
    capability = TinyFish.from_spec(include_web_agent=False, exclude_domains=["a.com"])
    assert capability.include_web_agent is False
    assert list(capability.exclude_domains) == ["a.com"]
    agent = Agent.from_spec(
        {"model": "test", "capabilities": [{"TinyFish": {"include_web_agent": False}}]},
        custom_capability_types=[TinyFish],
    )
    assert agent is not None


def test_clients_built_once(monkeypatch: pytest.MonkeyPatch) -> None:
    built: list[object] = []
    import pydantic_ai_tinyfish._capability as cap

    real = cap._TaggedTinyFish

    def counting(*args: Any, **kwargs: Any) -> Any:
        built.append(kwargs)
        return real(*args, **kwargs)

    monkeypatch.setattr(cap, "_TaggedTinyFish", counting)
    capability = TinyFish(api_key="k")
    capability.get_toolset()
    capability.get_toolset()
    assert len(built) == 2  # one search/fetch client, one agent client


def test_api_errors_become_model_retry() -> None:
    import httpx
    from tinyfish import RateLimitError

    client = FakeClient()

    async def rate_limited(*args: Any, **kwargs: Any) -> Any:
        request = httpx.Request("GET", "https://api.search.tinyfish.ai")
        response = httpx.Response(429, request=request, json={"error": "slow down"})
        raise RateLimitError("rate limited", response=response)

    client.search.query = rate_limited
    search = TinyFish(client=client).get_toolset().tools["tinyfish_search"].function  # type: ignore[arg-type]
    with pytest.raises(ModelRetry, match="TinyFish request failed"):
        asyncio.run(search("q"))  # type: ignore[misc]


@pytest.mark.parametrize("status", [401, 402, 403])
def test_errors_a_retry_cannot_fix_end_the_run(status: int) -> None:
    import httpx
    from tinyfish import (
        AuthenticationError,
        PaymentRequiredError,
        PermissionDeniedError,
    )

    error_type = {
        401: AuthenticationError,
        402: PaymentRequiredError,
        403: PermissionDeniedError,
    }[status]
    client = FakeClient()

    async def refused(*args: Any, **kwargs: Any) -> Any:
        request = httpx.Request("GET", "https://api.search.tinyfish.ai")
        response = httpx.Response(status, request=request, json={"error": "no"})
        raise error_type("refused", response=response)

    client.search.query = refused
    search = TinyFish(client=client).get_toolset().tools["tinyfish_search"].function  # type: ignore[arg-type]
    with pytest.raises(error_type):
        asyncio.run(search("q"))  # type: ignore[misc]


def test_sdk_input_errors_become_model_retry() -> None:
    client = FakeClient()

    async def bad_input(*args: Any, **kwargs: Any) -> Any:
        raise ValueError("page must be between 0 and 9999")

    client.search.query = bad_input
    search = TinyFish(client=client).get_toolset().tools["tinyfish_search"].function  # type: ignore[arg-type]
    with pytest.raises(ModelRetry, match="page must be"):
        asyncio.run(search("q", page=11))  # type: ignore[misc]


def test_agent_server_error_is_reported_not_retried() -> None:
    import httpx
    from tinyfish import InternalServerError

    client = FakeClient()
    calls: list[str] = []

    async def failing(*args: Any, **kwargs: Any) -> Any:
        calls.append("run")
        request = httpx.Request("POST", "https://agent.tinyfish.ai/v1/automation/run")
        response = httpx.Response(503, request=request, json={"error": "busy"})
        raise InternalServerError("busy", response=response)

    client.agent.run = failing
    tool = TinyFish(client=client).get_toolset().tools["tinyfish_web_agent"].function  # type: ignore[arg-type]
    result = asyncio.run(tool("https://example.com", "find the price"))  # type: ignore[misc]
    assert result["status"] == "FAILED"
    assert "may have started" in result["error"]
    assert calls == ["run"]


# The tests below use the real SDK client with a fake HTTP transport, so the SDK's
# own retries, timeouts and response parsing run as they do in production.


class Wire(list):  # type: ignore[type-arg]
    """Requests the fake transport saw, plus the response to give per path."""

    def __init__(self) -> None:
        super().__init__()
        self.routes: dict[str, Any] = {}


@pytest.fixture
def wire(monkeypatch: pytest.MonkeyPatch) -> Wire:
    """Route every SDK request to a fake transport, with no retry backoff waits."""
    import httpx
    import tinyfish._utils.client.async_ as sdk_async

    seen = Wire()

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return seen.routes[request.url.path.rstrip("/") or "/"](request)  # type: ignore[no-any-return]

    real = httpx.AsyncClient

    def client(*args: Any, **kwargs: Any) -> httpx.AsyncClient:
        return real(*args, transport=httpx.MockTransport(handler), **kwargs)

    async def no_wait(_: float) -> None:
        return None

    monkeypatch.setattr(sdk_async.httpx, "AsyncClient", client)
    monkeypatch.setattr(asyncio, "sleep", no_wait)
    return seen


def _agent_tool(capability: TinyFish[Any]) -> Any:
    return capability.get_toolset().tools["tinyfish_web_agent"].function


def test_given_client_web_agent_server_error_is_sent_once(wire: Wire) -> None:
    import httpx
    from tinyfish import AsyncTinyFish

    wire.routes["/v1/automation/run"] = lambda r: httpx.Response(
        503, json={"error": {"message": "busy"}}
    )
    capability = TinyFish(client=AsyncTinyFish(api_key="k"), agent_timeout=42)
    result = asyncio.run(_agent_tool(capability)("https://example.com", "price"))
    assert result["status"] == "FAILED"
    assert len(wire) == 1
    _, agent_client = capability._clients
    assert agent_client._max_retries == 0
    assert agent_client._client.timeout.read == 42


def test_given_client_still_used_for_search(wire: Wire) -> None:
    import httpx
    from tinyfish import AsyncTinyFish

    wire.routes["/"] = lambda r: httpx.Response(
        200, json=SEARCH.model_dump(mode="json")
    )
    given = AsyncTinyFish(api_key="k")
    capability = TinyFish(client=given)
    search = capability.get_toolset().tools["tinyfish_search"].function
    asyncio.run(search("dune"))
    assert capability._clients[0] is given
    assert wire[0].headers["X-API-Key"] == "k"


@pytest.mark.parametrize(
    "body",
    [b"not json", b'{"status": 42}'],
    ids=["invalid-json", "schema-mismatch"],
)
def test_unparseable_agent_response_is_a_failed_run(wire: Wire, body: bytes) -> None:
    import httpx

    wire.routes["/v1/automation/run"] = lambda r: httpx.Response(200, content=body)
    result = asyncio.run(
        _agent_tool(TinyFish(api_key="k"))("https://example.com", "price")
    )
    assert result["status"] == "FAILED"
    assert "may have" in result["error"]
    assert len(wire) == 1


def test_agent_run_tags_reach_the_wire(wire: Wire) -> None:
    import json

    import httpx

    wire.routes["/v1/automation/run"] = lambda r: httpx.Response(
        200, json=AGENT_OK.model_dump(mode="json")
    )
    result = asyncio.run(
        _agent_tool(TinyFish(api_key="k"))("https://example.com", "price")
    )
    assert result["status"] == "COMPLETED"
    (request,) = wire
    assert request.headers["X-TF-Client-Name"] == "pydantic-ai"
    assert json.loads(request.content)["api_integration"] == "pydantic-ai"


def test_agent_timeout_is_sent_once_and_reported(wire: Wire) -> None:
    import httpx

    def timeout(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    wire.routes["/v1/automation/run"] = timeout
    result = asyncio.run(
        _agent_tool(TinyFish(api_key="k"))("https://example.com", "price")
    )
    assert result["status"] == "FAILED"
    assert "may have started" in result["error"]
    assert len(wire) == 1


def test_agent_empty_wallet_ends_the_run(wire: Wire) -> None:
    import httpx
    from tinyfish import PaymentRequiredError

    wire.routes["/v1/automation/run"] = lambda r: httpx.Response(
        402, json={"error": {"message": "insufficient credit"}}
    )
    with pytest.raises(PaymentRequiredError):
        asyncio.run(_agent_tool(TinyFish(api_key="k"))("https://example.com", "x"))
    assert len(wire) == 1
