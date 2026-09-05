import { describe, it, expect, vi, afterEach } from "vitest";
import { workersAiAdapter, byokAdapter } from "../src/adapters/ai";

function sseResponse(body: string): Response {
  return {
    ok: true,
    status: 200,
    text: async () => body,
  } as unknown as Response;
}

function sseErrorResponse(status: number, body: string): Response {
  return {
    ok: false,
    status,
    text: async () => body,
  } as unknown as Response;
}

function fakeAi(impl: (model: string, inputs: Record<string, unknown>, options?: unknown) => unknown) {
  return {
    aiGatewayLogId: "gw-1",
    run: async (model: string, inputs: Record<string, unknown>, options?: unknown) =>
      impl(model, inputs, options),
  } as unknown as Ai;
}

describe("workersAiAdapter", () => {
  it("generates text from the AI binding's response", async () => {
    const ai = fakeAi((_model, inputs) => {
      expect(inputs.temperature).toBe(0.3);
      return { response: ["Hello ", "world"] };
    });
    const out = await workersAiAdapter(ai).generate({
      provider: "workers-ai",
      model: "@cf/meta/llama-3.1-8b-instruct",
      prompt: "Say hi",
      temperature: 0.3,
    });
    expect(out.text).toBe("Hello world");
  });

  it("falls back to text when response is absent", async () => {
    const ai = fakeAi(() => ({ text: "plain" }));
    const out = await workersAiAdapter(ai).generate({ model: "m", prompt: "p", temperature: 0.7 });
    expect(out.text).toBe("plain");
  });

  it("throws when no model is set", async () => {
    const ai = fakeAi(() => ({}));
    await expect(workersAiAdapter(ai).generate({ model: "", prompt: "p", temperature: 0 })).rejects.toThrow(
      "requires a model",
    );
  });

  it("joins an array response into a string", async () => {
    const ai = fakeAi(() => ({ response: ["a", "b", "c"] }));
    const out = await workersAiAdapter(ai).generate({ model: "m", prompt: "p", temperature: 0.2 });
    expect(out.text).toBe("abc");
  });

  it("routes through AI Gateway when a gateway id is set", async () => {
    const ai = fakeAi((_model, _inputs, options) => {
      const gateway = (options as { gateway?: { id?: string } } | undefined)?.gateway;
      expect(gateway?.id).toBe("flenq-gateway");
      return { response: "cached" };
    });
    const out = await workersAiAdapter(ai, "flenq-gateway", { cacheTtl: 300 }).generate({
      model: "m",
      prompt: "p",
      temperature: 0,
    });
    expect(out.text).toBe("cached");
  });

  it("omits the gateway when no id is set", async () => {
    const ai = fakeAi((_model, _inputs, options) => {
      expect((options as { gateway?: unknown } | undefined)?.gateway).toBeUndefined();
      return { response: "direct" };
    });
    const out = await workersAiAdapter(ai).generate({ model: "m", prompt: "p", temperature: 0 });
    expect(out.text).toBe("direct");
  });

  it("propagates an abort signal into the binding options", async () => {
    let captured: unknown;
    const controller = new AbortController();
    const ai = fakeAi((_model, _inputs, options) => {
      captured = options;
      return { response: "x" };
    });
    await workersAiAdapter(ai).generate({ model: "m", prompt: "p", temperature: 0, signal: controller.signal });
    expect((captured as { signal?: AbortSignal }).signal).toBe(controller.signal);
  });

  describe("generateStream", () => {
    const collect = async (
      ai: Ai,
      model = "@cf/meta/llama-3.2-3b-instruct",
    ): Promise<{ delta: string; text?: string; reasoningDelta?: string }[]> => {
      const out: { delta: string; text?: string; reasoningDelta?: string }[] = [];
      for await (const c of workersAiAdapter(ai).generateStream({ model, prompt: "hi", temperature: 0.7 })) {
        out.push(c as { delta: string; text?: string; reasoningDelta?: string });
      }
      return out;
    };

    it("streams text from Workers AI SSE response chunks", async () => {
      const ai = fakeAi(async function* run() {
        yield { response: "Hello" };
        yield { response: " world" };
      });
      const out = await collect(ai);
      expect(out.map((c) => c.delta).join("")).toBe("Hello world");
    });

    it("streams text from OpenAI-compat choices[].delta.content chunks", async () => {
      const ai = fakeAi(async function* run() {
        yield { choices: [{ delta: { content: "Hi" } }] };
        yield { choices: [{ delta: { content: " there" } }] };
      });
      const out = await collect(ai);
      expect(out.map((c) => c.delta).join("")).toBe("Hi there");
    });

    it("streams text from array-of-token-objects chunks (the 0..527 shape)", async () => {
      const ai = fakeAi(async function* run() {
        yield [{ response: "A" }, { response: "B" }, { text: "C" }];
        yield [{ response: "D" }];
      });
      const out = await collect(ai);
      // Array chunks may be emitted as one delta per chunk (joined) — the assert
      // is on the accumulated string, which is what matters downstream.
      expect(out.map((c) => c.delta).join("")).toBe("ABCD");
    });

    it("skips empty/role/finish chunks but keeps real text", async () => {
      const ai = fakeAi(async function* run() {
        yield { choices: [{ delta: { role: "assistant" }, finish_reason: null }] };
        yield { response: "Real" };
        yield { choices: [{ delta: {}, finish_reason: "stop" }] };
      });
      const out = await collect(ai);
      expect(out.map((c) => c.delta).join("")).toBe("Real");
    });

    it("yields reasoning separately without leaking into text", async () => {
      const ai = fakeAi(async function* run() {
        yield { reasoning: "think" };
        yield { response: "answer" };
      });
      const out = await collect(ai);
      const text = out.filter((c) => c.delta).map((c) => c.delta).join("");
      const reasoning = out.map((c) => c.reasoningDelta ?? "").join("");
      expect(text).toBe("answer");
      expect(reasoning).toBe("think");
    });
  });
});

