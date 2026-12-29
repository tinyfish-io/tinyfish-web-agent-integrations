import asyncio
import json
import os

import httpx
import pytest
from haystack import Document
from haystack.utils import Secret

from haystack_integrations.components.fetchers.tinyfish import TinyFishFetcher
from haystack_integrations.components.websearch.tinyfish import TinyFishWebSearch
from haystack_integrations.tools.tinyfish import (
    TinyFishFetchTool,
    TinyFishWebSearchTool,
)
from haystack_integrations.tools.tinyfish.tools import (
    format_fetch_results,
    format_search_results,
)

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
            "final_url": "https://a.com/x",
            "title": "A",
            "text": "# A page",
            "format": "markdown",
        },
        {"url": "https://c.com", "text": None, "format": "markdown"},
    ],
    "errors": [{"url": "https://b.com/y", "error": "page_not_found"}],
}


class Recorder:
    def __init__(self, body, status=200):
        self.body, self.status, self.requests = body, status, []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(self.status, json=self.body)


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
    holder = {}

    def install(body, status=200):
        rec = Recorder(body, status)
        holder["rec"] = rec
        mock = httpx.MockTransport(rec)
        real_client, real_async = httpx.Client, httpx.AsyncClient
        monkeypatch.setattr(
            httpx, "Client", lambda *a, **k: real_client(*a, **{**k, "transport": mock})
        )

        monkeypatch.setattr(
            httpx,
            "AsyncClient",
            lambda *a, **k: real_async(
                *a, **{**k, "transport": LoopBoundTransport(rec)}
            ),
        )
        return rec

    return install


def test_search_maps_results_and_params(transport):
    rec = transport(SEARCH_BODY)
    ws = TinyFishWebSearch(
        top_k=5,
        search_params={
            "domain_type": "news",
            "include_domains": ["a.com", " b.com "],
            "recency_minutes": 1440,
        },
    )
    out = ws.run(query="eu ai act")
    req = rec.requests[0]
    assert req.url.host == "api.search.tinyfish.ai"
    assert req.url.params["query"] == "eu ai act"
    assert req.url.params["domain_type"] == "news"
    assert req.url.params["include_domains"] == "a.com,b.com"
    assert req.url.params["recency_minutes"] == "1440"
    assert req.headers["X-TF-Client-Name"] == "haystack"
    assert req.headers["X-API-Key"] == "test-key"
    assert out["links"] == ["https://a.com/x", "https://b.com/y"]
    assert out["documents"][1].content == "second"
    assert out["documents"][1].meta["publisher"] == "B News"
    assert out["documents"][0].meta["position"] == 1


def test_search_top_k_and_run_override(transport):
    rec = transport(SEARCH_BODY)
    ws = TinyFishWebSearch(top_k=1, search_params={"location": "US"})
    out = ws.run(query="q", search_params={"language": "fr"})
    assert len(out["documents"]) == 1
    assert "location" not in rec.requests[0].url.params
    assert rec.requests[0].url.params["language"] == "fr"


def test_search_drops_dates_for_research_papers(transport):
    rec = transport(SEARCH_BODY)
    TinyFishWebSearch(
        search_params={"domain_type": "research_paper", "recency_minutes": 60}
    ).run(query="q")
    assert "recency_minutes" not in rec.requests[0].url.params


async def test_search_async(transport):
    rec = transport(SEARCH_BODY)
    out = await TinyFishWebSearch().run_async(query="q")
    assert len(out["documents"]) == 2
    assert rec.requests[0].headers["X-TF-Client-Name"] == "haystack"


def test_missing_key(monkeypatch):
    monkeypatch.delenv("TINYFISH_API_KEY")
    ws = TinyFishWebSearch(
        api_key=Secret.from_env_var("TINYFISH_API_KEY", strict=False)
    )
    with pytest.raises(ValueError, match="API key is missing"):
        ws.run(query="q")


