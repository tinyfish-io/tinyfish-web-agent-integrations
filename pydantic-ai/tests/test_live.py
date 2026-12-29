"""Live checks against the TinyFish API. Run with: make live_test"""

import os

import pytest
from pydantic_ai import Agent
from pydantic_ai.messages import ToolReturnPart
from pydantic_ai.models.test import TestModel

from pydantic_ai_tinyfish import TinyFish

pytestmark = [
    pytest.mark.live,
    pytest.mark.skipif(
        not os.environ.get("TINYFISH_API_KEY"), reason="TINYFISH_API_KEY not set"
    ),
]


def returns(result: object) -> dict[str, object]:
    out: dict[str, object] = {}
    for message in result.all_messages():  # type: ignore[attr-defined]
        for part in message.parts:
            if isinstance(part, ToolReturnPart):
                out[part.tool_name] = part.content
    return out


def test_live_search_through_agent() -> None:
    model = TestModel(
        call_tools=["tinyfish_search"],
        custom_output_text="done",
    )
    agent = Agent(
        model,
        capabilities=[
            TinyFish(include_domains=["wikipedia.org"], include_web_agent=False)
        ],
    )
    results = returns(agent.run_sync("Who wrote Dune?"))["tinyfish_search"]
    assert isinstance(results, list) and results
    assert all("wikipedia.org" in r["url"] for r in results)


async def test_live_fetch() -> None:
    fetch = TinyFish().get_toolset().tools["tinyfish_fetch"].function
    pages = await fetch(["https://example.com", "https://example.com/not-a-page"])
    assert pages[0]["title"] == "Example Domain"
    assert pages[1]["error"] == "page_not_found"


async def test_live_search_with_page_text() -> None:
    search = (
        TinyFish(include_domains=["iana.org"])
        .get_toolset()
        .tools["tinyfish_search"]
        .function
    )
    results = await search("IANA example domains", fetch_page_content=True)
    assert results
    assert all("fetch" in r or "fetch_error" in r for r in results)
