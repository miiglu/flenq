import { describe, it, expect, vi, afterEach } from "vitest";
import { conditionExecutor, delayExecutor, switchExecutor, waitForInboundExecutor } from "../src/executors/logic";
import { httpExecutor } from "../src/executors/http";
import { aiExecutor, budgetMaxTokens, parseContextOverflow, resolveMaxOutputTokens, visionModelFor } from "../src/executors/ai";
import { browserExecutor, classifyChallenge, challengeInText, type ChallengeSnapshot } from "../src/executors/browser";
import { dataExecutor } from "../src/executors/data";
import { chatInputExecutor, chatOutputExecutor } from "../src/executors/chat";
import { mediaExecutor } from "../src/executors/media";
import { webSearchExecutor } from "../src/executors/webSearch";
import type { ExecutorInput } from "../src/types";

const base = {
  nodeId: "n1",
  nodeType: "x",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("conditionExecutor", () => {
  it("evaluates a schema and returns a boolean result", async () => {
    const out = await conditionExecutor(input({
      config: { conditions: { combinator: "and", conditions: [{ operator: { type: "number", operation: "lt" }, leftValue: 5, rightValue: 10 }] } },
    }));
    expect(out.result).toBe(true);
  });

  it("defaults to true when there are no conditions", async () => {
    const out = await conditionExecutor(input({ config: {} }));
    expect(out.result).toBe(true);
  });
});

describe("delayExecutor", () => {
  it("converts seconds to ms", async () => {
    const out = await delayExecutor(input({ config: { amount: 1, unit: "seconds" } }));
    expect(out.waitedMs).toBe(1000);
  });
  it("converts minutes to ms", async () => {
    const out = await delayExecutor(input({ config: { amount: 2, unit: "minutes" } }));
    expect(out.waitedMs).toBe(120_000);
  });
  it("defaults to seconds", async () => {
    const out = await delayExecutor(input({ config: { amount: 3 } }));
    expect(out.waitedMs).toBe(3000);
  });
});

describe("httpExecutor", () => {
  it("performs a fetch and returns parsed JSON", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      headers: new Headers({ "content-type": "application/json" }),
      text: async () => JSON.stringify({ hello: "world" }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await httpExecutor(input({ config: { url: "https://api.example.com/x", method: "GET" } }));
    expect(out).toMatchObject({ status: 200, ok: true });
    expect(out.body).toEqual({ hello: "world" });
    expect(fetchMock).toHaveBeenCalledWith("https://api.example.com/x", expect.objectContaining({ method: "GET" }));
  });

  it("sends stringified JSON body for POST", async () => {
    const fetchMock = vi.fn().mockResolvedValue({ status: 201, ok: true, headers: new Headers(), text: async () => "" });
    vi.stubGlobal("fetch", fetchMock);
    await httpExecutor(input({ config: { url: "https://x", method: "POST", body: { a: 1 }, headers: { "content-type": "application/json" } } }));
    const [url, opts] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://x");
    expect(opts.body).toBe(JSON.stringify({ a: 1 }));
    expect(opts.headers).toEqual({ "content-type": "application/json" });
  });

  it("throws on invalid method", async () => {
    await expect(httpExecutor(input({ config: { url: "https://x", method: "TRACE" } }))).rejects.toThrow(/Unsupported HTTP method/);
  });

  it("throws when url is missing", async () => {
    await expect(httpExecutor(input({ config: {} }))).rejects.toThrow(/Missing required property/);
  });
});

describe("aiExecutor", () => {
  it("fails loudly without an adapter", async () => {
    await expect(aiExecutor(undefined)(input({ config: { operation: "generate" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("calls the adapter and returns text/usage", async () => {
    const gen = vi.fn().mockResolvedValue({ text: "hi", usage: { inputTokens: 3, outputTokens: 2 } });
    const out = await aiExecutor({ generate: gen })(input({ config: { operation: "reason", provider: "claude", model: "claude-x", prompt: "why", temperature: 0.2 } }));
    expect(out.text).toBe("hi");
    expect(gen).toHaveBeenCalledWith(expect.objectContaining({ provider: "claude", model: "claude-x", prompt: "why", temperature: 0.2 }));
  });

  it("forwards a pinned visionModel and drops images when vision is disabled", async () => {
    const gen = vi.fn().mockResolvedValue({ text: "hi" });
    await aiExecutor({ generate: gen })(input({
      config: {
        operation: "generate",
        model: "@cf/meta/llama-3.2-3b-instruct",
        prompt: "look",
        image: [{ url: "/media/media/s/p.png", contentType: "image/png" }],
        visionModel: "@cf/meta/llama-3.2-11b-vision-instruct",
      },
    }));
    expect(gen.mock.calls[0]![0].visionModel).toBe("@cf/meta/llama-3.2-11b-vision-instruct");
    expect(gen.mock.calls[0]![0].images).toHaveLength(1);

    const genNone = vi.fn().mockResolvedValue({ text: "hi" });
    await aiExecutor({ generate: genNone })(input({
      config: {
        operation: "generate",
        model: "@cf/meta/llama-3.2-3b-instruct",
        prompt: "look",
        image: [{ url: "/media/media/s/p.png", contentType: "image/png" }],
        visionModel: "none",
      },
    }));
    expect(genNone.mock.calls[0]![0].images).toEqual([]);
    // The disable marker is forwarded; the adapter keeps the base text model.
    expect(genNone.mock.calls[0]![0].visionModel).toBe("none");
  });
});

describe("visionModelFor override", () => {
  const textModel = "@cf/meta/llama-3.2-3b-instruct";
  const visionDefault = "@cf/meta/llama-3.2-11b-vision-instruct";
  const P = [{ url: "/media/media/s/p.png" }];

  it("keeps a text model for text-only turns", () => {
    expect(visionModelFor(textModel, undefined)).toBe(textModel);
    expect(visionModelFor(textModel, [])).toBe(textModel);
  });

  it("swaps to the default vision model when images are present", () => {
    expect(visionModelFor(textModel, P)).toBe(visionDefault);
  });

  it("honors a pinned visionModel override", () => {
    expect(visionModelFor(textModel, P, "@cf/meta/llama-3.2-11b-vision-instruct")).toBe(visionDefault);
  });

  it("keeps the base model when vision is explicitly off", () => {
    expect(visionModelFor(textModel, P, "none")).toBe(textModel);
    expect(visionModelFor(textModel, P, "off")).toBe(textModel);
    expect(visionModelFor(textModel, P, "disabled")).toBe(textModel);
  });

  it("never touches a BYOK multimodal model", () => {
    expect(visionModelFor("openai/gpt-5.6-terra", P, "")).toBe("openai/gpt-5.6-terra");
    expect(visionModelFor("openai/gpt-5.6-terra", P, "none")).toBe("openai/gpt-5.6-terra");
  });
});

describe("prompt-aware model budget (8007 fix)", () => {
  const _70B = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
  const MISTRAL = "@cf/mistralai/mistral-small-3.1-24b-instruct";

  it("clamps output to context − input − reserve so 70b's full-context maxOutput can never overflow", () => {
    // Realistic concierge prompt (~2911 chars ≈ 728 tokens). The old static
    // table sent max_tokens=24000 (the whole window) — the exact 8007 trigger.
    const prompt = "x".repeat(2911);
    const b = budgetMaxTokens(_70B, resolveMaxOutputTokens(_70B, 0), prompt);
    expect(b.maxTokens).toBeLessThan(24_000);
    // Conservative input estimate (1.25x + reserve) leaves headroom for the
    // provider's own, denser tokenizer count (chars/4 undercounts protocol text).
    expect(b.inputTokens).toBe(Math.ceil((2911 * 1.25) / 4));
    expect(b.maxTokens).toBe(24_000 - 4_096 - b.inputTokens);
    expect(b.roomLeft).toBe(b.maxTokens);
    expect(b.roomLeft).toBeGreaterThan(0);
  });

  it("never exceeds the catalog output ceiling for small prompts", () => {
    // llama-3.2-3b: catalog maxOutput 4096 wins over a huge request.
    const b = budgetMaxTokens("@cf/meta/llama-3.2-3b-instruct", 99_999, "hi");
    expect(b.maxTokens).toBe(4_096);
  });

  it("honors a per-node intent smaller than the model default", () => {
    const b = budgetMaxTokens(_70B, 1000, "hi");
    expect(b.maxTokens).toBe(1000);
  });

  it("throws a clear error when the prompt alone exceeds the window", () => {
    expect(() => budgetMaxTokens(_70B, resolveMaxOutputTokens(_70B, 0), "x".repeat(90_000))).toThrow(/no room for output/i);
    expect(() => budgetMaxTokens(MISTRAL, undefined, "x".repeat(600_000))).toThrow(/no room for output/i);
  });

  it("respects a provider-enforced context override (stale-manifest self-correction)", () => {
    // gemma docs claimed 256K but enforcement is 131072 — an override must win.
    const b = budgetMaxTokens("@cf/google/gemma-4-26b-a4b-it", 16_000, "hi", 131_072);
    expect(b.maxTokens).toBe(16_000);
    // A tiny window with a normal prompt still clamps + reports room correctly.
    const tiny = budgetMaxTokens(_70B, undefined, "hi", 24_000);
    expect(tiny.maxTokens).toBe(24_000 - 4_096 - 1);
  });

  it("trusts a provider-reported input count over our own estimate on retry", () => {
    // A failed request carries the provider's AUTHORITATIVE input count; the
    // retry budget must use it (not the estimate that already failed) so the
    // corrected request is guaranteed to fit.
    const b = budgetMaxTokens(_70B, undefined, "hi", 24_000, 16_946);
    expect(b.inputTokens).toBe(16_946);
    expect(b.maxTokens).toBe(24_000 - 4_096 - 16_946);
    expect(b.roomLeft).toBe(b.maxTokens);
  });

  it("parses the real 70b 8007 enforcer message", () => {
    const msg =
      '{"error":{"message":"This model\'s maximum context length is 24000 tokens. However, you requested 24000 output tokens and your prompt contains 2911 characters (more than 0 characters, which is the upper bound for 0 input tokens). Please reduce the length of the input prompt or the number of requested output tokens."}}';
    expect(parseContextOverflow(msg)).toEqual({ context: 24_000, inputTokens: 2911 });
  });

  it("parses the gemma enforcer message (docs drift: 256K vs enforced 131072)", () => {
    const msg = "This model's maximum context length is 131072 tokens. However, you requested 16000 output tokens and your prompt contains at least 115073 input tokens, for a total of at least 131073 tokens. Please reduce the length of the input prompt or reduce max_tokens.";
    expect(parseContextOverflow(msg)).toEqual({ context: 131_072, inputTokens: 115_073 });
  });

  it("parses the Workers AI 5021 enforcer phrasing (input + max output exceeds window)", () => {
    const msg = "The estimated number of input and maximum output tokens (128587) exceeded this model context window limit (128000)";
    expect(parseContextOverflow(msg)).toEqual({ context: 128_000, totalTokens: 128_587 });
  });

  it("returns null for unrelated errors", () => {
    expect(parseContextOverflow("Missing required property url")).toBeNull();
    expect(parseContextOverflow(new Error("stream timeout"))).toBeNull();
  });
});

describe("browserExecutor", () => {
  it("fails loudly without an adapter", async () => {
    await expect(browserExecutor(undefined)(input({ config: { url: "https://x" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("navigates via adapter for goto", async () => {
    const nav = vi.fn().mockResolvedValue({ ok: true });
    const out = await browserExecutor({ navigate: nav } as never)(input({ config: { url: "https://x", action: "goto" } }));
    expect(out.ok).toBe(true);
    expect(nav).toHaveBeenCalled();
  });

  it("extracts via adapter for ai_extract", async () => {
    const ext = vi.fn().mockResolvedValue({ data: { price: 10 } });
    const out = await browserExecutor({ extract: ext })(input({ config: { url: "https://x", action: "ai_extract", prompt: "get price" } }));
    expect(out.data).toEqual({ price: 10 });
  });

  it("throws when url missing", async () => {
    await expect(browserExecutor(undefined)(input({ config: {} }))).rejects.toThrow(/Missing required property "url"/);
  });

  it("captures a screenshot via the adapter and returns the storage url", async () => {
    const shot = vi.fn().mockResolvedValue({
      data: new Uint8Array([1, 2, 3]).buffer,
      contentType: "image/png",
      url: "/media/media/i/s/screenshot.png",
    });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), screenshot: shot })(input({
      config: { url: "https://x", action: "screenshot", saveToStorage: true },
    }));
    expect(out.url).toContain("screenshot.png");
    expect(shot).toHaveBeenCalledWith(expect.objectContaining({ saveToStorage: true, url: "https://x" }));
  });

  it("persists screenshots by default so chat UIs get a real url (no dead markdown image)", async () => {
    const shot = vi.fn().mockResolvedValue({
      data: new Uint8Array([1, 2, 3]).buffer,
      contentType: "image/png",
      url: "/media/media/shot.png",
    });
    await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), screenshot: shot })(input({
      config: { url: "https://x", action: "screenshot" },
    }));
    expect(shot).toHaveBeenCalledWith(expect.objectContaining({ saveToStorage: true, url: "https://x" }));
  });

  it("fails loudly when screenshot is not implemented", async () => {
    await expect(
      browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }) } as never)(input({
        config: { url: "https://x", action: "screenshot", saveToStorage: true },
      })),
    ).rejects.toThrow(/no screenshot support/i);
  });

  it("clicks via the browser LM when action is click", async () => {
    const click = vi.fn().mockResolvedValue({ ok: true, message: "clicked #submit" });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), click })(input({
      config: { url: "https://x", action: "click", selector: "#submit" },
    }));
    expect(out.ok).toBe(true);
    expect(click).toHaveBeenCalledWith(expect.objectContaining({ url: "https://x", selector: "#submit" }));
  });

  it("fills with the text property via the browser LM", async () => {
    const fill = vi.fn().mockResolvedValue({ ok: true });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), fill })(input({
      config: { url: "https://x", action: "fill", selector: "#email", text: "a@b.c" },
    }));
    expect(out.ok).toBe(true);
    expect(fill).toHaveBeenCalledWith(expect.objectContaining({ url: "https://x", value: "a@b.c", selector: "#email" }));
  });

  it("runs agentic tasks via adapter.act when action is agentic", async () => {
    const act = vi.fn().mockResolvedValue({ ok: true, message: "done" });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), act })(input({
      config: { url: "https://x", action: "agentic", prompt: "book a seat" },
    }));
    expect(out.ok).toBe(true);
    expect(act).toHaveBeenCalledWith(expect.objectContaining({ prompt: "book a seat" }));
  });

  it("mints a live view and emits { type: browser } without requiring a url", async () => {
    const emit = vi.fn();
    const liveView = vi.fn().mockResolvedValue({ url: "https://live.browser.run/x", targetId: "t1", mode: "tab" });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), liveView })(input({
      config: { action: "live_view" },
      emit,
    }));
    expect(out.url).toBe("https://live.browser.run/x");
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "browser", url: "https://live.browser.run/x", targetId: "t1" }));
  });

  it("runs handoff, emits start + complete, and reports success/reason", async () => {
    const emit = vi.fn();
    const handoff = vi.fn().mockResolvedValue({ success: true, reason: "completed", handoffId: "h1" });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), handoff })(input({
      config: { action: "handoff", instructions: "click confirm", timeoutMs: 60000 },
      emit,
    }));
    expect(out.success).toBe(true);
    expect(out.reason).toBe("completed");
    expect(emit).toHaveBeenNthCalledWith(1, expect.objectContaining({ type: "handoff", status: "started", instructions: "click confirm" }));
    expect(emit).toHaveBeenNthCalledWith(2, expect.objectContaining({ type: "handoff", status: "complete", success: true, reason: "completed" }));
  });

  it("passes the chat sessionId into handoff so a chat Approve/Deny can resolve it", async () => {
    const emit = vi.fn();
    const handoff = vi.fn().mockResolvedValue({ success: true, reason: "approved-by-chat", handoffId: "h2" });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), handoff })(input({
      config: { action: "handoff", instructions: "approve the checkout", timeoutMs: 30000 },
      globals: { sessionId: "sess-42" },
      emit,
    }));
    expect(out.success).toBe(true);
    expect(out.reason).toBe("approved-by-chat");
    expect(handoff).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "sess-42" }));
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "handoff", status: "started", sessionId: "sess-42" }));
  });

  it("calls attachTurn with the chat sessionId, default onChallenge, and emit when the adapter exposes it", async () => {
    const emit = vi.fn();
    const attachTurn = vi.fn();
    const nav = vi.fn().mockResolvedValue({ ok: true });
    await browserExecutor({ navigate: nav, extract: async () => ({ data: {} }), attachTurn })(input({
      config: { url: "https://x", action: "goto" },
      globals: { sessionId: "sess-99" },
      emit,
    }));
    expect(attachTurn).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "sess-99", onChallenge: "handoff", emit }));
  });

  it("reads onChallenge from config and forwards it to attachTurn", async () => {
    const emit = vi.fn();
    const attachTurn = vi.fn();
    const nav = vi.fn().mockResolvedValue({ ok: true });
    await browserExecutor({ navigate: nav, extract: async () => ({ data: {} }), attachTurn })(input({
      config: { url: "https://x", action: "goto", onChallenge: "report" },
      globals: { sessionId: "s1" },
      emit,
    }));
    expect(attachTurn).toHaveBeenCalledWith(expect.objectContaining({ onChallenge: "report" }));
  });

  it("throws when click is not implemented", async () => {
    await expect(
      browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }) })(input({
        config: { url: "https://x", action: "click" },
      })),
    ).rejects.toThrow(/no click support/i);
  });

  it("does not auto-mint a live view after a page-loading action (headless default)", async () => {
    const emit = vi.fn();
    const liveView = vi.fn().mockResolvedValue({ url: "https://live.browser.run/goto", targetId: "t1", mode: "tab" });
    const nav = vi.fn().mockResolvedValue({ ok: true });
    const out = await browserExecutor({ navigate: nav, extract: async () => ({ data: {} }), liveView })(input({
      config: { url: "https://x", action: "goto" },
      emit,
    }));
    expect(out.ok).toBe(true);
    expect(nav).toHaveBeenCalled();
    expect(liveView).not.toHaveBeenCalled();
    expect(emit).not.toHaveBeenCalled();
  });

  it("emits a live view alongside a handoff so the human can watch", async () => {
    const emit = vi.fn();
    const liveView = vi.fn().mockResolvedValue({ url: "https://live.browser.run/h", targetId: "t2", mode: "tab" });
    const handoff = vi.fn().mockResolvedValue({ success: true, reason: "completed" });
    await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), liveView, handoff })(input({
      config: { action: "handoff", instructions: "approve" },
      emit,
    }));
    expect(liveView).toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith(expect.objectContaining({ type: "browser", url: "https://live.browser.run/h" }));
  });

  it("never breaks the action when auto-mint fails (best-effort)", async () => {
    const emit = vi.fn();
    const liveView = vi.fn().mockRejectedValue(new Error("add-on not enabled"));
    const nav = vi.fn().mockResolvedValue({ ok: true });
    const out = await browserExecutor({ navigate: nav, extract: async () => ({ data: {} }), liveView })(input({
      config: { url: "https://x", action: "goto" },
      emit,
    }));
    expect(out.ok).toBe(true);
    expect(emit).not.toHaveBeenCalled();
  });

  it("routes quick actions to adapter.quickAction and returns the payload", async () => {
    const quickAction = vi.fn().mockResolvedValue({ ok: true, data: { title: "Cloudflare" } });
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), quickAction })(input({
      config: { url: "https://x", action: "markdown" },
    }));
    expect(out.ok).toBe(true);
    expect(out.data).toEqual({ title: "Cloudflare" });
    expect(quickAction).toHaveBeenCalledWith(expect.objectContaining({ kind: "markdown", url: "https://x" }));
  });

  it("quick actions require a url", async () => {
    const quickAction = vi.fn().mockResolvedValue({ ok: true });
    await expect(
      browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }), quickAction })(input({
        config: { action: "json", prompt: "price" },
      })),
    ).rejects.toThrow(/Missing required property "url"/);
    expect(quickAction).not.toHaveBeenCalled();
  });

  it("surfaces an unknown action as an error result instead of silently extracting", async () => {
    const extract = vi.fn();
    const out = await browserExecutor({ navigate: async () => ({ ok: true }), extract })(input({
      config: { url: "https://x", action: "hover" },
    }));
    expect(out.ok).toBe(false);
    expect(out.error).toMatch(/Unknown browser action "hover"/);
    expect(extract).not.toHaveBeenCalled();
  });

  it("normalizes sloppy model aliases onto real actions", async () => {
    const nav = vi.fn().mockResolvedValue({ ok: true });
    const out = await browserExecutor({ navigate: nav, extract: async () => ({ data: {} }), quickAction: async () => ({ ok: true, data: {} }) })(input({
      config: { url: "https://x", action: "open" },
    }));
    expect(out.ok).toBe(true);
    expect(nav).toHaveBeenCalled();
  });

  it("throws when quickAction is not implemented", async () => {
    await expect(
      browserExecutor({ navigate: async () => ({ ok: true }), extract: async () => ({ data: {} }) })(input({
        config: { url: "https://x", action: "content" },
      })),
    ).rejects.toThrow(/no Quick Action/i);
  });
});

