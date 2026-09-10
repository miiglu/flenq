/**
 * Browser adapter backed by Stagehand on Cloudflare Browser Run (spec §5.5).
 *
 * Stagehand (v2.5, Playwright-based) is the agentic layer Flenq chose for the
 * native Browser block: it drives a Browser Run CDP session on the locked
 * Cloudflare stack (no third-party browser token), with AI extraction through
 * Workers AI. The adapter keeps the engine's BrowserAdapter surface
 * (`navigate` / `extract` / `screenshot`) while delegating to Stagehand's page
 * + AI primitives.
 *
 * Live View + Human-in-the-Loop (Workstream B) ride on Cloudflare's native CDP
 * commands (`Cloudflare.getLiveView`, `Cloudflare.handoff`,
 * `Cloudflare.getHandoffState`), minted through a CDP session on the Stagehand
 * page. These require the Browser Run add-on and remote-mode execution —
 * unavailable on the local simulator.
 */
import type { Stagehand } from "@browserbasehq/stagehand";
import type { HandoffCompleteResponse } from "@cloudflare/playwright";
import type { BrowserAdapter, MediaAdapter, QuickActionKind } from "@flenq/engine";
import type { Env } from "../env";

export interface StagehandAdapterOptions {
  gatewayId?: string;
  verbose?: 0 | 1 | 2;
}

const DEFAULT_LIVE_VIEW_TTL_MS = 5 * 60_000;
const RE_MINT_BEFORE_MS = 60_000;
const DEFAULT_HANDOFF_TIMEOUT_MS = 3 * 60_000;
/** Browser Run lazily closes idle browser sessions after ~60s; a keep_alive of up
 * to 10 minutes keeps the Stagehand CDP connection warm across long agent turns. */
const KEEP_ALIVE_MS = 10 * 60_000;
/** Results are capped so a big extraction never blows the model's context window. */
const QUICK_ACTION_DATA_CAP = 24_000;

/** Append `keep_alive` to the CDP endpoint URL so browser sessions survive long
 * agent turns (docs: session inactivity default ~60s, max 10 min). */
function withKeepAlive(base: string): string {
  try {
    const u = new URL(base);
    u.searchParams.set("keep_alive", String(KEEP_ALIVE_MS));
    return u.toString();
  } catch {
    return base;
  }
}

function capText(s: string): string {
  return s.length > QUICK_ACTION_DATA_CAP ? `${s.slice(0, QUICK_ACTION_DATA_CAP)}\n…(truncated)` : s;
}

/** Deep-cap long strings inside a Quick Action result so AI-extracted JSON stays
 * inside the model's context budget. */
function capJson(v: unknown, depth = 0): unknown {
  if (typeof v === "string") return capText(v);
  if (Array.isArray(v)) return depth < 3 ? v.map((x) => capJson(x, depth + 1)) : `[${v.length} items]`;
  if (v && typeof v === "object") {
    const o: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) o[k] = capJson(val, depth + 1);
    return o;
  }
  return v;
}

/** A Stagehand page across one adapter lifetime (one browser node per agent turn). */
class StagehandSession {
  stagehand?: Stagehand;
  private ai: Ai;
  private browser: BrowserRun;
  private chatSession?: Pick<Env, "CHAT_SESSION">["CHAT_SESSION"];
  private gatewayId?: string;
  private targetId?: string;
  private liveViewUrl?: string;
  private liveViewAt = 0;

  constructor(env: Pick<Env, "AI" | "BROWSER" | "CHAT_SESSION">, gatewayId?: string) {
    this.ai = env.AI;
    this.browser = env.BROWSER;
    this.chatSession = env.CHAT_SESSION;
    this.gatewayId = gatewayId;
  }

  async ensure(): Promise<Stagehand> {
    if (this.stagehand) return this.stagehand;
    // Stagehand/Playwright + the WorkersAI LLM client are heavy — they load CSS
    // bundles, playwright-core, etc. Code-split them so they only evaluate on the
    // FIRST browser use, never at Worker startup (startup CPU budget).
    const [{ Stagehand }, { endpointURLString }, { WorkersAiClient }] = await Promise.all([
      import("@browserbasehq/stagehand"),
      import("@cloudflare/playwright"),
      import("./workersAiClient"),
    ]);
    const stagehand = new Stagehand({
      env: "LOCAL",
      localBrowserLaunchOptions: { cdpUrl: withKeepAlive(endpointURLString(this.browser)) },
      llmClient: new WorkersAiClient(this.ai, {
        gateway: this.gatewayId ? { id: this.gatewayId } : undefined,
      }),
      verbose: 0,
    });
    await stagehand.init();
    this.stagehand = stagehand;
    return stagehand;
  }

