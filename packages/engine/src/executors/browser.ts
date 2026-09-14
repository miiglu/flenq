import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field, requireField } from "./util";

/** Cloudflare Browser Run Quick Actions (stateless HTTP — no CDP session). */
export type QuickActionKind =
  | "content"
  | "markdown"
  | "links"
  | "json"
  | "pdf"
  | "screenshot"
  | "snapshot"
  | "scrape"
  | "accessibilityTree";

/** Kinds of bot-verification / CAPTCHA walls the browser can run into. */
export type ChallengeKind = "cloudflare" | "turnstile" | "recaptcha" | "hcaptcha" | "bot";

/** How the runtime reacts when a challenge is detected after a navigation. */
export type ChallengePolicy = "handoff" | "report" | "abort";

/** Cheap page snapshot the adapter's in-page probe returns for classification. */
export interface ChallengeSnapshot {
  href: string;
  iframeSrcs: string[];
  matchedSelectors: string[];
  text: string;
}

// -- Challenge classification (pure, unit-testable) --------------------------
const CF_CHL_SELECTORS = ["#cf-challenge-running", "#cf-chl-widget-signal", "#challenge-form", "#challenge-body-text", ".cf_chl_opt"];
const TURNSTILE_SELECTORS = ["#turnstile-wrapper"];
const RECAPTCHA_SELECTORS = [".g-recaptcha", "#recaptcha"];
const HCAPTCHA_SELECTORS = [".h-captcha", "#h-captcha"];
const ALL_CHALLENGE_SELECTORS = [...CF_CHL_SELECTORS, ...TURNSTILE_SELECTORS, ...RECAPTCHA_SELECTORS, ...HCAPTCHA_SELECTORS];
/** Invoked inside the page (IIFE string, so `page.evaluate` can run it) to
 *  gather everything `classifyChallenge` needs. */
export const CHALLENGE_PROBE_JS = `(() => {
  const href = location.href || '';
  const iframeSrcs = Array.from(document.querySelectorAll('iframe[src]')).map((f) => (f && f.src) || '').filter(Boolean);
  const matchedSelectors = [];
  for (const s of ${JSON.stringify(ALL_CHALLENGE_SELECTORS)}) {
    if (document.querySelector(s)) matchedSelectors.push(s);
  }
  const text = (document.body ? document.body.innerText || '' : '').slice(0, 4000);
  return { href, iframeSrcs, matchedSelectors, text };
})()`;

const CHALLENGE_TEXT = /verify you are human|attention required|enable javascript and cookies|enable js and cookies|just a moment|checking your browser|captcha|cf_chl|challenges\.cloudflare\.com/i;

/** Classify a page snapshot into a challenge kind (null = no challenge). */
export function classifyChallenge(s: ChallengeSnapshot | null | undefined): ChallengeKind | null {
  if (!s) return null;
  if (/cf_chl|challenge-platform|__cf_chl|cdn-cgi\/challenge/i.test(s.href)) return "cloudflare";
  for (const src of s.iframeSrcs ?? []) {
    if (/challenges\.cloudflare\.com/i.test(src)) return "turnstile";
    if (/recaptcha/i.test(src)) return "recaptcha";
    if (/hcaptcha|captcha/i.test(src)) return "hcaptcha";
  }
  for (const sel of s.matchedSelectors ?? []) {
    if (CF_CHL_SELECTORS.includes(sel)) return "cloudflare";
    if (TURNSTILE_SELECTORS.includes(sel)) return "turnstile";
    if (RECAPTCHA_SELECTORS.includes(sel)) return "recaptcha";
    if (HCAPTCHA_SELECTORS.includes(sel)) return "hcaptcha";
  }
  if ((s.matchedSelectors?.length ?? 0) > 0) return "bot";
  if (typeof s.text === "string" && CHALLENGE_TEXT.test(s.text)) return "bot";
  return null;
}

/** Loose text heuristic for stateless results (Quick Actions) where no DOM
 *  probe is possible — used to notice a challenge wall inside fetched content. */
export function challengeInText(text: string | undefined | null): ChallengeKind | null {
  if (!text) return null;
  if (/verify you are human|just a moment|checking your browser|enable javascript and cookies|enable js and cookies/i.test(text)) return "bot";
  if (/cf_chl|challenge-platform|cdn-cgi\/challenge/i.test(text)) return "cloudflare";
  if (/(challenges\.cloudflare\.com|turnstile)/i.test(text)) return "turnstile";
  if (/recaptcha/i.test(text)) return "recaptcha";
  if (/hcaptcha|captcha/i.test(text)) return "hcaptcha";
  return null;
}