describe("challenge classification", () => {
  const snap = (partial: Partial<ChallengeSnapshot> = {}): ChallengeSnapshot => ({
    href: "https://example.com",
    iframeSrcs: [],
    matchedSelectors: [],
    text: "",
    ...partial,
  });

  it("returns null for a clean page", () => {
    expect(classifyChallenge(snap())).toBeNull();
    expect(classifyChallenge(null)).toBeNull();
  });

  it("detects a Cloudflare challenge page by URL", () => {
    expect(classifyChallenge(snap({ href: "https://example.com/cdn-cgi/challenge-platform/h/b/orchestrate/jsch/v1" }))).toBe("cloudflare");
    expect(classifyChallenge(snap({ href: "https://example.com/__cf_chl_rt_tk=abc" }))).toBe("cloudflare");
  });

  it("classifies Turnstile by iframe source", () => {
    expect(classifyChallenge(snap({ iframeSrcs: ["https://challenges.cloudflare.com/turnstile/f/g/v1/gfw/abc"] }))).toBe("turnstile");
  });

  it("classifies reCAPTCHA / hCaptcha by selector and iframe", () => {
    expect(classifyChallenge(snap({ matchedSelectors: [".g-recaptcha"] }))).toBe("recaptcha");
    expect(classifyChallenge(snap({ matchedSelectors: [".h-captcha"] }))).toBe("hcaptcha");
    expect(classifyChallenge(snap({ iframeSrcs: ["https://www.google.com/recaptcha/api2/anchor"] }))).toBe("recaptcha");
  });

  it("recognizes a generic bot wall from body text", () => {
    expect(classifyChallenge(snap({ text: "Verify you are human. This process is automatic." }))).toBe("bot");
    expect(classifyChallenge(snap({ text: "Just a moment... Enable JavaScript and cookies to continue" }))).toBe("bot");
    expect(classifyChallenge(snap({ matchedSelectors: ["#unknown-wall"] }))).toBe("bot");
  });

  it("classifies a single clean DOM selector (#cf-challenge-running) as cloudflare", () => {
    expect(classifyChallenge(snap({ matchedSelectors: ["#cf-challenge-running"] }))).toBe("cloudflare");
  });

  it("challengeInText flags walls inside stateless text results", () => {
    expect(challengeInText("Verify you are human to continue")).toBe("bot");
    expect(challengeInText("aptcha token")).toBeNull();
    expect(challengeInText("cf_chl_rt_tk")).toBe("cloudflare");
    expect(challengeInText(undefined)).toBeNull();
  });
});

