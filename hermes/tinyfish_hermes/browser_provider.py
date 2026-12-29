"""Hermes BrowserProvider implementation for TinyFish Browser sessions."""

from __future__ import annotations

import logging
import uuid
from typing import Any

try:
    from agent.browser_provider import BrowserProvider as _HermesBrowserProvider
except Exception:  # pragma: no cover - lets the package import outside Hermes

    class _HermesBrowserProvider:  # type: ignore[no-redef]
        pass


from . import rest_client
from .config import browser_cloud_provider, credit_policy, tinyfish_config
from .credit_policy import block_message
from .provider import API_KEY_URL, MISSING_KEY_ERROR, _api_key

logger = logging.getLogger(__name__)


# Where Hermes keeps cleanup_all_browsers, newest layout first:
# browser.session_lifecycle (v0.23.6+), tools.browser_session_lifecycle
# (v0.22.6 to v0.23.5), tools.browser_tool_lifecycle (v0.21 to v0.22.5),
# tools.browser_tool (v0.19 to v0.20).
_CLEANUP_MODULES = (
    "browser.session_lifecycle",
    "tools.browser_session_lifecycle",
    "tools.browser_tool_lifecycle",
    "tools.browser_tool",
)

# Modules that only exist in Hermes v0.22.6 and later, the release that
# dropped agent-browser for its bundled browser-harness. tools.browser_use_cli
# and tools.browser_harness_dirs are older than that, so they can't tell the
# layouts apart.
_BROWSER_HARNESS_MARKERS = (
    "browser.session_lifecycle",
    "tools.browser_session_lifecycle",
)


def _module_exists(name: str) -> bool:
    import importlib.util

    try:
        return importlib.util.find_spec(name) is not None
    except Exception:  # a missing parent package raises instead of returning None
        return False


def hermes_bundles_browser_harness() -> bool:
    """True on Hermes v0.22.6+, which drives browser_exec through its bundled
    browser-harness and no longer installs the agent-browser CLI."""
    return any(_module_exists(name) for name in _BROWSER_HARNESS_MARKERS)


def _post_setup_key() -> str:
    # Newer Hermes checks its bundled browser-harness under the "browserbase" key
    # and no longer installs agent-browser, so "agent_browser" is a no-op there.
    return "browserbase" if hermes_bundles_browser_harness() else "agent_browser"


class TinyFishBrowserProvider(_HermesBrowserProvider):  # type: ignore[misc]
    """TinyFish cloud browser backend for Hermes browser tools."""

    @property
    def name(self) -> str:
        return "tinyfish"

    @property
    def display_name(self) -> str:
        return "TinyFish"

    def is_available(self) -> bool:
        return bool(credit_policy("browser") in {"request", "allow"} and _api_key())

    def create_session(self, task_id: str) -> dict[str, object]:
        api_key = _api_key()
        if not api_key:
            # Hermes falls back to a local browser on raise; the hook is the real gate.
            logger.warning(
                "TinyFish Browser create_session refused (missing API key); "
                "Hermes will fall back to a local browser"
            )
            raise ValueError(MISSING_KEY_ERROR)
        if credit_policy("browser") == "deny":
            logger.warning(
                "TinyFish Browser create_session refused (policy deny); "
                "Hermes will fall back to a local browser"
            )
            raise ValueError(block_message("browser"))
        browser_cfg = tinyfish_config().get("browser") or {}
        timeout_seconds = None
        if isinstance(browser_cfg, dict) and browser_cfg.get("timeout_seconds") not in (
            None,
            "",
        ):
            try:
                timeout_seconds = int(browser_cfg["timeout_seconds"])
            except (TypeError, ValueError):
                logger.warning(
                    "Ignoring malformed tinyfish.browser.timeout_seconds %r",
                    browser_cfg["timeout_seconds"],
                )
                timeout_seconds = None

        data = rest_client.create_browser_session(
            api_key=api_key, timeout_seconds=timeout_seconds
        )
        session_id = str(data.get("session_id") or data.get("id") or "")
        cdp_url = str(data.get("cdp_url") or data.get("cdpUrl") or "")
        if not session_id or not cdp_url:
            if session_id:
                # A half-created session bills until the server's inactivity GC.
                try:
                    rest_client.close_browser_session(session_id, api_key=api_key)
                except Exception:
                    pass
            raise RuntimeError(
                "TinyFish Browser did not return session_id and cdp_url."
            )
        # hermes_* lets Hermes' orphan reaper clean up after a crash.
        session_name = f"hermes_tf_{uuid.uuid4().hex[:10]}"
        logger.info("Created TinyFish browser session")
        return {
            "session_name": session_name,
            "bb_session_id": session_id,
            "cdp_url": cdp_url,
            "features": {
                "tinyfish": True,
                "credit_policy": credit_policy("browser"),
                "base_url": str(data.get("base_url") or ""),
            },
        }

    def close_session(self, session_id: str) -> bool:
        # Hermes' BrowserProvider contract: close_session must never raise.
        try:
            api_key = _api_key()
            if not api_key:
                logger.warning("Cannot close TinyFish browser session: missing API key")
                return False
            return rest_client.close_browser_session(session_id, api_key=api_key)
        except Exception as exc:
            logger.debug("TinyFish browser close failed (%s)", type(exc).__name__)
            return False

    def emergency_cleanup(self, session_id: str) -> None:
        try:
            self.close_session(session_id)
        except Exception as exc:
            logger.debug(
                "TinyFish browser emergency cleanup failed (%s)", type(exc).__name__
            )

    def get_setup_schema(self) -> dict[str, Any]:
        return {
            "name": "TinyFish",
            "badge": "credit-gated",
            "tag": (
                "Remote browser sessions; each session consumes TinyFish credits. "
                "Default policy 'request' asks for approval per session."
            ),
            "env_vars": [
                {
                    "key": "TINYFISH_API_KEY",
                    "prompt": "TinyFish API key",
                    "url": API_KEY_URL,
                }
            ],
            "post_setup": _post_setup_key(),
        }


def shutdown_cleanup(**kwargs: Any) -> None:
    """``on_session_finalize`` hook: ``-q`` runs skip Hermes' atexit browser cleanup."""

    # Other reasons (/new, idle) finalize one session while the process keeps others.
    if kwargs.get("reason") != "shutdown" or browser_cloud_provider() != "tinyfish":
        return
    import importlib

    for module_name in _CLEANUP_MODULES:
        try:
            cleanup_all_browsers = importlib.import_module(
                module_name
            ).cleanup_all_browsers
        except (ImportError, AttributeError):
            continue
        except Exception as exc:
            # A broken candidate must not stop discovery of the others.
            logger.warning(
                "TinyFish shutdown cleanup: importing %s failed (%s)",
                module_name,
                type(exc).__name__,
            )
            continue
        try:
            cleanup_all_browsers()
        except Exception as exc:
            logger.warning("TinyFish shutdown cleanup failed (%s)", type(exc).__name__)
        return
    logger.warning(
        "TinyFish shutdown cleanup skipped: cleanup_all_browsers not found in %s; "
        "TinyFish browser sessions stay open until they time out",
        ", ".join(_CLEANUP_MODULES),
    )
