"""TinyFish web search and page fetch tools for smolagents."""

import copy
import os
import weakref
from dataclasses import dataclass, field
from importlib.metadata import PackageNotFoundError, version
from typing import Any, Callable, Dict, List, Optional, Sequence, Union

import httpx
from smolagents import Tool
from tinyfish import SDKError, TinyFish

_INTEGRATION_NAME = "smolagents"
_PACKAGE_NAME = "smolagents-tinyfish"
MAX_FETCH_URLS = 10
DOMAIN_TYPES = ("web", "news", "research_paper")

try:
    _PACKAGE_VERSION: Optional[str] = version(_PACKAGE_NAME)
except PackageNotFoundError:
    _PACKAGE_VERSION = None


# The SDK otherwise reads TF_CLIENT_NAME from os.environ, which would tag
# every TinyFish client in the process, so tags are set on this client only.
class _TaggedTinyFish(TinyFish):
    def _build_default_headers(self) -> Dict[str, str]:
        headers = super()._build_default_headers()
        headers["X-TF-Client-Name"] = _INTEGRATION_NAME
        if _PACKAGE_VERSION:
            headers["X-TF-Client-Version"] = _PACKAGE_VERSION
        return headers


def _join(domains: Optional[Sequence[str]]) -> Optional[str]:
    """The Search API takes domain filters as one comma-separated string."""
    if not domains:
        return None
    return ",".join(d.strip() for d in domains if d and d.strip()) or None


@dataclass
class _Credentials:
    # repr=False: str.format field lookups in generated code can reach this repr.
    api_key: Optional[str] = field(repr=False)
    timeout: float
    client: Optional[TinyFish] = field(default=None, repr=False)


# Off the tool object: CodeAgent's executor lets generated code read its attributes.
_CREDENTIALS: "weakref.WeakKeyDictionary[Tool, _Credentials]" = (
    weakref.WeakKeyDictionary()
)


def _client(tool: Tool) -> TinyFish:
    creds = _CREDENTIALS[tool]
    key = creds.api_key or os.getenv("TINYFISH_API_KEY")
    if not key:
        raise ValueError(
            "TinyFish API key is missing. Set TINYFISH_API_KEY or pass api_key."
        )
    if creds.client is None:
        creds.client = _TaggedTinyFish(api_key=key, timeout=creds.timeout)
    return creds.client


def _call(tool: Tool, action: str, request: Callable[[TinyFish], Any]) -> Any:
    client = _client(tool)
    failure: Optional[str] = None
    try:
        return request(client)
    except (SDKError, httpx.HTTPError) as exc:
        key = _CREDENTIALS[tool].api_key or os.getenv("TINYFISH_API_KEY")
        failure = _describe(action, exc, key)
    # Raised outside the except: SDK errors carry the request and its key header.
    raise RuntimeError(failure)


def _describe(action: str, exc: BaseException, key: Optional[str]) -> str:
    status = getattr(exc, "status_code", None)
    message = str(getattr(exc, "message", "") or "")
    if key:
        message = message.replace(key, "[redacted]")
    text = f"TinyFish {action} failed: {type(exc).__name__}"
    if status:
        text += f" (HTTP {status})"
    if message:
        text += f": {message[:200]}"
    return text


class _TinyFishTool(Tool):
    def __init__(self, api_key: Optional[str], timeout: float) -> None:
        super().__init__()
        _CREDENTIALS[self] = _Credentials(api_key=api_key, timeout=timeout)

    def __repr__(self) -> str:
        return f"{type(self).__name__}(name={self.name!r})"

    def __copy__(self) -> "_TinyFishTool":
        return self._clone(dict(self.__dict__))

    def __deepcopy__(self, memo: Dict[int, Any]) -> "_TinyFishTool":
        return self._clone(copy.deepcopy(self.__dict__, memo), memo)

    def _clone(
        self, state: Dict[str, Any], memo: Optional[Dict[int, Any]] = None
    ) -> "_TinyFishTool":
        new = type(self).__new__(type(self))
        if memo is not None:
            memo[id(self)] = new
        new.__dict__.update(state)
        creds = _CREDENTIALS[self]
        _CREDENTIALS[new] = _Credentials(api_key=creds.api_key, timeout=creds.timeout)
        return new


