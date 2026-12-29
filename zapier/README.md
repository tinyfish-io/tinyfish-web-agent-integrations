# TinyFish for Zapier

TinyFish gives Zaps live access to the web through three APIs behind one API key.

- **Search the Web**: live web search that returns ranked results with title, URL and snippet.
- **Fetch Pages**: reads up to 10 URLs as clean markdown, HTML or JSON, rendering pages that need JavaScript.
- **Start Web Agent Run**: starts a web agent that completes a goal written in plain language on a live site, and returns a run ID.
- **Get Web Agent Run**: reads a run's status and result by ID.

## Setup

1. Create an API key at https://agent.tinyfish.ai/api-keys.
2. Connect TinyFish in Zapier and paste the key. The same key works for every action.

## Development

```bash
npm install
npm test
npx zapier-platform validate
```

This integration has not been pushed to Zapier. Pushing and submitting it for review need a Zapier developer account on a tinyfish.io email.
