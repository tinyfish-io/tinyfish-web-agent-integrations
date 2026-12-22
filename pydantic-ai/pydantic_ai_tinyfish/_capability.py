"""TinyFish capability for Pydantic AI: web search, page fetching and a web agent."""

from __future__ import annotations

import json
import os
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from functools import cached_property
from importlib.metadata import PackageNotFoundError, version
from typing import Any, Literal

from pydantic import ConfigDict
from pydantic_ai import ModelRetry
from pydantic_ai.capabilities import AbstractCapability
from pydantic_ai.tools import AgentDepsT, RunContext, Tool, ToolDefinition
from pydantic_ai.toolsets import FunctionToolset
from tinyfish import (
    APIConnectionError,
    AsyncTinyFish,
    AuthenticationError,
    BadRequestError,
    BrowserProfile,
    PaymentRequiredError,
    PermissionDeniedError,
    RateLimitError,
    UnprocessableEntityError,
)
from tinyfish import APIStatusError as _APIStatusError
from tinyfish.search.types import SearchQueryResponse, SearchResult
from typing_extensions import NotRequired, TypedDict

__all__ = (
    "TinyFish",
    "TinyFishSearchResult",
    "TinyFishPage",
    "TinyFishAgentResult",
)

_INTEGRATION_NAME = "pydantic-ai"
_PACKAGE_NAME = "pydantic-ai-tinyfish"
MAX_FETCH_URLS = 10

_INSTRUCTIONS = (
    "You have web tools backed by TinyFish. Use `tinyfish_search` to find pages, "
    "then `tinyfish_fetch` to read the ones you need in full; cite the URLs you "
    "relied on."
)
_AGENT_INSTRUCTIONS = (
    " When a task needs acting on a site (a form, a login, a multi-step flow, or "
    "data that appears only after clicking), use `tinyfish_web_agent`. It is slower "
    "than fetching, so read pages with `tinyfish_fetch` when reading is enough."
)


class TinyFishSearchResult(TypedDict):
    """A TinyFish Search result."""

    title: str
    """The title of the page."""
    url: str
    """The URL of the page."""
    snippet: str
    """A text snippet from the page."""
    site_name: str
    """The site's domain."""
    date: str | None
    """The publication date, when known."""
    fetch: NotRequired[dict[str, Any] | None]
    """With `fetch_page_content=True`: the page as the API returns it (`text`, `title`,
    `final_url`, and `description`, `author`, `published_date`, `language` when
    known), with `text` cut to `max_page_chars`."""
    fetch_error: NotRequired[Any]
    """With `fetch_page_content=True`: why the page could not be read."""


class TinyFishPage(TypedDict):
    """A page read with TinyFish Fetch, or the reason it could not be read."""

    url: str
    """The requested URL."""
    title: str | None
    """The page title."""
    text: str | None
    """The page content, cut to `max_page_chars`. `None` when the page failed."""
    error: str | None
    """Why the page could not be read, such as `page_not_found`."""


class TinyFishAgentResult(TypedDict):
    """The outcome of a TinyFish Web Agent run."""

    status: str
    """`COMPLETED` or `FAILED`."""
    result: Any
    """The structured result of a completed run."""
    error: str | None
    """Why a run failed."""


# The Search API's `fetch` parameter (a JSON-encoded object; "{}" means the
# API's defaults) adds each result's page content. The SDK's `search.query` has
# no `fetch` argument yet and its response model drops `results[].fetch` /
# `fetch_error`, so a search with fetch goes through the same client request
# method (same retries, timeout and headers) with the SDK's own parameter
# checks, and keeps every field the API returns.
_FETCH_DEFAULTS = "{}"
_FETCH_MAX_LENGTH = 256  # maxLength of the Search API's fetch parameter
_PAGE_ON_DESCRIPTION = (
    "Return each result's page text (on by default). Set false when snippets "
    "are enough; page text is slower and much larger output."
)


def _encode_fetch(fetch: bool | Mapping[str, Any] | None) -> str:
    """The Search API `fetch` value: `{}` for True/None, compact JSON for a dict."""
    if fetch is None or isinstance(fetch, bool):
        return _FETCH_DEFAULTS
    if not isinstance(fetch, Mapping):
        raise ValueError(
            "fetch_page_content must be None, True, False or a dict of fetch "
            f"options, not {type(fetch).__name__}"
        )
    try:
        encoded = json.dumps(
            dict(fetch), separators=(",", ":"), ensure_ascii=False, allow_nan=False
        )
    except (TypeError, ValueError) as exc:
        raise ValueError(
            f"fetch_page_content must be JSON-serializable: {exc}"
        ) from exc
    if len(encoded) > _FETCH_MAX_LENGTH:
        raise ValueError(
            f"fetch_page_content encodes to {len(encoded)} characters; "
            f"the Search API accepts at most {_FETCH_MAX_LENGTH}"
        )
    return encoded