/** Normalizes sloppy/aliased model output onto the real action names. */
const ACTION_ALIASES: Record<string, string> = {
  open: "goto",
  navigate: "goto",
  nav: "goto",
  press: "click",
  type: "fill",
  search: "agentic",
  get: "extract",
  find: "extract",
  extract_data: "extract",
  read: "content",
  read_content: "content",
  to_markdown: "markdown",
  get_links: "links",
  array_links: "links",
  extract_json: "json",
  a11y: "accessibilityTree",
  a11y_tree: "accessibilityTree",
};

/** Actions that need a URL to act on (live_view/handoff can target the session). */
const STAGEHAND_ACTIONS = new Set(["goto", "click", "fill", "extract", "ai_extract", "agentic", "screenshot", "live_view", "handoff"]);
const STAGEHAND_URL_REQUIRED = new Set(["goto", "click", "fill", "extract", "ai_extract", "agentic", "screenshot"]);

/** Registry of Quick Actions the model can invoke. `screenshot` stays a Stagehand
 * action (full-page, storage-aware) so it is intentionally absent here. */
const QUICK_ACTIONS: Record<Exclude<QuickActionKind, "screenshot">, { label: string }> = {
  content: { label: "Get raw page content" },
  markdown: { label: "Read the page as Markdown" },
  links: { label: "Extract the page's links" },
  json: { label: "AI-extract structured JSON (needs prompt)" },
  pdf: { label: "Render the page to a PDF" },
  snapshot: { label: "Multi-format snapshot of the page" },
  scrape: { label: "Scrape elements by CSS selector" },
  accessibilityTree: { label: "Get the page's accessibility tree" },
};
const QUICK_ACTION_KINDS = new Set<QuickActionKind>(["content", "markdown", "links", "json", "pdf", "snapshot", "scrape", "accessibilityTree"]);

const ALL_ACTIONS = [...Object.keys(QUICK_ACTIONS), ...STAGEHAND_ACTIONS];

/** Definitions of what a browser action yields, kept rich for Browser Run wiring. */
export interface BrowserAdapter {
  extract(params: { url: string; selector?: string; prompt?: string; maxSeconds?: number; signal?: AbortSignal }): Promise<{ data: unknown }>;
  navigate(params: { url: string; selector?: string; maxSeconds?: number; signal?: AbortSignal }): Promise<{ ok: true }>;
  /** Deterministic click through the browser LM (`page.act`, Workstream B). */
  click?(params: { url: string; selector?: string; maxSeconds?: number; signal?: AbortSignal }): Promise<{ ok: boolean; message?: string }>;
  /** Deterministic fill through the browser LM (`page.act`, Workstream B). */
  fill?(params: { url: string; selector?: string; value?: string; maxSeconds?: number; signal?: AbortSignal }): Promise<{ ok: boolean; message?: string }>;
  /** Agentic task completion on the loaded page (`page.act`, Workstream B). */
  act?(params: { url: string; prompt?: string; maxSeconds?: number; signal?: AbortSignal }): Promise<{ ok: boolean; message?: string }>;
  /** Mint a Cloudflare Browser Run Live View URL for the current session. */
  liveView?(params: { url?: string; expiresInMs?: number; signal?: AbortSignal }): Promise<{ url?: string; targetId?: string; mode?: string }>;
  /** Human-in-the-loop: pause until a human intervenes in Live View or Approve/
   *  Denies from the chat thread (`sessionId` addresses the decision mailbox). */
  handoff?(params: { url?: string; instructions?: string; timeoutMs?: number; signal?: AbortSignal; sessionId?: string }): Promise<{ success: boolean; reason?: string; handoffId?: string; targetId?: string }>;
  /**
   * Capture a full-page screenshot. Returns raw bytes — the adapter (e.g.
   * apps/engine's stagehand adapter) is responsible for persisting them to R2
   * and attaching `url`/`key` when the block requests storage.
   */
  screenshot?(params: { url: string; selector?: string; maxSeconds?: number; signal?: AbortSignal; saveToStorage?: boolean; fileName?: string }): Promise<{ data: ArrayBuffer; contentType: string; url?: string; key?: string }>;
  /**
   * Run a Cloudflare Browser Run Quick Action (stateless HTTP, no CDP session).
   * The adapter performs the fetch and returns the useful, context-sized payload
   * (`data`) plus an `ok`/`error` — binary results (pdf/screenshot) are reported
   * as metadata unless the adapter stored them, so tool results never blow up
   * the model's context window.
   */
  quickAction?(params: {
    kind: QuickActionKind;
    url: string;
    selector?: string;
    prompt?: string;
    maxSeconds?: number;
    signal?: AbortSignal;
    saveToStorage?: boolean;
    fileName?: string;
  }): Promise<{ ok: boolean; data?: unknown; error?: string }>;
  /**
   * Bind per-turn context (chat session for handoff decisions, live event
   * sink, challenge policy) before the first action of the turn. Keeps method
   * signatures lean — cross-cutting concerns ride on the session, not params.
   */
  attachTurn?(ctx: BrowserTurnContext): void;
}

