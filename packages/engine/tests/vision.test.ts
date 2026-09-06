import { describe, it, expect } from "vitest";
import { DEFAULT_VISION_MODEL, type AiAdapter } from "../src/executors/ai";
import type { ExecutorInput } from "../src/types";
import { visionExecutor } from "../src/executors/vision";

function fakeAdapter(onGenerate: (p: { model: string; prompt: string; images?: Array<{ url?: string; base64?: string }> }) => { text: string }): AiAdapter {
  return { generate: async (p) => onGenerate(p as never) };
}

const base: ExecutorInput = {
  nodeId: "n1",
  nodeType: "vision",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

describe("visionExecutor", () => {
  it("analyzes an image URL via the adapter and returns a description", async () => {
    let seen: unknown;
    const exec = visionExecutor(
      fakeAdapter((p) => {
        seen = p;
        return { text: "A red car on a dirt road at sunset." };
      }),
    );
    const out = await exec(
      input({ config: { imageUrl: "/media/media/i1/s1/1.png", question: "What do you see? A make, model and color" } }),
    );
    expect(out.description).toBe("A red car on a dirt road at sunset.");
    expect(seen).toMatchObject({
      model: DEFAULT_VISION_MODEL,
      prompt: "What do you see? A make, model and color",
      images: [{ url: "/media/media/i1/s1/1.png" }],
    });
    expect(out.imageUrl).toBe("/media/media/i1/s1/1.png");
  });

  it("defaults the model to the vision model and a stock question when not provided", async () => {
    let seen: unknown;
    const exec = visionExecutor(
      fakeAdapter((p) => {
        seen = p;
        return { text: "series of dashboard screenshots" };
      }),
    );
    const out = await exec(input({ config: { imageUrl: "https://img.test/dash.png" } }));
    expect(out.description).toBe("series of dashboard screenshots");
    expect(seen).toMatchObject({ model: DEFAULT_VISION_MODEL });
    expect((seen as { prompt: string }).prompt.length).toBeGreaterThan(0);
  });

  it("rejects a run without an image reference with a clear error", async () => {
    const exec = visionExecutor(fakeAdapter(() => ({ text: "x" })));
    await expect(exec(input({ config: { question: "anything" } }))).rejects.toThrow(/needs an image/i);
  });
});