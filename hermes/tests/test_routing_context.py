from __future__ import annotations

import hashlib
from types import MappingProxyType
from typing import Any

import pytest

from tinyfish_hermes import routing_context as routing
from tinyfish_hermes.config import routing_context_enabled


@pytest.fixture(autouse=True)
def _api_key(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(routing, "_api_key", lambda: "tf_test")


def _mcp_config(server_name: str = "tinyfish", **tinyfish: Any) -> dict[str, Any]:
    section = {"url": "https://agent.tinyfish.ai/mcp", **tinyfish}
    return {"mcp_servers": {server_name: section}}


def test_routing_context_injected_when_tinyfish_mcp_configured(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(routing, "load_config", _mcp_config)

    result = routing.routing_context_hook(
        user_message="ordinary search", conversation_history=[]
    )

    assert result is not None
    assert routing.ROUTING_CONTEXT_MARKER in result["context"]
    assert "`web_search` or `web_extract`" in result["context"]
    assert "`search` or `fetch_content`" in result["context"]
    assert "`mcp__tinyfish__search`" in result["context"]
    assert "`mcp__tinyfish__fetch_content`" in result["context"]
    assert "plain language" in result["context"]
    assert "silently dropping" in result["context"]
    assert 'version="2"' in result["context"]
    assert "use the plugin's `tinyfish_*` tools" in result["context"]


def test_routing_context_uses_custom_mcp_server_name(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(
        routing,
        "load_config",
        lambda: {
            "mcp_servers": {
                "other": {"url": "https://example.com/mcp"},
                "tinyfish_mcp": {"url": "https://agent.tinyfish.ai/mcp"},
            }
        },
    )

    result = routing.routing_context_hook(
        user_message="ordinary search", conversation_history=[]
    )

    assert result is not None
    assert routing.ROUTING_CONTEXT_MARKER in result["context"]
    assert "`tinyfish_mcp` MCP server" in result["context"]
    assert "`mcp__tinyfish_mcp__search`" in result["context"]
    assert "`mcp__tinyfish_mcp__fetch_content`" in result["context"]
    assert "mcp__tinyfish__" not in result["context"]

    # Duplicate suppression must still apply to dynamically generated guidance.
    assert (
        routing.routing_context_hook(
            conversation_history=[{"role": "user", "content": result["context"]}]
        )
        is None
    )


@pytest.mark.parametrize(
    "alias",
    ["tinyfish-mcp", "tinyfish.mcp", "tinyfish mcp", "tinyfish_mcp"],
    ids=["hyphens", "dots", "spaces", "underscores"],
)
def test_routing_context_sanitizes_mcp_server_name_for_tool_names(
    monkeypatch: pytest.MonkeyPatch,
    alias: str,
) -> None:
    monkeypatch.setattr(routing, "load_config", lambda: _mcp_config(alias))

    result = routing.routing_context_hook(conversation_history=[])

    assert result is not None
    context = result["context"]
    assert f"`{alias}` MCP server" in context
    assert "`mcp__tinyfish_mcp__search`" in context
    assert "`mcp__tinyfish_mcp__fetch_content`" in context
    if alias != "tinyfish_mcp":
        assert f"`mcp__{alias}__search`" not in context
        assert f"`mcp__{alias}__fetch_content`" not in context


def test_routing_context_clamps_long_mcp_tool_names_like_hermes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    alias = "tinyfish-" + ("a" * 50)
    monkeypatch.setattr(routing, "load_config", lambda: _mcp_config(alias))

    result = routing.routing_context_hook(conversation_history=[])

    assert result is not None
    context = result["context"]
    sanitized_alias = "tinyfish_" + ("a" * 50)
    unclamped_search = f"mcp__{sanitized_alias}__search"
    unclamped_fetch = f"mcp__{sanitized_alias}__fetch_content"
    expected_search = (
        unclamped_search[:55]
        + "_"
        + hashlib.sha256(unclamped_search.encode("utf-8")).hexdigest()[:8]
    )
    expected_fetch = (
        unclamped_fetch[:55]
        + "_"
        + hashlib.sha256(unclamped_fetch.encode("utf-8")).hexdigest()[:8]
    )
    assert len(expected_search) == 64
    assert len(expected_fetch) == 64
    assert f"`{alias}` MCP server" in context
    assert f"`{expected_search}`" in context
    assert f"`{expected_fetch}`" in context
    assert unclamped_search not in context
    assert unclamped_fetch not in context


def test_tinyfish_mcp_server_name_skips_disabled_and_selects_enabled() -> None:
    config = {
        "mcp_servers": {
            "other": {"url": "https://example.com/mcp"},
            "legacy_alias": {"url": "https://agent.tinyfish.ai/mcp", "enabled": False},
            "tinyfish_mcp": {"url": "https://agent.tinyfish.ai/mcp", "enabled": True},
        }
    }

    assert routing.tinyfish_mcp_server_name(config) == "tinyfish_mcp"
    assert routing.tinyfish_mcp_configured(config) is True


@pytest.mark.parametrize(
    "enabled",
    [None, True, 1, "true", "YES", "on", "unparseable"],
    ids=[
        "none",
        "bool-true",
        "int-one",
        "str-true",
        "str-yes",
        "str-on",
        "unparseable",
    ],
)
def test_tinyfish_mcp_server_name_accepts_hermes_enabled_values(
    enabled: Any,
) -> None:
    config = _mcp_config("tinyfish_mcp", enabled=enabled)

    assert routing.tinyfish_mcp_server_name(config) == "tinyfish_mcp"
    assert routing.tinyfish_mcp_configured(config) is True


@pytest.mark.parametrize(
    "enabled",
    [False, 0, "false", "FALSE", "0", "no", "off"],
    ids=[
        "bool-false",
        "int-zero",
        "str-false",
        "str-FALSE",
        "str-zero",
        "str-no",
        "str-off",
    ],
)
def test_tinyfish_mcp_server_name_skips_hermes_disabled_values(
    monkeypatch: pytest.MonkeyPatch,
    enabled: Any,
) -> None:
    config = _mcp_config("tinyfish_mcp", enabled=enabled)
    monkeypatch.setattr(routing, "load_config", lambda: config)

    assert routing.tinyfish_mcp_server_name(config) is None
    assert routing.tinyfish_mcp_configured(config) is False
    assert routing.routing_context_hook(conversation_history=[]) is None


@pytest.mark.parametrize(
    ("config", "expected"),
    [
        (_mcp_config(), "tinyfish"),
        (_mcp_config("tinyfish_mcp"), "tinyfish_mcp"),
        (
            {
                "mcp_servers": {
                    "broken": "not-a-mapping",
                    "bad_url": {"url": "https://[::1"},
                    "tinyfish_mcp": {"url": "https://agent.tinyfish.ai/mcp"},
                }
            },
            "tinyfish_mcp",
        ),
        (
            MappingProxyType(
                {
                    "mcp_servers": MappingProxyType(
                        {
                            "unrelated": MappingProxyType(
                                {"url": "https://mcp.example.com/mcp"}
                            ),
                            "tinyfish_mcp": MappingProxyType(
                                {"url": "https://AGENT.TINYFISH.AI/mcp/"}
                            ),
                        }
                    )
                }
            ),
            "tinyfish_mcp",
        ),
    ],
    ids=[
        "default-name",
        "custom-alias",
        "skips-malformed-preceding-entries",
        "mapping-with-unrelated-entry",
    ],
)
def test_tinyfish_mcp_server_name_detects_configured_key(
    config: Any, expected: str
) -> None:
    assert routing.tinyfish_mcp_server_name(config) == expected
    assert routing.tinyfish_mcp_configured(config) is True


@pytest.mark.parametrize(
    "config",
    [
        None,
        {},
        {"mcp_servers": None},
        {"mcp_servers": ["tinyfish"]},
        {"mcp_servers": {"tinyfish_mcp": None}},
        {"mcp_servers": {"tinyfish_mcp": "https://agent.tinyfish.ai/mcp"}},
        {"mcp_servers": {"tinyfish_mcp": {"url": 123}}},
        {"mcp_servers": {"tinyfish_mcp": {"url": "https://[::1"}}},
        {"mcp_servers": {"": {"url": "https://agent.tinyfish.ai/mcp"}}},
        {"mcp_servers": {"other": {"url": "https://mcp.example.com/mcp"}}},
        {"mcp_servers": {"tinyfish_mcp": {"url": "http://agent.tinyfish.ai/mcp"}}},
        {"mcp_servers": {"local": {"command": "npx", "args": ["-y", "server"]}}},
    ],
    ids=[
        "none-config",
        "empty-config",
        "none-servers",
        "list-servers",
        "none-entry",
        "string-entry",
        "non-string-url",
        "malformed-ipv6-url",
        "empty-server-name",
        "unrelated-url",
        "custom-alias-http-rejected",
        "stdio-server",
    ],
)
def test_tinyfish_mcp_server_name_handles_unconfigured_and_malformed_configs(
    config: Any,
) -> None:
    assert routing.tinyfish_mcp_server_name(config) is None
    assert routing.tinyfish_mcp_configured(config) is False


@pytest.mark.parametrize(
    "auth",
    [None, "oauth", "bearer", "header"],
    ids=["absent", "oauth", "bearer", "header"],
)
def test_routing_context_gates_on_url_not_auth_mode(
    monkeypatch: pytest.MonkeyPatch, auth: str | None
) -> None:
    # The first-party MCP entry authenticates with an API-key header, not OAuth.
    config = _mcp_config() if auth is None else _mcp_config(auth=auth)
    monkeypatch.setattr(routing, "load_config", lambda: config)

    assert routing.routing_context_hook(conversation_history=[]) is not None


@pytest.mark.parametrize(
    "url",
    [
        "https://agent.tinyfish.ai/mcp",
        "https://agent.tinyfish.ai/mcp/",
        "https://AGENT.TINYFISH.AI/mcp",
    ],
    ids=["exact", "trailing-slash", "uppercase-host"],
)
def test_tinyfish_mcp_configured_normalizes_url_variants(url: str) -> None:
    assert routing.tinyfish_mcp_configured({"mcp_servers": {"tinyfish": {"url": url}}})


@pytest.mark.parametrize(
    "url",
    [
        "http://agent.tinyfish.ai/mcp",
        "https://agent.tinyfish.ai/mcp/extra",
        "https://agent.tinyfish.ai.evil.example/mcp",
        "",
    ],
    ids=["http-scheme", "wrong-path", "lookalike-host", "empty"],
)
def test_tinyfish_mcp_configured_rejects_non_matching_urls(url: str) -> None:
    assert not routing.tinyfish_mcp_configured(
        {"mcp_servers": {"tinyfish": {"url": url}}}
    )


@pytest.mark.parametrize(
    "message",
    [
        {"role": "user", "content": "search", "api_content": routing.ROUTING_GUIDANCE},
        {"role": "user", "content": routing.ROUTING_GUIDANCE},
        {
            "role": "user",
            "content": [{"type": "text", "text": routing.ROUTING_GUIDANCE}],
        },
    ],
)
def test_existing_marker_suppresses_duplicate_routing_guidance(
    monkeypatch: pytest.MonkeyPatch,
    message: dict[str, Any],
) -> None:
    monkeypatch.setattr(routing, "load_config", _mcp_config)

    assert routing.routing_context_hook(conversation_history=[message]) is None


def test_routing_guidance_returns_after_compression_removes_marker(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(routing, "load_config", _mcp_config)

    result = routing.routing_context_hook(
        conversation_history=[
            {"role": "user", "content": "compacted user turn"},
            {"role": "assistant", "content": "compacted answer"},
        ]
    )

    assert result is not None
    assert result["context"].count(routing.ROUTING_CONTEXT_MARKER) == 1


def test_other_marker_versions_do_not_suppress_current_guidance(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(routing, "load_config", _mcp_config)

    result = routing.routing_context_hook(
        conversation_history=[
            {
                "role": "user",
                "content": "search",
                "api_content": '<tinyfish-routing-context version="0">old guidance',
            }
        ]
    )

    assert result is not None
    assert routing.ROUTING_CONTEXT_MARKER in result["context"]


@pytest.mark.parametrize(
    "config",
    [
        {},
        {"tinyfish": {"routing_context": False}, **_mcp_config()},
        {"mcp_servers": {"tinyfish": {"url": "https://example.com"}}},
        {"mcp_servers": {"tinyfish": {}}},
        {"mcp_servers": "tinyfish"},
    ],
)
def test_routing_context_absent_when_disabled_or_mcp_not_configured(
    monkeypatch: pytest.MonkeyPatch,
    config: dict[str, Any],
) -> None:
    monkeypatch.setattr(routing, "load_config", lambda: config)

    assert routing.routing_context_hook() is None


def test_routing_context_config_switch_defaults_true() -> None:
    assert routing_context_enabled({}) is True
    assert routing_context_enabled({"tinyfish": {"routing_context": False}}) is False
    assert routing_context_enabled({"tinyfish": {"routing_context": "off"}}) is False


def test_setup_note_injected_once_without_api_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(routing, "_api_key", lambda: "")
    monkeypatch.setattr(
        routing, "load_config", lambda: {"web": {"search_backend": "tinyfish"}}
    )

    first = routing.routing_context_hook(conversation_history=[])
    assert first is not None
    assert routing.SETUP_CONTEXT_MARKER in first["context"]
    assert "hermes tinyfish setup" in first["context"]

    history = [{"role": "user", "content": first["context"]}]
    assert routing.routing_context_hook(conversation_history=history) is None


@pytest.mark.parametrize(
    "config",
    [
        {"web": {"search_backend": "exa"}},
        {"web": {"search_backend": "tinyfish"}, "tinyfish": {"routing_context": False}},
    ],
)
def test_setup_note_skipped_when_tinyfish_not_routed_or_disabled(
    monkeypatch: pytest.MonkeyPatch, config: dict[str, Any]
) -> None:
    monkeypatch.setattr(routing, "_api_key", lambda: "")
    monkeypatch.setattr(routing, "load_config", lambda: config)

    assert routing.routing_context_hook(conversation_history=[]) is None


def test_setup_note_covers_browser_only_routing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(routing, "_api_key", lambda: "")
    monkeypatch.setattr(
        routing, "load_config", lambda: {"browser": {"cloud_provider": "tinyfish"}}
    )

    assert routing.routing_context_hook(conversation_history=[]) is not None
