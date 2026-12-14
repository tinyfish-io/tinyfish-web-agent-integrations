import type {
  AgentBrowserConfig,
  AgentBrowserSession,
  AgentBrowserThreadManagerConfig,
  BrowserLaunchOptions,
} from "@mastra/agent-browser";
import { AgentBrowser, AgentBrowserThreadManager, BrowserManager } from "@mastra/agent-browser";
import { DEFAULT_BROWSER_VIEWPORT, DEFAULT_THREAD_ID, resolveViewportSize } from "@mastra/core/browser";

import { BROWSER_URL, TinyFishApiError, createClient } from "../client.js";
import type { TinyFishClient } from "../client.js";

/** Options for each TinyFish browser session (`POST https://api.browser.tinyfish.ai`). */
export interface TinyFishSessionOptions {
  /**
   * Inactivity timeout in seconds (5-86400), capped by your plan. Default 300, so a session
   * that is never ended (for example after the process dies) stops on its own.
   */
  timeoutSeconds?: number;
  /** Proxy exit country, e.g. "DE". Defaults to the TinyFish proxy in the US. */
  proxyCountryCode?: string;
  /** Set false to connect without the TinyFish proxy. */
  proxy?: boolean;
}

/** Configuration for {@link TinyFishBrowser}. */
export type TinyFishBrowserConfig = AgentBrowserConfig & {
  /** TinyFish API key. Defaults to the TINYFISH_API_KEY environment variable. */
  apiKey?: string;
  /** Options for each remote browser session. */
  tinyfish?: TinyFishSessionOptions;
  /** Custom fetch, for tests or proxies. */
  fetch?: typeof globalThis.fetch;
};

interface CreatedSession {
  session_id: string;
  cdp_url: string;
  base_url?: string;
}

/** Inactivity timeout sent when the caller sets none. */
export const DEFAULT_SESSION_TIMEOUT_SECONDS = 300;

/** Creates and ends TinyFish browser sessions. */
export class TinyFishSessions {
  constructor(
    private readonly client: TinyFishClient,
    private readonly options: TinyFishSessionOptions = {},
  ) {}

  async create(): Promise<CreatedSession> {
    const body: Record<string, unknown> = {
      timeout_seconds: this.options.timeoutSeconds ?? DEFAULT_SESSION_TIMEOUT_SECONDS,
    };
    if (this.options.proxy === false) body.proxy_config = { enabled: false };
    else if (this.options.proxyCountryCode) body.proxy_config = { country_code: this.options.proxyCountryCode };
    return this.client.request<CreatedSession>("Browser", BROWSER_URL, {
      method: "POST",
      body: JSON.stringify(body),
      timeoutMs: 90_000,
    });
  }

  async end(sessionId: string): Promise<void> {
    await this.client.request<void>("Browser", `${BROWSER_URL}/${sessionId}`, {
      method: "DELETE",
      timeoutMs: 30_000,
    });
  }
}

/** A 404 on DELETE means the session already ended (for example it timed out). */
function isGone(error: unknown): boolean {
  return error instanceof TinyFishApiError && error.status === 404;
}

function launchOptions(config: AgentBrowserConfig, cdpUrl: string): BrowserLaunchOptions {
  return {
    headless: config.headless ?? true,
    viewport: resolveViewportSize(config.viewport) ?? DEFAULT_BROWSER_VIEWPORT,
    profile: config.profile,
    executablePath: config.executablePath,
    storageState: config.storageState,
    cdpUrl,
  };
}

type ThreadManagerConfig = AgentBrowserThreadManagerConfig & { sessions: TinyFishSessions };

