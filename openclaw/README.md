# TinyFish for OpenClaw

This plugin adds [TinyFish](https://tinyfish.ai) to OpenClaw as two providers:

- **Web search** (`tools.web.search.provider: "tinyfish"`): ranked web, news and
  research-paper results from TinyFish Search, with country, language, recency,
  date-range and domain filters.
- **Web fetch** (`tools.web.fetch.provider: "tinyfish"`): when OpenClaw's own
  `web_fetch` cannot read a page (blocked request, a document format, or a page
  that only renders with JavaScript), it asks TinyFish Fetch for the page as
  clean markdown. TinyFish renders JavaScript-heavy pages in a browser when it
  needs to.

It is an external plugin, published on
[ClawHub](https://clawhub.ai/tiny-fish) and npm. It registers through
OpenClaw's standard `registerWebSearchProvider` and `registerWebFetchProvider`
contracts and does not add any agent tools of its own.

## Requirements

- OpenClaw 2026.12.6 or later
- A TinyFish API key from <https://agent.tinyfish.ai/api-keys>

## Install

```bash
openclaw plugins install @tiny-fish/openclaw-plugin
openclaw gateway restart
```

OpenClaw installs it from ClawHub, where it is published by TinyFish
([@tiny-fish](https://clawhub.ai/tiny-fish)). OpenClaw asks you to review what
the plugin declares (one web search provider and one web fetch provider); in a
non-interactive shell, add `--accept-capabilities` after reviewing it.

The same package is on npm. To install from npm instead, use
`openclaw plugins install npm:@tiny-fish/openclaw-plugin --force`: OpenClaw
treats npm as outside ClawHub review and cancels the install without `--force`.

## Configure

Select TinyFish for search, fetch, or both:

```bash
openclaw config set tools.web.search.provider tinyfish
openclaw config set tools.web.fetch.provider tinyfish
```

Selecting TinyFish Search in `openclaw configure` also makes TinyFish the
fetch provider, unless you already chose one.

Give OpenClaw your key in one of these ways. The plugin checks them in this
order:

1. `plugins.entries.tinyfish.config.webSearch.apiKey` (for search) or
   `plugins.entries.tinyfish.config.webFetch.apiKey` (for fetch)
2. the other scope's key, so one key covers both providers
3. the `TINYFISH_API_KEY` environment variable of the Gateway

Both config fields accept a SecretRef, so the key does not have to sit in the
config file:

```json5
{
  plugins: {
    entries: {
      tinyfish: {
        enabled: true,
        config: {
          webSearch: {
            apiKey: { source: "env", provider: "default", id: "TINYFISH_API_KEY" },
          },
          webFetch: {
            timeoutSeconds: 60, // optional, default 60
            maxAgeSeconds: 3600, // optional: accept a TinyFish cached copy up to 1 hour old; 0 prefers a live fetch
          },
        },
      },
    },
  },
  tools: {
    web: {
      search: { provider: "tinyfish", maxResults: 5 },
      fetch: { provider: "tinyfish" },
    },
  },
}
```

Check the result with:

```bash
openclaw infer web providers --json
openclaw infer web search --query "OpenClaw plugins" --json
```

## Search parameters

The agent calls OpenClaw's `web_search` tool. This provider accepts OpenClaw's
shared arguments and TinyFish's own names:

| Argument                                                          | TinyFish parameter                   | Notes                                                                                                                                   |
| ----------------------------------------------------------------- | ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| `query`                                                           | `query`                              | Required, up to 2,000 characters                                                                                                        |
| `count`                                                           | none                                 | 1 to 10. TinyFish returns about 10 results per page; the plugin keeps the first `count` (default `tools.web.search.maxResults`, else 5) |
| `country` or `location`                                           | `location`                           | Country code such as `US` or `DE`                                                                                                       |
| `language`                                                        | `language`                           | Language code such as `en` or `ja`                                                                                                      |
| `freshness` (`day`, `week`, `month`, `year`) or `recency_minutes` | `recency_minutes`                    | Cannot be combined with a date range                                                                                                    |
| `date_after` / `after_date`, `date_before` / `before_date`        | `after_date`, `before_date`          | `YYYY-MM-DD`                                                                                                                            |
| `domain_filter`                                                   | `include_domains`, `exclude_domains` | Plain entries include, `-example.com` excludes                                                                                          |
| `include_domains`, `exclude_domains`                              | same                                 | Arrays of domains; sent to TinyFish as one comma-separated string                                                                       |
| `domain_type`                                                     | `domain_type`                        | `web` (default), `news`, or `research_paper`                                                                                            |
| `pub_year_min`, `pub_year_max`                                    | same                                 | Only with `research_paper`                                                                                                              |
| `page`                                                            | `page`                               | Starts at 0, up to 10                                                                                                                   |
| `purpose`                                                         | `purpose`                            | Optional note on why the agent is searching                                                                                             |

Results are cached in memory for `tools.web.search.cacheTtlMinutes` (default 15;
0 turns the cache off).

## Fetch behavior

OpenClaw decides when to call a fetch provider. It fetches the page itself
first and turns to TinyFish when that fails. The plugin sends one URL per call
to TinyFish Fetch with `format: "markdown"` and returns the page text, title
and final URL. `extractMode: "text"` turns the markdown into plain text.

TinyFish per-URL failures (for example `page_not_found`, `bot_blocked` or
`timeout`) come back as an error naming the TinyFish code, so OpenClaw can
report or fall back.

## Security

- The API key is only sent to `https://api.search.tinyfish.ai` and
  `https://api.fetch.tinyfish.ai`. There is no base URL setting. Requests go
  through OpenClaw's SSRF guard pinned to those hosts, over HTTPS, with
  redirects refused.
- URLs that point at private, loopback, link-local or cloud metadata addresses,
  non-HTTP(S) schemes, or URLs with embedded credentials are refused before
  any request.
- Search results, page text and error details are treated as untrusted external
  content and wrapped the way OpenClaw's own providers wrap them. Error messages
  never include the API key.
- Settings redact both `apiKey` fields; they are declared as secret inputs in
  the manifest.

## Development

```bash
npm install
npm run typecheck
npm test
npm run build
npm pack
openclaw plugins install npm-pack:./tiny-fish-openclaw-plugin-0.1.0.tgz --accept-capabilities
openclaw plugins inspect tinyfish --runtime --json
```

Tests mock HTTP at OpenClaw's guarded-fetch boundary and check the exact
requests sent to TinyFish.

## Support

Report issues at <https://github.com/tinyfish-io/tinyfish-web-agent-integrations/issues>.
TinyFish API documentation: <https://docs.tinyfish.ai>.

## License

MIT
