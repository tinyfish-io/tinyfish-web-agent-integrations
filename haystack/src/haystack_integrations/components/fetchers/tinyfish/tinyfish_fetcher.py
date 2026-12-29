from typing import Any, Dict, List, Literal, Optional

from haystack import Document, component, default_from_dict, default_to_dict
from haystack.utils import Secret, deserialize_secrets_inplace

from haystack_integrations.common.tinyfish import async_client, sync_client
from tinyfish import TinyFish

MAX_URLS = 10


@component
class TinyFishFetcher:
    """
    Reads web pages with TinyFetch and returns each page as a Haystack Document.

    Pages that need a browser are rendered in one, so JavaScript-heavy sites
    work. Text comes back as markdown or HTML. A URL that fails does not fail
    the run: it is listed in `meta["failed_urls"]` with a reason such as
    `page_not_found`, `bot_blocked` or `login_required`.

    Get an API key at https://agent.tinyfish.ai/api-keys.

    ### Usage example

    ```python
    from haystack_integrations.components.fetchers.tinyfish import TinyFishFetcher

    fetcher = TinyFishFetcher()
    result = fetcher.run(urls=["https://haystack.deepset.ai"])
    documents = result["documents"]
    failed = result["meta"]["failed_urls"]
    ```
    """

    def __init__(
        self,
        api_key: Secret = Secret.from_env_var("TINYFISH_API_KEY"),
        format: Literal["markdown", "html"] = "markdown",
        max_characters: Optional[int] = None,
        fetch_params: Optional[Dict[str, Any]] = None,
        timeout: float = 150.0,
    ) -> None:
        """
        :param api_key: TinyFish API key. Defaults to `TINYFISH_API_KEY`.
        :param format: `markdown` (default) or `html`.
        :param max_characters: Cut each page's text to this length and set
            `meta["truncated"]`. `None` keeps whole pages.
        :param fetch_params: Passed to TinyFetch, such as `per_url_timeout_ms`,
            `ttl`, `links` or `image_links`.
        :param timeout: Seconds before a request is abandoned. A batch of slow
            pages can take over a minute.
        """
        self.api_key = api_key
        self.format = format
        self.max_characters = max_characters
        self.fetch_params = fetch_params
        self.timeout = timeout
        self._client: Optional[TinyFish] = None

    def warm_up(self) -> None:
        if self._client is None:
            self._client = sync_client(self._resolve_key(), self.timeout)

    def _resolve_key(self) -> str:
        key = self.api_key.resolve_value()
        if not key:
            raise ValueError(
                "TinyFish API key is missing. Set TINYFISH_API_KEY or pass api_key."
            )
        return key

    def to_dict(self) -> Dict[str, Any]:
        return default_to_dict(
            self,
            api_key=self.api_key.to_dict(),
            format=self.format,
            max_characters=self.max_characters,
            fetch_params=self.fetch_params,
            timeout=self.timeout,
        )

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "TinyFishFetcher":
        deserialize_secrets_inplace(data["init_parameters"], keys=["api_key"])
        return default_from_dict(cls, data)

    @staticmethod
    def _check(urls: List[str]) -> List[str]:
        unique = list(dict.fromkeys(u.strip() for u in urls if u and u.strip()))
        if len(unique) > MAX_URLS:
            raise ValueError(f"TinyFetch reads at most {MAX_URLS} URLs per call.")
        return unique

    def _kwargs(self) -> Dict[str, Any]:
        return {"format": self.format, **(self.fetch_params or {})}

    @component.output_types(documents=List[Document], meta=Dict[str, Any])
    def run(self, urls: List[str]) -> Dict[str, Any]:
        """
        :param urls: Up to 10 http or https URLs.
        :returns: `documents`, one per page read, and `meta` with `failed_urls`.
        """
        urls = self._check(urls)
        if not urls:
            return {"documents": [], "meta": {"failed_urls": []}}
        self.warm_up()
        assert self._client is not None
        return self._parse(self._client.fetch.get_contents(urls, **self._kwargs()))

    @component.output_types(documents=List[Document], meta=Dict[str, Any])
    async def run_async(self, urls: List[str]) -> Dict[str, Any]:
        """Async version of `run`."""
        urls = self._check(urls)
        if not urls:
            return {"documents": [], "meta": {"failed_urls": []}}
        # A kept client breaks when the component is reused in a new event loop.
        async with async_client(self._resolve_key(), self.timeout) as client:
            response = await client.fetch.get_contents(urls, **self._kwargs())
        return self._parse(response)

    def _parse(self, response: Any) -> Dict[str, Any]:
        documents: List[Document] = []
        failed: List[Dict[str, str]] = []
        for r in response.results or []:
            text = r.text if isinstance(r.text, str) else None
            if not text:
                failed.append({"url": r.url, "error": "empty_content"})
                continue
            meta: Dict[str, Any] = {"url": r.url, "format": r.format}
            for key in ("final_url", "title", "description", "language", "author"):
                value = getattr(r, key, None)
                if value:
                    meta[key] = value
            if r.published_date:
                meta["published_date"] = r.published_date
            for key in ("links", "image_links"):
                value = getattr(r, key, None)
                if value:
                    meta[key] = list(value)
            limit = self.max_characters
            if limit is not None and len(text) > limit:
                text = text[:limit]
                meta["truncated"] = True
            documents.append(Document(content=text, meta=meta))
        for e in response.errors or []:
            failed.append({"url": e.url, "error": e.error})
        return {"documents": documents, "meta": {"failed_urls": failed}}