/** Gives each Mastra thread its own TinyFish browser session (when the browser scope is "thread"). */
export class TinyFishAgentBrowserThreadManager extends AgentBrowserThreadManager {
  private readonly tinyfishSessions: TinyFishSessions;
  /**
   * TinyFish session id per thread. Kept here rather than on the Mastra session object, because
   * Mastra drops that object on disconnect (clearSession) without calling doDestroySession.
   */
  private readonly remoteSessionIds = new Map<string, string>();
  /** Sessions whose DELETE failed after their thread moved on; retried by endOrphans(). */
  private readonly orphans = new Set<string>();
  /** DELETEs in flight, so a clear followed at once by reuse sends one DELETE, not two. */
  private readonly ending = new Map<string, Promise<void>>();
  /** First calls in flight per thread, so concurrent first calls share one session. */
  private readonly opening = new Map<string, Promise<BrowserManager>>();

  constructor(config: ThreadManagerConfig) {
    super(config);
    this.tinyfishSessions = config.sessions;
  }

  /** True when the session is gone (ended now, or already gone). */
  private async endQuietly(sessionId: string | undefined): Promise<boolean> {
    if (!sessionId) return true;
    try {
      await this.tinyfishSessions.end(sessionId);
      return true;
    } catch (error) {
      if (isGone(error)) return true;
      this.logger?.warn?.(`TinyFish browser session ${sessionId} did not end: ${error}`);
      return false;
    }
  }

  /**
   * Ends the thread's TinyFish session, if it has one. The id is forgotten only once the
   * session is confirmed gone, so a failed DELETE is retried on the next clear, reuse or close.
   */
  private endRemote(threadId: string): Promise<void> {
    const sessionId = this.remoteSessionIds.get(threadId);
    if (!sessionId) return Promise.resolve();
    let ending = this.ending.get(sessionId);
    if (!ending) {
      ending = this.endQuietly(sessionId).then((gone) => {
        this.ending.delete(sessionId);
        if (gone && this.remoteSessionIds.get(threadId) === sessionId) this.remoteSessionIds.delete(threadId);
      });
      this.ending.set(sessionId, ending);
    }
    return ending;
  }

  /**
   * Mastra checks for a thread's session, then awaits createSession before storing it, so two
   * calls that arrive before the first session is stored would each open a TinyFish session.
   * Concurrent first calls on a thread share one in-flight call instead.
   */
  override getManagerForThread(threadId?: string): Promise<BrowserManager> {
    const id = threadId ?? DEFAULT_THREAD_ID;
    if (this.scope !== "thread" || this.hasSession(id)) return super.getManagerForThread(threadId);
    let opening = this.opening.get(id);
    if (!opening) {
      opening = super.getManagerForThread(threadId).finally(() => this.opening.delete(id));
      this.opening.set(id, opening);
    }
    return opening;
  }

  protected override async createSession(threadId: string): Promise<AgentBrowserSession> {
    const savedState = this.getSavedBrowserState(threadId);
    const session: AgentBrowserSession = { threadId, createdAt: Date.now(), browserState: savedState };
    if (this.scope !== "thread") return session;

    await this.endRemote(threadId);
    const stale = this.remoteSessionIds.get(threadId);
    if (stale) this.orphans.add(stale);
    const remote = await this.tinyfishSessions.create();
    this.remoteSessionIds.set(threadId, remote.session_id);
    const manager = new BrowserManager();
    try {
      await manager.launch(launchOptions(this.browserConfig, remote.cdp_url));
      session.manager = manager;
      this.threadManagers.set(threadId, manager);
      await this.onBrowserOpened?.(threadId);
      if (savedState && savedState.tabs.length > 0) await this.restoreBrowserState(manager, savedState);
      this.onBrowserCreated?.(manager, threadId);
    } catch (error) {
      this.threadManagers.delete(threadId);
      await manager.close().catch(() => undefined);
      await this.endRemote(threadId);
      throw error;
    }
    return session;
  }

  protected override async doDestroySession(session: AgentBrowserSession): Promise<void> {
    if (this.scope === "thread" && session.manager) {
      await session.manager.close().catch(() => undefined);
      this.threadManagers.delete(session.threadId);
    }
    await this.endRemote(session.threadId);
  }