/** Cross-cutting context the executor hands the adapter once per node run. */
export interface BrowserTurnContext {
  sessionId?: string;
  onChallenge?: ChallengePolicy;
  /** Auto-challenge-handoff budget (0 = adapter default). */
  timeoutMs?: number;
  emit?: (evt: { type: string; [k: string]: unknown }) => void;
}

interface ToolInput {
  adapter: BrowserAdapter;
  config: Record<string, unknown>;
  emit?: ExecutorInput["emit"];
  signal: AbortSignal;
  action: string;
  url: string;
  selector?: string;
  prompt?: string;
  text?: string;
  instructions?: string;
  maxSeconds: number;
  expiresInMs: number;
  timeoutMs: number;
}

/**
 * Browser executor (spec §9.5 / §5.5 — Cloudflare Browser Run). Action registry:
 * the model picks from the catalog's `action` options (plus aliases) and the
 * executor routes to Stagehand (`goto`/`click`/`fill`/`extract`/`agentic`/
 * `live_view`/`handoff`/`screenshot`) or a stateless Quick Action (`content`,
 * `markdown`, `links`, `json`, `pdf`, `snapshot`, `scrape`,
 * `accessibilityTree`). Unknown actions return a clear error object instead of
 * silently falling through to `extract` — so a weak model's invented action is
 * fed straight back to it for recovery.
 */
