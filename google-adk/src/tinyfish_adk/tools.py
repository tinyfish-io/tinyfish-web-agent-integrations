"""TinyFish Web Agent function tools for Google ADK.

ADK auto-wraps plain Python functions as FunctionTools.
Just pass them in an Agent's ``tools`` list.
"""

import json
import logging
import os
from typing import Any, Callable, Literal, Mapping, Optional, Union

from pydantic import ConfigDict
from tinyfish import (
    BrowserProfile,
    ProxyConfig,
    ProxyCountryCode,
    RunStatus,
    TinyFish,
)
from tinyfish.search.types import SearchQueryResponse, SearchResult

logger = logging.getLogger(__name__)

_INTEGRATION_NAME = "google-adk"

# Module-level clients — created lazily on first use.
_client: Optional[TinyFish] = None
# POST /v1/automation/run and run-async have no idempotency key: the SDK's
# default retries (2, on timeouts, network errors, 408, 429 and 5xx) would
# start a second, separate run. Calls that start a run use this client, which
# never retries; reads keep the default client.
_agent_client: Optional[TinyFish] = None


def _ensure_integration_tag() -> None:
    """Set default TinyFish attribution for requests from this package.

    The SDK sends ``TF_API_INTEGRATION`` only on agent runs, so Search, Fetch
    and Browser calls are attributed through the ``X-TF-Client-Name`` header,
    which the SDK fills from ``TF_CLIENT_NAME`` when the client is created.
    Values the user has already set are kept.
    """
    os.environ.setdefault("TF_API_INTEGRATION", _INTEGRATION_NAME)
    os.environ.setdefault("TF_CLIENT_NAME", _INTEGRATION_NAME)


def _get_client(agent: bool = False) -> TinyFish:
    """Return a cached TinyFish SDK client.

    ``agent=True`` returns the client for calls that start a run, which
    never retries (see ``_agent_client``).
    """
    global _client, _agent_client
    _ensure_integration_tag()
    if agent and _agent_client is not None:
        return _agent_client
    if not agent and _client is not None:
        return _client
    key = os.environ.get("TINYFISH_API_KEY")
    if not key:
        raise RuntimeError(
            "TINYFISH_API_KEY is not set. "
            "Get your key at "
            "https://agent.tinyfish.ai/api-keys"
        )
    if agent:
        _agent_client = TinyFish(api_key=key, max_retries=0)
        return _agent_client
    _client = TinyFish(api_key=key)
    return _client


def _get_client_safe(agent: bool = False) -> TinyFish | str:
    """Return a TinyFish client or a tool-friendly error string."""
    return _safe_call(_get_client, agent)


def _run_kwargs(browser_profile: str, proxy_country: str) -> dict[str, Any]:
    """Build common kwargs for SDK agent.run / agent.queue."""
    try:
        bp = BrowserProfile(browser_profile)
    except ValueError:
        bp = BrowserProfile.LITE
    kwargs: dict[str, Any] = {"browser_profile": bp}
    if proxy_country:
        try:
            country = ProxyCountryCode(proxy_country)
        except ValueError:
            return {"_error": f"Invalid proxy country: {proxy_country!r}"}
        kwargs["proxy_config"] = ProxyConfig(enabled=True, country_code=country)
    return kwargs


def _safe_call(fn: Any, *args: Any, **kwargs: Any) -> Any:
    """Call fn, converting exceptions to error strings.

    Returns the result on success, or a string starting with
    "Error:" on failure.
    """
    try:
        return fn(*args, **kwargs)
    except Exception as exc:
        logger.debug("SDK call failed", exc_info=True)
        return f"Error: {exc}"


def _format_status(status: Union[RunStatus, str]) -> str:
    """Safely convert a RunStatus to string."""
    if isinstance(status, RunStatus):
        return status.value
    return str(status)


def _format_error(error: Union[dict, str, object]) -> str:
    """Extract a human-readable message from an error."""
    if isinstance(error, dict):
        return str(error.get("message", error))
    message = getattr(error, "message", None)
    if message:
        return str(message)
    return str(error)