  /** Retries sessions whose DELETE failed earlier. Called when the browser closes. */
  async endOrphans(): Promise<void> {
    for (const sessionId of [...this.orphans]) {
      if (await this.endQuietly(sessionId)) this.orphans.delete(sessionId);
    }
  }

  /** Mastra calls this when a thread's browser disconnects; the remote session must still end. */
  override clearSession(threadId: string): void {
    super.clearSession(threadId);
    void this.endRemote(threadId);
  }

  override clearAllSessions(): void {
    super.clearAllSessions();
    for (const threadId of [...this.remoteSessionIds.keys()]) void this.endRemote(threadId);
  }
}

/**
 * A Mastra browser backed by TinyFish remote browsers: cloud Chromium sessions with a
 * residential proxy, driven over CDP with the same tools as {@link AgentBrowser}.
 *
 * Sessions start with fresh cookies and storage. For sites that need a saved sign-in,
 * use the TinyFish Agent tool with `useProfile`.
 */
export class TinyFishBrowser extends AgentBrowser {
  override readonly name = "TinyFishBrowser";
  override readonly provider = "tinyfish/browser";

  declare protected sharedManager: BrowserManager | null;

  private readonly sessions: TinyFishSessions;
  private sharedSessionId?: string;

  constructor(config: TinyFishBrowserConfig = {}) {
    const { apiKey, tinyfish, fetch, ...rest } = config;
    const sessions = new TinyFishSessions(createClient({ apiKey, fetch }), tinyfish);
    super({
      ...rest,
      createThreadManager: (opts) => new TinyFishAgentBrowserThreadManager({ ...opts, sessions }),
    });
    this.sessions = sessions;
  }

  /** TinyFish browsers always run remotely over CDP, so there is no local process to track. */
  protected override isRemoteThreadBrowser(): boolean {
    return true;
  }

  protected override async doLaunch(): Promise<void> {
    if (this.threadManager.getScope() === "thread") {
      await super.doLaunch();
      return;
    }

    await this.endSharedSession();
    const remote = await this.sessions.create();
    const manager = new BrowserManager();
    try {
      await manager.launch(launchOptions(this.config as AgentBrowserConfig, remote.cdp_url));
      this.sharedManager = manager;
      this.threadManager.setSharedManager(manager);
      this.setupCloseListenerForSharedScope(manager, true);
      this.sharedSessionId = remote.session_id;
    } catch (error) {
      this.sharedManager = null;
      await manager.close().catch(() => undefined);
      await this.sessions.end(remote.session_id).catch(() => undefined);
      throw error;
    }
  }

  /**
   * Ends the shared TinyFish session, if one is open. The id is kept when the DELETE fails,
   * so the next launch or close tries again.
   */
  private async endSharedSession(): Promise<void> {
    const sessionId = this.sharedSessionId;
    if (!sessionId) return;
    try {
      await this.sessions.end(sessionId);
    } catch (error) {
      if (!isGone(error)) {
        this.logger?.warn?.(`TinyFish browser session ${sessionId} did not end: ${error}`);
        return;
      }
    }
    if (this.sharedSessionId === sessionId) this.sharedSessionId = undefined;
  }

  /**
   * After a disconnect Mastra marks the browser closed, so close() does nothing later.
   * End the shared remote session here instead of leaving it to idle out.
   */
  override handleBrowserDisconnected(): void {
    super.handleBrowserDisconnected();
    if (this.threadManager.getScope() !== "thread") void this.endSharedSession();
  }

  protected override async doClose(): Promise<void> {
    try {
      await super.doClose();
    } finally {
      await this.endSharedSession();
      const threads = this.threadManager as unknown;
      if (threads instanceof TinyFishAgentBrowserThreadManager) await threads.endOrphans();
    }
  }
}
