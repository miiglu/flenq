import { describe, it, expect, vi, afterEach } from "vitest";
import { workersAiAdapter, byokAdapter, budgetMaxTokens } from "../src/adapters/ai";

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

  it("parses OpenAI-compat choices[].message.content for gemma-4 and pins thinking off", async () => {
    const ai = fakeAi((_model, inputs) => {
      expect((inputs as { chat_template_kwargs?: { enable_thinking: boolean } }).chat_template_kwargs).toEqual({
        enable_thinking: false,
      });
      return { choices: [{ message: { content: "A gemma answer" } }] };
    });
    const out = await workersAiAdapter(ai).generate({
      model: "@cf/google/gemma-4-26b-a4b-it",
      prompt: "p",
      temperature: 0.7,
    });
    expect(out.text).toBe("A gemma answer");
  });

  it("joins OpenAI-compat content-part arrays (text blocks) into plain text", async () => {
    const ai = fakeAi(() => ({
      choices: [{ message: { content: [{ type: "text", text: "Hello " }, { type: "text", text: "world" }] } }],
    }));
    const out = await workersAiAdapter(ai).generate({
      model: "@cf/google/gemma-4-26b-a4b-it",
      prompt: "p",
      temperature: 0.7,
    });
    expect(out.text).toBe("Hello world");
  });

  it("throws when no model is set", async () => {
    const ai = fakeAi(() => ({}));
    await expect(workersAiAdapter(ai).generate({ model: "", prompt: "p", temperature: 0 })).rejects.toThrow(
      "requires a model",
    );
  });

  it("re-budgets with the provider's own input count and retries once on a 5021 overflow", async () => {
    // The Workers AI 5021 reports input+max-output exceeding the window but in a
    // phrasing the old parser missed, so a fresh mistral chat (catalog maxOutput
    // == context) hard-failed. runWithBudget must recognize it and retry with
    // the authoritative input extracted from the total.
    const MISTRAL = "@cf/mistralai/mistral-small-3.1-24b-instruct";
    const firstBudget = budgetMaxTokens(MISTRAL, undefined, "hi");
    const providerInput = 128_587 - firstBudget.maxTokens;
    const retryBudget = budgetMaxTokens(MISTRAL, undefined, "hi", 128_000, providerInput);
    let call = 0;
    const sent: Array<Record<string, unknown>> = [];
    const ai = fakeAi((_model, inputs) => {
      call++;
      sent.push(inputs as Record<string, unknown>);
      if (call === 1) {
        throw new Error(
          "The estimated number of input and maximum output tokens (128587) exceeded this model context window limit (128000)",
        );
      }
      return { response: "ok" };
    });
    const out = await workersAiAdapter(ai).generate({ model: MISTRAL, prompt: "hi", temperature: 0.7 });
    expect(out.text).toBe("ok");
    expect(call).toBe(2);
    // First attempt: our (conservative) estimate. Retry: the provider's real input,
    // so input + max_tokens can no longer exceed the window.
    expect(sent[0]!.max_tokens).toBe(firstBudget.maxTokens);
    expect(sent[1]!.max_tokens).toBe(retryBudget.maxTokens);
    expect(retryBudget.maxTokens).toBeLessThan(firstBudget.maxTokens);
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

  describe("vision (spec §2.3)", () => {
    afterEach(() => {
      vi.unstubAllGlobals();
    });

    it("swaps a text @cf model to the vision model and sends image_url blocks", async () => {
      const ai = fakeAi(async (model, inputs) => {
        expect(model).toBe("@cf/meta/llama-3.2-11b-vision-instruct");
        const content = (inputs.messages as { content: unknown }[])[0].content as { type: string }[];
        expect(Array.isArray(content)).toBe(true);
        expect(content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
        expect(content[1]).toEqual({ type: "text", text: "What's in this image?" });
        return { response: "A cat." };
      });
      const out = await workersAiAdapter(ai).generate({
        model: "@cf/meta/llama-3.2-3b-instruct",
        prompt: "What's in this image?",
        images: [{ base64: "AAAA", mimeType: "image/png" }],
        temperature: 0.7,
      });
      expect(out.text).toBe("A cat.");
    });

    it("keeps the configured model for text-only prompts", async () => {
      const ai = fakeAi(async (model) => {
        expect(model).toBe("@cf/meta/llama-3.2-3b-instruct");
        return { response: "ok" };
      });
      await workersAiAdapter(ai).generate({ model: "@cf/meta/llama-3.2-3b-instruct", prompt: "p", temperature: 0.5 });
    });

    it("keeps the vision model when it is already selected", async () => {
      const ai = fakeAi(async (model) => {
        expect(model).toBe("@cf/meta/llama-3.2-11b-vision-instruct");
        return { response: "ok" };
      });
      await workersAiAdapter(ai).generate({
        model: "@cf/meta/llama-3.2-11b-vision-instruct",
        prompt: "Describe this",
        images: [{ base64: "AAAA", mimeType: "image/jpeg" }],
        temperature: 0.5,
      });
    });

    it("honors a pinned visionModel override on a text model", async () => {
      const ai = fakeAi(async (model, inputs) => {
        expect(model).toBe("@cf/meta/llama-3.2-11b-vision-instruct");
        const content = (inputs.messages as { content: unknown }[])[0].content as { type: string }[];
        expect(content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
        return { response: "ok" };
      });
      await workersAiAdapter(ai).generate({
        model: "@cf/meta/llama-3.2-3b-instruct",
        prompt: "p",
        images: [{ base64: "AAAA", mimeType: "image/png" }],
        visionModel: "@cf/meta/llama-3.2-11b-vision-instruct",
        temperature: 0.5,
      });
    });

    it("vision off keeps the base model and sends no image blocks", async () => {
      const ai = fakeAi(async (model) => {
        expect(model).toBe("@cf/meta/llama-3.2-3b-instruct");
        return { response: "ok" };
      });
      // The executor already drops images for "none", so the adapter sees none —
      // text-only run on the base model, never swapped.
      await workersAiAdapter(ai).generate({
        model: "@cf/meta/llama-3.2-3b-instruct",
        prompt: "p",
        images: [],
        visionModel: "none",
        temperature: 0.5,
      });
    });

    it("delegates a standalone BYOK vision model to that provider with its own key", async () => {
      const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: "A horse" } }] }) }) as unknown as Response);
      vi.stubGlobal("fetch", fetchMock);
      const ai = fakeAi(async () => {
        throw new Error("must never hit the AI binding for a BYOK vision turn");
      });
      const out = await workersAiAdapter(ai).generate({
        model: "@cf/meta/llama-3.2-3b-instruct",
        prompt: "Describe this",
        images: [{ base64: "AAAA", mimeType: "image/png" }],
        visionModel: "openai/gpt-5.5",
        visionApiKey: "sk-test",
        temperature: 0.7,
      });
      expect(out.text).toBe("A horse");
      const init = fetchMock.mock.calls[0]?.[1] as RequestInit;
      expect(init.headers).toMatchObject({ authorization: "Bearer sk-test" });
      const body = JSON.parse(init.body as string);
      expect(body.model).toBe("gpt-5.5");
      expect(body.messages[0].content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
    });

    it("complains clearly when a BYOK vision model is pinned without a key", async () => {
      const ai = fakeAi(async () => ({ response: "unused" }));
      await expect(
        workersAiAdapter(ai).generate({
          model: "@cf/meta/llama-3.2-3b-instruct",
          prompt: "p",
          images: [{ base64: "AAAA", mimeType: "image/png" }],
          visionModel: "gemini/gemini-3.6-flash",
        }),
      ).rejects.toThrow(/requires an API key/);
    });
  });

  describe("vision stream (spec §2.3)", () => {
    it("sends image_url blocks to the vision model on the stream payload", async () => {
      let seenModel = "";
      const ai = fakeAi(async function* run(model, inputs) {
        seenModel = model;
        const content = (inputs as { messages: { content: unknown }[] }).messages[0].content as { type: string }[];
        expect(content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
        yield { response: "A dog." };
      });
      const out: string[] = [];
      for await (const c of workersAiAdapter(ai).generateStream({
        model: "@cf/meta/llama-3.2-3b-instruct",
        prompt: "Describe this",
        images: [{ base64: "AAAA", mimeType: "image/png" }],
        temperature: 0.7,
      })) {
        if (c.delta) out.push(c.delta);
      }
      expect(seenModel).toBe("@cf/meta/llama-3.2-11b-vision-instruct");
      expect(out.join("")).toBe("A dog.");
    });
  });
});