describe("dataExecutor", () => {
  it("stores via adapter", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec1" });
    const out = await dataExecutor({ store, query: async () => ({ rows: [] }) })(input({ config: { operation: "insert", table: "users", values: { v: 1 } } }));
    expect(out.id).toBe("rec1");
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ operation: "insert", table: "users" }));
  });

  it("parses a JSON-string `values` before storing (raw JSON mode)", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec2" });
    await dataExecutor({ store, query: async () => ({ rows: [] }) })(input({
      config: { operation: "insert", table: "users", values: '{"status": 200, "title": "hello"}' },
    }));
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ values: { status: 200, title: "hello" } }));
  });

  it("throws on invalid `values` instead of persisting literal text", async () => {
    const store = vi.fn();
    await expect(
      dataExecutor({ store, query: async () => ({ rows: [] }) })(input({
        config: { operation: "insert", table: "users", values: "x: 5; max-width: 400px; }" },
      })),
    ).rejects.toThrow(/must be valid JSON/);
    expect(store).not.toHaveBeenCalled();
  });

  it("passes an object `values` through unchanged", async () => {
    const store = vi.fn().mockResolvedValue({ id: "rec3" });
    const nested = { user: { name: "Alice", tags: ["a", "b"] }, count: 3 };
    await dataExecutor({ store, query: async () => ({ rows: [] }) })(input({
      config: { operation: "insert", table: "users", values: nested },
    }));
    expect(store).toHaveBeenCalledWith(expect.objectContaining({ values: nested }));
  });

  it("queries via adapter", async () => {
    const query = vi.fn().mockResolvedValue({ rows: [{ a: 1 }] });
    const out = await dataExecutor({ store: async () => ({ id: "" }), query })(input({ config: { operation: "query", sql: "SELECT 1" } }));
    expect(out.rows).toEqual([{ a: 1 }]);
  });
  it("fails loudly without an adapter", async () => {
    await expect(dataExecutor(undefined)(input({ config: { operation: "select" } }))).rejects.toThrow(/adapter not configured/i);
  });
});

