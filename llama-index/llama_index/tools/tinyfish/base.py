"""TinyFish tool spec for LlamaIndex agents."""

from __future__ import annotations

import json
import os
from typing import Any, Dict, List, Literal, Optional

from llama_index.core.schema import Document
from llama_index.core.tools.tool_spec.base import BaseToolSpec

from tinyfish import AsyncTinyFish, RunStatus, TinyFish

_INTEGRATION_NAME = "llamaindex"
_MAX_FETCH_URLS = 10
FetchFormat = Literal["markdown", "html", "json"]


def _join_domains(domains: Optional[List[str]]) -> Optional[str]:
    if not domains:
        return None
    cleaned = [d.strip() for d in domains if d and d.strip()]
    return ",".join(cleaned) or None


def _check_urls(urls: List[str]) -> List[str]:
    cleaned = [u.strip() for u in urls if u and u.strip()]
    if not cleaned:
        raise ValueError("Pass at least one URL.")
    if len(cleaned) > _MAX_FETCH_URLS:
        raise ValueError(f"Pass at most {_MAX_FETCH_URLS} URLs per call.")
    return cleaned


class TinyFishToolSpec(BaseToolSpec):
    """
    TinyFish web tools for LlamaIndex agents.

    - ``search``: ranked web results (title, URL, snippet) as Documents.
    - ``fetch``: the rendered content of up to 10 pages, including pages
      built with JavaScript, as Documents.
    - ``run_web_agent``: give a URL and a goal in plain language; TinyFish
      runs a real browser (clicks, forms, pagination) and returns the result.

    Every tool has an async version, used automatically by async agents.

    Args:
        api_key: TinyFish API key. Defaults to the ``TINYFISH_API_KEY``
            environment variable. Get one at https://agent.tinyfish.ai/api-keys.
        timeout: Request timeout in seconds. Web agent runs can take minutes.
        max_retries: Retries for transient errors and rate limits.

    """

    spec_functions = [
        ("search", "asearch"),
        ("fetch", "afetch"),
        ("run_web_agent", "arun_web_agent"),
    ]

    def __init__(
        self,
        api_key: Optional[str] = None,
        timeout: float = 600.0,
        max_retries: int = 2,
    ) -> None:
        key = api_key or os.environ.get("TINYFISH_API_KEY")
        if not key:
            raise ValueError(
                "A TinyFish API key is required. Pass api_key= or set "
                "TINYFISH_API_KEY (https://agent.tinyfish.ai/api-keys)."
            )
        os.environ.setdefault("TF_API_INTEGRATION", _INTEGRATION_NAME)
        self._client = TinyFish(api_key=key, timeout=timeout, max_retries=max_retries)
        self._async_client = AsyncTinyFish(
            api_key=key, timeout=timeout, max_retries=max_retries
        )

    # Search ---------------------------------------------------------------

    @staticmethod
    def _search_kwargs(
        location: Optional[str],
        language: Optional[str],
        include_domains: Optional[List[str]],
        exclude_domains: Optional[List[str]],
        recency_minutes: Optional[int],
        after_date: Optional[str],
        before_date: Optional[str],
        page: Optional[int],
    ) -> Dict[str, Any]:
        kwargs: Dict[str, Any] = {
            "location": location,
            "language": language,
            "include_domains": _join_domains(include_domains),
            "exclude_domains": _join_domains(exclude_domains),
            "recency_minutes": recency_minutes,
            "after_date": after_date,
            "before_date": before_date,
            "page": page,
        }
        return {k: v for k, v in kwargs.items() if v is not None}

    @staticmethod
    def _search_documents(response: Any) -> List[Document]:
        documents = []
        for item in response.results:
            metadata: Dict[str, Any] = {
                "url": item.url,
                "title": item.title,
                "site_name": item.site_name,
                "position": item.position,
            }
            if item.date:
                metadata["date"] = item.date
            documents.append(Document(text=item.snippet or "", metadata=metadata))
        return documents

    def search(
        self,
        query: str,
        location: Optional[str] = None,
        language: Optional[str] = None,
        include_domains: Optional[List[str]] = None,
        exclude_domains: Optional[List[str]] = None,
        recency_minutes: Optional[int] = None,
        after_date: Optional[str] = None,
        before_date: Optional[str] = None,
        page: Optional[int] = None,
    ) -> List[Document]:
        """
        Search the web and return ranked results with title, URL and snippet.

        Use it to find current information and sources. Pass the URLs it
        returns to ``fetch`` to read the full pages.

        Args:
            query: The search query.
            location: Two-letter country code to localize results, e.g. "US".
            language: Two-letter language code, e.g. "en".
            include_domains: Only return results from these domains.
            exclude_domains: Leave out results from these domains.
            recency_minutes: Only results published in the last N minutes.
            after_date: Only results published on or after this date (YYYY-MM-DD).
            before_date: Only results published on or before this date (YYYY-MM-DD).
            page: Result page, 0 for the first.

        """
        response = self._client.search.query(
            query,
            **self._search_kwargs(
                location,
                language,
                include_domains,
                exclude_domains,
                recency_minutes,
                after_date,
                before_date,
                page,
            ),
        )
        return self._search_documents(response)

    async def asearch(
        self,
        query: str,
        location: Optional[str] = None,
        language: Optional[str] = None,
        include_domains: Optional[List[str]] = None,
        exclude_domains: Optional[List[str]] = None,
        recency_minutes: Optional[int] = None,
        after_date: Optional[str] = None,
        before_date: Optional[str] = None,
        page: Optional[int] = None,
    ) -> List[Document]:
        """Async version of ``search``."""
        response = await self._async_client.search.query(
            query,
            **self._search_kwargs(
                location,
                language,
                include_domains,
                exclude_domains,
                recency_minutes,
                after_date,
                before_date,
                page,
            ),
        )
        return self._search_documents(response)

    # Fetch ----------------------------------------------------------------

    @staticmethod
    def _fetch_documents(response: Any) -> List[Document]:
        documents = []
        for item in response.results:
            metadata: Dict[str, Any] = {"url": item.url}
            for key in ("final_url", "title", "description", "published_date"):
                value = getattr(item, key, None)
                if value:
                    metadata[key] = value
            documents.append(Document(text=item.text or "", metadata=metadata))
        for error in response.errors:
            documents.append(
                Document(
                    text=f"Could not fetch {error.url}: {error.error}",
                    metadata={"url": error.url, "error": error.error},
                )
            )
        return documents

    def fetch(
        self, urls: List[str], format: FetchFormat = "markdown"
    ) -> List[Document]:
        """
        Read the full content of up to 10 web pages, including pages that need
        JavaScript to render.

        Returns one Document per URL. A page that could not be read comes back
        as a Document whose text says why, with ``error`` in its metadata.

        Args:
            urls: Page URLs to read (1 to 10).
            format: "markdown" (default), "html" or "json".

        """
        response = self._client.fetch.get_contents(_check_urls(urls), format=format)
        return self._fetch_documents(response)

    async def afetch(
        self, urls: List[str], format: FetchFormat = "markdown"
    ) -> List[Document]:
        """Async version of ``fetch``."""
        response = await self._async_client.fetch.get_contents(
            _check_urls(urls), format=format
        )
        return self._fetch_documents(response)

    # Web agent ------------------------------------------------------------

    @staticmethod
    def _agent_result(run: Any) -> str:
        status = run.status.value if isinstance(run.status, RunStatus) else run.status
        if run.status == RunStatus.COMPLETED:
            payload: Dict[str, Any] = {"status": status, "result": run.result}
        else:
            error = getattr(run.error, "message", None) or str(run.error or "")
            payload = {"status": status, "error": error or "The run did not complete."}
        if run.run_id:
            payload["run_id"] = run.run_id
        return json.dumps(payload, default=str)

    def run_web_agent(self, url: str, goal: str) -> str:
        """
        Complete a task on a website in a real browser and return the result.

        Use it when the answer needs actions on the page: clicking through
        pages, filling forms or search boxes, paging through listings.
        TinyFish navigates from ``url`` until ``goal`` is met. Runs usually take
        from several seconds to a few minutes.

        Args:
            url: The page to start from.
            goal: What to do and what to return, in plain language. Name the
                fields you want back, e.g. "Return JSON with name and price
                for the first 5 products".

        Returns:
            A JSON string with ``status`` and either ``result`` or ``error``.

        """
        run = self._client.agent.run(goal=goal, url=url)
        return self._agent_result(run)

    async def arun_web_agent(self, url: str, goal: str) -> str:
        """Async version of ``run_web_agent``."""
        run = await self._async_client.agent.run(goal=goal, url=url)
        return self._agent_result(run)
