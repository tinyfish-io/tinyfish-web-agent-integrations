"""TinyFish tool spec: web search, page fetching and a web agent for LlamaIndex."""

import functools
import inspect
import json
import os
from importlib.metadata import PackageNotFoundError, version
from typing import Any, Callable, Dict, List, Literal, Mapping, Optional, Union

from llama_index.core.schema import Document
from llama_index.core.tools.tool_spec.base import BaseToolSpec
from pydantic import ConfigDict

from tinyfish import (
    APIConnectionError,
    APIStatusError,
    AsyncTinyFish,
    BrowserProfile,
    TinyFish,
)
from tinyfish.search.types import SearchQueryResponse, SearchResult

_INTEGRATION_NAME = "llamaindex"
_PACKAGE_NAME = "llama-index-tools-tinyfish"
_MAX_FETCH_URLS = 10
FetchFormat = Literal["markdown", "html"]

try:
    _PACKAGE_VERSION: Optional[str] = version(_PACKAGE_NAME)
except PackageNotFoundError:
    _PACKAGE_VERSION = None


def _tag_headers(headers: Dict[str, str]) -> Dict[str, str]:
    headers["X-TF-Client-Name"] = _INTEGRATION_NAME
    if _PACKAGE_VERSION:
        headers["X-TF-Client-Version"] = _PACKAGE_VERSION
    return headers