def test_fetch_documents_and_failures(transport):
    rec = transport(FETCH_BODY)
    out = TinyFishFetcher(fetch_params={"per_url_timeout_ms": 30000}).run(
        urls=["https://a.com/x", "https://b.com/y", "https://c.com", "https://a.com/x"]
    )
    body = json.loads(rec.requests[0].content)
    assert body["urls"] == ["https://a.com/x", "https://b.com/y", "https://c.com"]
    assert body["format"] == "markdown"
    assert body["per_url_timeout_ms"] == 30000
    assert rec.requests[0].headers["X-TF-Client-Name"] == "haystack"
    assert [d.content for d in out["documents"]] == ["# A page"]
    assert out["documents"][0].meta["title"] == "A"
    assert out["meta"]["failed_urls"] == [
        {"url": "https://c.com", "error": "empty_content"},
        {"url": "https://b.com/y", "error": "page_not_found"},
    ]


def test_fetch_truncates(transport):
    transport(
        {
            "results": [
                {"url": "https://a.com", "text": "x" * 50, "format": "markdown"}
            ],
            "errors": [],
        }
    )
    out = TinyFishFetcher(max_characters=10).run(urls=["https://a.com"])
    assert len(out["documents"][0].content) == 10
    assert out["documents"][0].meta["truncated"] is True


def test_fetch_keeps_links_and_image_links(transport):
    rec = transport(
        {
            "results": [
                {
                    "url": "https://a.com",
                    "text": "# A",
                    "format": "markdown",
                    "links": ["https://a.com/next"],
                    "image_links": ["https://a.com/logo.png"],
                }
            ],
            "errors": [],
        }
    )
    fetcher = TinyFishFetcher(fetch_params={"links": True, "image_links": True})
    out = fetcher.run(urls=["https://a.com"])
    body = json.loads(rec.requests[0].content)
    assert body["links"] is True and body["image_links"] is True
    meta = out["documents"][0].meta
    assert meta["links"] == ["https://a.com/next"]
    assert meta["image_links"] == ["https://a.com/logo.png"]


def test_fetch_omits_empty_links(transport):
    transport(
        {
            "results": [{"url": "https://a.com", "text": "# A", "format": "markdown"}],
            "errors": [],
        }
    )
    meta = TinyFishFetcher().run(urls=["https://a.com"])["documents"][0].meta
    assert "links" not in meta and "image_links" not in meta


def test_fetch_limits(transport):
    rec = transport(FETCH_BODY)
    assert TinyFishFetcher().run(urls=[]) == {
        "documents": [],
        "meta": {"failed_urls": []},
    }
    assert rec.requests == []
    with pytest.raises(ValueError, match="at most 10"):
        TinyFishFetcher().run(urls=[f"https://a.com/{i}" for i in range(11)])


async def test_fetch_async(transport):
    transport(FETCH_BODY)
    out = await TinyFishFetcher().run_async(urls=["https://a.com/x"])
    assert len(out["documents"]) == 1


def test_search_async_reuse_across_event_loops(transport):
    transport(SEARCH_BODY)
    ws = TinyFishWebSearch()
    for _ in range(2):
        assert asyncio.run(ws.run_async(query="q"))["links"]


def test_fetch_async_reuse_across_event_loops(transport):
    transport(FETCH_BODY)
    fetcher = TinyFishFetcher()
    for _ in range(2):
        out = asyncio.run(fetcher.run_async(urls=["https://a.com/x"]))
        assert len(out["documents"]) == 1


def test_http_error_raises(transport):
    transport({"error": {"message": "bad key"}}, status=401)
    with pytest.raises(Exception) as info:
        TinyFishWebSearch().run(query="q")
    assert "test-key" not in str(info.value)


def test_component_serialization_round_trip():
    ws = TinyFishWebSearch(top_k=3, search_params={"location": "US"}, timeout=30)
    data = ws.to_dict()
    assert data["init_parameters"]["api_key"]["type"] == "env_var"
    again = TinyFishWebSearch.from_dict(data)
    assert again.top_k == 3 and again.search_params == {"location": "US"}

    f = TinyFishFetcher(format="html", max_characters=100)
    again_f = TinyFishFetcher.from_dict(f.to_dict())
    assert again_f.format == "html" and again_f.max_characters == 100


