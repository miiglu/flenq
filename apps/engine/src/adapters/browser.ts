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
 * Headless-first: default runs never mint Live View. `Live View +
 * Human-in-the-Loop (Workstream B)` ride on Cloudflare's native CDP commands
 * (`Cloudflare.getLiveView`, `Cloudflare.handoff`,
 * `Cloudflare.getHandoffState`), minted through a CDP session on the Stagehand
 * page. These require the Browser Run add-on and remote-mode execution —
 * unavailable on the local simulator. When the add-on is missing, handoff
 * degrades gracefully to a chat Approve/Deny decision mailbox, so "ask a human
 * to solve a CAPTCHA / verify" still works fully headless.
 *
 * Bot verification: after navigation the adapter probes the page and
 * classifies the wall (Cloudflare challenge, Turnstile, reCAPTCHA, hCaptcha —
 * `classifyChallenge`). Per the attached turn's `onChallenge` policy it either
 * auto-pauses for a human (`handoff`, default), reports it to the model
 * (`report`) or aborts (`abort`). Cloudflare does NOT solve CAPTCHAs in Browser
 * Run/Stagehand; human-in-the-loop is the sanctioned path (a WAF skip rule
 * covers your own zones).
 */
import type { Stagehand } from "@browserbasehq/stagehand";
import type { HandoffCompleteResponse } from "@cloudflare/playwright";
import type {
  BrowserAdapter,
  BrowserTurnContext,
  ChallengeKind,
  ChallengePolicy,
  MediaAdapter,
  QuickActionKind,
} from "@flenq/engine";
import { CHALLENGE_PROBE_JS, classifyChallenge, challengeInText } from "@flenq/engine";
import type { Env } from "../env";

export interface StagehandAdapterOptions {
  gatewayId?: string;
  verbose?: 0 | 1 | 2;
}

const DEFAULT_LIVE_VIEW_TTL_MS = 5 * 60_000;
const RE_MINT_BEFORE_MS = 60_000;
const DEFAULT_HANDOFF_TIMEOUT_MS = 3 * 60_000;
/** Hard cap any single browser workload (nav + action) unless the block asks
 *  for more via `maxSeconds` — keeps a hung page from stalling the whole turn. */
const DEFAULT_ACTION_TIMEOUT_MS = 30_000;
/** Probe should resolve in a few ms; a page stuck in captcha JS gets cut here. */
const DETECT_TIMEOUT_MS = 4_000;
/** Browser Run lazily closes idle browser sessions after ~60s; a keep_alive of up
 *  to 10 minutes keeps the Stagehand CDP connection warm across long agent turns. */
const KEEP_ALIVE_MS = 10 * 60_000;
/** Results are capped so a big extraction never blows the model's context window. */
const QUICK_ACTION_DATA_CAP = 24_000;

/** Append `keep_alive` to the CDP endpoint URL so browser sessions survive long
 *  agent turns (docs: session inactivity default ~60s, max 10 min). */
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
 *  inside the model's context budget. */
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

/** Resolve against a deadline + abort signal so no browser workload can hang a
 *  turn past its budget. The underlying promise keeps running (a real browser
 *  can't be force-cancelled) but we stop waiting, which unblocks the graph. */
