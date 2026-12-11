import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { buildTinyFishAgentApproval, createTinyFishAgentTools } from "./src/tinyfish-agent-tool.js";
import { TINYFISH_AGENT_TOOL_NAME } from "./src/tinyfish-config.js";
import { createTinyFishWebFetchProvider } from "./src/tinyfish-fetch-provider.js";
import {
  createTinyFishFreeWebSearchProvider,
  createTinyFishWebSearchProvider,
} from "./src/tinyfish-search-provider.js";

export default definePluginEntry({
  id: "tinyfish",
  name: "TinyFish",
  description: "Web search, page fetching and web agents, powered by TinyFish",
  register(api) {
    api.registerWebSearchProvider(createTinyFishWebSearchProvider());
    api.registerWebSearchProvider(createTinyFishFreeWebSearchProvider());
    api.registerWebFetchProvider(createTinyFishWebFetchProvider());
    for (const tool of createTinyFishAgentTools(api)) {
      api.registerTool(tool);
    }
    api.on("before_tool_call", (event) =>
      event.toolName === TINYFISH_AGENT_TOOL_NAME
        ? buildTinyFishAgentApproval(api, event.params)
        : undefined,
    );
  },
});
