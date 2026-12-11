import re
from collections.abc import Generator
from datetime import date
from typing import Any

import httpx
from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage

from tools.base import TinyfishAPIError, describe_http_error, tinyfish_headers
from tools.constants import SEARCH_API_URL

SEARCH_TIMEOUT_SECONDS = 30.0
DOMAIN_TYPES = ("web", "news", "research_paper")
MAX_QUERY_CHARS = 2000
MAX_DOMAIN_FILTER_CHARS = 1000
MAX_RECENCY_MINUTES = 5_256_000
MAX_PAGE = 10
_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def _clean_str(value: Any) -> str:
    return str(value).strip() if value is not None else ""


def _clean_domains(value: Any) -> str:
    parts = [part.strip() for part in re.split(r"[,\s]+", _clean_str(value))]
    return ",".join(part for part in parts if part)


def _to_int(
    name: str, value: Any, low: int, high: int, zero_is_unset: bool = False
) -> int | None:
    if value is None or _clean_str(value) == "":
        return None
    try:
        number = float(value)
    except (TypeError, ValueError):
        raise ValueError(f"{name} must be a whole number.") from None
    if not number.is_integer():
        raise ValueError(f"{name} must be a whole number.")
    number = int(number)
    if zero_is_unset and number == 0:
        # Agents often fill optional numeric fields with 0 when they mean "not set".
        return None
    if not low <= number <= high:
        raise ValueError(f"{name} must be between {low} and {high}.")
    return number


def _to_date(name: str, value: Any) -> str | None:
    text = _clean_str(value)
    if not text:
        return None
    if not _DATE_RE.match(text):
        raise ValueError(f"{name} must use the YYYY-MM-DD format.")
    try:
        date.fromisoformat(text)
    except ValueError:
        raise ValueError(f"{name} is not a valid date: {text}") from None
    return text


def build_search_params(tool_parameters: dict[str, Any]) -> dict[str, Any]:
    """Validate tool input and map it to TinyFish Search query parameters."""
    query = _clean_str(tool_parameters.get("query"))
    if not query:
        raise ValueError("query is required.")
    if len(query) > MAX_QUERY_CHARS:
        raise ValueError(f"query must be at most {MAX_QUERY_CHARS} characters.")

    params: dict[str, Any] = {"query": query}

    purpose = _clean_str(tool_parameters.get("purpose"))
    if purpose:
        params["purpose"] = purpose[:MAX_QUERY_CHARS]

    location = _clean_str(tool_parameters.get("location"))
    if location:
        params["location"] = location.upper()
    language = _clean_str(tool_parameters.get("language"))
    if language:
        params["language"] = language.lower()

    include_domains = _clean_domains(tool_parameters.get("include_domains"))
    exclude_domains = _clean_domains(tool_parameters.get("exclude_domains"))
    if len(include_domains) + len(exclude_domains) > MAX_DOMAIN_FILTER_CHARS:
        raise ValueError(
            f"include_domains and exclude_domains together must be at most {MAX_DOMAIN_FILTER_CHARS} characters."
        )
    if include_domains:
        params["include_domains"] = include_domains
    if exclude_domains:
        params["exclude_domains"] = exclude_domains

    domain_type = _clean_str(tool_parameters.get("domain_type")) or "web"
    if domain_type not in DOMAIN_TYPES:
        raise ValueError(f"domain_type must be one of: {', '.join(DOMAIN_TYPES)}.")
    if domain_type != "web":
        params["domain_type"] = domain_type

    recency = _to_int(
        "recency_minutes",
        tool_parameters.get("recency_minutes"),
        1,
        MAX_RECENCY_MINUTES,
        zero_is_unset=True,
    )
    after_date = _to_date("after_date", tool_parameters.get("after_date"))
    before_date = _to_date("before_date", tool_parameters.get("before_date"))
    if recency is not None and (after_date or before_date):
        raise ValueError(
            "recency_minutes cannot be combined with after_date or before_date."
        )
    if after_date and before_date and after_date > before_date:
        raise ValueError("after_date must be on or before before_date.")
    if (
        recency is not None or after_date or before_date
    ) and domain_type == "research_paper":
        raise ValueError(
            "recency_minutes, after_date and before_date are not supported for research_paper searches; "
            "use pub_year_min and pub_year_max instead."
        )
    if recency is not None:
        params["recency_minutes"] = recency
    if after_date:
        params["after_date"] = after_date
    if before_date:
        params["before_date"] = before_date

    pub_year_min = _to_int(
        "pub_year_min", tool_parameters.get("pub_year_min"), 1, 9999, zero_is_unset=True
    )
    pub_year_max = _to_int(
        "pub_year_max", tool_parameters.get("pub_year_max"), 1, 9999, zero_is_unset=True
    )
    if (
        pub_year_min is not None or pub_year_max is not None
    ) and domain_type != "research_paper":
        raise ValueError(
            "pub_year_min and pub_year_max only apply when domain_type is research_paper."
        )
    if (
        pub_year_min is not None
        and pub_year_max is not None
        and pub_year_min > pub_year_max
    ):
        raise ValueError("pub_year_min must be less than or equal to pub_year_max.")
    if pub_year_min is not None:
        params["pub_year_min"] = pub_year_min
    if pub_year_max is not None:
        params["pub_year_max"] = pub_year_max

    page = _to_int("page", tool_parameters.get("page"), 0, MAX_PAGE)
    if page:
        params["page"] = page

    return params


