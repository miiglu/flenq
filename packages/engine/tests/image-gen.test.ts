import { describe, it, expect } from "vitest";
import type { AiAdapter } from "../src/executors/ai";
import type { MediaAdapter } from "../src/executors/media";
import type { ExecutorInput } from "../src/types";
import { imageGenExecutor } from "../src/executors/image-gen";

function fakeAi(generateImage?: AiAdapter["generateImage"]): AiAdapter {
  const base: AiAdapter = { generate: async () => ({ text: "x" }) };
  return generateImage ? { ...base, generateImage } : base;
}

function fakeMedia(onPut?: MediaAdapter["put"]): MediaAdapter {
  return {
    put:
      onPut ??
      (async ({ key, data, contentType }) => ({
        key: `media/i1/s1/${key}.png`,
        url: `/media/media/i1/s1/${key}.png`,
        contentType,
        size: data.byteLength ?? 0,
      })),
    get: async () => null,
    delete: async () => ({ ok: true }),
  };
}

const base: ExecutorInput = {
  nodeId: "n1",
  nodeType: "image_gen",
  config: {},
  outputs: {},
  step: (async (_id: string, fn: () => Promise<unknown>) => fn()) as ExecutorInput["step"],
  log: () => {},
  signal: new AbortController().signal,
  globals: { instanceId: "i1", sessionId: "s1" },
};

function input(partial: Partial<ExecutorInput>): ExecutorInput {
  return { ...base, ...partial } as ExecutorInput;
}

describe("imageGenExecutor", () => {
  it("calls the gen provider, stores bytes via the media adapter, and returns a media ref", async () => {
    let seen: unknown;
    let put: unknown;
    const exec = imageGenExecutor(
      fakeAi(async ({ model, prompt }) => {
        seen = { model, prompt };
        return { bytes: new Uint8Array([9, 9, 9]).buffer as ArrayBuffer, contentType: "image/png" };
      }),
      fakeMedia(async ({ key, data, contentType }) => {
        put = { key, data, contentType };
        return { key: `media/i1/s1/${key}.png`, url: `/media/media/i1/s1/${key}.png`, contentType, size: (data as Uint8Array).byteLength ?? 0 };
      }),
    );
    const out = await exec(input({ config: { prompt: "a neon hummingbird" } }));
    expect(seen).toMatchObject({ model: "@cf/black-forest-labs/flux-1-schnell", prompt: "a neon hummingbird" });
    expect(put).toMatchObject({ key: "gen", contentType: "image/png" });
    expect(out).toMatchObject({
      model: "@cf/black-forest-labs/flux-1-schnell",
      url: "/media/media/i1/s1/gen.png",
      key: "media/i1/s1/gen.png",
      contentType: "image/png",
      kind: "image",
      ok: true,
    });
  });

  it("passes a negative prompt through and namespaces the key under the instance/session", async () => {
    let seen: { model?: string; negativePrompt?: string };
    const exec = imageGenExecutor(
      fakeAi(async (p) => {
        seen = p;
        return { bytes: new ArrayBuffer(4), contentType: "image/png" };
      }),
      fakeMedia(),
    );
    const out = await exec(input({ config: { prompt: "logo", negativePrompt: "blurry, low quality" } }));
    expect(seen).toMatchObject({ model: "@cf/black-forest-labs/flux-1-schnell", negativePrompt: "blurry, low quality" });
    expect(out.key).toBe("media/i1/s1/gen.png");
  });

  it("forwards a bindable reference image to edit/img2img-capable models", async () => {
    let seen: { model?: string; images?: { url: string }[] };
    const exec = imageGenExecutor(
      fakeAi(async (p) => {
        seen = p;
        return { bytes: new ArrayBuffer(4), contentType: "image/png" };
      }),
      fakeMedia(),
    );
    await exec(input({ config: { prompt: "place the dog beside the woman", model: "@cf/black-forest-labs/flux-2-klein-4b", image: "/media/media/i1/s1/gen.png" } }));
    expect(seen).toMatchObject({ model: "@cf/black-forest-labs/flux-2-klein-4b", images: [{ url: "/media/media/i1/s1/gen.png" }] });
  });

  it("omits a reference image when none is configured", async () => {
    let seen: { images?: unknown } = {};
    const exec = imageGenExecutor(
      fakeAi(async (p) => {
        seen = p as { images?: unknown };
        return { bytes: new ArrayBuffer(4), contentType: "image/png" };
      }),
      fakeMedia(),
    );
    await exec(input({ config: { prompt: "plain generation" } }));
    expect(seen.images).toBeUndefined();
  });

  it("forwards the inspector's apiKey (Vault secret) for BYOK model providers", async () => {
    let seen: { apiKey?: string } = {};
    const exec = imageGenExecutor(
      fakeAi(async (p) => {
        seen = p as { apiKey?: string };
        return { bytes: new ArrayBuffer(4), contentType: "image/png" };
      }),
      fakeMedia(),
    );
    await exec(input({ config: { prompt: "banner", model: "openai/gpt-image-2", apiKey: "{{ secret:openai_key }}" } }));
    expect(seen.apiKey).toBe("{{ secret:openai_key }}");
  });

  it("falls back to the default model for an unknown/non-catalog id — the 5007 AiError case (e.g. \"stable-diffusion\") never reaches the provider", async () => {
    let seen: { model?: string } = {};
    const exec = imageGenExecutor(
      fakeAi(async (p) => {
        seen = p as { model?: string };
        return { bytes: new ArrayBuffer(4), contentType: "image/png" };
      }),
      fakeMedia(),
    );
    const out = await exec(input({ config: { prompt: "a cat", model: "stable-diffusion" } }));
    expect(seen.model).toBe("@cf/black-forest-labs/flux-1-schnell");
    expect(out.model).toBe("@cf/black-forest-labs/flux-1-schnell");
  });

  it("rejects a run without a prompt", async () => {
    const exec = imageGenExecutor(fakeAi(async () => ({ bytes: new ArrayBuffer(2), contentType: "image/png" })), fakeMedia());
    await expect(exec(input({ config: {} }))).rejects.toThrow(/prompt/i);
  });

  it("rejects when the AI adapter cannot generate images", async () => {
    const exec = imageGenExecutor(fakeAi(undefined), fakeMedia());
    await expect(exec(input({ config: { prompt: "x" } }))).rejects.toThrow(/not configured/i);
  });

  it("rejects when no media adapter is wired", async () => {
    const exec = imageGenExecutor(fakeAi(), undefined);
    await expect(exec(input({ config: { prompt: "x" } }))).rejects.toThrow(/not configured/i);
  });
});