import asyncio
import json
import os

import httpx
import pytest
from agents import Agent, Runner
from agents.items import ModelResponse
from agents.models.interface import Model
from agents.usage import Usage
from openai.types.responses import (
    ResponseFunctionToolCall,
    ResponseOutputMessage,
    ResponseOutputText,
)

from openai_agents_tinyfish import tinyfish_fetch, tinyfish_search

SEARCH_BODY = {
    "query": "q",
    "page": 0,
    "total_results": 2,
    "results": [
        {
            "position": 1,
            "site_name": "a.com",
            "title": "A",
            "snippet": "first",
            "url": "https://a.com/x",
        },
        {
            "position": 2,
            "site_name": "b.com",
            "title": "B",
            "snippet": "second",
            "url": "https://b.com/y",
            "date": "2026-01-02",
            "publisher": "B News",
        },
    ],
}
FETCH_BODY = {
    "results": [
        {
            "url": "https://a.com/x",
            "title": "A",
            "text": "# A page",
            "format": "markdown",
        },
        {"url": "https://c.com", "text": None, "format": "markdown"},
    ],
    "errors": [{"url": "https://b.com/y", "error": "page_not_found"}],
}


@pytest.fixture(autouse=True)
def _key(monkeypatch):
    monkeypatch.setenv("TINYFISH_API_KEY", "test-key")
    monkeypatch.setenv("OPENAI_AGENTS_DISABLE_TRACING", "1")


class LoopBoundTransport(httpx.MockTransport):
    """Fails like a pooled connection when it is used from a second event loop."""

    loop = None

    async def handle_async_request(self, request):
        loop = asyncio.get_running_loop()
        self.loop = self.loop or loop
        if self.loop is not loop:
            raise RuntimeError("Event loop is closed")
        return await super().handle_async_request(request)


@pytest.fixture
def transport(monkeypatch):
    def install(*bodies):
        requests = []

        def handler(request):
            requests.append(request)
            body = bodies[min(len(requests), len(bodies)) - 1]
            return httpx.Response(200, json=body)

        real = httpx.AsyncClient
        monkeypatch.setattr(
            httpx,
            "AsyncClient",
            lambda *a, **k: real(*a, **{**k, "transport": LoopBoundTransport(handler)}),
        )
        return requests

    return install


class ScriptedModel(Model):
    """Returns queued tool calls, then a final message, like a real model would."""

    def __init__(self, calls):
        self.calls = list(calls)
        self.tool_outputs = []

    async def get_response(self, system_instructions, input, *args, **kwargs):
        if isinstance(input, list):
            self.tool_outputs = [
                i["output"]
                for i in input
                if isinstance(i, dict) and i.get("type") == "function_call_output"
            ]
        if self.calls:
            name, args = self.calls.pop(0)
            item = ResponseFunctionToolCall(
                id=f"fc_{name}",
                call_id=f"call_{len(self.calls)}_{name}",
                name=name,
                arguments=json.dumps(args),
                type="function_call",
            )
        else:
            item = ResponseOutputMessage(
                id="msg_1",
                role="assistant",
                status="completed",
                type="message",
                content=[
                    ResponseOutputText(type="output_text", text="done", annotations=[])
                ],
            )
        return ModelResponse(output=[item], usage=Usage(), response_id=None)

    def stream_response(self, *args, **kwargs):
        raise NotImplementedError


async def run(tools, calls):
    model = ScriptedModel(calls)
    agent = Agent(name="researcher", tools=tools, model=model)
    result = await Runner.run(agent, "go", max_turns=len(calls) + 2)
    assert result.final_output == "done"
    return model.tool_outputs


async def test_search_params_headers_and_markdown(transport):
    reqs = transport(SEARCH_BODY)
    tool = tinyfish_search(
        location="US", include_domains=["a.com", " b.com "], purpose="brief"
    )
    [out] = await run(
        [tool],
        [
            (
                "tinyfish_search",
                {"query": "eu ai act", "domain_type": "news", "recency_minutes": 1440},
            )
        ],
    )
    p = reqs[0].url.params
    assert reqs[0].url.host == "api.search.tinyfish.ai"
    assert p["query"] == "eu ai act" and p["domain_type"] == "news"
    assert p["include_domains"] == "a.com,b.com" and p["location"] == "US"
    assert p["recency_minutes"] == "1440" and p["purpose"] == "brief"
    assert reqs[0].headers["X-TF-Client-Name"] == "openai-agents"
    assert reqs[0].headers["X-API-Key"] == "test-key"
    assert "1. [A](https://a.com/x)" in out
    assert "B News · 2026-01-02" in out


