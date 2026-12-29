from typing import Any, Dict, List, Literal, Optional

from haystack import Document, component
from haystack.core.serialization import generate_qualified_class_name
from haystack.tools import ComponentTool
from haystack.utils import Secret, deserialize_secrets_inplace

from haystack_integrations.components.fetchers.tinyfish import TinyFishFetcher
from haystack_integrations.components.websearch.tinyfish import TinyFishWebSearch

SEARCH_DESCRIPTION = (
    "Search the web with TinyFish. Returns ranked results, each with title, exact "
    "URL and snippet. Read promising pages with the fetch tool before quoting them, "
    "and cite the exact URLs."
)
FETCH_DESCRIPTION = (
    "Read up to 10 web pages with TinyFish and get each page's main content as "
    "markdown. Failed URLs are listed with a reason; do not retry bot_blocked or "
    "login_required unchanged."
)


def format_search_results(documents: List[Document]) -> str:
    if not documents:
        return "No results."
    blocks = []
    for d in documents:
        line = f"- {d.meta.get('title') or 'Untitled'}\n  URL: {d.meta.get('url', '')}"
        if d.meta.get("date"):
            line += f"\n  Date: {d.meta['date']}"
        blocks.append(f"{line}\n  {(d.content or '').strip()}")
    return "\n".join(blocks)


def format_fetch_results(result: Dict[str, Any]) -> str:
    parts = []
    for d in result.get("documents", []):
        header = f"URL: {d.meta.get('url', '')}"
        if d.meta.get("title"):
            header += f"\nTitle: {d.meta['title']}"
        if d.meta.get("truncated"):
            header += "\n(truncated)"
        parts.append(f"{header}\n\n{d.content or ''}")
    for f in result.get("meta", {}).get("failed_urls", []):
        parts.append(f"Could not read {f['url']}: {f['error']}")
    return "\n\n---\n\n".join(parts) or "No pages."


@component
class _ToolSearch(TinyFishWebSearch):
    """Takes only `query`, so a model can't replace the developer's `search_params`."""

    @component.output_types(documents=List[Document], links=List[str])
    def run(self, query: str) -> Dict[str, Any]:  # type: ignore[override]
        """
        :param query: What to search for.
        """
        return TinyFishWebSearch.run(self, query)

    @component.output_types(documents=List[Document], links=List[str])
    async def run_async(self, query: str) -> Dict[str, Any]:  # type: ignore[override]
        """
        :param query: What to search for.
        """
        return await TinyFishWebSearch.run_async(self, query)


class TinyFishWebSearchTool(ComponentTool):
    """
    A Haystack tool that searches the web with TinyFish.

    The model passes only `query`; `search_params` is set here and stays fixed.

    ### Usage example

    ```python
    from haystack.components.agents import Agent
    from haystack.components.generators.chat import OpenAIChatGenerator
    from haystack.dataclasses import ChatMessage
    from haystack_integrations.tools.tinyfish import (
        TinyFishFetchTool,
        TinyFishWebSearchTool,
    )

    agent = Agent(
        chat_generator=OpenAIChatGenerator(model="gpt-5-mini"),
        tools=[TinyFishWebSearchTool(top_k=5), TinyFishFetchTool()],
    )
    question = ChatMessage.from_user("Compare Haystack and LangChain.")
    result = agent.run(messages=[question])
    print(result["last_message"].text)
    ```
    """

    def __init__(
        self,
        *,
        api_key: Optional[Secret] = None,
        top_k: Optional[int] = None,
        search_params: Optional[Dict[str, Any]] = None,
        name: str = "web_search",
        description: str = SEARCH_DESCRIPTION,
    ) -> None:
        self.api_key = api_key
        self.top_k = top_k
        self.search_params = search_params
        params: Dict[str, Any] = {}
        if api_key is not None:
            params["api_key"] = api_key
        if top_k is not None:
            params["top_k"] = top_k
        if search_params is not None:
            params["search_params"] = search_params
        super().__init__(
            component=_ToolSearch(**params),
            name=name,
            description=description,
            outputs_to_string={"source": "documents", "handler": format_search_results},
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            "type": generate_qualified_class_name(type(self)),
            "data": {
                "api_key": self.api_key.to_dict() if self.api_key else None,
                "top_k": self.top_k,
                "search_params": self.search_params,
                "name": self.name,
                "description": self.description,
            },
        }

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "TinyFishWebSearchTool":
        inner = dict(data["data"])
        deserialize_secrets_inplace(inner, keys=["api_key"])
        return cls(**inner)


class TinyFishFetchTool(ComponentTool):
    """A Haystack tool that reads up to 10 web pages with TinyFish."""

    def __init__(
        self,
        *,
        api_key: Optional[Secret] = None,
        format: Literal["markdown", "html"] = "markdown",
        max_characters: Optional[int] = 20000,
        fetch_params: Optional[Dict[str, Any]] = None,
        name: str = "web_fetch",
        description: str = FETCH_DESCRIPTION,
    ) -> None:
        self.api_key = api_key
        self.format = format
        self.max_characters = max_characters
        self.fetch_params = fetch_params
        params: Dict[str, Any] = {
            "format": format,
            "max_characters": max_characters,
            "fetch_params": fetch_params,
        }
        if api_key is not None:
            params["api_key"] = api_key
        super().__init__(
            component=TinyFishFetcher(**params),
            name=name,
            description=description,
            outputs_to_string={"handler": format_fetch_results},
        )

    def to_dict(self) -> Dict[str, Any]:
        return {
            "type": generate_qualified_class_name(type(self)),
            "data": {
                "api_key": self.api_key.to_dict() if self.api_key else None,
                "format": self.format,
                "max_characters": self.max_characters,
                "fetch_params": self.fetch_params,
                "name": self.name,
                "description": self.description,
            },
        }

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "TinyFishFetchTool":
        inner = dict(data["data"])
        deserialize_secrets_inplace(inner, keys=["api_key"])
        return cls(**inner)
