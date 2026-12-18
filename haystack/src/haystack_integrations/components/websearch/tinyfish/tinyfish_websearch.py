from typing import Any, Dict, List, Optional

from haystack import Document, component, default_from_dict, default_to_dict
from haystack.utils import Secret, deserialize_secrets_inplace

from haystack_integrations.common.tinyfish import (
    async_client,
    join_domains,
    sync_client,
)
from tinyfish import AsyncTinyFish, TinyFish

_DOMAIN_KEYS = ("include_domains", "exclude_domains")


@component
class TinyFishWebSearch:
    """
    Searches the web with TinySearch and returns the results as Haystack Documents.

    Each Document holds a result's title, URL and snippet. News results add the
    publisher and date; research papers add authors, venue and year. To read a
    whole page, pass `links` to `TinyFishFetcher`.

    Get an API key at https://agent.tinyfish.ai/api-keys.

    ### Usage example

    ```python
    from haystack_integrations.components.websearch.tinyfish import TinyFishWebSearch

    websearch = TinyFishWebSearch(top_k=5, search_params={"location": "US"})
    result = websearch.run(query="open-source vector databases")
    documents = result["documents"]
    links = result["links"]
    ```
    """

    def __init__(
        self,
        api_key: Secret = Secret.from_env_var("TINYFISH_API_KEY"),
        top_k: Optional[int] = 10,
        search_params: Optional[Dict[str, Any]] = None,
        timeout: float = 60.0,
    ) -> None:
        """
        :param api_key: TinyFish API key. Defaults to `TINYFISH_API_KEY`.
        :param top_k: Most results returned. TinySearch returns up to 10 per page.
        :param search_params: Passed to TinySearch: `purpose`, `domain_type`
            (`web`, `news`, `research_paper`), `location`, `language`,
            `include_domains` and `exclude_domains` (lists), `recency_minutes`,
            `after_date`, `before_date`, `pub_year_min`, `pub_year_max`, `page`.
        :param timeout: Seconds before a request is abandoned.
        """
        self.api_key = api_key
        self.top_k = top_k
        self.search_params = search_params
        self.timeout = timeout
        self._client: Optional[TinyFish] = None
        self._async_client: Optional[AsyncTinyFish] = None

    def warm_up(self) -> None:
        if self._client is None:
            self._client = sync_client(self._resolve_key(), self.timeout)

    async def warm_up_async(self) -> None:
        if self._async_client is None:
            self._async_client = async_client(self._resolve_key(), self.timeout)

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
            top_k=self.top_k,
            search_params=self.search_params,
            timeout=self.timeout,
        )

    @classmethod
    def from_dict(cls, data: Dict[str, Any]) -> "TinyFishWebSearch":
        deserialize_secrets_inplace(data["init_parameters"], keys=["api_key"])
        return default_from_dict(cls, data)

    def _params(self, search_params: Optional[Dict[str, Any]]) -> Dict[str, Any]:
        source = search_params if search_params is not None else self.search_params
        params = dict(source or {})
        for key in _DOMAIN_KEYS:
            value = params.get(key)
            if isinstance(value, (list, tuple)):
                params[key] = join_domains(list(value))
        if params.get("domain_type") == "research_paper":
            for key in ("recency_minutes", "after_date", "before_date"):
                params.pop(key, None)
        return {k: v for k, v in params.items() if v is not None}

    @component.output_types(documents=List[Document], links=List[str])
    def run(
        self, query: str, search_params: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """
        :param query: What to search for.
        :param search_params: Replaces the init-time `search_params` for this run.
        :returns: `documents`, one per result, and `links`, their URLs in rank order.
        """
        self.warm_up()
        assert self._client is not None
        response = self._client.search.query(query, **self._params(search_params))
        return self._parse(response)

    @component.output_types(documents=List[Document], links=List[str])
    async def run_async(
        self, query: str, search_params: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Async version of `run`."""
        await self.warm_up_async()
        assert self._async_client is not None
        response = await self._async_client.search.query(
            query, **self._params(search_params)
        )
        return self._parse(response)

    def _parse(self, response: Any) -> Dict[str, Any]:
        results = list(response.results or [])
        if self.top_k is not None:
            results = results[: self.top_k]
        documents: List[Document] = []
        links: List[str] = []
        for r in results:
            meta: Dict[str, Any] = {
                "title": r.title,
                "url": r.url,
                "site_name": r.site_name,
                "position": r.position,
            }
            for key in (
                "date",
                "publisher",
                "authors",
                "venue",
                "year",
                "cited_by_count",
                "pdf_url",
            ):
                value = getattr(r, key, None)
                if value is not None:
                    meta[key] = value
            documents.append(Document(content=r.snippet or "", meta=meta))
            links.append(r.url)
        return {"documents": documents, "links": links}
