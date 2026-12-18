"""A call that starts a web agent run must send its POST exactly once.

POST /v1/automation/run, run-async and run-sse have no idempotency key, so a
retry starts a second, separate run. These tests use the real SDK client with
a mock transport and count the requests that reach the wire.
"""

from __future__ import annotations

from typing import Any, List

import httpx
import pytest
from pydantic import SecretStr

from langchain_tinyfish._api_wrapper import TinyFishAPIWrapper


class _Wire:
    def __init__(self, status: int) -> None:
        self.status = status
        self.requests: List[httpx.Request] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.requests.append(request)
        return httpx.Response(
            self.status, json={"error": {"code": "INTERNAL_ERROR", "message": "x"}}
        )

    def posts(self, path: str) -> int:
        return sum(
            1 for r in self.requests if r.method == "POST" and r.url.path == path
        )


def _wired(wrapper: TinyFishAPIWrapper, wire: _Wire, method: str) -> Any:
    make = getattr(wrapper, method)

    def factory(agent: bool = False) -> Any:
        client = make(agent=agent)
        # Replace the transport and drop proxy mounts so nothing leaves the test.
        client._client._transport = httpx.MockTransport(wire)
        client._client._mounts = {}
        return client

    return factory


@pytest.fixture
def wrapper() -> TinyFishAPIWrapper:
    return TinyFishAPIWrapper(api_key=SecretStr("sk-test"), timeout=5)


@pytest.mark.parametrize("status", [500, 503, 429])
def test_run_sends_one_post(
    wrapper: TinyFishAPIWrapper, monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    wire = _Wire(status)
    monkeypatch.setattr(wrapper, "_make_client", _wired(wrapper, wire, "_make_client"))

    with pytest.raises(Exception):
        wrapper.run("https://example.com", "Get the title")

    assert wire.posts("/v1/automation/run") == 1


def test_run_sse_sends_one_post(
    wrapper: TinyFishAPIWrapper, monkeypatch: pytest.MonkeyPatch
) -> None:
    wire = _Wire(500)
    monkeypatch.setattr(wrapper, "_make_client", _wired(wrapper, wire, "_make_client"))

    with pytest.raises(Exception):
        list(wrapper.run_sse("https://example.com", "Get the title"))

    assert wire.posts("/v1/automation/run-sse") == 1


@pytest.mark.asyncio
async def test_arun_queues_once(
    wrapper: TinyFishAPIWrapper, monkeypatch: pytest.MonkeyPatch
) -> None:
    wire = _Wire(500)
    monkeypatch.setattr(
        wrapper,
        "_make_async_client",
        _wired(wrapper, wire, "_make_async_client"),
    )

    with pytest.raises(Exception):
        await wrapper.arun("https://example.com", "Get the title")

    assert wire.posts("/v1/automation/run-async") == 1


@pytest.mark.asyncio
async def test_arun_sse_sends_one_post(
    wrapper: TinyFishAPIWrapper, monkeypatch: pytest.MonkeyPatch
) -> None:
    wire = _Wire(500)
    monkeypatch.setattr(
        wrapper,
        "_make_async_client",
        _wired(wrapper, wire, "_make_async_client"),
    )

    with pytest.raises(Exception):
        async for _ in wrapper.arun_sse("https://example.com", "Get the title"):
            pass

    assert wire.posts("/v1/automation/run-sse") == 1


def test_read_clients_keep_sdk_retries(wrapper: TinyFishAPIWrapper) -> None:
    assert wrapper._make_client()._max_retries == 2
    assert wrapper._make_async_client()._max_retries == 2
    assert wrapper._make_client(agent=True)._max_retries == 0
    assert wrapper._make_async_client(agent=True)._max_retries == 0
