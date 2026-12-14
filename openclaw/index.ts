import { definePluginEntry } from "openclaw/plugin-sdk/plugin-entry";
import { TINYFISH_PLUGIN_ID } from "./src/config.js";
import {
  createTinyFishWebFetchProvider,
  createTinyFishWebSearchProvider,
} from "./src/providers.js";

export default definePluginEntry({
  id: TINYFISH_PLUGIN_ID,
  name: "TinyFish",
  description: "TinyFish web search and web fetch providers",
  register(api) {
    api.registerWebSearchProvider(createTinyFishWebSearchProvider());
    api.registerWebFetchProvider(createTinyFishWebFetchProvider());
  },
});