class TinyFishSearchTool(_TinyFishTool):
    """Search the web with TinySearch: ranked web, news or research-paper results."""

    name = "tinyfish_search"
    description = (
        "Searches the web with TinyFish and returns ranked results as markdown, each "
        "with title, exact URL and snippet. Read promising pages with tinyfish_fetch "
        "before quoting them, and cite the exact URLs."
    )
    inputs = {
        "query": {
            "type": "string",
            "description": "What to search for. Plain language works.",
        },
        "domain_type": {
            "type": "string",
            "description": "web (default), news for dated articles, or research_paper"
            " for papers.",
            "nullable": True,
        },
        "recency_minutes": {
            "type": "integer",
            "description": "Only results from the last N minutes: 1440 is a day, 10080"
            " a week. Ignored for research_paper.",
            "nullable": True,
        },
    }
    output_type = "string"

    def __init__(
        self,
        api_key: Optional[str] = None,
        max_results: int = 10,
        purpose: Optional[str] = None,
        location: Optional[str] = None,
        language: Optional[str] = None,
        include_domains: Optional[List[str]] = None,
        exclude_domains: Optional[List[str]] = None,
        timeout: float = 60.0,
    ) -> None:
        super().__init__(api_key, timeout)
        if not 1 <= max_results <= 10:
            raise ValueError("max_results must be between 1 and 10.")
        self.max_results = max_results
        self.purpose = purpose
        self.location = location
        self.language = language
        self.include_domains = include_domains
        self.exclude_domains = exclude_domains

    def _params(
        self, domain_type: Optional[str], recency_minutes: Optional[int]
    ) -> Dict[str, Any]:
        if domain_type is not None and domain_type not in DOMAIN_TYPES:
            raise ValueError(f"domain_type must be one of {', '.join(DOMAIN_TYPES)}.")
        params: Dict[str, Any] = {
            "purpose": self.purpose,
            "location": self.location,
            "language": self.language,
            "include_domains": _join(self.include_domains),
            "exclude_domains": _join(self.exclude_domains),
            "domain_type": domain_type,
        }
        if domain_type != "research_paper":
            params["recency_minutes"] = recency_minutes
        return {k: v for k, v in params.items() if v is not None}

    def _format(self, response: Any) -> str:
        results = list(response.results or [])[: self.max_results]
        if not results:
            return "No results found."
        blocks = []
        for r in results:
            meta = [m for m in (getattr(r, "publisher", None), r.date) if m]
            line = f"{r.position}. [{r.title}]({r.url})"
            if meta:
                line += f" · {' · '.join(str(m) for m in meta)}"
            blocks.append(f"{line}\n{r.snippet or ''}".rstrip())
        return "## Search Results\n\n" + "\n\n".join(blocks)

    def forward(
        self,
        query: str,
        domain_type: Optional[str] = None,
        recency_minutes: Optional[int] = None,
    ) -> str:
        params = self._params(domain_type, recency_minutes)
        response = _call(self, "search", lambda c: c.search.query(query, **params))
        return self._format(response)


class TinyFishFetchTool(_TinyFishTool):
    """Read up to 10 pages with TinyFetch as clean markdown, with per-URL errors."""

    name = "tinyfish_fetch"
    description = (
        "Reads up to 10 web pages with TinyFish and returns each page's main content "
        "as markdown. Failed URLs are listed with a reason; do not retry bot_blocked "
        "or login_required unchanged."
    )
    inputs = {
        "urls": {
            "type": "array",
            "items": {"type": "string"},
            "description": "1 to 10 http or https URLs to read.",
        }
    }
    output_type = "string"

    def __init__(
        self,
        api_key: Optional[str] = None,
        format: str = "markdown",
        max_characters: Optional[int] = 20000,
        per_url_timeout_ms: Optional[int] = None,
        timeout: float = 150.0,
    ) -> None:
        super().__init__(api_key, timeout)
        if format not in ("markdown", "html"):
            raise ValueError("format must be markdown or html.")
        self.format = format
        self.max_characters = max_characters
        self.per_url_timeout_ms = per_url_timeout_ms

    def _format(self, response: Any) -> str:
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
            limit = self.max_characters
            if limit is not None and len(text) > limit:
                text = text[:limit]
                header += "\n(truncated)"
            parts.append(f"{header}\n\n{text}")
        parts.extend(f"Could not read {url}: {error}" for url, error in failed)
        return "\n\n---\n\n".join(parts) or "No pages."

    def forward(self, urls: Union[List[str], str]) -> str:
        if isinstance(urls, str):
            urls = [urls]
        unique = list(dict.fromkeys(u.strip() for u in urls if u and u.strip()))
        if not unique:
            return "No pages."
        if len(unique) > MAX_FETCH_URLS:
            raise ValueError(f"TinyFetch reads at most {MAX_FETCH_URLS} URLs per call.")
        kwargs: Dict[str, Any] = {"format": self.format}
        if self.per_url_timeout_ms is not None:
            kwargs["per_url_timeout_ms"] = self.per_url_timeout_ms
        response = _call(
            self, "fetch", lambda c: c.fetch.get_contents(unique, **kwargs)
        )
        return self._format(response)