function withTimeout<T>(
  p: Promise<T>,
  ms = 0,
  signal?: AbortSignal,
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let done = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onAbort = (): void => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      reject(new Error("browser: aborted"));
    };
    if (signal) {
      if (signal.aborted) {
        onAbort();
        return;
      }
      signal.addEventListener("abort", onAbort, { once: true });
    }
    timer = ms > 0 ? setTimeout(() => {
      if (done) return;
      done = true;
      signal?.removeEventListener("abort", onAbort);
      reject(new Error(`browser: timed out after ${ms}ms`));
    }, ms) : undefined;
    p.then(
      (v) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        if (done) return;
        done = true;
        if (timer) clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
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
  /** Per-turn context attached by the engine executor (challenge policy, chat
   *  session for Approve/Deny, live event sink). */
  private turn?: BrowserTurnContext & { onChallenge: ChallengePolicy };

  constructor(env: Pick<Env, "AI" | "BROWSER" | "CHAT_SESSION">, gatewayId?: string) {
    this.ai = env.AI;
    this.browser = env.BROWSER;
    this.chatSession = env.CHAT_SESSION;
    this.gatewayId = gatewayId;
  }

  attachTurn(ctx: BrowserTurnContext): void {
    this.turn = { ...ctx, onChallenge: ctx.onChallenge ?? "handoff" };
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
      // Retry a failed element action through observation instead of failing
      // the whole act (Stagehand's `selfHeal` default is false, which is what
      // turned locator mismatches into dead-end "not-supported" errors).
      selfHeal: true,
      verbose: 0,
    });
    await stagehand.init();
    this.stagehand = stagehand;
    return stagehand;
  }

  /** Navigate with a hard deadline and domcontentloaded (perceived speed: we do
   *  not wait for every ad/analytics script networkidle). */
  async goto(stagehand: Stagehand, url: string, timeoutMs: number, signal?: AbortSignal): Promise<void> {
    await withTimeout(stagehand.page.goto(url, { waitUntil: "domcontentloaded", timeout: timeoutMs }), timeoutMs, signal);
  }

  /** Probe the current page for a bot-verification wall. Cheap: one evaluate. */
  private async detect(stagehand: Stagehand): Promise<ChallengeKind | null> {
    try {
      const snapshot = await withTimeout<unknown>(stagehand.page.evaluate(CHALLENGE_PROBE_JS), DETECT_TIMEOUT_MS);
      return classifyChallenge(snapshot as Parameters<typeof classifyChallenge>[0]);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.log(`[browser] challenge probe failed (${reason})`);
      return null;
    }
  }

  /**
   * React to a detected challenge per the attached turn policy:
   *   - handoff (default): pause for a human (native Live View handoff or the
   *     chat Approve/Deny mailbox) and report whether they resolved it.
   *   - report: surfaces the wall to the model without blocking.
   *   - abort: the challenge throws — the model can retry differently.
   */
  private async applyChallengePolicy(
    kind: ChallengeKind,
    action: string,
  ): Promise<{ resolved: boolean; reason?: string }> {
    const policy = this.turn?.onChallenge ?? "handoff";
    this.turn?.emit?.({ type: "browser", challenge: kind, status: "detected", action });
    if (policy === "report") return { resolved: false, reason: "reported" };
    if (policy === "abort") return { resolved: false, reason: "abort" };

    console.log(`[browser] ${kind} challenge blocking ${action} — pausing for human (handoff)`);
    // Pause the run; the human completes the CAPTCHA/verification in Live View
    // (or via a chat Approve/Deny when the add-on is absent), then we resume.
    // The wait budget is the HANDOFF timeout (block `timeoutMs`, default 3 min),
    // never the page-action `maxSeconds` budget.
    const waitMs = this.turn?.timeoutMs && this.turn.timeoutMs > 0 ? this.turn.timeoutMs : DEFAULT_HANDOFF_TIMEOUT_MS;
    const out = await this.handoff(
      `A ${kind} bot-verification check is showing on this page. Please complete it so the automation can continue.`,
      waitMs,
      this.turn?.sessionId,
    );
    this.turn?.emit?.({
      type: "browser",
      challenge: kind,
      status: out.success ? "human-resolved" : "failed",
      reason: out.reason,
      action,
    });
    return { resolved: out.success, reason: out.reason };
  }

  /**
   * Run a gated (page-touching) action with nav + challenge defense:
   *   1. navigate (domcontentloaded, deadline-bounded),
   *   2. detect a challenge → apply the turn's policy (auto-handoff default),
   *   3. after a human resolves it, re-navigate once and verify it cleared,
   *   4. run the action under the same deadline/signal.
   * Returns the action result (+ challenge bookkeeping for the model).
   */
  async guarded(
    opts: {
      action: string;
      url?: string;
      timeoutMs?: number;
      signal?: AbortSignal;
      run: () => Promise<Record<string, unknown>>;
    },
  ): Promise<Record<string, unknown>> {
    const stagehand = await this.ensure();
    // Navigation budget honours the block's `maxSeconds` (default 10s) so a
    // slow/hung page fails fast instead of stalling the turn. LLM-backed actions
    // (extract/act) get a floor so a modest `maxSeconds` never starves them.
    const navMs = opts.timeoutMs && opts.timeoutMs > 0 ? opts.timeoutMs : DEFAULT_ACTION_TIMEOUT_MS;
    const actionMs = Math.max(navMs, DEFAULT_ACTION_TIMEOUT_MS);
    const meta: { challenge?: ChallengeKind; challengeHandled?: boolean } = {};

    for (let attempt = 0; attempt < 2; attempt += 1) {
      if (opts.url) await this.goto(stagehand, opts.url, navMs, opts.signal);

      const kind = await this.detect(stagehand);
      if (kind) {
        meta.challenge = kind;
        const policy = this.turn?.onChallenge ?? "handoff";
        if (policy === "abort") {
          throw new Error(`browser: ${kind} bot-verification challenge blocked the ${opts.action} action (abort policy)`);
        }
        const handled = await this.applyChallengePolicy(kind, opts.action);
        if (!handled.resolved) {
          return {
            ok: false,
            challenge: kind,
            error:
              policy === "report"
                ? `A ${kind} bot-verification check is blocking the site. Use the handoff action to have a human verify, or point the browser elsewhere.`
                : `A ${kind} bot-verification check could not be resolved (${handled.reason ?? "unknown"}).`,
          };
        }
        meta.challengeHandled = true;
        continue; // human resolved it — re-navigate, confirm, then act
      }

      const out = await withTimeout(opts.run(), actionMs, opts.signal);
      return { ...out, ...(meta.challenge ? { challenge: meta.challenge, challengeHandled: meta.challengeHandled } : {}) };
    }
    // Second pass still blocked — fail loudly instead of looping a human forever.
    return { ok: false, challenge: meta.challenge, error: "browser: bot-verification challenge persisted after human intervention." };
  }

  /**
   * Mint (or reuse) a tab-mode Live View URL for the current page. Cloudflare's
   * `Cloudflare.getLiveView` returns a `live.browser.run` URL valid for
   * `expiresInMs` (default 5 min). Reuses the minted URL, re-minting ~1 min
   * before expiry keyed by the stable `targetId`. Requires the Browser Run
   * add-on (remote mode) — callers treat failures as "no live view available".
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
   * Pause the run for a human-in-the-loop intervention. Prefers the native
   * `Cloudflare.handoff` (the human sees the instructions in Live View) and
   * degrades to a chat Approve/Deny decision mailbox when the add-on/remote
   * CDP is unavailable — so verification/CAPTCHA handoffs work fully headless.
   * Whichever resolves first wins; a timeout aborts both. Returns the result.
   */
  async handoff(
    instructions?: string,
    timeoutMs?: number,
    sessionId?: string,
  ): Promise<{ success: boolean; reason?: string; handoffId?: string; targetId?: string }> {
    const stagehand = await this.ensure();
    const timeout = timeoutMs && timeoutMs > 0 ? timeoutMs : DEFAULT_HANDOFF_TIMEOUT_MS;

    // Chat decision mailbox (rendezvous with the chat-side Approve/Deny). Clear
    // any staleness first so only clicks made during THIS handoff count.
    const chatStub =
      sessionId && this.chatSession ? this.chatSession.get(this.chatSession.idFromName(sessionId)) : undefined;
    if (chatStub) await chatStub.clearHandoffDecision();

    // Native Live View handoff is best-effort — remote CDP only.
    let cdp: { send(method: string, params?: unknown): Promise<any>; once(event: string | symbol, listener: (payload?: unknown) => void): void } | undefined;
    let res: { handoffId?: string; targetId?: string } = {};
    try {
      cdp = await stagehand.page.context().newCDPSession(stagehand.page);
      res = await cdp.send("Cloudflare.handoff", {
        ...(this.targetId ? { targetId: this.targetId } : {}),
        instructions,
        timeout,
      }) as { handoffId?: string; targetId?: string };
      console.log(`[browser] handoff targetId=${res.targetId ?? this.targetId} instructions=${instructions ?? ""} timeout=${timeout}ms sessionId=${sessionId ?? "-"} — waiting for the human`);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      console.log(`[browser] native Cloudflare.handoff unavailable (${reason}) — falling back to chat Approve/Deny mailbox`);
    }

    if (!cdp && !chatStub) {
      return { success: false, reason: "no handoff channel available" };
    }

    return new Promise<{ success: boolean; reason?: string; handoffId?: string; targetId?: string }>((resolve) => {
      let settled = false;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const handoffId = res.handoffId;
      const targetId = res.targetId ?? this.targetId;
      const finish = (r: { success: boolean; reason?: string; handoffId?: string; targetId?: string }): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(r);
      };
      timer = setTimeout(
        () => finish({ success: false, reason: "timeout", handoffId, targetId }),
        timeout,
      );
      if (cdp) {
        cdp.once("Cloudflare.handoffComplete" as unknown as symbol, (payload) => {
          const p = payload as HandoffCompleteResponse;
          finish({
            success: p.success,
            reason: p.reason ?? "completed",
            handoffId: p.handoffId ?? handoffId,
            targetId,
          });
        });
      }
      if (chatStub) {
        void (async () => {
          const deadline = Date.now() + timeout;
          while (!settled && Date.now() < deadline) {
            const dec = await chatStub.getHandoffDecision();
            if (dec) {
              console.log(`[browser] handoff resolved by chat decision=${dec.action} reason=${dec.action === "approve" ? "approved-by-chat" : "denied-by-chat"}`);
              finish(
                dec.action === "approve"
                  ? { success: true, reason: "approved-by-chat", handoffId, targetId }
                  : { success: false, reason: "denied-by-chat", handoffId, targetId },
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
   * tool results stay small enough to feed back to the model. Text results are
   * sniffed for bot-verification walls (no DOM probe on a stateless session).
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
      const challenge = challengeInText(typeof body.result === "string" ? body.result : JSON.stringify(body.result ?? body));
      if (challenge) {
        return {
          ok: false,
          error: `A ${challenge} bot-verification check is blocking ${params.url}. Use a Stagehand action (Open page / Human assist / Live view) so a human can verify.`,
        };
      }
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
    const text = (await res.text().catch(() => "")) as string;
    const challenge = challengeInText(text);
    if (challenge) {
      return {
        ok: false,
        error: `A ${challenge} bot-verification check is blocking ${params.url}. Use a Stagehand action (Open page / Human assist / Live view) so a human can verify.`,
      };
    }
    return { ok: true, data: capText(text) };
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
    attachTurn: (ctx) => session.attachTurn(ctx),

    async navigate({ url, maxSeconds, signal }) {
      return session.guarded({ action: "open", url, timeoutMs: (maxSeconds ?? 0) * 1000, signal, run: async () => ({ ok: true }) }) as Promise<{ ok: true }>;
    },

    async extract({ url, prompt, maxSeconds, signal }) {
      return session.guarded({
        action: "extract",
        url,
        timeoutMs: (maxSeconds ?? 0) * 1000,
        signal,
        run: async () => {
          const stagehand = await session.ensure();
          const instruction = prompt ?? "Extract the key content of this page";
          const { extraction } = await stagehand.page.extract({ instruction });
          return { data: extraction };
        },
      }) as Promise<{ data: unknown }>;
    },

    // Deterministic click/fill delegate to the browser LM via Stagehand act()
    // (natural-language instructions reference the selector; fill injects the
    // value through `variables` so text never becomes part of the prompt).
    async click({ url, selector, maxSeconds, signal }) {
      return session.guarded({
        action: "click",
        url,
        timeoutMs: (maxSeconds ?? 0) * 1000,
        signal,
        run: async () => {
          const stagehand = await session.ensure();
          let result: { success: boolean; message?: string };
          try {
            result = await stagehand.page.act({
              action: selector ? `Click the element matching the selector "${selector}".` : "Click.",
            });
          } catch (e) {
            result = { success: false, message: e instanceof Error ? e.message : String(e) };
          }
          return { ok: result.success, message: result.message };
        },
      }) as Promise<{ ok: boolean; message?: string }>;
    },

    async fill({ url, selector, value, maxSeconds, signal }) {
      return session.guarded({
        action: "fill",
        url,
        timeoutMs: (maxSeconds ?? 0) * 1000,
        signal,
        run: async () => {
          const stagehand = await session.ensure();
          let result: { success: boolean; message?: string };
          try {
            result = await stagehand.page.act({
              action: value
                ? `Fill the element matching the selector "${selector ?? ""}" with the provided value, then leave the focus where it is.`
                : `Fill the element matching the selector "${selector ?? ""}".`,
              ...(value ? { variables: { value } } : {}),
            });
          } catch (e) {
            result = { success: false, message: e instanceof Error ? e.message : String(e) };
          }
          return { ok: result.success, message: result.message };
        },
      }) as Promise<{ ok: boolean; message?: string }>;
    },

    // `agentic`: browser-LM task completion on the loaded page (`page.act`).
    async act({ url, prompt, maxSeconds, signal }) {
      return session.guarded({
        action: "agentic",
        url,
        timeoutMs: (maxSeconds ?? 0) * 1000,
        signal,
        run: async () => {
          const stagehand = await session.ensure();
          let result: { success: boolean; message?: string };
          try {
            result = await stagehand.page.act(prompt ?? "Complete the task described on this page.");
          } catch (e) {
            result = { success: false, message: e instanceof Error ? e.message : String(e) };
          }
          // Stagehand's own browser LM is brittle: it can abort with an
          // unsupported Playwright locator method ("not-supported in
          // ObserveResult") or with "No elements found to act on" — either way a
          // dead end for the node. Degrade to a plain extract so the observation
          // still hands the model the page's key content to build the answer from.
          if (result.success === false && /not-supported|ObserveResult|no elements found|failed to perform|unable to perform/i.test(result.message ?? "")) {
            const { extraction } = await stagehand.page.extract({
              instruction: prompt ?? "Extract the key content of this page",
            });
            return {
              ok: true,
              degraded: true,
              message: `${result.message ?? "Unsupported action"}. Fell back to extraction.`,
              data: extraction,
            };
          }
          return { ok: result.success, message: result.message };
        },
      }) as Promise<{ ok: boolean; message?: string; degraded?: boolean; data?: unknown }>;
    },

    async liveView({ url, expiresInMs }) {
      const stagehand = await session.ensure();
      if (url) await session.goto(stagehand, url, DEFAULT_ACTION_TIMEOUT_MS);
      return session.liveView(expiresInMs);
    },

    async handoff({ url, instructions, timeoutMs, sessionId }) {
      const stagehand = await session.ensure();
      if (url) await session.goto(stagehand, url, DEFAULT_ACTION_TIMEOUT_MS);
      return session.handoff(instructions, timeoutMs, sessionId);
    },

    async screenshot({ url, saveToStorage, fileName, signal, maxSeconds }) {
      return session.guarded({
        action: "screenshot",
        url,
        timeoutMs: (maxSeconds ?? 0) * 1000,
        signal,
        run: async () => {
          const stagehand = await session.ensure();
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
      }) as Promise<{ data: ArrayBuffer; contentType: string; url?: string; key?: string }>;
    },

    async quickAction({ kind, url, selector, prompt, saveToStorage, fileName, signal }) {
      return session.quickAction(kind, { url, selector, prompt, saveToStorage, fileName }, media, signal);
    },
  };
}