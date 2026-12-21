from __future__ import annotations

import logging
import types
from collections.abc import Iterator
from typing import Any

import pytest

from tinyfish_hermes import rest_client
from tinyfish_hermes.browser_provider import TinyFishBrowserProvider


@pytest.fixture(autouse=True)
def clean_env(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    monkeypatch.delenv("TINYFISH_API_KEY", raising=False)
    monkeypatch.delenv("MCP_TINYFISH_API_KEY", raising=False)
    yield


def test_browser_provider_unavailable_without_api_key() -> None:
    assert TinyFishBrowserProvider().is_available() is False


def test_browser_provider_available_by_default_with_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # First-party default policy is 'request', so a key alone enables the provider.
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")

    assert TinyFishBrowserProvider().is_available() is True


def test_browser_provider_accepts_cli_seeded_key(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("MCP_TINYFISH_API_KEY", "tf_cli")

    assert TinyFishBrowserProvider().is_available() is True


def test_browser_provider_unavailable_when_policy_denied(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(
        "tinyfish_hermes.browser_provider.credit_policy", lambda feature: "deny"
    )

    assert TinyFishBrowserProvider().is_available() is False


def test_browser_provider_create_session_shape(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(
        "tinyfish_hermes.browser_provider.credit_policy", lambda feature: "allow"
    )
    monkeypatch.setattr(
        rest_client,
        "create_browser_session",
        lambda **kwargs: {
            "session_id": "sess_123",
            "cdp_url": "wss://example.com/devtools",
            "base_url": "https://example.com",
        },
    )

    # Hermes CLI task ids are 22 chars, e.g. 20261007_095153_aefb0c.
    result = TinyFishBrowserProvider().create_session("20261007_095153_aefb0c")

    assert result["bb_session_id"] == "sess_123"
    assert result["cdp_url"] == "wss://example.com/devtools"
    features: Any = result["features"]
    assert features["tinyfish"] is True
    assert features["credit_policy"] == "allow"
    name = str(result["session_name"])
    assert name.startswith("hermes_tf_")
    # agent-browser caps the darwin socket path at 103 bytes.
    assert len(f"/tmp/agent-browser-{name}/{name}.sock") <= 103


def test_browser_provider_create_session_requires_key() -> None:
    with pytest.raises(ValueError, match="TINYFISH_API_KEY"):
        TinyFishBrowserProvider().create_session("task")


def test_browser_provider_create_session_blocked_when_denied(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(
        "tinyfish_hermes.browser_provider.credit_policy", lambda feature: "deny"
    )

    with pytest.raises(ValueError, match="tinyfish.credit_policy.browser"):
        TinyFishBrowserProvider().create_session("task")


def test_browser_provider_closes_half_created_session_before_raising(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(
        rest_client,
        "create_browser_session",
        lambda **kwargs: {"session_id": "sess_123"},
    )
    closed: list[str] = []
    monkeypatch.setattr(
        rest_client,
        "close_browser_session",
        lambda session_id, *, api_key: closed.append(session_id) or True,
    )

    with pytest.raises(RuntimeError, match="session_id and cdp_url"):
        TinyFishBrowserProvider().create_session("task")

    assert closed == ["sess_123"]


def test_browser_provider_incomplete_response_raise_survives_close_failure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(
        rest_client,
        "create_browser_session",
        lambda **kwargs: {"session_id": "sess_123"},
    )

    def raise_close(session_id: str, *, api_key: str) -> bool:
        raise RuntimeError("close exploded")

    monkeypatch.setattr(rest_client, "close_browser_session", raise_close)

    with pytest.raises(RuntimeError, match="session_id and cdp_url"):
        TinyFishBrowserProvider().create_session("task")


def test_browser_provider_create_session_rejects_response_without_ids(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(rest_client, "create_browser_session", lambda **kwargs: {})
    monkeypatch.setattr(
        rest_client,
        "close_browser_session",
        lambda session_id, *, api_key: pytest.fail("nothing to close"),
    )

    with pytest.raises(RuntimeError, match="session_id and cdp_url"):
        TinyFishBrowserProvider().create_session("task")


def test_browser_provider_warns_on_malformed_session_timeout(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(
        "tinyfish_hermes.browser_provider.tinyfish_config",
        lambda: {"browser": {"timeout_seconds": "soon"}},
    )
    seen: dict[str, Any] = {}

    def fake_create(**kwargs: Any) -> dict[str, Any]:
        seen.update(kwargs)
        return {"session_id": "sess_123", "cdp_url": "wss://example.com/devtools"}

    monkeypatch.setattr(rest_client, "create_browser_session", fake_create)

    with caplog.at_level(logging.WARNING):
        TinyFishBrowserProvider().create_session("task")

    assert seen == {"api_key": "tf_test", "timeout_seconds": None}
    assert "tinyfish.browser.timeout_seconds" in caplog.text
    assert "'soon'" in caplog.text


def test_browser_provider_passes_configured_session_timeout(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    monkeypatch.setattr(
        "tinyfish_hermes.browser_provider.tinyfish_config",
        lambda: {"browser": {"timeout_seconds": "120"}},
    )
    seen: dict[str, Any] = {}

    def fake_create(**kwargs: Any) -> dict[str, Any]:
        seen.update(kwargs)
        return {"session_id": "sess_123", "cdp_url": "wss://example.com/devtools"}

    monkeypatch.setattr(rest_client, "create_browser_session", fake_create)

    TinyFishBrowserProvider().create_session("task")

    assert seen == {"api_key": "tf_test", "timeout_seconds": 120}


def test_browser_provider_close_session(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")
    seen: dict[str, Any] = {}

    def fake_close(session_id: str, *, api_key: str) -> bool:
        seen["session_id"] = session_id
        seen["api_key"] = api_key
        return True

    monkeypatch.setattr(rest_client, "close_browser_session", fake_close)

    assert TinyFishBrowserProvider().close_session("sess_123") is True
    assert seen == {"session_id": "sess_123", "api_key": "tf_test"}


def test_browser_provider_close_session_never_raises(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    monkeypatch.setenv("TINYFISH_API_KEY", "tf_test")

    def raise_unexpected(session_id: str, *, api_key: str) -> bool:
        raise RuntimeError(f"unexpected close failure for {session_id}")

    monkeypatch.setattr(rest_client, "close_browser_session", raise_unexpected)

    with caplog.at_level(logging.DEBUG):
        assert TinyFishBrowserProvider().close_session("sess_secret") is False

    assert "sess_secret" not in caplog.text


def test_browser_provider_cleanup_logs_do_not_expose_session_id(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    provider = TinyFishBrowserProvider()

    with caplog.at_level(logging.DEBUG):
        assert provider.close_session("sess_secret") is False

        def fail_close(session_id: str) -> bool:
            raise RuntimeError(f"failed to close {session_id}")

        monkeypatch.setattr(provider, "close_session", fail_close)
        provider.emergency_cleanup("sess_secret")

    assert "sess_secret" not in caplog.text
    assert "failed to close" not in caplog.text


def test_browser_setup_schema_mentions_credits_without_disclaimers() -> None:
    schema = TinyFishBrowserProvider().get_setup_schema()

    assert "consumes TinyFish credits" in schema["tag"]
    assert "independent" not in schema["tag"].lower()
    assert schema["env_vars"][0]["key"] == "TINYFISH_API_KEY"


def _fake_module(monkeypatch: pytest.MonkeyPatch, name: str, **attrs: Any) -> None:
    import sys
    import types

    parts = name.split(".")
    for i in range(1, len(parts) + 1):
        mod_name = ".".join(parts[:i])
        if mod_name not in sys.modules:
            module = types.ModuleType(mod_name)
            module.__path__ = []  # type: ignore[attr-defined]
            monkeypatch.setitem(sys.modules, mod_name, module)
    for key, value in attrs.items():
        setattr(sys.modules[name], key, value)


_CLEANUP_MODULES = (
    "browser.session_lifecycle",
    "tools.browser_session_lifecycle",
    "tools.browser_tool_lifecycle",
    "tools.browser_tool",
)


def _fake_find_spec(present: set[str]) -> Any:
    def find_spec(name: str) -> object | None:
        return object() if name in present else None

    return find_spec


@pytest.mark.parametrize(
    "marker", ["browser.session_lifecycle", "tools.browser_session_lifecycle"]
)
def test_setup_schema_uses_browser_harness_key_on_current_hermes(
    monkeypatch: pytest.MonkeyPatch, marker: str
) -> None:
    import importlib.util

    # v0.23.6+ and v0.22.6 to v0.23.5 respectively; both also ship the
    # older tools.browser_use_cli and tools.browser_harness_dirs.
    present = {marker, "tools.browser_use_cli", "tools.browser_harness_dirs"}
    monkeypatch.setattr(importlib.util, "find_spec", _fake_find_spec(present))

    assert TinyFishBrowserProvider().get_setup_schema()["post_setup"] == "browserbase"


@pytest.mark.parametrize(
    "present",
    [
        set(),
        # v0.21 to v0.22.5 still use agent-browser but already ship these.
        {"tools.browser_use_cli", "tools.browser_tool_lifecycle"},
        {
            "tools.browser_use_cli",
            "tools.browser_harness_dirs",
            "tools.browser_tool_lifecycle",
        },
    ],
)
def test_setup_schema_keeps_agent_browser_key_on_older_hermes(
    monkeypatch: pytest.MonkeyPatch, present: set[str]
) -> None:
    import importlib.util

    monkeypatch.setattr(importlib.util, "find_spec", _fake_find_spec(present))

    assert TinyFishBrowserProvider().get_setup_schema()["post_setup"] == "agent_browser"


def test_browser_harness_probe_survives_missing_parent_package(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import importlib.util

    def find_spec(name: str) -> object:
        raise ModuleNotFoundError(name)

    monkeypatch.setattr(importlib.util, "find_spec", find_spec)

    from tinyfish_hermes.browser_provider import hermes_bundles_browser_harness

    assert hermes_bundles_browser_harness() is False


def _clear_cleanup_modules(monkeypatch: pytest.MonkeyPatch) -> None:
    import sys

    for name in _CLEANUP_MODULES:
        # None in sys.modules makes import_module raise ImportError.
        monkeypatch.setitem(sys.modules, name, None)


@pytest.mark.parametrize("module_name", _CLEANUP_MODULES)
def test_shutdown_cleanup_closes_browsers_on_every_hermes_layout(
    monkeypatch: pytest.MonkeyPatch, module_name: str
) -> None:
    import sys

    from tinyfish_hermes import browser_provider

    calls: list[str] = []
    _clear_cleanup_modules(monkeypatch)
    monkeypatch.delitem(sys.modules, module_name)
    _fake_module(
        monkeypatch, module_name, cleanup_all_browsers=lambda: calls.append(module_name)
    )
    monkeypatch.setattr(browser_provider, "browser_cloud_provider", lambda: "tinyfish")

    browser_provider.shutdown_cleanup(reason="shutdown")

    assert calls == [module_name]


def test_shutdown_cleanup_skips_module_without_cleanup_function(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    import sys

    from tinyfish_hermes import browser_provider

    calls: list[str] = []
    _clear_cleanup_modules(monkeypatch)
    # Newer Hermes still has tools.browser_tool, without cleanup_all_browsers.
    for name in ("tools.browser_tool_lifecycle", "tools.browser_tool"):
        monkeypatch.delitem(sys.modules, name)
    _fake_module(monkeypatch, "tools.browser_tool")
    _fake_module(
        monkeypatch,
        "tools.browser_tool_lifecycle",
        cleanup_all_browsers=lambda: calls.append("lifecycle"),
    )
    monkeypatch.setattr(browser_provider, "browser_cloud_provider", lambda: "tinyfish")

    browser_provider.shutdown_cleanup(reason="shutdown")

    assert calls == ["lifecycle"]


def test_shutdown_cleanup_warns_when_no_layout_matches(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    from tinyfish_hermes import browser_provider

    _clear_cleanup_modules(monkeypatch)
    monkeypatch.setattr(browser_provider, "browser_cloud_provider", lambda: "tinyfish")

    with caplog.at_level(logging.WARNING, logger="tinyfish_hermes.browser_provider"):
        browser_provider.shutdown_cleanup(reason="shutdown")

    assert any(
        r.levelno == logging.WARNING and "cleanup skipped" in r.getMessage()
        for r in caplog.records
    )


def test_shutdown_cleanup_continues_past_a_module_that_fails_to_import(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    import importlib

    from tinyfish_hermes import browser_provider

    calls: list[str] = []
    first, *rest = _CLEANUP_MODULES
    real_import = importlib.import_module

    def import_module(name: str, *args: Any, **kwargs: Any) -> Any:
        if name == first:
            raise RuntimeError("broken at import")
        if name == rest[0]:
            return types.SimpleNamespace(
                cleanup_all_browsers=lambda: calls.append(name)
            )
        return real_import(name, *args, **kwargs)

    _clear_cleanup_modules(monkeypatch)
    monkeypatch.setattr(importlib, "import_module", import_module)
    monkeypatch.setattr(browser_provider, "browser_cloud_provider", lambda: "tinyfish")

    with caplog.at_level(logging.WARNING, logger="tinyfish_hermes.browser_provider"):
        browser_provider.shutdown_cleanup(reason="shutdown")

    assert calls == [rest[0]]
    assert any("RuntimeError" in r.getMessage() for r in caplog.records)
