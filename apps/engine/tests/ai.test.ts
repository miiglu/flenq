import { describe, it, expect, vi } from "vitest";
import { workersAiAdapter } from "../src/adapters/ai";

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
});
