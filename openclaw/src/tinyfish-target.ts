import { isBlockedHostnameOrIp, SsrFBlockedError } from "openclaw/plugin-sdk/ssrf-runtime";

export function assertTinyFishTargetAllowed(url: string, service: "fetch" | "agent"): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SsrFBlockedError(`Invalid URL supplied to TinyFish ${service}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new SsrFBlockedError(
      `Blocked non-HTTP(S) protocol in TinyFish ${service} URL: ${parsed.protocol}`,
    );
  }
  if (parsed.username || parsed.password) {
    throw new SsrFBlockedError(`Blocked TinyFish ${service} URL with embedded credentials`);
  }
  if (isBlockedHostnameOrIp(parsed.hostname)) {
    throw new SsrFBlockedError(
      `Blocked hostname or private/internal IP in TinyFish ${service} URL: ${parsed.hostname}`,
    );
  }
  return parsed;
}