def _dump_json(value: Any) -> str:
    """Serialize SDK response models to a JSON string."""
    if hasattr(value, "model_dump_json"):
        return str(value.model_dump_json())
    if hasattr(value, "model_dump"):
        return json.dumps(value.model_dump())
    return json.dumps(value)


# ------------------------------------------------------------------
# Tools — ADK auto-discovers these from function signatures
# ------------------------------------------------------------------


def tinyfish_web_agent(
    url: str,
    goal: str,
    browser_profile: str = "lite",
    proxy_country: str = "",
) -> str:
    """Automate any website using natural language.

    Navigate pages, extract structured data, fill forms, click
    buttons, and perform multi-step workflows on any website.
    Returns structured JSON results.

    Args:
        url: Target website URL (must start with http:// or
            https://).
        goal: Natural language description of what to do on the
            page. Be specific — include field names, button
            labels, and expected output format.
        browser_profile: "lite" (default, fast) or "stealth"
            (anti-detection for bot-protected sites).
        proxy_country: Optional country code to route through
            a proxy (US, GB, CA, DE, FR, JP, AU). Leave empty
            for no proxy.

    Returns:
        JSON string with the automation result, or an error
        message.
    """
    client = _get_client_safe(agent=True)
    if isinstance(client, str):
        return client
    rk = _run_kwargs(browser_profile, proxy_country)
    if "_error" in rk:
        return f"Error: {rk['_error']}"
    result = _safe_call(
        client.agent.run,
        url=url,
        goal=goal,
        **rk,
    )
    if isinstance(result, str):
        return result

    if result.status == RunStatus.COMPLETED:
        if result.result is not None:
            return json.dumps(result.result)
        return "Completed with no result data."

    error = getattr(result, "error", None)
    if error:
        return f"Automation failed: {_format_error(error)}"
    return f"Automation ended with status: {_format_status(result.status)}"


def tinyfish_queue_run(
    url: str,
    goal: str,
    browser_profile: str = "lite",
    proxy_country: str = "",
) -> str:
    """Start a browser automation asynchronously and return a
    run_id.

    Use ``tinyfish_get_run`` to check status and retrieve
    results. Best for long-running tasks.

    Args:
        url: Target website URL.
        goal: Natural language description of what to do.
        browser_profile: "lite" (default) or "stealth".
        proxy_country: Optional proxy country code.

    Returns:
        A message containing the run_id.
    """
    client = _get_client_safe(agent=True)
    if isinstance(client, str):
        return client
    rk = _run_kwargs(browser_profile, proxy_country)
    if "_error" in rk:
        return f"Error: {rk['_error']}"
    result = _safe_call(
        client.agent.queue,
        url=url,
        goal=goal,
        **rk,
    )
    if isinstance(result, str):
        return result

    error = getattr(result, "error", None)
    if error:
        return f"Automation failed to start: {_format_error(error)}"
    run_id = getattr(result, "run_id", None)
    if not run_id:
        return "Automation failed to start: missing run_id in SDK response"

    return f"Automation started. run_id: {run_id}"


def tinyfish_get_run(run_id: str) -> str:
    """Get the status and result of a TinyFish automation run.

    Args:
        run_id: The unique run ID to look up.

    Returns:
        Status, result data, streaming URL, and/or error
        details.
    """
    client = _get_client_safe()
    if isinstance(client, str):
        return client
    run = _safe_call(client.runs.get, run_id)
    if isinstance(run, str):
        return run

    parts = [f"Status: {_format_status(run.status)}"]
    streaming_url = getattr(run, "streaming_url", None)
    if streaming_url:
        parts.append(f"Live view: {streaming_url}")
    result = getattr(run, "result", None)
    if result is not None:
        parts.append(f"Result: {json.dumps(result)}")
    error = getattr(run, "error", None)
    if error:
        parts.append(f"Error: {_format_error(error)}")

    return "\n".join(parts)


