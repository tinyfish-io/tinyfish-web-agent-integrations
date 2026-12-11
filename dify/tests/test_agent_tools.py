"""The 0.0.x web agent tools must keep working after the 0.1.0 update."""

from typing import Any

import httpx
from dify_plugin.entities.tool import ToolInvokeMessage

from tools import base as base_module
from tools.get_run import GetRunTool
from tools.run_async import RunAsyncTool
from tools.run_sync import RunSyncTool

API_KEY = "tf_test_key"


def _fake_request(calls: list[dict[str, Any]], body: dict[str, Any]):
    def fake(method: str, url: str, **kwargs: Any) -> httpx.Response:
        calls.append({"method": method, "url": url, **kwargs})
        return httpx.Response(200, json=body, request=httpx.Request(method, url))

    return fake


def _texts_and_json(messages) -> tuple[list[str], list[dict]]:
    texts, jsons = [], []
    for message in messages:
        if message.type == ToolInvokeMessage.MessageType.TEXT:
            texts.append(message.message.text)
        elif message.type == ToolInvokeMessage.MessageType.JSON:
            jsons.append(message.message.json_object)
    return texts, jsons


def test_run_sync_unchanged(monkeypatch) -> None:
    calls: list[dict[str, Any]] = []
    body = {
        "status": "COMPLETED",
        "run_id": "r1",
        "num_of_steps": 3,
        "result": {"title": "x"},
    }
    monkeypatch.setattr(base_module.httpx, "request", _fake_request(calls, body))

    texts, jsons = _texts_and_json(
        RunSyncTool.from_credentials({"api_key": API_KEY}).invoke(
            {
                "url": "https://example.com",
                "goal": "get the title",
                "browser_profile": "lite",
            }
        )
    )
    assert calls[0]["method"] == "POST"
    assert calls[0]["url"] == "https://agent.tinyfish.ai/v1/automation/run"
    assert calls[0]["json"] == {
        "url": "https://example.com",
        "goal": "get the title",
        "browser_profile": "lite",
        "api_integration": "dify",
    }
    assert calls[0]["headers"]["X-API-Key"] == API_KEY
    assert "Automation completed successfully!" in texts
    assert jsons == [{"title": "x"}]


def test_run_async_and_get_run_unchanged(monkeypatch) -> None:
    calls: list[dict[str, Any]] = []
    monkeypatch.setattr(
        base_module.httpx, "request", _fake_request(calls, {"run_id": "r2"})
    )
    texts, jsons = _texts_and_json(
        RunAsyncTool.from_credentials({"api_key": API_KEY}).invoke(
            {
                "url": "https://example.com",
                "goal": "g",
                "proxy_enabled": True,
                "proxy_country_code": "US",
            }
        )
    )
    assert calls[0]["url"] == "https://agent.tinyfish.ai/v1/automation/run-async"
    assert calls[0]["json"]["proxy_config"] == {"enabled": True, "country_code": "US"}
    assert jsons == [{"run_id": "r2"}]

    monkeypatch.setattr(
        base_module.httpx,
        "request",
        _fake_request(calls, {"run_id": "r2", "status": "RUNNING", "goal": "g"}),
    )
    texts, jsons = _texts_and_json(
        GetRunTool.from_credentials({"api_key": API_KEY}).invoke({"run_id": "r2"})
    )
    assert calls[-1]["url"] == "https://agent.tinyfish.ai/v1/runs/r2"
    assert "Run Status: RUNNING" in texts