  /**
   * Mint (or reuse) a tab-mode Live View URL for the current page. Cloudflare's
   * `Cloudflare.getLiveView` returns a `live.browser.run` URL valid for
   * `expiresInMs` (default 5 min). Reuses the minted URL, re-minting ~1 min
   * before expiry keyed by the stable `targetId`.
   */
  async liveView(expiresInMs?: number): Promise<{ url: string; targetId: string; mode: "tab" }> {
    const stagehand = await this.ensure();
    const ttl = expiresInMs && expiresInMs > 0 ? expiresInMs : DEFAULT_LIVE_VIEW_TTL_MS;
    if (this.liveViewUrl && this.targetId && Date.now() - this.liveViewAt < ttl - RE_MINT_BEFORE_MS) {
      return { url: this.liveViewUrl, targetId: this.targetId, mode: "tab" };
    }
    const cdp = await stagehand.page.context().newCDPSession(stagehand.page);
    const res = await cdp.send("Cloudflare.getLiveView", {
      mode: "tab",
      expiresInMs: ttl,
      ...(this.targetId ? { targetId: this.targetId } : {}),
    });
    this.liveViewUrl = res.devtoolsFrontendUrl;
    this.targetId = res.id;
    this.liveViewAt = Date.now();
    return { url: res.devtoolsFrontendUrl, targetId: res.id, mode: "tab" };
  }

  /**
   * Pause the run for a human-in-the-loop intervention. Sends
   * `Cloudflare.handoff` (the human sees the instructions in Live View), then
   * waits for the first of:
   *   - the native `Cloudflare.handoffComplete` event (the live-browser
   *     Approve/Deny — the docs-canonical pattern), or
   *   - a chat-side decision, polled from the ChatSession DO mailbox that a
   *     chat Approve/Deny writes to (`sessionId` required).
   * Whichever resolves first wins; a timeout aborts both. Returns the result.
   */
  async handoff(
    instructions?: string,
    timeoutMs?: number,
    sessionId?: string,
  ): Promise<{ success: boolean; reason?: string; handoffId?: string; targetId?: string }> {
    const stagehand = await this.ensure();
    const timeout = timeoutMs && timeoutMs > 0 ? timeoutMs : DEFAULT_HANDOFF_TIMEOUT_MS;
    const cdp = await stagehand.page.context().newCDPSession(stagehand.page);

    // Chat decision mailbox (rendezvous with the chat-side Approve/Deny). Clear
    // any staleness first so only clicks made during THIS handoff count.
    const chatStub =
      sessionId && this.chatSession ? this.chatSession.get(this.chatSession.idFromName(sessionId)) : undefined;
    if (chatStub) await chatStub.clearHandoffDecision();

    const res = await cdp.send("Cloudflare.handoff", {
      ...(this.targetId ? { targetId: this.targetId } : {}),
      instructions,
      timeout,
    });
    // eslint-disable-next-line no-console
    console.log(`[browser] handoff targetId=${res.targetId} instructions=${instructions ?? ""} timeout=${timeout}ms sessionId=${sessionId ?? "-"} — waiting for the human`);

    return new Promise<{ success: boolean; reason?: string; handoffId?: string; targetId?: string }>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (r: { success: boolean; reason?: string; handoffId?: string; targetId?: string }): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(r);
      };
      timer = setTimeout(
        () => finish({ success: false, reason: "timeout", handoffId: res.handoffId, targetId: res.targetId }),
        timeout,
      );
      cdp.once("Cloudflare.handoffComplete" as unknown as symbol, (payload) => {
        const p = payload as HandoffCompleteResponse;
        finish({
          success: p.success,
          reason: p.reason ?? "completed",
          handoffId: p.handoffId ?? res.handoffId,
          targetId: res.targetId,
        });
      });
      if (chatStub) {
        void (async () => {
          const deadline = Date.now() + timeout;
          while (!settled && Date.now() < deadline) {
            const dec = await chatStub.getHandoffDecision();
            if (dec) {
              // eslint-disable-next-line no-console
              console.log(`[browser] handoff resolved by chat decision=${dec.action} reason=${dec.action === "approve" ? "approved-by-chat" : "denied-by-chat"}`);
              finish(
                dec.action === "approve"
                  ? { success: true, reason: "approved-by-chat", handoffId: res.handoffId, targetId: res.targetId }
                  : { success: false, reason: "denied-by-chat", handoffId: res.handoffId, targetId: res.targetId },
              );
              return;
            }
            await new Promise((r) => setTimeout(r, 1000));
          }
        })();
      }
    });
  }

  /**
   * Stateless Cloudflare Browser Run Quick Action (no CDP session): one HTTP
   * call to `env.BROWSER.quickAction(kind, options)`. Binary kinds (pdf,
   * screenshot) are reported as metadata unless a media binding is present, so
   * tool results stay small enough to feed back to the model.
   */
  async quickAction(
    kind: QuickActionKind,
    params: { url: string; selector?: string; prompt?: string; saveToStorage?: boolean; fileName?: string },
    media?: MediaAdapter,
    signal?: AbortSignal,
  ): Promise<{ ok: boolean; data?: unknown; error?: string }> {
    const base: Record<string, unknown> = { url: params.url };
    if (kind === "json" && params.prompt) base.prompt = params.prompt;
    if (kind === "scrape") {
      if (!params.selector) return { ok: false, error: "Browser Run scrape needs a `selector` to extract elements." };
      base.elements = [{ selector: params.selector }];
    }
    if (kind === "accessibilityTree" && params.selector) base.root = params.selector;
    if (kind === "snapshot") base.formats = ["content", "markdown"];

    const res = await Promise.race([
      (this.browser as unknown as { quickAction: (a: string, o: Record<string, unknown>) => Promise<Response> }).quickAction(kind, base),
      new Promise<never>((_, reject) => {
        signal?.addEventListener("abort", () => reject(new Error("aborted")));
      }),
    ]);

    if (!res.ok) {
      const body = await res.text().catch(() => "");
      return { ok: false, error: `Browser Run ${kind} failed (${res.status}): ${capText(body.slice(0, 400))}` };
    }
    const contentType = res.headers.get("content-type") ?? "";
    if (contentType.includes("application/json")) {
      const body = (await res.json().catch(() => null)) as { success?: boolean; result?: unknown; error?: string } | null;
      if (!body) return { ok: false, error: `Browser Run ${kind} returned empty JSON` };
      if (body.success === false) return { ok: false, error: capText(String(body.error ?? "unknown error")) };
      return { ok: true, data: capJson(body.result ?? body) };
    }
    if (kind === "pdf" || kind === "screenshot") {
      const buf = await res.arrayBuffer();
      if (params.saveToStorage && media) {
        const out = await media.put({
          key: params.fileName ?? `${kind}-${Date.now()}`,
          data: buf,
          contentType: kind === "pdf" ? "application/pdf" : "image/png",
        });
        return { ok: true, data: { type: kind, url: out.url, key: out.key, bytes: buf.byteLength } };
      }
      return { ok: true, data: { type: kind, contentType, bytes: buf.byteLength } };
    }
    return { ok: true, data: capText(await res.text().catch(() => "")) };
  }

  async close(): Promise<void> {
    await this.stagehand?.close();
    this.stagehand = undefined;
  }
}

