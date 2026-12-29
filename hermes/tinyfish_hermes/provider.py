"""Hermes WebSearchProvider implementation for TinyFish, REST-only."""

from __future__ import annotations

import logging
import os
from typing import Any

try:
    from agent.web_search_provider import WebSearchProvider as _HermesWebSearchProvider
except Exception:  # pragma: no cover - lets the package import outside Hermes

    class _HermesWebSearchProvider:  # type: ignore[no-redef]
        pass


from . import rest_client
from .config import fetch_options, search_options
from .normalize import normalize_fetch_documents, normalize_search_response

logger = logging.getLogger(__name__)

API_KEY_ENV_VARS = ("TINYFISH_API_KEY", "MCP_TINYFISH_API_KEY")
API_KEY_URL = "https://agent.tinyfish.ai/api-keys?source=hermes"
MISSING_KEY_ERROR = (
    f"TinyFish API key not found. Create one at {API_KEY_URL}, then run "
    "`hermes tinyfish setup` (or set TINYFISH_API_KEY)."
)


def _secret(name: str) -> str:
    """Read a credential through Hermes' profile-aware secret scope."""

    try:
        from agent.secret_scope import get_secret_str
    except ImportError:  # Hermes before profile secret scopes (2026-06)
        return str(os.getenv(name, "") or "").strip()
    # Let UnscopedSecretError raise; os.environ there holds another profile's key.
    return str(get_secret_str(name) or "").strip()


def _api_key() -> str:
    for name in API_KEY_ENV_VARS:
        value = _secret(name)
        if value:
            return value
    return ""


def _is_interrupted() -> bool:
    try:
        try:
            from tools.context import is_interrupted
        except ImportError:  # Hermes before 0.23.6 keeps it in tools.interrupt
            from tools.interrupt import is_interrupted

        return bool(is_interrupted())
    except Exception:
        return False


def _safe_rest_failure(operation: str, exc: Exception) -> str:
    """Keep controlled REST diagnostics while suppressing arbitrary exceptions."""

    if isinstance(exc, rest_client.TinyFishRestError):
        return f"TinyFish REST {operation} failed: {exc}"
    return f"TinyFish REST {operation} failed ({type(exc).__name__})."


def _error_document(url: str, error: str) -> dict[str, Any]:
    return {
        "url": url,
        "title": "",
        "content": "",
        "raw_content": "",
        "error": error,
        "metadata": {"sourceURL": url},
    }


class TinyFishWebSearchProvider(_HermesWebSearchProvider):  # type: ignore[misc]
    """TinyFish Search and Fetch provider using API-key REST calls."""

    @property
    def name(self) -> str:
        return "tinyfish"

    @property
    def display_name(self) -> str:
        return "TinyFish"

    def is_available(self) -> bool:
        return bool(_api_key())

    def supports_search(self) -> bool:
        return True

    def supports_extract(self) -> bool:
        return True

    def supports_crawl(self) -> bool:
        return False

    def get_setup_schema(self) -> dict[str, Any]:
        return {
            "name": "TinyFish",
            "badge": "free search/fetch",
            "tag": "TinyFish Search and Fetch via API key.",
            "env_vars": [
                {
                    "key": "TINYFISH_API_KEY",
                    "prompt": "TinyFish API key",
                    "url": API_KEY_URL,
                }
            ],
        }

    def search(self, query: str, limit: int = 5) -> dict[str, Any]:
        if _is_interrupted():
            return {"success": False, "error": "Interrupted"}
        api_key = _api_key()
        if not api_key:
            return {"success": False, "error": MISSING_KEY_ERROR}
        try:
            raw = rest_client.search(query, api_key=api_key, **search_options())
            return normalize_search_response(raw, limit=limit)
        except Exception as exc:  # noqa: BLE001 - controlled failure envelope
            logger.warning("TinyFish REST search failed (%s)", type(exc).__name__)
            return {"success": False, "error": _safe_rest_failure("search", exc)}

    def extract(self, urls: list[str], **kwargs: Any) -> list[dict[str, Any]]:
        if _is_interrupted():
            return [_error_document(url, "Interrupted") for url in urls]
        api_key = _api_key()
        if not api_key:
            return [_error_document(url, MISSING_KEY_ERROR) for url in urls]
        # Hermes caches extract results per requested format, so honour it verbatim.
        output_format = str(kwargs.get("format") or "markdown")
        options = fetch_options()
        # Hermes abandons a whole extract at 120s; per-URL timeouts keep the fast pages.
        options.setdefault("per_url_timeout_ms", 90_000)
        try:
            raw = rest_client.fetch(
                urls, api_key=api_key, output_format=output_format, **options
            )
        except Exception as exc:  # noqa: BLE001 - controlled failure envelope
            logger.warning("TinyFish REST fetch failed (%s)", type(exc).__name__)
            return [
                _error_document(url, _safe_rest_failure("fetch", exc)) for url in urls
            ]
        return normalize_fetch_documents(raw, fallback_urls=urls)
