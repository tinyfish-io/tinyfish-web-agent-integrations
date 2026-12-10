from typing import Any

from dify_plugin import ToolProvider
from dify_plugin.errors.tool import ToolProviderCredentialValidationError

from tools.base import TinyfishAPIError
from tools.search import run_search

# One small search confirms the key works. A rate limit (429) or an empty
# balance (402) says nothing against the key itself, so the key is accepted.
_KEY_NEUTRAL_STATUS = {402, 429}


class TinyfishWebAgentProvider(ToolProvider):
    def _validate_credentials(self, credentials: dict[str, Any]) -> None:
        api_key = credentials.get("api_key")
        if not api_key or not isinstance(api_key, str) or not api_key.strip():
            raise ToolProviderCredentialValidationError("API key is required")
        try:
            run_search(api_key.strip(), {"query": "TinyFish"}, timeout=20.0)
        except TinyfishAPIError as error:
            if error.status_code in _KEY_NEUTRAL_STATUS:
                return
            raise ToolProviderCredentialValidationError(str(error)) from None