describe("chat executors", () => {
  it("chat_input yields channel + message", async () => {
    const out = await chatInputExecutor(input({ config: { channel: "web-chat", message: "hello" } }));
    expect(out).toMatchObject({ channel: "web-chat", message: "hello", sender: "User" });
  });

  it("chat_input prefers the run-input message over config", async () => {
    const out = await chatInputExecutor(input({
      config: { channel: "web-chat", message: "fallback" },
      input: { channel: "whatsapp", message: "inbound message" },
    }));
    expect(out).toMatchObject({ channel: "whatsapp", message: "inbound message" });
  });

  it("chat_output fails loudly without an adapter", async () => {
    await expect(chatOutputExecutor(undefined)(input({ config: { channel: "web-chat", text: "hi" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("chat_output sends via adapter", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "m1" });
    const out = await chatOutputExecutor({ send })(input({ config: { channel: "whatsapp", text: "reply" } }));
    expect(out.messageId).toBe("m1");
    expect(send).toHaveBeenCalledWith({ channel: "whatsapp", sessionId: undefined, text: "reply", media: undefined });
  });

  it("chat_output sends media attachments from a prior node url", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "m2" });
    const out = await chatOutputExecutor({ send })(input({
      config: { channel: "web-chat", text: "here you go", mediaUrl: "/media/media/i1/s1/shot.png", mediaType: "image/png" },
    }));
    expect(send).toHaveBeenCalledWith({
      channel: "web-chat",
      sessionId: undefined,
      text: "here you go",
      media: [{ url: "/media/media/i1/s1/shot.png", contentType: "image/png", kind: "image" }],
    });
    expect(out.media).toHaveLength(1);
  });

  it("chat_output falls back to the inbound message.session_id when globals lack a sessionId", async () => {
    const send = vi.fn().mockResolvedValue({ messageId: "m3", delivered: true });
    const out = await chatOutputExecutor({ send })(input({
      // No globals set + no config.sessionId — session must come from inbound payload.
      config: { channel: "web-chat", text: "reply" },
      input: { event_id: "e1", channel: "web-chat", message: { session_id: "09c54565-sess" } },
    }));
    expect(send).toHaveBeenCalledWith(expect.objectContaining({ channel: "web-chat", sessionId: "09c54565-sess", text: "reply" }));
    expect(out).toMatchObject({ channel: "web-chat", delivered: true });
  });
});

describe("waitForInboundExecutor", () => {
  it("surfaces the inbound event's fields as output", async () => {
    const out = await waitForInboundExecutor(input({
      input: { event_id: "e1", channel: "web-chat", message: "cancel order 1042", payload: { approved: true }, timestamp: 1700000000000 },
    }));
    expect(out).toMatchObject({ event_id: "e1", channel: "web-chat", message: "cancel order 1042", timestamp: 1700000000000 });
    expect(out.payload).toEqual({ approved: true });
  });

  it("returns a pass-all gate result when no inbound event is present", async () => {
    expect(await waitForInboundExecutor(input({}))).toEqual({ matched: true });
  });
});

describe("mediaExecutor", () => {
  it("fails loudly without an adapter", async () => {
    await expect(mediaExecutor(undefined)(input({ config: { operation: "put" } }))).rejects.toThrow(/adapter not configured/i);
  });

  it("puts bytes and returns a storage url/key", async () => {
    const put = vi.fn().mockResolvedValue({ key: "media/i/s/shot.png", url: "/media/media/i/s/shot.png", contentType: "image/png", size: 4 });
    const out = await mediaExecutor({ put, get: async () => null, delete: async () => ({ ok: true }) })(input({
      config: { operation: "put", fileName: "shot", contentType: "image/png", data: "\u0000\u0001\u0002\u0003" },
    }));
    expect(out).toMatchObject({ operation: "put", ok: true, key: "media/i/s/shot.png", contentType: "image/png" });
    expect(out.url).toContain("shot");
  });

  it("puts a bound object as JSON and merges key with fileName extension", async () => {
    const put = vi.fn().mockResolvedValue({ key: "media/i/s/report.txt", url: "/media/media/i/s/report.txt", contentType: "text/plain", size: 15 });
    const out = await mediaExecutor({ put, get: async () => null, delete: async () => ({ ok: true }) })(input({
      config: { operation: "put", key: "report", fileName: ".txt", data: { rows: [{ id: 1 }] } },
    }));
    expect(out).toMatchObject({ operation: "put", ok: true });
    // key (no extension) + fileName ".txt" -> "report.txt"
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ key: "report.txt" }));
    // bound object data is JSON-stringified
    expect(put).toHaveBeenCalledWith(expect.objectContaining({ data: JSON.stringify({ rows: [{ id: 1 }] }) }));
  });

  it("gets bytes by key and decodes text", async () => {
    const bytes = new TextEncoder().encode('{"a":1}').buffer;
    const get = vi.fn().mockResolvedValue({ key: "media/i/s/x.json", data: bytes, contentType: "application/json" });
    const out = await mediaExecutor({ put: async () => ({ key: "", url: "", contentType: "", size: 0 }), get, delete: async () => ({ ok: true }) })(input({
      config: { operation: "get", key: "media/i/s/x.json" },
    }));
    expect(out).toMatchObject({ operation: "get", ok: true, found: true });
    expect(out.data).toEqual({ a: 1 });
  });

  it("reports not found for a missing key", async () => {
    const get = vi.fn().mockResolvedValue(null);
    const out = await mediaExecutor({ put: async () => ({ key: "", url: "", contentType: "", size: 0 }), get, delete: async () => ({ ok: true }) })(input({
      config: { operation: "get", key: "media/i/s/missing.png" },
    }));
    expect(out).toMatchObject({ operation: "get", ok: false, found: false });
  });
});