def tinyfish_list_runs(
    status: str = "",
    limit: int = 20,
) -> str:
    """List recent TinyFish automation runs.

    Args:
        status: Optional filter — PENDING, RUNNING, COMPLETED,
            FAILED, or CANCELLED. Leave empty for all.
        limit: Maximum number of runs to return (1-100,
            default 20).

    Returns:
        A formatted list of runs with IDs, statuses, and URLs.
    """
    if not 1 <= limit <= 100:
        return f"Error: Invalid limit: {limit!r}, must be between 1 and 100"
    kwargs: dict[str, Any] = {"limit": limit}
    if status:
        try:
            kwargs["status"] = RunStatus(status)
        except ValueError:
            return f"Error: Invalid status filter: {status!r}"

    client = _get_client_safe()
    if isinstance(client, str):
        return client
    response = _safe_call(client.runs.list, **kwargs)
    if isinstance(response, str):
        return response

    runs = getattr(response, "data", None) or getattr(response, "runs", [])
    if not runs:
        return "No runs found."

    lines = []
    for run in runs:
        rid = getattr(run, "run_id", "?")
        st = _format_status(getattr(run, "status", "?"))
        url = getattr(run, "url", "?")
        lines.append(f"- {rid} | {st} | {url}")

    return f"Found {len(runs)} runs:\n" + "\n".join(lines)


# The Search API's ``fetch`` parameter (a JSON-encoded object) adds each
# result's page content. The SDK's ``search.query`` has no ``fetch`` argument
# yet and its response model drops ``results[].fetch`` / ``fetch_error``, so a
# search with fetch goes through the same client request method (same retries,
# timeout and headers) with the SDK's own parameter checks, and keeps every
# field the API returns. A search without fetch still calls ``search.query``.
# The tool's fetch_page_content flag sends "{}": the API's defaults.
_FETCH_DEFAULTS = "{}"
_FETCH_MAX_LENGTH = 256  # maxLength of the Search API's fetch parameter
# Each result's page text is cut to this many characters (default 20,000),
# set with the TINYFISH_MAX_PAGE_CHARS environment variable.
_MAX_PAGE_CHARS = 20_000
_TRUNCATED = "\n\n[truncated]"


def _max_page_chars() -> int:
    value = os.environ.get("TINYFISH_MAX_PAGE_CHARS", "").strip()
    if not value:
        return _MAX_PAGE_CHARS
    try:
        chars = int(value)
    except ValueError:
        chars = 0
    if chars < 1:
        raise ValueError(
            f"TINYFISH_MAX_PAGE_CHARS must be a whole number of at least 1, "
            f"not {value!r}"
        )
    return chars


class _SearchResultWithPage(SearchResult):
    model_config = ConfigDict(extra="allow")


class _SearchResponseWithPages(SearchQueryResponse):
    model_config = ConfigDict(extra="allow")

    results: list[_SearchResultWithPage]  # type: ignore[assignment]


def _search_with_pages(
    client: TinyFish, query: str, fetch: str, **kwargs: Any
) -> _SearchResponseWithPages:
    from tinyfish.search import _build_search_params

    max_chars = _max_page_chars()
    params = _build_search_params(query=query, **kwargs)
    params["fetch"] = fetch
    response = client._get(
        client.product_url("search"),
        params=params,
        cast_to=_SearchResponseWithPages,
    )
    for result in response.results:
        page = (result.model_extra or {}).get("fetch")
        text = page.get("text") if isinstance(page, dict) else None
        if isinstance(text, str) and len(text) > max_chars:
            setattr(result, "fetch", {**page, "text": text[:max_chars] + _TRUNCATED})
    return response


def _encode_fetch(fetch: Union[bool, Mapping[str, Any]]) -> str:
    """The Search API ``fetch`` value: ``{}`` for True, compact JSON for a dict."""
    if fetch is True:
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


def _search(query: str, location: str, language: str, fetch: Optional[str]) -> str:
    kwargs: dict[str, Any] = {}
    if location:
        kwargs["location"] = location
    if language:
        kwargs["language"] = language

    client = _get_client_safe()
    if isinstance(client, str):
        return client
    if fetch is not None:
        pages = _safe_call(_search_with_pages, client, query, fetch, **kwargs)
        if isinstance(pages, str):
            return pages
        return _dump_json(pages)
    response = _safe_call(client.search.query, query=query, **kwargs)
    if isinstance(response, str):
        return response
    return _dump_json(response)


