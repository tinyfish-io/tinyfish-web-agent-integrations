import json
import re
from collections.abc import Generator
from typing import Any
from urllib.parse import urlsplit

import httpx
from dify_plugin import Tool
from dify_plugin.entities.tool import ToolInvokeMessage

from tools.base import TinyfishAPIError, describe_http_error, tinyfish_headers
from tools.constants import FETCH_API_URL

# Dify stops a plugin request after MAX_REQUEST_TIMEOUT (120 s in main.py).
FETCH_TIMEOUT_SECONDS = 115.0
MAX_URLS = 10
FORMATS = ("markdown", "html", "json")
MAX_PURPOSE_CHARS = 2000


def _as_bool(value: Any) -> bool:
    if isinstance(value, str):
        return value.strip().lower() in {"1", "true", "yes", "on"}
    return bool(value)


def parse_urls(value: Any) -> list[str]:
    """Split a space, newline or comma separated URL list, keeping order and dropping duplicates.

    Commas inside a URL are kept; a comma separates URLs only before the next http(s)://.
    """
    if isinstance(value, (list, tuple)):
        candidates = [str(item) for item in value]
    else:
        # Whitespace always separates URLs. A comma separates them only when the
        # next URL starts right after it, so commas inside a URL
        # (?ids=1,2, /wiki/Washington,_D.C.) are kept.
        candidates = re.split(r"\s+|,\s*(?=https?://)", str(value or ""), flags=re.IGNORECASE)
    urls: list[str] = []
    for candidate in candidates:
        url = candidate.strip().strip("<>\"',")
        if not url:
            continue
        parts = urlsplit(url)
        if parts.scheme.lower() not in {"http", "https"} or not parts.netloc:
            raise ValueError(f"Not a valid http(s) URL: {url[:200]}")
        if url not in urls:
            urls.append(url)
    if not urls:
        raise ValueError("urls is required: give at least one http(s) URL.")
    if len(urls) > MAX_URLS:
        raise ValueError(
            f"TinyFish Fetch takes at most {MAX_URLS} URLs per call; got {len(urls)}."
        )
    return urls


def build_fetch_payload(tool_parameters: dict[str, Any]) -> dict[str, Any]:
    payload: dict[str, Any] = {"urls": parse_urls(tool_parameters.get("urls"))}

    output_format = str(tool_parameters.get("format") or "markdown").strip().lower()
    if output_format not in FORMATS:
        raise ValueError(f"format must be one of: {', '.join(FORMATS)}.")
    payload["format"] = output_format

    purpose = str(tool_parameters.get("purpose") or "").strip()
    if purpose:
        payload["purpose"] = purpose[:MAX_PURPOSE_CHARS]
    if _as_bool(tool_parameters.get("links")):
        payload["links"] = True
    if _as_bool(tool_parameters.get("image_links")):
        payload["image_links"] = True
    return payload


def _describe_fetch_error(item: dict[str, Any]) -> str:
    text = f"{item.get('url', 'unknown URL')}: {item.get('error', 'unknown_error')}"
    if item.get("status"):
        text += f" (HTTP {item['status']})"
    return text


def format_fetch_results(data: dict[str, Any]) -> str:
    """Render fetched pages as one text block: a section per page, then per-URL errors."""
    sections: list[str] = []
    for item in data.get("results") or []:
        url = item.get("final_url") or item.get("url") or ""
        title = item.get("title") or url
        body = item.get("text")
        if isinstance(body, (dict, list)):
            body = json.dumps(body, ensure_ascii=False, indent=2)
        header = [f"## {title}", f"URL: {url}"]
        if item.get("published_date"):
            header.append(f"Published: {item['published_date']}")
        if item.get("author"):
            header.append(f"Author: {item['author']}")
        sections.append("\n".join(header) + "\n\n" + (body or "(no text extracted)"))

    errors = data.get("errors") or []
    if errors:
        lines = ["## Could not fetch"] + [
            f"- {_describe_fetch_error(item)}" for item in errors
        ]
        if data.get("request_id"):
            lines.append(f"request_id: {data['request_id']}")
        sections.append("\n".join(lines))

    return "\n\n---\n\n".join(sections) if sections else "No content returned."


def run_fetch(
    api_key: str, payload: dict[str, Any], timeout: float = FETCH_TIMEOUT_SECONDS
) -> dict[str, Any]:
    """Call TinyFish Fetch. Raises TinyfishAPIError with a key-free message on failure."""
    try:
        response = httpx.post(
            FETCH_API_URL,
            json=payload,
            headers=tinyfish_headers(api_key),
            timeout=timeout,
        )
    except httpx.TimeoutException:
        raise TinyfishAPIError(
            "TinyFish Fetch timed out. Try fewer URLs per call."
        ) from None
    except httpx.HTTPError as error:
        raise TinyfishAPIError(
            f"Could not reach TinyFish Fetch: {type(error).__name__}"
        ) from None
    if response.status_code >= 400:
        raise TinyfishAPIError(describe_http_error(response), response.status_code)
    try:
        data = response.json()
    except ValueError:
        raise TinyfishAPIError(
            "TinyFish Fetch returned a response that is not JSON."
        ) from None
    if not isinstance(data, dict):
        raise TinyfishAPIError("TinyFish Fetch returned an unexpected response.")
    return data


class FetchTool(Tool):
    def _invoke(
        self, tool_parameters: dict[str, Any]
    ) -> Generator[ToolInvokeMessage, None, None]:
        payload = build_fetch_payload(tool_parameters)
        data = run_fetch(self.runtime.credentials["api_key"], payload)
        if not data.get("results") and data.get("errors"):
            details = "; ".join(_describe_fetch_error(item) for item in data["errors"])
            raise TinyfishAPIError(f"TinyFish Fetch could not fetch any URL: {details}")
        yield self.create_text_message(format_fetch_results(data))
        yield self.create_json_message(data)
