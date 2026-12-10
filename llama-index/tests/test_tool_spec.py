import json
import os
from types import SimpleNamespace
from typing import Any, Dict, List

import pytest
from llama_index.core.schema import Document
from llama_index.core.tools import FunctionTool
from tinyfish import RunStatus

from llama_index.tools.tinyfish import TinyFishToolSpec


def _search_response() -> SimpleNamespace:
    return SimpleNamespace(
        results=[
            SimpleNamespace(
                position=1,
                site_name="example.com",
                snippet="First snippet",
                title="First",
                url="https://example.com/a",
                date="2026-12-01",
            ),
            SimpleNamespace(
                position=2,
                site_name="example.org",
                snippet="",
                title="Second",
                url="https://example.org/b",
                date=None,
            ),
        ]
    )


def _fetch_response() -> SimpleNamespace:
    return SimpleNamespace(
        results=[
            SimpleNamespace(
                url="https://example.com/a",
                final_url="https://example.com/a/",
                title="Page A",
                description=None,
                published_date="2026-11-30",
                text="# Page A\nBody",
            )
        ],
        errors=[SimpleNamespace(url="https://example.com/404", error="not_found")],
    )


class _Recorder:
    def __init__(self, response: Any, is_async: bool = False) -> None:
        self.response = response
        self.is_async = is_async
        self.calls: List[Dict[str, Any]] = []

    def __call__(self, *args: Any, **kwargs: Any) -> Any:
        self.calls.append({"args": args, "kwargs": kwargs})
        if self.is_async:

            async def _ret() -> Any:
                return self.response

            return _ret()
        return self.response


def _spec(monkeypatch: pytest.MonkeyPatch) -> TinyFishToolSpec:
    monkeypatch.setenv("TINYFISH_API_KEY", "sk-tinyfish-test")
    return TinyFishToolSpec()


def _wire(spec: TinyFishToolSpec, area: str, method: str, response: Any) -> tuple:
    sync = _Recorder(response)
    asyn = _Recorder(response, is_async=True)
    setattr(spec._client, area, SimpleNamespace(**{method: sync}))
    setattr(spec._async_client, area, SimpleNamespace(**{method: asyn}))
    return sync, asyn


def test_requires_api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TINYFISH_API_KEY", raising=False)
    with pytest.raises(ValueError, match="TINYFISH_API_KEY"):
        TinyFishToolSpec()


def test_explicit_key_and_integration_tag(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("TINYFISH_API_KEY", raising=False)
    monkeypatch.delenv("TF_API_INTEGRATION", raising=False)
    TinyFishToolSpec(api_key="sk-tinyfish-test")
    assert os.environ["TF_API_INTEGRATION"] == "llamaindex"


def test_tool_list_has_sync_and_async(monkeypatch: pytest.MonkeyPatch) -> None:
    tools = _spec(monkeypatch).to_tool_list()
    assert [t.metadata.name for t in tools] == ["search", "fetch", "run_web_agent"]
    for tool in tools:
        assert isinstance(tool, FunctionTool)
        assert tool.async_fn is not None
        assert tool.metadata.description
    schema = tools[0].metadata.get_parameters_dict()
    assert schema["required"] == ["query"]
    assert "include_domains" in schema["properties"]


def test_search_maps_results_and_filters(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = _spec(monkeypatch)
    sync, _ = _wire(spec, "search", "query", _search_response())

    docs = spec.search(
        "llamaindex agents",
        location="US",
        include_domains=["docs.llamaindex.ai", " "],
        exclude_domains=["reddit.com", "x.com"],
        recency_minutes=1440,
    )

    call = sync.calls[0]
    assert call["args"] == ("llamaindex agents",)
    assert call["kwargs"] == {
        "location": "US",
        "include_domains": "docs.llamaindex.ai",
        "exclude_domains": "reddit.com,x.com",
        "recency_minutes": 1440,
    }
    assert all(isinstance(d, Document) for d in docs)
    assert docs[0].text == "First snippet"
    assert docs[0].metadata == {
        "url": "https://example.com/a",
        "title": "First",
        "site_name": "example.com",
        "position": 1,
        "date": "2026-12-01",
    }
    assert "date" not in docs[1].metadata


async def test_asearch(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = _spec(monkeypatch)
    _, asyn = _wire(spec, "search", "query", _search_response())
    docs = await spec.asearch("q", page=1)
    assert asyn.calls[0]["kwargs"] == {"page": 1}
    assert len(docs) == 2


def test_fetch_returns_pages_and_errors(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = _spec(monkeypatch)
    sync, _ = _wire(spec, "fetch", "get_contents", _fetch_response())

    docs = spec.fetch([" https://example.com/a ", "https://example.com/404"])

    assert sync.calls[0]["args"] == (
        ["https://example.com/a", "https://example.com/404"],
    )
    assert sync.calls[0]["kwargs"] == {"format": "markdown"}
    assert docs[0].text == "# Page A\nBody"
    assert docs[0].metadata == {
        "url": "https://example.com/a",
        "final_url": "https://example.com/a/",
        "title": "Page A",
        "published_date": "2026-11-30",
    }
    assert docs[1].metadata == {"url": "https://example.com/404", "error": "not_found"}
    assert "not_found" in docs[1].text


@pytest.mark.parametrize(
    "urls", [[], ["  "], [f"https://e.com/{i}" for i in range(11)]]
)
def test_fetch_rejects_bad_url_lists(
    monkeypatch: pytest.MonkeyPatch, urls: List[str]
) -> None:
    with pytest.raises(ValueError):
        _spec(monkeypatch).fetch(urls)


async def test_afetch(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = _spec(monkeypatch)
    _, asyn = _wire(spec, "fetch", "get_contents", _fetch_response())
    docs = await spec.afetch(["https://example.com/a"], format="html")
    assert asyn.calls[0]["kwargs"] == {"format": "html"}
    assert len(docs) == 2


def test_run_web_agent_completed(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = _spec(monkeypatch)
    run = SimpleNamespace(
        status=RunStatus.COMPLETED, result={"title": "Example"}, error=None, run_id="r1"
    )
    sync, _ = _wire(spec, "agent", "run", run)

    out = json.loads(spec.run_web_agent("https://example.com", "Get the title"))

    assert sync.calls[0]["kwargs"] == {
        "goal": "Get the title",
        "url": "https://example.com",
    }
    assert out == {
        "status": "COMPLETED",
        "result": {"title": "Example"},
        "run_id": "r1",
    }


async def test_arun_web_agent_failed(monkeypatch: pytest.MonkeyPatch) -> None:
    spec = _spec(monkeypatch)
    run = SimpleNamespace(
        status=RunStatus.FAILED,
        result=None,
        error=SimpleNamespace(message="Site blocked the request"),
        run_id="r2",
    )
    _wire(spec, "agent", "run", run)

    out = json.loads(await spec.arun_web_agent("https://example.com", "x"))

    assert out == {
        "status": "FAILED",
        "error": "Site blocked the request",
        "run_id": "r2",
    }


@pytest.mark.live
def test_live_search_and_fetch() -> None:
    if not os.environ.get("TINYFISH_API_KEY"):
        pytest.skip("TINYFISH_API_KEY not set")
    spec = TinyFishToolSpec()
    docs = spec.search("LlamaIndex agent tools", exclude_domains=["github.com"])
    assert docs and all(d.metadata["url"].startswith("http") for d in docs)
    pages = spec.fetch(["https://example.com"])
    assert pages[0].metadata.get("title") == "Example Domain"
    assert "documentation examples" in pages[0].text