def tinyfish_search(
    query: str,
    location: str = "",
    language: str = "",
    fetch_page_content: bool = False,
) -> str:
    """Search the web using TinyFish.

    Args:
        query: Search query.
        location: Optional location to scope results, such as
            "United States".
        language: Optional language code, such as "en".
        fetch_page_content: Also return each result's page text in
            results[].fetch (results[].fetch_error if a page
            cannot be read). Slower and much larger output; use it
            only when snippets are not enough.

    Returns:
        JSON string with search query, results, and total result
        count, or an error message.
    """
    fetch = _FETCH_DEFAULTS if fetch_page_content else None
    return _search(query, location, language, fetch)


def make_tinyfish_search(
    fetch_page_content: Union[bool, Mapping[str, Any], None] = None,
) -> Callable[..., str]:
    """Return a ``tinyfish_search`` tool with a developer page-content setting.

    Args:
        fetch_page_content: ``None`` (default): the plain ``tinyfish_search``,
            where the model may turn page content on. ``True`` or a dict of
            fetch options: on by default, and the model may turn it off.
            ``False``: off; the input is left out of the tool's schema and
            description, and a value sent anyway is ignored.

    Raises:
        ValueError: the setting is not None, a bool or a dict, or the dict is
            not JSON-serializable or encodes to more than 256 characters.
    """
    if fetch_page_content is None:
        return tinyfish_search
    if fetch_page_content is False:

        def tinyfish_search_text_only(
            query: str,
            location: str = "",
            language: str = "",
        ) -> str:
            """Search the web using TinyFish.

            Args:
                query: Search query.
                location: Optional location to scope results, such as
                    "United States".
                language: Optional language code, such as "en".

            Returns:
                JSON string with search query, results, and total result
                count, or an error message.
            """
            return _search(query, location, language, None)

        tinyfish_search_text_only.__name__ = "tinyfish_search"
        tinyfish_search_text_only.__qualname__ = "tinyfish_search"
        return tinyfish_search_text_only

    encoded = _encode_fetch(fetch_page_content)

    def tinyfish_search_with_pages(
        query: str,
        location: str = "",
        language: str = "",
        fetch_page_content: bool = True,
    ) -> str:
        """Search the web using TinyFish.

        Args:
            query: Search query.
            location: Optional location to scope results, such as
                "United States".
            language: Optional language code, such as "en".
            fetch_page_content: Return each result's page text in
                results[].fetch (results[].fetch_error if a page
                cannot be read). Set false when snippets are enough;
                page text is slower and much larger.

        Returns:
            JSON string with search query, results, and total result
            count, or an error message.
        """
        return _search(
            query, location, language, encoded if fetch_page_content else None
        )

    tinyfish_search_with_pages.__name__ = "tinyfish_search"
    tinyfish_search_with_pages.__qualname__ = "tinyfish_search"
    return tinyfish_search_with_pages


def tinyfish_fetch(
    urls: list[str],
    format: Literal["markdown", "html", "json"] = "markdown",
    links: bool = False,
    image_links: bool = False,
) -> str:
    """Fetch clean content from one or more URLs using TinyFish.

    Args:
        urls: One to ten URLs to fetch.
        format: Output format: "markdown", "html", or "json".
        links: Whether to include extracted links.
        image_links: Whether to include extracted image links.

    Returns:
        JSON string with fetched results and errors, or an error
        message.
    """
    client = _get_client_safe()
    if isinstance(client, str):
        return client
    response = _safe_call(
        client.fetch.get_contents,
        urls=urls,
        format=format,
        links=links,
        image_links=image_links,
    )
    if isinstance(response, str):
        return response
    return _dump_json(response)


def tinyfish_create_browser_session(
    url: str = "",
    timeout_seconds: int = 0,
) -> str:
    """Create a TinyFish remote browser session.

    Args:
        url: Optional URL to open when the session starts.
        timeout_seconds: Optional inactivity timeout in seconds.
            Use 0 to let TinyFish apply the plan default.

    Returns:
        JSON string with session_id, cdp_url, and base_url, or an
        error message.
    """
    client = _get_client_safe()
    if isinstance(client, str):
        return client
    response = _safe_call(
        client.browser.sessions.create,
        url=url or None,
        timeout_seconds=timeout_seconds or None,
    )
    if isinstance(response, str):
        return response
    return _dump_json(response)