async def test_search_max_results_and_research_papers(transport):
    reqs = transport(SEARCH_BODY)
    [out] = await run(
        [tinyfish_search(max_results=1)],
        [
            (
                "tinyfish_search",
                {"query": "q", "domain_type": "research_paper", "recency_minutes": 60},
            )
        ],
    )
    assert "recency_minutes" not in reqs[0].url.params
    assert "https://b.com/y" not in out


async def test_search_then_fetch(transport):
    reqs = transport(SEARCH_BODY, FETCH_BODY)
    search_out, fetch_out = await run(
        [tinyfish_search(), tinyfish_fetch(per_url_timeout_ms=30000)],
        [
            ("tinyfish_search", {"query": "vector databases"}),
            (
                "tinyfish_fetch",
                {"urls": ["https://a.com/x", "https://b.com/y", "https://c.com"]},
            ),
        ],
    )
    assert "https://a.com/x" in search_out
    body = json.loads(reqs[1].content)
    assert reqs[1].url.host == "api.fetch.tinyfish.ai"
    assert body["urls"] == ["https://a.com/x", "https://b.com/y", "https://c.com"]
    assert body["format"] == "markdown" and body["per_url_timeout_ms"] == 30000
    assert reqs[1].headers["X-TF-Client-Name"] == "openai-agents"
    assert "# A page" in fetch_out
    assert "Could not read https://c.com: empty_content" in fetch_out
    assert "Could not read https://b.com/y: page_not_found" in fetch_out


def test_tools_reused_across_event_loops(transport):
    reqs = transport(SEARCH_BODY, FETCH_BODY, SEARCH_BODY, FETCH_BODY)
    tools = [tinyfish_search(), tinyfish_fetch()]
    calls = [
        ("tinyfish_search", {"query": "q"}),
        ("tinyfish_fetch", {"urls": ["https://a.com/x"]}),
    ]
    for _ in range(2):
        assert not any("TinyFish error" in o for o in asyncio.run(run(tools, calls)))
    assert len(reqs) == 4


async def test_fetch_truncates_and_limits(transport):
    transport(
        {
            "results": [
                {"url": "https://a.com", "text": "x" * 50, "format": "markdown"}
            ],
            "errors": [],
        }
    )
    short, too_many = await run(
        [tinyfish_fetch(max_characters=10)],
        [
            ("tinyfish_fetch", {"urls": ["https://a.com"]}),
            ("tinyfish_fetch", {"urls": [f"https://a.com/{i}" for i in range(11)]}),
        ],
    )
    assert "(truncated)" in short and "x" * 11 not in short
    assert "at most 10" in too_many


async def test_missing_key_reaches_the_model(monkeypatch):
    monkeypatch.delenv("TINYFISH_API_KEY")
    [out] = await run([tinyfish_search()], [("tinyfish_search", {"query": "q"})])
    assert "TinyFish error: TinyFish API key is missing" in out


def test_schemas_for_the_model():
    search, fetch = tinyfish_search(api_key="secret-123"), tinyfish_fetch()
    props = search.params_json_schema["properties"]
    assert set(props) == {"query", "domain_type", "recency_minutes"}
    assert "1440 is a day" in props["recency_minutes"]["description"]
    assert set(fetch.params_json_schema["properties"]) == {"urls"}
    assert search.strict_json_schema and fetch.strict_json_schema
    assert "secret-123" not in repr(search) + json.dumps(search.params_json_schema)


def test_bad_max_results():
    with pytest.raises(ValueError, match="max_results"):
        tinyfish_search(max_results=0)


@pytest.mark.live
@pytest.mark.skipif(
    not os.getenv("TINYFISH_LIVE_KEY"), reason="needs TINYFISH_LIVE_KEY"
)
async def test_live():
    tool = tinyfish_search(api_key=os.environ["TINYFISH_LIVE_KEY"], max_results=3)
    [out] = await run([tool], [("tinyfish_search", {"query": "OpenAI Agents SDK"})])
    assert "](http" in out