export function stagehandBrowserAdapter(
  env: Pick<Env, "AI" | "BROWSER" | "CHAT_SESSION">,
  options: StagehandAdapterOptions & { media?: MediaAdapter } = {},
): BrowserAdapter {
  const session = new StagehandSession(env, options.gatewayId);
  const media = options.media;

  return {
    async navigate({ url }) {
      const stagehand = await session.ensure();
      await stagehand.page.goto(url);
      return { ok: true };
    },
    async extract({ url, prompt }) {
      const stagehand = await session.ensure();
      await stagehand.page.goto(url);
      const instruction = prompt ?? "Extract the key content of this page";
      const { extraction } = await stagehand.page.extract({ instruction });
      return { data: extraction };
    },
    // Deterministic click/fill delegate to the browser LM via Stagehand act()
    // (natural-language instructions reference the selector; fill injects the
    // value through `variables` so text never becomes part of the prompt).
    async click({ url, selector }) {
      const stagehand = await session.ensure();
      await stagehand.page.goto(url);
      const result = await stagehand.page.act({
        action: selector ? `Click the element matching the selector "${selector}".` : "Click.",
      });
      return { ok: result.success, message: result.message };
    },
    async fill({ url, selector, value }) {
      const stagehand = await session.ensure();
      await stagehand.page.goto(url);
      const result = await stagehand.page.act({
        action: value
          ? `Fill the element matching the selector "${selector ?? ""}" with the provided value, then leave the focus where it is.`
          : `Fill the element matching the selector "${selector ?? ""}".`,
        ...(value ? { variables: { value } } : {}),
      });
      return { ok: result.success, message: result.message };
    },
    // `agentic`: browser-LM task completion on the loaded page (`page.act`).
    async act({ url, prompt }) {
      const stagehand = await session.ensure();
      await stagehand.page.goto(url);
      const result = await stagehand.page.act(prompt ?? "Complete the task described on this page.");
      return { ok: result.success, message: result.message };
    },
    async liveView({ url, expiresInMs }) {
      const stagehand = await session.ensure();
      if (url) await stagehand.page.goto(url);
      return session.liveView(expiresInMs);
    },
    async handoff({ url, instructions, timeoutMs, sessionId }) {
      const stagehand = await session.ensure();
      if (url) await stagehand.page.goto(url);
      return session.handoff(instructions, timeoutMs, sessionId);
    },
    async screenshot({ url, saveToStorage, fileName, signal }) {
      const stagehand = await session.ensure();
      await Promise.race([
        stagehand.page.goto(url),
        new Promise((_, reject) => {
          signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
      ]);
      const buf = await stagehand.page.screenshot({ fullPage: true });
      const data = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer;
      const contentType = "image/png";

      if (!saveToStorage || !media) {
        return { data, contentType };
      }
      const out = await media.put({
        key: fileName ?? `screenshot-${Date.now()}`,
        data,
        contentType,
      });
      return { data, contentType, url: out.url, key: out.key };
    },
    async quickAction({ kind, url, selector, prompt, saveToStorage, fileName, signal }) {
      return session.quickAction(kind, { url, selector, prompt, saveToStorage, fileName }, media, signal);
    },
  };
}