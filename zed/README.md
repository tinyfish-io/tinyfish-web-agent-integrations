# TinyFish MCP Server for Zed

A [Zed](https://zed.dev) extension that connects Zed's Agent Panel to [TinyFish's hosted MCP server](https://agent.tinyfish.ai/mcp), giving your agent web search, page fetching, browser automation, monitoring, and research tools.

## Status

Zed has paused new MCP server extension submissions while it moves to the official MCP registry ([details](https://zed.dev/docs/extensions/publishing/prerequisites#mcp-server-extensions)). Until then, add TinyFish to Zed as a remote server (see below).

## Use TinyFish in Zed today

Open `settings.json` (`zed: open settings file`) and add:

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

Replace `YOUR_TINYFISH_API_KEY` with a key from [agent.tinyfish.ai/api-keys](https://agent.tinyfish.ai/api-keys?utm_source=zed&utm_medium=integration). You can also leave out `headers` and sign in with TinyFish through the browser when Zed asks.

## Extension configuration

If you install this extension as a dev extension, set your key under the server's `settings`:

```json
{
  "context_servers": {
    "mcp-server-tinyfish": {
      "settings": {
        "tinyfish_api_key": "YOUR_TINYFISH_API_KEY"
      }
    }
  }
}
```

The extension installs [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) and uses it to bridge Zed to the hosted Streamable HTTP server. The key is passed to the bridge through the `TINYFISH_API_KEY` environment variable and sent as the `X-API-Key` header.

## Tools

Search, Fetch, web automation, browser sessions, browser profiles, monitors, deep research, and datasets. See the [TinyFish MCP docs](https://docs.tinyfish.ai/mcp-integration).

## Development

```sh
rustup target add wasm32-wasip2
cargo build --release --target wasm32-wasip2
```

Then in Zed, run `zed: install dev extension` and select this `zed/` folder.

## License

MIT