describe("switchExecutor", () => {
  it("returns the first matching case name", async () => {
    const out = await switchExecutor(input({
      nodeType: "switch",
      config: {
        cases: [
          { name: "approved", condition: { combinator: "and", options: {}, conditions: [
            { leftValue: 50, rightValue: 30, operator: { type: "number", operation: "gt" } },
          ] } },
          { name: "pending", condition: { combinator: "and", options: {}, conditions: [
            { leftValue: 10, rightValue: 99, operator: { type: "number", operation: "lt" } },
          ] } },
        ],
        default: "default",
      },
    }));
    expect(out.match).toBe("approved");
  });

  it("falls back to default when no case matches", async () => {
    const out = await switchExecutor(input({
      nodeType: "switch",
      config: {
        cases: [{ name: "approved", condition: { combinator: "and", options: {}, conditions: [
          { leftValue: 1, rightValue: 99, operator: { type: "number", operation: "gt" } },
        ] } }],
        default: "other",
      },
    }));
    expect(out.match).toBe("other");
  });
});

describe("webSearchExecutor", () => {
  it("normalizes brave results", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ web: { results: [{ title: "T", url: "https://x.com", description: "D" }] } }),
    })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({
      config: { provider: "brave", query: "cats", count: 3, apiKey: "k" },
    }));
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results.length).toBe(1);
    expect(results[0].title).toBe("T");
    expect(results[0].url).toBe("https://x.com");
  });

  it("returns empty when query is missing", async () => {
    const out = await webSearchExecutor((async () => ({ ok: true, json: async () => ({}) })) as unknown as typeof fetch)(
      input({ config: { provider: "brave" } }),
    );
    expect(out.error).toBe("missing query");
    expect(out.results).toEqual([]);
  });

  it("normalizes google results", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ items: [{ title: "G", link: "https://g.com", snippet: "S" }] }),
    })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({
      config: { provider: "google", query: "cats", apiKey: "k", cx: "cx1", count: 3 },
    }));
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results.length).toBe(1);
    expect(results[0].url).toBe("https://g.com");
  });

  it("defaults to the platform provider", async () => {
    const out = await webSearchExecutor((async () => ({ ok: true, text: async () => "", json: async () => ({}) })) as unknown as typeof fetch)(
      input({ config: { query: "cats" } }),
    );
    expect(out.provider).toBe("platform");
  });

  it("parses DuckDuckGo HTML without any key", async () => {
    const html = `<div class="results">
<a class="result__a" href="/l/?uddg=${encodeURIComponent("https://x.com/a")}&rut=1">Title <b>One</b></a>
<a class="result__snippet" href="/l/?uddg=...">A &amp; clear snippet</a>
</div>`;
    const fakeFetch = (async () => ({ ok: true, text: async () => html })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({
      config: { provider: "platform", query: "cats", count: 3 },
    }));
    expect(out.error).toBeUndefined();
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results.length).toBe(1);
    expect(results[0].title).toBe("Title One");
    expect(results[0].url).toBe("https://x.com/a");
    expect(results[0].snippet).toBe("A & clear snippet");
  });

  it("platform uses the engine's managed Google credentials when configured", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ items: [{ title: "G", link: "https://g.com", snippet: "S" }] }),
    })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch, { managedGoogle: { key: "eng-key", cx: "eng-cx" } })(input({
      config: { provider: "platform", query: "cats", count: 3 },
    }));
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results[0].url).toBe("https://g.com");
  });

  it("requires a key for keyed providers", async () => {
    const out = await webSearchExecutor((async () => ({ ok: true, json: async () => ({}) })) as unknown as typeof fetch)(
      input({ config: { provider: "google", query: "cats" } }),
    );
    expect(out.error).toBe("missing api key for google");
  });

  it("parses DuckDuckGo result__title markup and skips pagination", async () => {
    const html = `<div class="results">
<a class="result__title" href="/l/?uddg=${encodeURIComponent("https://x.com/one")}&rut=2">Title <b>A</b>  has  extra    spaces</a>
<div class="result__snippet">First  &amp;  clear</div>
<a class="result__a result--more" href="//duckduckgo.com/?q=next&s=10">Next</a>
<a class="result__check" href="#">Ignore</a>
</div>`;
    const fakeFetch = (async () => ({ ok: true, text: async () => html })) as unknown as typeof fetch;
    const called: string[] = [];
    const wrapped = (async (url: string) => {
      called.push(url);
      return { ok: true, text: async () => html };
    }) as unknown as typeof fetch;
    const out = await webSearchExecutor(wrapped)(input({ config: { provider: "platform", query: "cats", count: 3 } }));
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results.length).toBe(1);
    expect(results[0].title).toBe("Title A has extra spaces");
    expect(results[0].url).toBe("https://x.com/one");
    expect(results[0].snippet).toBe("First & clear");
    expect(called[0]).toContain("html.duckduckgo.com");
  });

  it("scopes DuckDuckGo results by the requested language", async () => {
    const called: string[] = [];
    const fakeFetch = (async (url: string) => {
      called.push(url);
      return {
        ok: true,
        text: async () => `<a class="result__a" href="/l/?uddg=${encodeURIComponent("https://x.com/a")}">T</a>`,
      };
    }) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({ config: { provider: "platform", query: "news", language: "fr" } }));
    expect(called[0]).toContain("kl=fr");
    expect((out.results as unknown[]).length).toBe(1);
  });

  it("reports when the default provider is blocking automated requests", async () => {
    const html = `<html><title>anomaly</title><p>If this is not you, verify you are human to continue.</p></html>`;
    const fakeFetch = (async () => ({ ok: true, text: async () => html })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({ config: { provider: "platform", query: "cats" } }));
    expect(out.error).toContain("blocked automated requests");
    expect(out.results).toEqual([]);
  });

  it("platform provider queries a self-hosted SearXNG endpoint when set", async () => {
    const fakeFetch = (async (url: string) => {
      expect(url).toContain("https://sx.example.com/search");
      expect(url).toContain("format=json");
      return {
        ok: true,
        json: async () => ({ results: [{ title: "S", url: "https://s.com", content: "C" }] }),
      };
    }) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch)(input({
      config: { provider: "platform", query: "cats", endpoint: "https://sx.example.com/search" },
    }));
    const results = out.results as Array<{ title: string; url: string }>;
    expect(results[0]).toEqual({ title: "S", url: "https://s.com", snippet: "C" });
  });

  it("uses the injected Cloudflare Web Search for the platform provider", async () => {
    const calls: unknown[] = [];
    const fakeFetch = (async () => {
      throw new Error("fetch must not run when websearch answers");
    }) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch, {
      websearch: async (req) => {
        calls.push(req);
        return { items: [{ url: "https://c.com", title: "C", description: "D" }] };
      },
    })(input({ config: { provider: "platform", query: "cats", count: 3 } }));
    expect(out.error).toBeUndefined();
    const results = out.results as Array<{ title: string; url: string; snippet: string }>;
    expect(results).toEqual([{ title: "C", url: "https://c.com", snippet: "D" }]);
    // Managed default: Exa sub-provider, no BYOK alias.
    expect(calls).toEqual([{ query: "cats", provider: "exa", limit: 3 }]);
  });

  it("passes searchProvider/byokAlias through and clamps the limit to 10", async () => {
    const calls: Array<Record<string, unknown>> = [];
    const out = await webSearchExecutor(undefined, {
      websearch: async (req) => {
        calls.push(req);
        return { items: [] };
      },
    })(input({ config: { query: "cats", count: 50, searchProvider: "ceramic", byokAlias: "default" } }));
    expect(calls).toEqual([{ query: "cats", provider: "ceramic", limit: 10, byokAlias: "default" }]);
    expect(out.results).toEqual([]);
  });

  it("an explicit SearXNG endpoint wins over the injected websearch", async () => {
    let usedWebsearch = false;
    const fakeFetch = (async (url: string) => {
      expect(url).toContain("format=json");
      return { ok: true, json: async () => ({ results: [{ title: "S", url: "https://s.com", content: "C" }] }) };
    }) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch, {
      websearch: async () => {
        usedWebsearch = true;
        return { items: [] };
      },
    })(input({ config: { query: "cats", endpoint: "https://sx.example.com/search" } }));
    expect(usedWebsearch).toBe(false);
    expect((out.results as unknown[]).length).toBe(1);
  });

  it("falls back to the legacy chain when websearch fails without a BYOK alias", async () => {
    const fakeFetch = (async () => ({
      ok: true,
      json: async () => ({ items: [{ title: "G", link: "https://g.com", snippet: "S" }] }),
    })) as unknown as typeof fetch;
    const out = await webSearchExecutor(fakeFetch, {
      managedGoogle: { key: "k", cx: "cx" },
      websearch: async () => {
        throw new Error("no gateway credits");
      },
    })(input({ config: { query: "cats" } }));
    const results = out.results as Array<{ url: string }>;
    expect(results[0]?.url).toBe("https://g.com");
  });

  it("surfaces websearch errors when an explicit BYOK alias is set", async () => {
    const fakeFetch = (async () => {
      throw new Error("fetch must not run");
    }) as unknown as typeof fetch;
    await expect(
      webSearchExecutor(fakeFetch, {
        websearch: async () => {
          throw new Error("web search 400: alias missing");
        },
      })(input({ config: { query: "cats", byokAlias: "default" } })),
    ).rejects.toThrow("web search 400");
  });
});
