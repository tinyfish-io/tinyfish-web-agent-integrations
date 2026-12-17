"""TinyFish web search and page fetch tools for the OpenAI Agents SDK."""

import os
from importlib.metadata import PackageNotFoundError, version
from typing import Any, Dict, List, Literal, Optional, Sequence

from agents import FunctionTool, function_tool
from tinyfish import AsyncTinyFish

_INTEGRATION_NAME = "openai-agents"
_PACKAGE_NAME = "openai-agents-tinyfish"
MAX_FETCH_URLS = 10

try:
    _PACKAGE_VERSION: Optional[str] = version(_PACKAGE_NAME)
except PackageNotFoundError:
    _PACKAGE_VERSION = None


# The SDK otherwise reads TF_CLIENT_NAME from os.environ, which would tag
# every TinyFish client in the process, so tags are set on this client only.
class _TaggedAsyncTinyFish(AsyncTinyFish):
    def _build_default_headers(self) -> Dict[str, str]:
        headers = super()._build_default_headers()
        headers["X-TF-Client-Name"] = _INTEGRATION_NAME
        if _PACKAGE_VERSION:
            headers["X-TF-Client-Version"] = _PACKAGE_VERSION
        return headers


class _LazyClient:
    """Builds the client on first call, so tools can be made before the key is set."""

    def __init__(self, api_key: Optional[str], timeout: float) -> None:
        self._api_key = api_key
        self._timeout = timeout
        self._client: Optional[AsyncTinyFish] = None

    def __repr__(self) -> str:
        return "_LazyClient()"

    def get(self) -> AsyncTinyFish:
        if self._client is None:
            key = self._api_key or os.getenv("TINYFISH_API_KEY")
            if not key:
                raise ValueError(
                    "TinyFish API key is missing. Set TINYFISH_API_KEY or pass api_key."
                )
            self._client = _TaggedAsyncTinyFish(api_key=key, timeout=self._timeout)
        return self._client


def _join(domains: Optional[Sequence[str]]) -> Optional[str]:
    """The Search API takes domain filters as one comma-separated string."""
    if not domains:
        return None
    return ",".join(d.strip() for d in domains if d and d.strip()) or None


def format_search_results(response: Any, max_results: int = 10) -> str:
    results = list(response.results or [])[:max_results]
    if not results:
        return "No results found."
    blocks = []
    for r in results:
        meta = [str(m) for m in (getattr(r, "publisher", None), r.date) if m]
        line = f"{r.position}. [{r.title}]({r.url})"
        if meta:
            line += f" · {' · '.join(meta)}"
        blocks.append(f"{line}\n{r.snippet or ''}".rstrip())
    return "\n\n".join(blocks)


def format_fetch_results(response: Any, max_characters: Optional[int] = None) -> str:
    parts = []
    failed = [(e.url, e.error) for e in response.errors or []]
    for r in response.results or []:
        text = r.text if isinstance(r.text, str) else None
        if not text:
            failed.insert(0, (r.url, "empty_content"))
            continue
        header = f"URL: {r.url}"
        if r.title:
            header += f"\nTitle: {r.title}"
        if max_characters is not None and len(text) > max_characters:
            text = text[:max_characters]
            header += "\n(truncated)"
        parts.append(f"{header}\n\n{text}")
    parts.extend(f"Could not read {url}: {error}" for url, error in failed)
    return "\n\n---\n\n".join(parts) or "No pages."


def _error_to_model(ctx: Any, error: Exception) -> str:
    """Pass the real reason to the model; the SDK default hides it."""
    return f"TinyFish error: {error}"


def tinyfish_search(
    *,
    api_key: Optional[str] = None,
    max_results: int = 10,
    purpose: Optional[str] = None,
    location: Optional[str] = None,
    language: Optional[str] = None,
    include_domains: Optional[List[str]] = None,
    exclude_domains: Optional[List[str]] = None,
    timeout: float = 60.0,
    name: str = "tinyfish_search",
) -> FunctionTool:
    """A web search tool backed by TinySearch. Settings here are not model-editable."""
    if not 1 <= max_results <= 10:
        raise ValueError("max_results must be between 1 and 10.")
    client = _LazyClient(api_key, timeout)
    fixed: Dict[str, Any] = {
        "purpose": purpose,
        "location": location,
        "language": language,
        "include_domains": _join(include_domains),
        "exclude_domains": _join(exclude_domains),
    }

    @function_tool(
        name_override=name,
        failure_error_function=_error_to_model,
        description_override=(
            "Search the web with TinyFish. Returns ranked results as markdown, each "
            "with title, exact URL and snippet. Read promising pages with "
            "tinyfish_fetch before quoting them, and cite the exact URLs."
        ),
    )
    async def search(
        query: str,
        domain_type: Optional[Literal["web", "news", "research_paper"]] = None,
        recency_minutes: Optional[int] = None,
    ) -> str:
        """Search the web.

        Args:
            query: What to search for. Plain language works.
            domain_type: web (default), news for dated articles, or research_paper.
            recency_minutes: Only results from the last N minutes: 1440 is a day,
                10080 a week. Ignored for research_paper.
        """
        params = {**fixed, "domain_type": domain_type}
        if domain_type != "research_paper":
            params["recency_minutes"] = recency_minutes
        response = await client.get().search.query(
            query, **{k: v for k, v in params.items() if v is not None}
        )
        return format_search_results(response, max_results)

    return search


def tinyfish_fetch(
    *,
    api_key: Optional[str] = None,
    format: Literal["markdown", "html"] = "markdown",
    max_characters: Optional[int] = 20000,
    per_url_timeout_ms: Optional[int] = None,
    timeout: float = 150.0,
    name: str = "tinyfish_fetch",
) -> FunctionTool:
    """A page reading tool backed by TinyFetch: up to 10 URLs per call."""
    client = _LazyClient(api_key, timeout)
    kwargs: Dict[str, Any] = {"format": format}
    if per_url_timeout_ms is not None:
        kwargs["per_url_timeout_ms"] = per_url_timeout_ms

    @function_tool(
        name_override=name,
        failure_error_function=_error_to_model,
        description_override=(
            "Read up to 10 web pages with TinyFish and get each page's main content "
            "as markdown. Failed URLs are listed with a reason; do not retry "
            "bot_blocked or login_required unchanged."
        ),
    )
    async def fetch(urls: List[str]) -> str:
        """Read web pages.

        Args:
            urls: 1 to 10 http or https URLs to read.
        """
        unique = list(dict.fromkeys(u.strip() for u in urls if u and u.strip()))
        if not unique:
            return "No pages."
        if len(unique) > MAX_FETCH_URLS:
            return f"TinyFetch reads at most {MAX_FETCH_URLS} URLs per call."
        response = await client.get().fetch.get_contents(unique, **kwargs)
        return format_fetch_results(response, max_characters)

    return fetch