export const browserExecutor = (adapter: BrowserAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config) => {
      const rawAction = field<string>(config, "action", "goto");
      const action = ACTION_ALIASES[rawAction] ?? rawAction;
      const url = field<string>(config, "url", "");
      const selector = field<string | undefined>(config, "selector", undefined);
      const prompt = field<string | undefined>(config, "prompt", undefined);
      const text = field<string | undefined>(config, "text", undefined);
      const instructions = field<string | undefined>(config, "instructions", undefined);
      // Screenshots default to STORING so the engine mints a real `/media/{key}`
      // URL (Browser Run / Stagehand return raw image bytes, never a URL) — that
      // is what lets a chat UIsurface the shot as an attachment card instead of
      // the model narrating a dead `![](...)` markdown link. Flows that only want
      // byte metadata can opt out with `saveToStorage: false`; adapters without a
      // media binding degrade to the metadata payload either way.
      const saveToStorage = field<boolean>(config, "saveToStorage", true);
      const fileName = field<string | undefined>(config, "fileName", undefined);
      const maxSeconds = field<number>(config, "maxSeconds", 10);
      const expiresInMs = field<number>(config, "expiresInMs", 0);
      const timeoutMs = field<number>(config, "timeoutMs", 0);

      if (STAGEHAND_URL_REQUIRED.has(action)) requireField(config, "url");

      if (!adapter) {
        throw new Error(`Browser adapter not configured — bind the Browser (Stagehand) resource before using ${rawAction}`);
      }

      // Quick Actions are stateless one-shot fetches: they always need a URL,
      // never touch the interactive session, and return instantly.
      if (QUICK_ACTION_KINDS.has(action as QuickActionKind)) {
        if (!adapter.quickAction) throw new Error("Browser adapter has no Quick Action (quickAction) support");
        requireField(config, "url");
        const out = await adapter.quickAction!({
          kind: action as QuickActionKind,
          url,
          selector,
          prompt,
          maxSeconds,
          signal: input.signal,
          saveToStorage,
          fileName,
        });
        return { action, url, ...out };
      }

      const ctx: ToolInput = {
        adapter,
        config,
        emit: input.emit,
        signal: input.signal,
        action,
        url,
        selector,
        prompt,
        text,
        instructions,
        maxSeconds,
        expiresInMs,
        timeoutMs,
      };

      // Default is headless: the node runs in a real remote browser but nothing
      // is minted or streamed unless the flow (or agent) explicitly asks. The
      // model routes to `live_view` to give the user a link on request, and
      // `handoff` mints one best-effort so a human can watch an intervention.
      adapter.attachTurn?.({
        sessionId: typeof input.globals?.sessionId === "string" ? input.globals.sessionId : undefined,
        onChallenge: field<ChallengePolicy>(config, "onChallenge", "handoff"),
        timeoutMs: timeoutMs || undefined,
        emit: input.emit as (evt: { type: string; [k: string]: unknown }) => void,
      });

      // Mint a Live View URL before a human handoff so the operator has a live
      // browser to act in. Best-effort: a missing add-on/local simulator must
      // never break the browser action itself.
      const mintLive = async (): Promise<void> => {
        if (!ctx.adapter.liveView) return;
        try {
          const live = await ctx.adapter.liveView({ signal: ctx.signal });
          ctx.emit?.({ type: "browser", ...live });
        } catch (err) {
          const reason = err instanceof Error ? err.message : String(err);
          input.log?.(`browser: live view unavailable (${reason})`);
        }
      };

      let out: Record<string, unknown>;
      switch (action) {
        case "screenshot":
          if (!ctx.adapter.screenshot) throw new Error("Browser adapter has no screenshot support");
          out = await ctx.adapter.screenshot!({ url, selector, maxSeconds, signal: ctx.signal, saveToStorage, fileName });
          break;
        case "click":
          if (!ctx.adapter.click) throw new Error("Browser adapter has no click support");
          out = await ctx.adapter.click!({ url, selector, maxSeconds, signal: ctx.signal });
          break;
        case "fill":
          if (!ctx.adapter.fill) throw new Error("Browser adapter has no fill support");
          out = await ctx.adapter.fill!({ url, selector, value: text, maxSeconds, signal: ctx.signal });
          break;
        case "agentic":
          if (!ctx.adapter.act) throw new Error("Browser adapter has no agentic (act) support");
          out = await ctx.adapter.act!({ url, prompt, maxSeconds, signal: ctx.signal });
          break;
        case "live_view": {
          if (!ctx.adapter.liveView) throw new Error("Browser adapter has no live view support");
          const live = await ctx.adapter.liveView!({ url: url || undefined, expiresInMs: expiresInMs || undefined, signal: ctx.signal });
          // Emit the minted URL immediately so the editor can open a live card
          // over the canvas while the node is still running.
          ctx.emit?.({ type: "browser", ...live });
          out = live as unknown as Record<string, unknown>;
          break;
        }
        case "handoff":
          if (!ctx.adapter.handoff) throw new Error("Browser adapter has no handoff support");
          // Mint first so the human has something to watch in Live View.
          await mintLive();
          // Session-scoped chat decision mailbox: the chat-side Approve/Deny
          // resolves the wait without the human ever needing the live browser.
          const chatSessionId =
            typeof input.globals?.sessionId === "string" ? input.globals.sessionId : undefined;
          ctx.emit?.({ type: "handoff", status: "started", instructions, timeoutMs: timeoutMs || undefined, sessionId: chatSessionId });
          out = await ctx.adapter.handoff!({ url: url || undefined, instructions, timeoutMs: timeoutMs || undefined, signal: ctx.signal, sessionId: chatSessionId });
          ctx.emit?.({ type: "handoff", status: "complete", success: out.success, reason: out.reason });
          break;
        case "goto":
          out = await ctx.adapter.navigate({ url, selector, maxSeconds, signal: ctx.signal });
          break;
        case "extract":
        case "ai_extract":
          out = await ctx.adapter.extract({ url, selector, prompt, maxSeconds, signal: ctx.signal });
          break;
        default:
          // Surface the mistake to the model instead of silently running
          // extract with the wrong intent.
          return { action, url, ok: false, error: `Unknown browser action "${rawAction}". Available actions: ${ALL_ACTIONS.join(", ")}` };
      }
      return { action, url, ...out };
    });
  };
};