def _tag_body(path: str, json: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if json is None or not path.startswith("/v1/automation/"):
        return json
    json["api_integration"] = _INTEGRATION_NAME
    return json


# The SDK otherwise reads TF_CLIENT_NAME, TF_CLIENT_VERSION and TF_API_INTEGRATION
# from os.environ, which would tag every TinyFish client in the process, so the
# tags are set on these clients only.
class _TaggedTinyFish(TinyFish):
    def _build_default_headers(self) -> Dict[str, str]:
        return _tag_headers(super()._build_default_headers())

    _inject_integration = staticmethod(_tag_body)


class _TaggedAsyncTinyFish(AsyncTinyFish):
    def _build_default_headers(self) -> Dict[str, str]:
        return _tag_headers(super()._build_default_headers())

    _inject_integration = staticmethod(_tag_body)


def _join(domains: Optional[List[str]]) -> Optional[str]:
    """The Search API takes domain filters as one comma-separated string."""
    if not domains:
        return None
    return ",".join(d.strip() for d in domains if d and d.strip()) or None


# The Search API's ``fetch`` parameter (a JSON-encoded object; "{}" means the
# API's defaults) adds each result's page content. The SDK's ``search.query``
# has no ``fetch`` argument yet and its response model drops
# ``results[].fetch`` / ``fetch_error``, so a search with fetch goes through the
# same client request method (same retries, timeout and headers) with the SDK's
# own parameter checks, and keeps every field the API returns.
_FETCH_DEFAULTS = "{}"
_MAX_PAGE_CHARS = 20_000
_TRUNCATED = "\n\n[truncated]"
_PAGE_METADATA = ("final_url", "description", "language", "author", "published_date")


class _SearchResultWithPage(SearchResult):
    model_config = ConfigDict(extra="allow")


class _SearchResponseWithPages(SearchQueryResponse):
    model_config = ConfigDict(extra="allow")

    results: List[_SearchResultWithPage]  # type: ignore[assignment]


_FETCH_MAX_LENGTH = 256  # maxLength of the Search API's fetch parameter
PageContentSetting = Union[bool, Mapping[str, Any], None]


def _encode_fetch(fetch: PageContentSetting) -> str:
    """The Search API ``fetch`` value: ``{}`` for True/None, JSON for a dict."""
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


def _search_params(query: str, kwargs: Dict[str, Any], fetch: str) -> Dict[str, str]:
    # Imported here so that a rename in the SDK can only break page content,
    # never importing this package.
    from tinyfish.search import _build_search_params

    params = _build_search_params(query=query, **kwargs)
    params["fetch"] = fetch
    return params


def _with_page_setting(fn: Callable[..., Any], on: bool) -> Callable[..., Any]:
    """The search method as the model should see it for a developer setting.

    ``on=False``: ``fetch_page_content`` is left out of the signature (so out of
    the schema and description) and a value sent anyway is dropped.
    ``on=True``: the input defaults to True.
    """
    sig = inspect.signature(fn)
    if on:
        params = [
            p.replace(default=True) if p.name == "fetch_page_content" else p
            for p in sig.parameters.values()
        ]
        doc = (fn.__doc__ or "").replace(
            "fetch_page_content: Add each page's text; slower, larger.",
            "fetch_page_content: Each page's text; false skips it.",
        )
    else:
        params = [p for p in sig.parameters.values() if p.name != "fetch_page_content"]
        doc = "\n".join(
            line
            for line in (fn.__doc__ or "").splitlines()
            if "fetch_page_content" not in line
        )

    def prepare(kwargs: Dict[str, Any]) -> Dict[str, Any]:
        if on:
            kwargs.setdefault("fetch_page_content", True)
        else:
            kwargs.pop("fetch_page_content", None)
        return kwargs

    wrapper: Callable[..., Any]
    if inspect.iscoroutinefunction(fn):

        async def async_wrapper(*args: Any, **kwargs: Any) -> Any:
            return await fn(*args, **prepare(kwargs))

        wrapper = async_wrapper
    else:

        def sync_wrapper(*args: Any, **kwargs: Any) -> Any:
            return fn(*args, **prepare(kwargs))

        wrapper = sync_wrapper
    functools.update_wrapper(wrapper, fn)
    # inspect.signature() reads __signature__, so the schema and description
    # follow the setting; __wrapped__ would point it back at the full method.
    delattr(wrapper, "__wrapped__")
    setattr(wrapper, "__signature__", sig.replace(parameters=params))
    wrapper.__doc__ = doc
    return wrapper


def _search_documents(
    response: Any, max_page_chars: int = _MAX_PAGE_CHARS
) -> List[Document]:
    documents = []
    for result in response.results:
        metadata: Dict[str, Any] = {
            "url": result.url,
            "title": result.title,
            "site_name": result.site_name,
            "position": result.position,
        }
        if result.date:
            metadata["date"] = result.date
        header = f"{result.title}\n{result.url}"
        if result.date:
            header += f"\n{result.date}"
        text = f"{header}\n{result.snippet}"
        page = getattr(result, "fetch", None)
        failed = getattr(result, "fetch_error", None)
        if isinstance(page, dict):
            page_text = page.get("text") or ""
            # With {"format": "json"} the text is an object; use its JSON text.
            if not isinstance(page_text, str):
                page_text = json.dumps(page_text, ensure_ascii=False)
            if len(page_text) > max_page_chars:
                page_text = page_text[:max_page_chars] + _TRUNCATED
            text += f"\n\n{page_text}"
            for key in _PAGE_METADATA:
                if page.get(key):
                    metadata[key] = page[key]
        elif failed:
            # Flat metadata: many vector stores reject nested values.
            reason = failed.get("error", failed) if isinstance(failed, dict) else failed
            text += f"\n\nCould not fetch this page: {reason}"
            metadata["fetch_error"] = str(reason)
            status = failed.get("status") if isinstance(failed, dict) else None
            if isinstance(status, int):
                metadata["fetch_status"] = status
        documents.append(Document(text=text, metadata=metadata))
    return documents


def _fetch_documents(response: Any) -> List[Document]:
    documents = []
    for result in response.results:
        header = f"URL: {result.url}"
        if result.title:
            header += f"\nTitle: {result.title}"
        text = f"{header}\n\n{result.text or ''}"
        metadata: Dict[str, Any] = {"url": result.url, "format": result.format}
        for key in ("final_url", "title", "description", "language", "author"):
            value = getattr(result, key, None)
            if value:
                metadata[key] = value
        if result.published_date:
            metadata["published_date"] = result.published_date
        documents.append(Document(text=text, metadata=metadata))
    for error in response.errors:
        documents.append(
            Document(
                text=f"Could not fetch {error.url}: {error.error}",
                metadata={"url": error.url, "error": error.error},
            )
        )
    return documents


def _may_have_started(error: Exception) -> bool:
    """A timeout, a network error, a 408 or 5xx, or a response that cannot be
    parsed (the SDK raises ValueError) can all come after the run started."""
    if isinstance(error, APIStatusError):
        return error.status_code == 408 or error.status_code >= 500
    return isinstance(error, (APIConnectionError, ValueError))


def _agent_error_text(error: Exception) -> str:
    return (
        f"TinyFish Web Agent request failed: {error}. The run may have started; "
        "do not repeat it unless the task is safe to do twice."
    )


def _agent_text(response: Any) -> str:
    status = getattr(response.status, "value", response.status)
    if status == "COMPLETED":
        return json.dumps(response.result if response.result is not None else {})
    message = response.error.message if response.error else "unknown error"
    return f"TinyFish Web Agent run {status}: {message}"


class TinyFishToolSpec(BaseToolSpec):
    """
    TinyFish tool spec.

    Three tools for agents that need the live web:

    - ``tinyfish_search``: search the web, news or research papers and get
      ranked results (title, URL, snippet); with ``fetch_page_content=True``
      each result also carries its page text.
    - ``tinyfish_fetch``: read up to 10 URLs in one call, including pages that
      need JavaScript, as clean markdown or HTML.
    - ``tinyfish_web_agent``: give the TinyFish Web Agent a goal and a URL; it
      runs a real browser to click, fill forms and work through multi-step
      flows, then returns structured JSON.

    Get an API key at https://agent.tinyfish.ai/api-keys and pass it as
    ``api_key`` or set ``TINYFISH_API_KEY``.
    """

    spec_functions = [
        ("tinyfish_search", "atinyfish_search"),
        ("tinyfish_fetch", "atinyfish_fetch"),
        ("tinyfish_web_agent", "atinyfish_web_agent"),
    ]

    def __init__(
        self,
        api_key: Optional[str] = None,
        browser_profile: Literal["lite", "stealth"] = "lite",
        agent_timeout: float = 600.0,
        max_page_chars: int = _MAX_PAGE_CHARS,
        fetch_page_content: PageContentSetting = None,
    ) -> None:
        """
        Initialize the TinyFish tools.

        Args:
            api_key: TinyFish API key. Defaults to the ``TINYFISH_API_KEY``
                environment variable.
            browser_profile: Browser profile for web agent runs: ``"lite"``
                (fast) or ``"stealth"`` (for sites with bot protection).
            agent_timeout: Seconds to wait for a web agent run to finish.
            max_page_chars: Most characters of each result's page text kept
                when a search asks for page content.
            fetch_page_content: ``None`` (default) or ``False``: off; the
                input is left out of ``tinyfish_search``'s schema and
                description, and a value sent anyway is ignored. ``True`` or a
                dict of fetch options: on by default, the model may turn it off.

        """
        self.api_key = api_key or os.environ.get("TINYFISH_API_KEY")
        if not self.api_key:
            raise ValueError(
                "A TinyFish API key is required: pass api_key or set TINYFISH_API_KEY"
            )
        if max_page_chars < 1:
            raise ValueError("max_page_chars must be at least 1")
        self.max_page_chars = max_page_chars
        self._page_fetch = _encode_fetch(fetch_page_content)
        on = fetch_page_content is not None and fetch_page_content is not False
        self._page_allowed = on
        self.tinyfish_search = _with_page_setting(  # type: ignore[method-assign]
            self.tinyfish_search, on
        )
        self.atinyfish_search = _with_page_setting(  # type: ignore[method-assign]
            self.atinyfish_search, on
        )
        self.browser_profile = BrowserProfile(browser_profile)
        self.agent_timeout = agent_timeout
        self.client = _TaggedTinyFish(api_key=self.api_key)
        self.async_client = _TaggedAsyncTinyFish(api_key=self.api_key)
        # A web agent run is one blocking POST: retrying it on a timeout or 5xx
        # would start the same run again, so the agent clients never retry.
        self.agent_client = _TaggedTinyFish(
            api_key=self.api_key, timeout=agent_timeout, max_retries=0
        )
        self.async_agent_client = _TaggedAsyncTinyFish(
            api_key=self.api_key, timeout=agent_timeout, max_retries=0
        )

    @staticmethod
    def _search_kwargs(
        location: Optional[str],
        language: Optional[str],
        include_domains: Optional[List[str]],
        exclude_domains: Optional[List[str]],
        recency_minutes: Optional[int],
        domain_type: Optional[str],
        page: Optional[int],
    ) -> Dict[str, Any]:
        kwargs = {
            "location": location,
            "language": language,
            "include_domains": _join(include_domains),
            "exclude_domains": _join(exclude_domains),
            "recency_minutes": recency_minutes,
            "domain_type": domain_type,
            "page": page,
        }
        return {k: v for k, v in kwargs.items() if v is not None}

    def tinyfish_search(
        self,
        query: str,
        location: Optional[str] = None,
        language: Optional[str] = None,
        include_domains: Optional[List[str]] = None,
        exclude_domains: Optional[List[str]] = None,
        recency_minutes: Optional[int] = None,
        domain_type: Optional[Literal["web", "news", "research_paper"]] = None,
        page: Optional[int] = None,
        fetch_page_content: bool = False,
    ) -> List[Document]:
        """
        Search the web with TinyFish: ranked results with title, URL and snippet.

        Args:
            query: The search query.
            location: Country code, e.g. "US".
            language: Language code, e.g. "en".
            include_domains: Only results from these domains.
            exclude_domains: No results from these domains.
            recency_minutes: Only results from the last N minutes.
            domain_type: "web" (default), "news" or "research_paper".
            page: Result page from 0, up to 10 results each.
            fetch_page_content: Add each page's text; slower, larger.

        """
        kwargs = self._search_kwargs(
            location,
            language,
            include_domains,
            exclude_domains,
            recency_minutes,
            domain_type,
            page,
        )
        if fetch_page_content and self._page_allowed:
            pages = self.client._get(
                self.client.product_url("search"),
                params=_search_params(query, kwargs, self._page_fetch),
                cast_to=_SearchResponseWithPages,
            )
            return _search_documents(pages, self.max_page_chars)
        response = self.client.search.query(query, **kwargs)
        return _search_documents(response)

    async def atinyfish_search(
        self,
        query: str,
        location: Optional[str] = None,
        language: Optional[str] = None,
        include_domains: Optional[List[str]] = None,
        exclude_domains: Optional[List[str]] = None,
        recency_minutes: Optional[int] = None,
        domain_type: Optional[Literal["web", "news", "research_paper"]] = None,
        page: Optional[int] = None,
        fetch_page_content: bool = False,
    ) -> List[Document]:
        """Async version of tinyfish_search."""
        kwargs = self._search_kwargs(
            location,
            language,
            include_domains,
            exclude_domains,
            recency_minutes,
            domain_type,
            page,
        )
        if fetch_page_content and self._page_allowed:
            pages = await self.async_client._get(
                self.async_client.product_url("search"),
                params=_search_params(query, kwargs, self._page_fetch),
                cast_to=_SearchResponseWithPages,
            )
            return _search_documents(pages, self.max_page_chars)
        response = await self.async_client.search.query(query, **kwargs)
        return _search_documents(response)

    @staticmethod
    def _fetch_kwargs(urls: List[str], format: FetchFormat) -> Dict[str, Any]:
        if not urls:
            raise ValueError("Pass at least one URL")
        if len(urls) > _MAX_FETCH_URLS:
            raise ValueError(
                f"TinyFish Fetch reads at most {_MAX_FETCH_URLS} URLs per call"
            )
        return {"format": format}

    def tinyfish_fetch(
        self,
        urls: List[str],
        format: FetchFormat = "markdown",
    ) -> List[Document]:
        """
        Read up to 10 web pages with TinyFish, including JavaScript-heavy pages.

        Returns one document per URL, starting with its URL and title, then the
        page as markdown or HTML. A URL that cannot be read returns a document
        that says why.

        Args:
            urls: Up to 10 URLs to read.
            format: "markdown" (default) or "html".

        """
        response = self.client.fetch.get_contents(
            urls, **self._fetch_kwargs(urls, format)
        )
        return _fetch_documents(response)

    async def atinyfish_fetch(
        self,
        urls: List[str],
        format: FetchFormat = "markdown",
    ) -> List[Document]:
        """Async version of tinyfish_fetch."""
        response = await self.async_client.fetch.get_contents(
            urls, **self._fetch_kwargs(urls, format)
        )
        return _fetch_documents(response)

    def tinyfish_web_agent(
        self,
        url: str,
        goal: str,
        output_schema: Optional[Dict[str, Any]] = None,
    ) -> str:
        """
        Do a task on a website with the TinyFish Web Agent in a real browser.

        The agent opens the URL and works toward the goal, clicking, filling forms
        and moving through multi-step flows, then returns the result as JSON text.
        Use it when reading a page is not enough. Runs take seconds to minutes.
        A request that fails (for example a timeout) is not sent again, since the
        run may already have started.

        Args:
            url: The page to start on.
            goal: What to do and what to return, in plain language, e.g.
                "Find the cheapest plan and return its name and monthly price".
            output_schema: Optional JSON Schema for the result.

        """
        try:
            response = self.agent_client.agent.run(
                url=url,
                goal=goal,
                browser_profile=self.browser_profile,
                output_schema=output_schema,
            )
        except (APIConnectionError, APIStatusError, ValueError) as exc:
            if not _may_have_started(exc):
                raise
            return _agent_error_text(exc)
        return _agent_text(response)

    async def atinyfish_web_agent(
        self,
        url: str,
        goal: str,
        output_schema: Optional[Dict[str, Any]] = None,
    ) -> str:
        """Async version of tinyfish_web_agent."""
        try:
            response = await self.async_agent_client.agent.run(
                url=url,
                goal=goal,
                browser_profile=self.browser_profile,
                output_schema=output_schema,
            )
        except (APIConnectionError, APIStatusError, ValueError) as exc:
            if not _may_have_started(exc):
                raise
            return _agent_error_text(exc)
        return _agent_text(response)