describe("byokAdapter.generateStream (SSE)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const collect = async (
    provider: string,
    model: string,
    body: string,
  ): Promise<{ delta: string; reasoningDelta?: string }[]> => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => sseResponse(body));
    vi.stubGlobal("fetch", fetchMock);
    const out: { delta: string; reasoningDelta?: string }[] = [];
    for await (const c of byokAdapter("k").generateStream({ provider, model, prompt: "hi", temperature: 0.7 })) {
      if (c.delta || c.reasoningDelta) out.push(c as { delta: string; reasoningDelta?: string });
    }
    return out;
  };

  it("streams OpenAI chat.completion.chunk frames until [DONE]", async () => {
    const body = [
      'data: {"choices":[{"index":0,"delta":{"role":"assistant"},"finish_reason":null}]}',
      'data: {"choices":[{"index":0,"delta":{"content":"Hello"},"finish_reason":null}]}',
      'data: {"choices":[{"index":0,"delta":{"content":" world"},"finish_reason":null}]}',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
      "data: [DONE]",
      "",
    ].join("\n");
    const out = await collect("openai", "openai/gpt-4o-mini", body);
    expect(out.map((c) => c.delta).join("")).toBe("Hello world");
  });

  it("flags an output-cap cut (finish_reason=length) but still streams the prefix", async () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const body = [
      'data: {"choices":[{"index":0,"delta":{"content":"trunc"},"finish_reason":null}]}',
      'data: {"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}',
      "data: [DONE]",
      "",
    ].join("\n");
    const out = await collect("openai", "openai/gpt-4o-mini", body);
    expect(out.map((c) => c.delta).join("")).toBe("trunc");
    expect(logSpy).toHaveBeenCalledWith(expect.stringContaining("finish=length"));
  });

  it("streams Claude content_block_delta text_delta and thinking_delta events", async () => {
    const body = [
      'event: message_start\ndata: {"type":"message_start","message":{"id":"m1"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"thinking_delta","thinking":"hmm"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"Hi"}}',
      'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":" there"}}',
      'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}',
      'event: message_stop\ndata: {"type":"message_stop"}',
      "",
    ].join("\n");
    const out = await collect("claude", "claude/claude-sonnet-4-6", body);
    expect(out.map((c) => c.delta).join("")).toBe("Hi there");
    expect(out.map((c) => c.reasoningDelta ?? "").join("")).toBe("hmm");
  });

  it("streams Gemini parts[].text chunks (skipping thoughtSignature-only parts)", async () => {
    const body = [
      'data: {"candidates":[{"content":{"parts":[{"text":"1"}]},"finishReason":"","index":0}]}',
      'data: {"candidates":[{"content":{"parts":[{"text":"+1"}]},"finishReason":"","index":0}]}',
      'data: {"candidates":[{"content":{"parts":[{"thoughtSignature":"sig"}]},"finishReason":"STOP","index":0}]}',
      "",
    ].join("\n");
    const out = await collect("gemini", "gemini/gemini-2.5-flash", body);
    expect(out.map((c) => c.delta).join("")).toBe("1+1");
  });

  it("throws on a non-OK SSE response", async () => {
    const fetchMock = vi.fn(async () => sseErrorResponse(401, "unauthorized"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(
      (async () => {
        for await (const _c of byokAdapter("k").generateStream({ provider: "openai", model: "openai/gpt-4o-mini", prompt: "hi", temperature: 0.7 })) {
          // consume
        }
      })(),
    ).rejects.toThrow(/401/);
  });

  it("throws for an unsupported BYOK provider", async () => {
    await expect(
      (async () => {
        for await (const _c of byokAdapter("k").generateStream({ provider: "replicate", model: "replicate/x", prompt: "hi", temperature: 0.7 })) {
          // consume
        }
      })(),
    ).rejects.toThrow(/Streaming unsupported/);
  });
});