class _SearchResultWithPage(SearchResult):
    model_config = ConfigDict(extra="allow")


class _SearchResponseWithPages(SearchQueryResponse):
    model_config = ConfigDict(extra="allow")

    results: list[_SearchResultWithPage]  # type: ignore[assignment]


def _cut(text: str, max_chars: int) -> str:
    if len(text) > max_chars:
        return text[:max_chars] + "\n\n[truncated]"
    return text


def _search_result(r: Any, max_chars: int) -> TinyFishSearchResult:
    out = TinyFishSearchResult(
        title=r.title, url=r.url, snippet=r.snippet, site_name=r.site_name, date=r.date
    )
    extra = r.model_extra or {}
    if "fetch" in extra:
        page = extra["fetch"]
        text = page.get("text") if isinstance(page, dict) else None
        # With {"format": "json"} the text is an object; cap its JSON text.
        if text is not None and not isinstance(text, str):
            text = json.dumps(text, ensure_ascii=False)
        if text is not None and len(text) > max_chars:
            page = {**page, "text": _cut(text, max_chars)}
        out["fetch"] = page
    if "fetch_error" in extra:
        out["fetch_error"] = extra["fetch_error"]
    return out


def _join(domains: Sequence[str] | None) -> str | None:
    """The Search API takes domain filters as one comma-separated string."""
    cleaned = [d.strip() for d in domains or () if d and d.strip()]
    return ",".join(cleaned) or None


_FATAL_ERRORS = (AuthenticationError, PaymentRequiredError, PermissionDeniedError)
"""Errors a retry cannot fix (bad key, no credit, no access): they end the run."""


def _retry(error: Exception) -> ModelRetry:
    """Turn a TinyFish error the model can act on into a retry."""
    return ModelRetry(
        f"TinyFish request failed: {error}. Try again or change the input."
    )


def _handle(error: Exception) -> ModelRetry:
    """Errors the model cannot fix are raised as they are; the rest become retries."""
    if isinstance(error, _FATAL_ERRORS):
        raise error
    return _retry(error)


try:
    _PACKAGE_VERSION: str | None = version(_PACKAGE_NAME)
except PackageNotFoundError:
    _PACKAGE_VERSION = None


class _TaggedTinyFish(AsyncTinyFish):
    """Tags this client's requests for attribution.

    The SDK otherwise reads `TF_CLIENT_NAME`, `TF_CLIENT_VERSION` and
    `TF_API_INTEGRATION` from `os.environ`, which would tag every TinyFish client
    in the process, so the tags are set on this client only.
    """

    def _build_default_headers(self) -> dict[str, str]:
        headers = super()._build_default_headers()
        headers["X-TF-Client-Name"] = _INTEGRATION_NAME
        if _PACKAGE_VERSION:
            headers["X-TF-Client-Version"] = _PACKAGE_VERSION
        return headers

    @staticmethod
    def _inject_integration(
        path: str, json: dict[str, Any] | None
    ) -> dict[str, Any] | None:
        if json is None or not path.startswith("/v1/automation/"):
            return json
        json["api_integration"] = _INTEGRATION_NAME
        return json