describe("byokAdapter.generate (vision)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const makeFetch = (body: unknown) =>
    vi.fn(async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Response);

  it("sends OpenAI image_url content blocks", async () => {
    const fetchMock = makeFetch({ choices: [{ message: { content: "A cat" } }] });
    vi.stubGlobal("fetch", fetchMock);
    const out = await byokAdapter("k").generate({
      provider: "openai",
      model: "openai/gpt-5.4-mini",
      prompt: "What is this?",
      images: [{ base64: "AAAA", mimeType: "image/png" }],
      temperature: 0.7,
    });
    expect(out.text).toBe("A cat");
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.messages[0].content[0]).toEqual({ type: "image_url", image_url: { url: "data:image/png;base64,AAAA" } });
    expect(body.messages[0].content[1]).toEqual({ type: "text", text: "What is this?" });
  });

  it("sends Claude base64 image source blocks", async () => {
    const fetchMock = makeFetch({ content: [{ text: "A cat" }] });
    vi.stubGlobal("fetch", fetchMock);
    await byokAdapter("k").generate({
      provider: "claude",
      model: "claude/claude-haiku-4-5",
      prompt: "What is this?",
      images: [{ base64: "AAAA", mimeType: "image/png" }],
      temperature: 0.7,
    });
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.messages[0].content[0]).toEqual({
      type: "image",
      source: { type: "base64", media_type: "image/png", data: "AAAA" },
    });
    expect(body.messages[0].content[1]).toEqual({ type: "text", text: "What is this?" });
  });

  it("sends Gemini inline_data parts", async () => {
    const fetchMock = makeFetch({ candidates: [{ content: { parts: [{ text: "A cat" }] } }] });
    vi.stubGlobal("fetch", fetchMock);
    await byokAdapter("k").generate({
      provider: "gemini",
      model: "gemini/gemini-2.5-flash",
      prompt: "What is this?",
      images: [{ base64: "AAAA", mimeType: "image/png" }],
      temperature: 0.7,
    });
    const body = JSON.parse((fetchMock.mock.calls[0]?.[1] as RequestInit).body as string);
    expect(body.contents[0].parts[0]).toEqual({ inline_data: { mime_type: "image/png", data: "AAAA" } });
    expect(body.contents[0].parts[1]).toEqual({ text: "What is this?" });
  });
});