def format_search_results(data: dict[str, Any]) -> str:
    """Render search results as compact Markdown for LLMs and chat output."""
    results = data.get("results") or []
    query = data.get("query", "")
    if not results:
        return f'No results found for "{query}".'

    lines = [f'Search results for "{query}" (page {data.get("page", 0)}):', ""]
    for index, item in enumerate(results, 1):
        position = item.get("position") or index
        title = item.get("title") or item.get("url") or "Untitled"
        lines.append(f"{position}. [{title}]({item.get('url', '')})")
        meta = [
            str(value)
            for value in (
                item.get("site_name"),
                item.get("publisher"),
                item.get("venue"),
                item.get("year"),
                item.get("date"),
            )
            if value
        ]
        if item.get("authors"):
            meta.insert(0, ", ".join(item["authors"][:5]))
        if meta:
            lines.append(f"   {' | '.join(meta)}")
        if item.get("snippet"):
            lines.append(f"   {' '.join(str(item['snippet']).split())}")
        if item.get("pdf_url"):
            lines.append(f"   PDF: {item['pdf_url']}")
    return "\n".join(lines)


def run_search(
    api_key: str, params: dict[str, Any], timeout: float = SEARCH_TIMEOUT_SECONDS
) -> dict[str, Any]:
    """Call TinyFish Search. Raises TinyfishAPIError with a key-free message on failure."""
    try:
        response = httpx.get(
            SEARCH_API_URL,
            params=params,
            headers=tinyfish_headers(api_key),
            timeout=timeout,
        )
    except httpx.TimeoutException:
        raise TinyfishAPIError("TinyFish Search timed out. Please retry.") from None
    except httpx.HTTPError as error:
        raise TinyfishAPIError(
            f"Could not reach TinyFish Search: {type(error).__name__}"
        ) from None
    if response.status_code >= 400:
        raise TinyfishAPIError(describe_http_error(response), response.status_code)
    try:
        data = response.json()
    except ValueError:
        raise TinyfishAPIError(
            "TinyFish Search returned a response that is not JSON."
        ) from None
    if not isinstance(data, dict):
        raise TinyfishAPIError("TinyFish Search returned an unexpected response.")
    return data


class SearchTool(Tool):
    def _invoke(
        self, tool_parameters: dict[str, Any]
    ) -> Generator[ToolInvokeMessage, None, None]:
        params = build_search_params(tool_parameters)
        data = run_search(self.runtime.credentials["api_key"], params)
        yield self.create_text_message(format_search_results(data))
        yield self.create_json_message(data)