def test_tools_round_trip_and_format(transport):
    transport(SEARCH_BODY)
    tool = TinyFishWebSearchTool(top_k=2)
    assert tool.name == "web_search"
    assert TinyFishWebSearchTool.from_dict(tool.to_dict()).top_k == 2
    text = tool.outputs_to_string["handler"](tool.invoke(query="q")["documents"])
    assert "URL: https://a.com/x" in text and "Date: 2026-01-02" in text

    fetch = TinyFishFetchTool(max_characters=500)
    assert fetch.name == "web_fetch"
    assert TinyFishFetchTool.from_dict(fetch.to_dict()).max_characters == 500


async def test_search_tool_keeps_developer_search_params(transport):
    rec = transport(SEARCH_BODY)
    tool = TinyFishWebSearchTool(search_params={"include_domains": ["corp.example"]})
    assert list(tool.parameters["properties"]) == ["query"]
    tool.invoke(query="q")
    await tool._component.run_async(query="q")
    assert len(rec.requests) == 2
    for request in rec.requests:
        assert request.url.params["include_domains"] == "corp.example"
    with pytest.raises(TypeError):
        tool._component.run(query="q", search_params={})


def test_formatters():
    assert format_search_results([]) == "No results."
    doc = Document(content="body", meta={"url": "https://a.com", "title": "A"})
    out = format_fetch_results(
        {
            "documents": [doc],
            "meta": {"failed_urls": [{"url": "u", "error": "timeout"}]},
        }
    )
    assert "URL: https://a.com" in out and "Could not read u: timeout" in out


@pytest.mark.live
@pytest.mark.skipif(
    not os.getenv("TINYFISH_LIVE_KEY"), reason="needs TINYFISH_LIVE_KEY"
)
def test_live_search_then_fetch():
    key = Secret.from_env_var("TINYFISH_LIVE_KEY")
    found = TinyFishWebSearch(api_key=key, top_k=3).run(query="Haystack by deepset")
    assert found["links"]
    read = TinyFishFetcher(api_key=key, max_characters=2000).run(
        urls=found["links"][:1]
    )
    assert len(read["documents"]) + len(read["meta"]["failed_urls"]) == 1


def test_agent_runs_search_then_fetch(transport, monkeypatch):
    from haystack import component
    from haystack.components.agents import Agent
    from haystack.dataclasses import ChatMessage, ToolCall

    replies = [
        ChatMessage.from_assistant(
            tool_calls=[ToolCall(tool_name="web_search", arguments={"query": "q"})]
        ),
        ChatMessage.from_assistant(
            tool_calls=[
                ToolCall(tool_name="web_fetch", arguments={"urls": ["https://a.com/x"]})
            ]
        ),
        ChatMessage.from_assistant("done"),
    ]

    @component
    class ScriptedChat:
        @component.output_types(replies=list[ChatMessage])
        def run(self, messages: list[ChatMessage], tools=None, **kwargs):
            return {"replies": [replies.pop(0)]}

    bodies = [SEARCH_BODY, FETCH_BODY]
    real_client = httpx.Client

    def handler(request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json=bodies.pop(0))

    monkeypatch.setattr(
        httpx,
        "Client",
        lambda *a, **k: real_client(
            *a, **{**k, "transport": httpx.MockTransport(handler)}
        ),
    )
    agent = Agent(
        chat_generator=ScriptedChat(),
        tools=[TinyFishWebSearchTool(), TinyFishFetchTool()],
    )
    result = agent.run(messages=[ChatMessage.from_user("find and read")])
    tool_results = [
        m.tool_call_result.result for m in result["messages"] if m.tool_call_result
    ]
    assert "URL: https://b.com/y" in tool_results[0]
    assert "# A page" in tool_results[1]
    assert "Could not read https://b.com/y: page_not_found" in tool_results[1]
    assert result["last_message"].text == "done"
