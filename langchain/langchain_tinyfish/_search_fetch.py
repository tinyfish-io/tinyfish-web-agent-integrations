"""Search with page content (the Search API's ``fetch`` parameter).

The TinyFish SDK's ``search.query`` has no ``fetch`` argument yet, and its
response model drops the ``fetch`` and ``fetch_error`` fields the API adds to
each result. A search with ``fetch`` therefore goes through the same client
request method ``search.query`` uses (same retries, timeout and headers), with
the SDK's own parameter checks, and is parsed into models that keep every
field the API returns. A search without ``fetch`` still calls ``search.query``.
"""

from __future__ import annotations

import json
from typing import Any, Dict, List, Mapping, Optional, Union

from pydantic import ConfigDict
from tinyfish.search.types import SearchQueryResponse, SearchResult

FETCH_MAX_LENGTH = 256
"""``maxLength`` of the Search API's ``fetch`` query parameter."""

MAX_PAGE_CHARS = 20_000
"""Default for the most characters of each result's page text kept."""

TRUNCATED = "\n\n[truncated]"

FetchOption = Union[bool, Mapping[str, Any], None]


class SearchResultWithPage(SearchResult):
    """A search result that keeps ``fetch`` / ``fetch_error`` from the API."""

    model_config = ConfigDict(extra="allow")


class SearchResponseWithPages(SearchQueryResponse):
    """A search response whose results keep ``fetch`` / ``fetch_error``."""

    model_config = ConfigDict(extra="allow")

    results: List[SearchResultWithPage]  # type: ignore[assignment]


def encode_fetch(fetch: FetchOption) -> Optional[str]:
    """Return the ``fetch`` query value, or ``None`` when page content is off.

    ``None`` and ``False`` turn it off, ``True`` means ``{}`` (the API's
    defaults), and a mapping is sent as compact JSON.

    Raises:
        ValueError: the value is not a bool or mapping, is not
            JSON-serializable, or encodes to more than 256 characters.
    """
    if fetch is None or fetch is False:
        return None
    if fetch is True:
        return "{}"
    if not isinstance(fetch, Mapping):
        raise ValueError(
            "fetch_page_content must be True or a dict of fetch options, "
            f"not {type(fetch).__name__}"
        )
    try:
        encoded = json.dumps(
            dict(fetch), separators=(",", ":"), ensure_ascii=False, allow_nan=False
        )
    except (TypeError, ValueError) as exc:
        raise ValueError(
            f"fetch_page_content must be JSON-serializable: {exc}"
        ) from exc
    if len(encoded) > FETCH_MAX_LENGTH:
        raise ValueError(
            f"fetch_page_content encodes to {len(encoded)} characters; "
            f"the Search API accepts at most {FETCH_MAX_LENGTH}"
        )
    return encoded


def search_params(query: str, fetch: str, **kwargs: Any) -> Dict[str, str]:
    """Build the query string with the SDK's own checks, plus ``fetch``."""
    from tinyfish.search import _build_search_params

    params = _build_search_params(query=query, **kwargs)
    params["fetch"] = fetch
    return params


def cut_page_text(
    response: SearchResponseWithPages, max_chars: int
) -> SearchResponseWithPages:
    """Cut each result's ``fetch.text`` to ``max_chars``, marked ``[truncated]``.

    With ``{"format": "json"}`` the text is an object; over the cap it is
    returned as its cut JSON text.
    """
    for result in response.results:
        page = (result.model_extra or {}).get("fetch")
        if not isinstance(page, dict):
            continue
        text = page.get("text")
        if text is not None and not isinstance(text, str):
            text = json.dumps(text, ensure_ascii=False)
        if text is not None and len(text) > max_chars:
            setattr(result, "fetch", {**page, "text": text[:max_chars] + TRUNCATED})
    return response