@dataclass
class TinyFish(AbstractCapability[AgentDepsT]):
    """Give an agent the web with [TinyFish](https://tinyfish.ai).

    Adds `tinyfish_search` (ranked web, news or research-paper results),
    `tinyfish_fetch` (read up to 10 URLs as clean markdown or HTML,
    including pages that need JavaScript) and `tinyfish_web_agent` (give it a
    URL and a goal; it runs a real browser and returns structured JSON).

    ```python
    from pydantic_ai import Agent
    from pydantic_ai_tinyfish import TinyFish

    agent = Agent("anthropic:claude-sonnet-4-6", capabilities=[TinyFish()])
    ```

    The API key comes from `TINYFISH_API_KEY` unless `api_key` or `client` is
    given.
    """

    api_key: str | None = field(default=None, repr=False)
    """TinyFish API key. Defaults to the `TINYFISH_API_KEY` environment variable."""

    include_web_agent: bool = True
    """Expose `tinyfish_web_agent`. Set `False` for read-only research agents."""

    max_page_chars: int = 20_000
    """Most characters of each fetched page passed to the model."""

    include_domains: Sequence[str] = field(default_factory=list[str])
    """If set, searches only return results from these domains."""

    exclude_domains: Sequence[str] = field(default_factory=list[str])
    """Searches never return results from these domains."""

    browser_profile: Literal["lite", "stealth"] = "lite"
    """Web agent browser: `lite` for speed, `stealth` for sites with bot protection."""

    agent_timeout: float = 600.0
    """Seconds to wait for a web agent run."""

    guidance: str | None = None
    """Replace the default instructions; `''` adds none."""

    client: AsyncTinyFish | None = None
    """A ready `AsyncTinyFish` client for search and fetch, e.g. to share one.

    Web agent runs never use it directly: they use a client built from its API key
    and base URL with `agent_timeout` and no retries, since the SDK's default of
    two retries could start the same run up to three times.
    """

    fetch_page_content: bool | Mapping[str, Any] | None = None
    """Page content in `tinyfish_search`. `None` (default) or `False`: off; the
    input is left out of the tool's schema and a value sent anyway is ignored.
    `True` or a dict of fetch options: on by default, the model may turn it off."""

    def __post_init__(self) -> None:
        if self.max_page_chars < 1:
            raise ValueError("max_page_chars must be at least 1")
        if self.include_domains and self.exclude_domains:
            raise ValueError("Specify include_domains or exclude_domains, not both.")
        _encode_fetch(self.fetch_page_content)

    @cached_property
    def _clients(self) -> tuple[AsyncTinyFish, AsyncTinyFish]:
        """Built once, on first use, and shared by every toolset made here."""
        if self.client is not None:
            return self.client, self._agent_client_from(self.client)
        key = self.api_key or os.environ.get("TINYFISH_API_KEY")
        if not key:
            raise ValueError(
                "A TinyFish API key is required: pass api_key or set TINYFISH_API_KEY"
            )
        # A web agent run is one blocking POST: retrying it on a timeout or 5xx
        # would start the same run again, so the agent client never retries.
        return (
            _TaggedTinyFish(api_key=key),
            _TaggedTinyFish(api_key=key, timeout=self.agent_timeout, max_retries=0),
        )

    def _agent_client_from(self, client: AsyncTinyFish) -> AsyncTinyFish:
        if not isinstance(client, AsyncTinyFish):
            return client  # a stand-in object, such as a fake in tests
        return _TaggedTinyFish(
            api_key=client._api_key,
            base_url=None if client._use_product_hosts else client._base_url,
            timeout=self.agent_timeout,
            max_retries=0,
        )

    def get_instructions(self) -> str | None:
        if self.guidance is not None:
            return self.guidance or None
        if self.include_web_agent:
            return _INSTRUCTIONS + _AGENT_INSTRUCTIONS
        return _INSTRUCTIONS

    def get_toolset(self) -> FunctionToolset[AgentDepsT]:
        client, agent_client = self._clients
        include = _join(self.include_domains)
        exclude = _join(self.exclude_domains)
        max_chars = self.max_page_chars
        profile = BrowserProfile(self.browser_profile)
        page_setting = self.fetch_page_content
        page_fetch = _encode_fetch(page_setting)
        page_allowed = page_setting is not None and page_setting is not False
        page_default = page_allowed

        async def tinyfish_search(
            query: str,
            location: str | None = None,
            language: str | None = None,
            recency_minutes: int | None = None,
            domain_type: Literal["web", "news", "research_paper"] | None = None,
            page: int | None = None,
            fetch_page_content: bool = page_default,
        ) -> list[TinyFishSearchResult]:
            """Search the web with TinyFish and get ranked results.

            Args:
                query: The search query.
                location: Country code for localized results, such as "US" or "DE".
                language: Language code, such as "en".
                recency_minutes: Only results published in the last N minutes.
                domain_type: "web" (default), "news" or "research_paper".
                page: Result page, starting at 0; up to 10 results per page.
                fetch_page_content: Also return each result's page text. Slower
                    and much larger output; use it only when snippets are not enough.
            """
            kwargs: dict[str, Any] = {
                "location": location,
                "language": language,
                "recency_minutes": recency_minutes,
                "domain_type": domain_type,
                "page": page,
                "include_domains": include,
                "exclude_domains": exclude,
            }
            given = {k: v for k, v in kwargs.items() if v is not None}
            response: SearchQueryResponse
            try:
                if fetch_page_content and page_allowed:
                    # Imported here so that a rename in the SDK can only break
                    # page content, never importing this package.
                    from tinyfish.search import _build_search_params

                    params = _build_search_params(query=query, **given)
                    params["fetch"] = page_fetch
                    response = await client._get(
                        client.product_url("search"),
                        params=params,
                        cast_to=_SearchResponseWithPages,
                    )
                else:
                    response = await client.search.query(query, **given)
            except (APIConnectionError, _APIStatusError, ValueError) as exc:
                raise _handle(exc) from exc
            return [_search_result(r, max_chars) for r in response.results]

        async def tinyfish_fetch(
            urls: list[str],
            format: Literal["markdown", "html"] = "markdown",
        ) -> list[TinyFishPage]:
            """Read web pages with TinyFish, including pages that need JavaScript.

            Args:
                urls: Up to 10 URLs to read in one call.
                format: "markdown" (default) or "html".
            """
            if not urls:
                raise ModelRetry("Pass at least one URL.")
            if len(urls) > MAX_FETCH_URLS:
                raise ModelRetry(
                    f"Pass at most {MAX_FETCH_URLS} URLs per call; "
                    "split the rest into another call."
                )
            try:
                response = await client.fetch.get_contents(urls, format=format)
            except (APIConnectionError, _APIStatusError, ValueError) as exc:
                raise _handle(exc) from exc
            pages: list[TinyFishPage] = []
            for r in response.results:
                text = r.text or ""
                if len(text) > max_chars:
                    text = text[:max_chars] + "\n\n[truncated]"
                pages.append(
                    TinyFishPage(url=r.url, title=r.title, text=text, error=None)
                )
            for failed in response.errors:
                pages.append(
                    TinyFishPage(
                        url=failed.url, title=None, text=None, error=failed.error
                    )
                )
            return pages

        async def tinyfish_web_agent(url: str, goal: str) -> TinyFishAgentResult:
            """Do a task on a website with the TinyFish Web Agent in a real browser.

            It clicks, fills forms and works through multi-step flows, then returns
            the result as JSON. Runs take seconds to minutes.

            Args:
                url: The page to start on.
                goal: What to do and what to return, in plain language.
            """
            try:
                response = await agent_client.agent.run(
                    url=url, goal=goal, browser_profile=profile
                )
            except (BadRequestError, UnprocessableEntityError, RateLimitError) as exc:
                # The run never started, so the model may fix the input and retry
                raise _handle(exc) from exc
            except ValueError as exc:
                # The SDK raises this only when parsing the response (invalid JSON
                # or a pydantic ValidationError), after the run may have finished.
                return TinyFishAgentResult(
                    status="FAILED",
                    result=None,
                    error=(
                        f"TinyFish Web Agent response could not be read: {exc}. "
                        "The run may have finished; do not repeat it unless the "
                        "task is safe to do twice."
                    ),
                )
            except (APIConnectionError, _APIStatusError) as exc:
                if isinstance(exc, _FATAL_ERRORS):
                    raise
                # A timeout or server error may come after the run started, so this
                # is reported instead of retried, to avoid starting the same run twice
                return TinyFishAgentResult(
                    status="FAILED",
                    result=None,
                    error=(
                        f"TinyFish Web Agent request failed: {exc}. The run may have "
                        "started; do not repeat it unless the task is safe to do twice."
                    ),
                )
            status = str(getattr(response.status, "value", response.status))
            return TinyFishAgentResult(
                status=status,
                result=response.result,
                error=response.error.message if response.error else None,
            )

        async def prepare_search(
            ctx: RunContext[AgentDepsT], tool_def: ToolDefinition
        ) -> ToolDefinition:
            # The function keeps the input, so a value the model sends anyway
            # still validates and is ignored; only what the model sees changes.
            schema = json.loads(json.dumps(tool_def.parameters_json_schema))
            properties = schema.get("properties", {})
            if not page_allowed:
                properties.pop("fetch_page_content", None)
            elif "fetch_page_content" in properties:
                properties["fetch_page_content"]["description"] = _PAGE_ON_DESCRIPTION
            return replace(tool_def, parameters_json_schema=schema)

        search_tool: Any = Tool(tinyfish_search, prepare=prepare_search)
        tools: list[Any] = [search_tool, tinyfish_fetch]
        if self.include_web_agent:
            tools.append(tinyfish_web_agent)
        return FunctionToolset[AgentDepsT](tools)

    @classmethod
    def from_spec(
        cls,
        *,
        include_web_agent: bool = True,
        max_page_chars: int = 20_000,
        include_domains: Sequence[str] = (),
        exclude_domains: Sequence[str] = (),
        browser_profile: Literal["lite", "stealth"] = "lite",
        agent_timeout: float = 600.0,
        guidance: str | None = None,
        fetch_page_content: bool | dict[str, Any] | None = None,
    ) -> TinyFish[AgentDepsT]:
        """Build from agent-spec options. The key always comes from TINYFISH_API_KEY."""
        return cls(
            include_web_agent=include_web_agent,
            max_page_chars=max_page_chars,
            include_domains=list(include_domains),
            exclude_domains=list(exclude_domains),
            browser_profile=browser_profile,
            agent_timeout=agent_timeout,
            guidance=guidance,
            fetch_page_content=fetch_page_content,
        )
