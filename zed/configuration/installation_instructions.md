This MCP server requires a TinyFish API key.

1. Sign up or sign in at [agent.tinyfish.ai](https://agent.tinyfish.ai)
2. Create an API key on the [API keys page](https://agent.tinyfish.ai/api-keys?utm_source=zed&utm_medium=integration)
3. Paste it into the `tinyfish_api_key` setting

The extension runs [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) to connect to TinyFish's hosted MCP server at `https://agent.tinyfish.ai/mcp`, and passes your key in the `X-API-Key` header.

You can also add TinyFish as a remote server directly in `settings.json`, without this extension:

```json
{
  "context_servers": {
    "tinyfish": {
      "url": "https://agent.tinyfish.ai/mcp",
      "headers": {
        "X-API-Key": "YOUR_TINYFISH_API_KEY"
      }
    }
  }
}
```
