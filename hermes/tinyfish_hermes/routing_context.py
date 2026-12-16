"""Once-per-context TinyFish tool-routing guidance for Hermes turns."""

from __future__ import annotations

import hashlib
import re
from collections.abc import Mapping, Sequence
from typing import Any
from urllib.parse import urlparse

from .config import browser_cloud_provider, load_config, routing_context_enabled
from .provider import API_KEY_URL, _api_key

ROUTING_CONTEXT_MARKER = '<tinyfish-routing-context version="2">'
_MCP_TOOL_NAME_MAX_LENGTH = 64
_MCP_TOOL_NAME_HASH_LENGTH = 8
_TRUE_WORDS = frozenset({"true", "1", "yes", "on"})
_FALSE_WORDS = frozenset({"false", "0", "no", "off"})


def _sanitize_mcp_name_component(value: str) -> str:
    """Match Hermes ``sanitize_mcp_name_component`` by replacing non-``[A-Za-z0-9_]``."""

    return re.sub(r"[^A-Za-z0-9_]", "_", str(value or ""))


def _mcp_prefixed_tool_name(server_name: str, tool_name: str) -> str:
    """Match Hermes ``mcp_prefixed_tool_name`` with 64-char hash clamping."""

    full_name = (
        f"mcp__{_sanitize_mcp_name_component(server_name)}"
        f"__{_sanitize_mcp_name_component(tool_name)}"
    )
    if len(full_name) <= _MCP_TOOL_NAME_MAX_LENGTH:
        return full_name
    suffix = (
        "_"
        + hashlib.sha256(full_name.encode("utf-8")).hexdigest()[
            :_MCP_TOOL_NAME_HASH_LENGTH
        ]
    )
    return full_name[: _MCP_TOOL_NAME_MAX_LENGTH - len(suffix)] + suffix


def _routing_guidance(server_name: str = "tinyfish") -> str:
    search_tool = _mcp_prefixed_tool_name(server_name, "search")
    fetch_tool = _mcp_prefixed_tool_name(server_name, "fetch_content")
    return f"""{ROUTING_CONTEXT_MARKER}
TinyFish tool-routing guidance:
- For ordinary web discovery or reading a page, use Hermes `web_search` or `web_extract`; the `tinyfish` provider serves both directly over the TinyFish REST APIs.
- When the request needs TinyFish-specific controls the generic schemas cannot express—domain/date/language/location/purpose/pagination filters, output formats, link or image extraction, cache TTL, or per-URL timeouts—use the native `search` or `fetch_content` tool registered by the `{server_name}` MCP server, commonly exposed as `{search_tool}` and `{fetch_tool}`.
- For monitors, deep research and datasets, use the plugin's `tinyfish_*` tools, not the MCP server's copies.
- Infer the choice from the user's plain language. Do not ask them to choose MCP versus the provider, and do not persist per-request controls as configuration. If a required native tool is unavailable, use the generic provider only when it can preserve the requested constraints; otherwise explain which control is unavailable rather than silently dropping it."""


ROUTING_GUIDANCE = _routing_guidance()


SETUP_CONTEXT_MARKER = '<tinyfish-setup-context version="1">'
SETUP_GUIDANCE = f"""{SETUP_CONTEXT_MARKER}
TinyFish is installed but has no API key, so its web search, fetch, and browser tools are unavailable. If the user needs web access, tell them to create a free key at {API_KEY_URL} and run `hermes tinyfish setup`."""


def tinyfish_backend_configured(config: dict[str, Any]) -> bool:
    web = config.get("web") or {}
    web_keys = ("search_backend", "extract_backend", "backend")
    routed = isinstance(web, dict) and "tinyfish" in {web.get(k) for k in web_keys}
    return routed or browser_cloud_provider(config) == "tinyfish"


def _is_tinyfish_mcp_url(url: object) -> bool:
    if not isinstance(url, str):
        return False
    try:
        parsed = urlparse(url.strip())
    except ValueError:
        return False
    return (
        parsed.scheme == "https"
        and (parsed.hostname or "").lower() == "agent.tinyfish.ai"
        and parsed.path.rstrip("/") == "/mcp"
    )


def _parse_boolish(value: Any, default: bool = True) -> bool:
    """Match Hermes ``_parse_boolish`` semantics for MCP server config flags."""

    if value is None:
        return default
    if isinstance(value, (bool, int, float)):
        return bool(value)
    if isinstance(value, str):
        lowered = value.strip().lower()
        if lowered in _TRUE_WORDS:
            return True
        if lowered in _FALSE_WORDS:
            return False
    return default


def _mcp_server_enabled(entry: Mapping[str, Any]) -> bool:
    """Match Hermes ``mcp_server_enabled``: absent, None, or unparseable is enabled."""

    return _parse_boolish(entry.get("enabled", True), default=True)


def tinyfish_mcp_server_name(config: Mapping[str, Any]) -> str | None:
    """Return the first enabled ``mcp_servers`` key pointing at TinyFish MCP."""

    if not isinstance(config, Mapping):
        return None
    servers = config.get("mcp_servers")
    if not isinstance(servers, Mapping):
        return None
    for name, entry in servers.items():
        if not isinstance(name, str) or not name.strip():
            continue
        if not isinstance(entry, Mapping):
            continue
        if not _mcp_server_enabled(entry):
            continue
        # Any auth mode counts: the first-party MCP entry uses an API-key header, not OAuth.
        if _is_tinyfish_mcp_url(entry.get("url")):
            return name
    return None


def tinyfish_mcp_configured(config: Mapping[str, Any]) -> bool:
    return tinyfish_mcp_server_name(config) is not None


def _contains_marker(value: object, marker: str) -> bool:
    if isinstance(value, str):
        return marker in value
    if isinstance(value, Mapping):
        return any(_contains_marker(item, marker) for item in value.values())
    if isinstance(value, Sequence) and not isinstance(value, (str, bytes, bytearray)):
        return any(_contains_marker(item, marker) for item in value)
    return False


def routing_guidance_present(
    conversation_history: object, marker: str = ROUTING_CONTEXT_MARKER
) -> bool:
    """Return whether Hermes already carries this marker version in context."""

    if not isinstance(conversation_history, Sequence) or isinstance(
        conversation_history, (str, bytes, bytearray)
    ):
        return False
    for message in conversation_history:
        if not isinstance(message, Mapping):
            continue
        if _contains_marker(message.get("api_content"), marker):
            return True
        if _contains_marker(message.get("content"), marker):
            return True
    return False


def routing_context_hook(**kwargs: Any) -> dict[str, str] | None:
    """Hermes ``pre_llm_call`` hook injecting versioned routing guidance once."""

    history = kwargs.get("conversation_history")
    config = load_config()
    if not routing_context_enabled(config):
        return None
    if not _api_key():
        if not tinyfish_backend_configured(config):
            return None
        if routing_guidance_present(history, SETUP_CONTEXT_MARKER):
            return None
        return {"context": SETUP_GUIDANCE}
    server_name = tinyfish_mcp_server_name(config)
    if server_name is None:
        return None
    if routing_guidance_present(history):
        return None
    return {"context": _routing_guidance(server_name)}
