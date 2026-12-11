from typing import Any

import httpx

from tools.constants import API_BASE_URL, PLUGIN_VERSION


def tinyfish_headers(api_key: str) -> dict[str, str]:
    # The client headers let TinyFish telemetry tell the plugin from raw curl.
    return {
        "X-API-Key": api_key.strip(),
        "X-TF-Client-Name": "dify",
        "X-TF-Client-Version": PLUGIN_VERSION,
    }


class TinyfishAPIError(RuntimeError):
    """A failed TinyFish call. The message never contains the API key."""

    def __init__(self, message: str, status_code: int | None = None) -> None:
        super().__init__(message)
        self.status_code = status_code


def describe_http_error(response: httpx.Response) -> str:
    """Turn a TinyFish error response into one readable line.

    TinyFish APIs answer errors as {"error": {"code", "message"}, "request_id"}.
    Only the response body is used, so the API key never appears in the text.
    """
    status = response.status_code
    if status == 401:
        return "Invalid or missing TinyFish API key (HTTP 401)."
    if status == 403:
        return "This TinyFish API key is not allowed to use this API (HTTP 403)."
    if status == 429:
        return "TinyFish rate limit reached (HTTP 429). Wait a moment and retry."

    code = message = request_id = None
    try:
        body = response.json()
    except ValueError:
        body = None
    if isinstance(body, dict):
        error = body.get("error")
        if isinstance(error, dict):
            code = error.get("code")
            message = error.get("message")
        elif isinstance(error, str):
            message = error
        message = message or body.get("message") or body.get("detail")
        request_id = body.get("request_id")
    if not message:
        message = (response.text or "").strip()[:300] or response.reason_phrase

    text = f"TinyFish API error (HTTP {status})"
    if code:
        text += f" {code}"
    text += f": {message}"
    if request_id:
        text += f" (request_id: {request_id})"
    return text


class TinyfishMixin:
    """Mixin for TinyFish tools with shared API request logic."""

    @property
    def _api_headers(self) -> dict[str, str]:
        return tinyfish_headers(self.runtime.credentials["api_key"])

    def _tf_request(
        self,
        method: str,
        path: str,
        *,
        params: dict[str, Any] | None = None,
        json: dict[str, Any] | None = None,
        timeout: float = 30.0,
    ) -> httpx.Response:
        """Make an authenticated request to the TinyFish Web Agent API."""
        response = httpx.request(
            method,
            f"{API_BASE_URL}{path}",
            headers=self._api_headers,
            params=params,
            json=json,
            timeout=timeout,
        )
        response.raise_for_status()
        return response

    def _build_automation_payload(
        self, tool_parameters: dict[str, Any]
    ) -> dict[str, Any]:
        """Build the common payload for automation run endpoints."""
        payload: dict[str, Any] = {
            "url": tool_parameters["url"],
            "goal": tool_parameters["goal"],
            "browser_profile": tool_parameters.get("browser_profile", "lite"),
        }

        if tool_parameters.get("proxy_enabled"):
            proxy_config: dict[str, Any] = {"enabled": True}
            if tool_parameters.get("proxy_country_code"):
                proxy_config["country_code"] = tool_parameters["proxy_country_code"]
            payload["proxy_config"] = proxy_config

        payload["api_integration"] = "dify"

        return payload