describe("image_generation (spec §4) — Workers AI", () => {
  const FLUX1 = "@cf/black-forest-labs/flux-1-schnell";
  const FLUX2 = "@cf/black-forest-labs/flux-2-klein-4b";
  const SDXL = "@cf/bytedance/stable-diffusion-xl-lightning";
  const PNG_B64 = Buffer.from("imgdata").toString("base64"); // aW1nZGF0YQ==

  async function collectStream(stream: ReadableStream): Promise<Uint8Array> {
    const reader = stream.getReader();
    const chunks: Uint8Array[] = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) chunks.push(value);
    }
    const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.byteLength;
    }
    return out;
  }

  it("FLUX.1 Schnell: JSON prompt payload only (no seed, no negative_prompt) and decodes { image }", async () => {
    const ai = fakeAi(async (model, inputs) => {
      expect(model).toBe(FLUX1);
      expect(inputs.prompt).toBe("a cyberpunk lizard");
      expect(inputs.seed).toBeUndefined();
      expect(inputs.negative_prompt).toBeUndefined();
      return { image: `data:image/jpeg;base64,${PNG_B64}` };
    });
    const out = await workersAiAdapter(ai).generateImage({ model: FLUX1, prompt: "a cyberpunk lizard", negativePrompt: "blurry" });
    expect(out.contentType).toBe("image/jpeg");
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
  });

  it("FLUX.2: multipart payload even with no reference image; decodes { image }", async () => {
    const ai = fakeAi(async (_model, inputs) => {
      const mp = (inputs as { multipart?: { body?: ReadableStream; contentType?: string } }).multipart;
      expect(mp?.contentType).toMatch(/^multipart\/form-data; /);
      const body = await collectStream(mp!.body!);
      const text = Buffer.from(body).toString("utf8");
      expect(text).toContain('name="prompt"');
      expect(text).toContain("a sunset with a dog");
      return { image: PNG_B64 };
    });
    const out = await workersAiAdapter(ai).generateImage({ model: FLUX2, prompt: "a sunset with a dog", negativePrompt: "blurry" });
    expect(out.contentType).toBe("image/png");
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
  });

  it("FLUX.2: reference image becomes input_image_0 in the multipart body", async () => {
    const ai = fakeAi(async (_model, inputs) => {
      const body = await collectStream((inputs as { multipart?: { body?: ReadableStream } }).multipart!.body!);
      const text = Buffer.from(body).toString("utf8");
      expect(text).toContain('name="input_image_0"');
      expect(text).toContain('filename="ref0"');
      return { image: PNG_B64 };
    });
    const out = await workersAiAdapter(ai).generateImage({
      model: FLUX2,
      prompt: "place the dog beside the woman",
      images: [{ base64: PNG_B64, mimeType: "image/png" }],
    });
    expect(new Uint8Array(out.bytes).byteLength).toBeGreaterThan(0);
  });

  it("SDXL: JSON with negative_prompt and image_b64; consumes a binary ReadableStream", async () => {
    const ai = fakeAi(async (model, inputs) => {
      expect(model).toBe(SDXL);
      expect(inputs.prompt).toBe("p");
      expect(inputs.negative_prompt).toBe("blurry");
      expect(inputs.image_b64).toBe(PNG_B64);
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(new Uint8Array(Buffer.from("imgdata")));
          controller.close();
        },
      });
      return stream;
    });
    const out = await workersAiAdapter(ai).generateImage({
      model: SDXL,
      prompt: "p",
      negativePrompt: "blurry",
      images: [{ base64: PNG_B64, mimeType: "image/png" }],
    });
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
  });

  it("SDXL: no image_b64 when no reference image is supplied", async () => {
    const ai = fakeAi(async (_model, inputs) => {
      expect((inputs as { image_b64?: string }).image_b64).toBeUndefined();
      return new ReadableStream<Uint8Array>({ start(c) { c.close(); } });
    });
    await workersAiAdapter(ai).generateImage({ model: SDXL, prompt: "p" });
  });

  it("throws a descriptive error for an unrecognized result shape", async () => {
    const ai = fakeAi(() => ({ ok: true }));
    await expect(workersAiAdapter(ai).generateImage({ model: FLUX1, prompt: "p" })).rejects.toThrow(/unexpected response format/);
  });

  it("rejects BYOK providers on the Workers AI binding when no key is set", async () => {
    const ai = fakeAi(() => ({ image: PNG_B64 }));
    await expect(workersAiAdapter(ai).generateImage({ model: "openai/gpt-image-2", prompt: "p" })).rejects.toThrow(/requires an API key/);
  });

  it("routes a BYOK keyed image-gen call through the OpenAI path (from the block's apiKey field / Vault)", async () => {
    const ai = fakeAi(() => ({ image: PNG_B64 }));
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: PNG_B64 }] }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    try {
      const out = await workersAiAdapter(ai).generateImage({ model: "openai/gpt-image-2", prompt: "ppp", apiKey: "sk-test" });
      expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
      const url = fetchMock.mock.calls[0]?.[0] as string;
      expect(url).toBe("https://api.openai.com/v1/images/generations");
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("byokAdapter.generateImage", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const PNG_B64 = Buffer.from("imgdata").toString("base64");

  it("OpenAI generations (no reference) → { data: [{ b64_json }] }", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: PNG_B64 }] }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const out = await byokAdapter("k").generateImage({ model: "openai/gpt-image-2", prompt: "a red mug" });
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/images/generations");
  });

  it("OpenAI edits (reference image) → multipart form to /images/edits", async () => {
    const fetchMock = vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ data: [{ b64_json: PNG_B64 }] }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const out = await byokAdapter("k").generateImage({ model: "openai/gpt-image-2", prompt: "make it a winter scene", images: [{ base64: PNG_B64, mimeType: "image/png" }] });
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
    expect(fetchMock.mock.calls[0]?.[0]).toBe("https://api.openai.com/v1/images/edits");
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({ method: "POST" });
  });

  it("Gemini generateContent with responseModalities IMAGE → inlineData bytes", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: PNG_B64 } }] } }] }) }) as unknown as Response);
    vi.stubGlobal("fetch", fetchMock);
    const out = await byokAdapter("k").generateImage({ model: "gemini/gemini-3.1-flash-image", prompt: "a robot" });
    expect(out.contentType).toBe("image/png");
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
    expect(fetchMock.mock.calls[0]?.[0]).toContain("generateContent");
  });

  it("Gemini: reference image rides as an inline_data part", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) ?? "{}");
      expect(body.generationConfig.responseModalities).toEqual(["IMAGE"]);
      expect(body.contents[0].parts[0]).toEqual({ inline_data: { mime_type: "image/png", data: PNG_B64 } });
      expect(body.contents[0].parts[1]).toEqual({ text: "edit it" });
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { mimeType: "image/png", data: PNG_B64 } }] } }] }) } as unknown as Response;
    });
    vi.stubGlobal("fetch", fetchMock);
    const out = await byokAdapter("k").generateImage({ model: "gemini/gemini-3.1-flash-image", prompt: "edit it", images: [{ base64: PNG_B64, mimeType: "image/png" }] });
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array(Buffer.from("imgdata")));
  });

  it("throws for a provider without image generation", async () => {
    await expect(byokAdapter("k").generateImage({ model: "claude/claude-haiku-4-5", prompt: "p" })).rejects.toThrow(/unsupported/);
  });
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

    it("streams gemma-4 text from delta.content picks — parts arrays and string alike", async () => {
      const ai = fakeAi(async function* run() {
        yield { choices: [{ delta: { content: [{ type: "text", text: "The" }] } }] };
        yield { choices: [{ delta: { content: " cat" }, finish_reason: null }] };
        yield { choices: [{ index: 0, message: { content: "!" } }] };
      });
      const out = await collect(ai, "@cf/google/gemma-4-26b-a4b-it");
      expect(out.filter((c) => c.delta).map((c) => c.delta).join("")).toBe("The cat!");
    });

    it("yields gemma-4 CoT from choices[].delta.reasoning", async () => {
      const ai = fakeAi(async function* run() {
        yield { choices: [{ delta: { reasoning: "think harder" } }] };
        yield { choices: [{ delta: { content: "answer" } }] };
      });
      const out = await collect(ai, "@cf/google/gemma-4-26b-a4b-it");
      const text = out.filter((c) => c.delta).map((c) => c.delta).join("");
      const reasoning = out.map((c) => c.reasoningDelta ?? "").join("");
      expect(text).toBe("answer");
      expect(reasoning).toBe("think harder");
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

describe("function calling (native tools)", () => {
  const TOOLS = [
    {
      name: "connect",
      description: "connect two nodes",
      parameters: { type: "object", properties: { source: { type: "string" }, target: { type: "string" } }, required: [] },
    },
  ];

  it("attaches tools for qwen3 (native-chat wire, catalog-verified) and parses Workers `response.tool_calls`", async () => {
    const ai = fakeAi((_model, inputs) => {
      expect(inputs.tools).toBeDefined();
      expect(inputs.tools[0].function.name).toBe("connect");
      // Native bindings never receive tool_choice — the field is OpenAI-compat only.
      expect(inputs.tool_choice).toBeUndefined();
      return { response: "Done", tool_calls: [{ name: "connect", arguments: { source: "s1", target: "t1" } }] };
    });
    const out = await workersAiAdapter(ai).generate({
      provider: "workers-ai",
      model: "@cf/qwen/qwen3-30b-a3b-fp8",
      prompt: "join a to b",
      tools: TOOLS,
    });
    expect(out.text).toBe("Done");
    expect(out.toolCalls).toEqual([{ name: "connect", args: { source: "s1", target: "t1" } }]);
  });

  it("sends tools + tool_choice=required on the OpenAI-compat wire (gemma-4) and parses OpenAI-style message.tool_calls", async () => {
    const ai = fakeAi((_model, inputs) => {
      expect(inputs.tools[0].type).toBe("function");
      expect(inputs.tool_choice).toBe("required");
      return {
        choices: [
          {
            message: {
              content: "",
              tool_calls: [{ id: "call_1", function: { name: "connect", arguments: JSON.stringify({ source: "a", target: "b" }) } }],
            },
          },
        ],
      };
    });
    const out = await workersAiAdapter(ai).generate({
      provider: "workers-ai",
      model: "@cf/google/gemma-4-26b-a4b-it",
      prompt: "join a to b",
      tools: TOOLS,
      toolChoice: "required",
    });
    expect(out.text).toBe("");
    expect(out.toolCalls).toEqual([{ name: "connect", args: { source: "a", target: "b" } }]);
  });

  it("NEVER attaches tools to a non-function-calling model (llama) and answers normally", async () => {
    const ai = fakeAi((_model, inputs) => {
      expect(inputs.tools).toBeUndefined();
      expect(inputs.tool_choice).toBeUndefined();
      return { response: "plain text" };
    });
    const out = await workersAiAdapter(ai).generate({
      provider: "workers-ai",
      model: "@cf/meta/llama-3.2-3b-instruct",
      prompt: "hi",
      tools: TOOLS,
      toolChoice: "required",
    });
    expect(out.text).toBe("plain text");
    expect(out.toolCalls).toBeUndefined();
  });

  it("falls back to a tools-off request when the serving layer rejects `tools`", async () => {
    let calls = 0;
    const ai = fakeAi((_model, inputs) => {
      calls += 1;
      if (calls === 1) {
        expect(inputs.tools).toBeDefined();
        throw new Error("invalid input: Unknown field `tools`");
      }
      expect(inputs.tools).toBeUndefined();
      return { response: "recovered without tools" };
    });
    const out = await workersAiAdapter(ai).generate({
      provider: "workers-ai",
      model: "@cf/qwen/qwen3-30b-a3b-fp8",
      prompt: "hi",
      tools: TOOLS,
    });
    expect(calls).toBe(2);
    expect(out.text).toBe("recovered without tools");
  });

  it("streams OpenAI-compat delta.tool_calls fragments into a finalized tool call on finish", async () => {
    const ai = fakeAi(async function* run() {
      yield { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { name: "connect", arguments: "{\"sou" } }] }, finish_reason: null }] };
      yield { choices: [{ index: 0, delta: { tool_calls: [{ index: 0, function: { arguments: "rce\":\"a\",\"target\":\"b\"}" } }] }, finish_reason: null }] };
      yield { choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }] };
    });
    const out: { toolCalls?: Array<{ name: string; args: Record<string, unknown> }>; finish?: string }[] = [];
    for await (const c of workersAiAdapter(ai).generateStream({ model: "@cf/google/gemma-4-26b-a4b-it", prompt: "join", tools: TOOLS, toolChoice: "required" })) {
      if (c.finish || c.toolCalls) out.push(c as { toolCalls?: Array<{ name: string; args: Record<string, unknown> }>; finish?: string });
    }
    expect(out[out.length - 1]?.finish).toBe("tool_calls");
    expect(out[out.length - 1]?.toolCalls).toEqual([{ name: "connect", args: { source: "a", target: "b" } }]);
  });

  it("captures complete top-level `tool_calls` (Workers binding shape) on a stream chunk", async () => {
    const ai = fakeAi(async function* run() {
      yield { response: "working" };
      yield { tool_calls: [{ name: "connect", arguments: { source: "s", target: "t" } }] };
      yield { response: "", done: true };
    });
    const out: Array<{ toolCalls?: Array<{ name: string; args: Record<string, unknown> }> }> = [];
    for await (const c of workersAiAdapter(ai).generateStream({ model: "@cf/qwen/qwen3-30b-a3b-fp8", prompt: "join", tools: TOOLS })) {
      if (c.toolCalls) out.push(c as { toolCalls?: Array<{ name: string; args: Record<string, unknown> }> });
    }
    expect(out).toHaveLength(1);
    expect(out[0].toolCalls).toEqual([{ name: "connect", args: { source: "s", target: "t" } }]);
  });

  it("streams top-level Workers `tool_calls` as the finalized set even when no chat-completions delta occurs", async () => {
    const ai = fakeAi(async function* run() {
      // Native wire emits text deltas AND, on the terminal picture, a complete
      // tool_calls array (no OpenAI-style delta/tool_calls fragments at all).
      yield { response: "Hello" };
      yield { tool_calls: [{ name: "add_flow", arguments: { name: "Welcome" } }] };
    });
    const collected: { text?: string; toolCalls?: Array<{ name: string; args: Record<string, unknown> }> }[] = [];
    for await (const c of workersAiAdapter(ai).generateStream({ model: "@cf/qwen/qwen3-30b-a3b-fp8", prompt: "add a welcome node", tools: TOOLS })) {
      if (c.text || c.toolCalls) collected.push(c as { text?: string; toolCalls?: Array<{ name: string; args: Record<string, unknown> }> });
    }
    expect(collected.find((c) => c.toolCalls)?.toolCalls).toEqual([{ name: "add_flow", args: { name: "Welcome" } }]);
  });
});
