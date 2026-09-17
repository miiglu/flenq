import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field, requireField } from "./util";
import type { MediaAdapter } from "./media";
import type { AiAdapter, MediaRef } from "./ai";
import { IMAGE_GEN_MODELS_ALL } from "@flenq/shared";

/** The only model ids that reach the generation provider are the catalog's real
 *  Workers AI / BYOK ids. Anything else (a stale legacy config value, or a model
 *  inventing a short name like "stable-diffusion") falls back to the default —
 *  `AiError: 5007: No such model …` must never surface to users. */
const VALID_IMAGE_GEN_MODELS = new Set(IMAGE_GEN_MODELS_ALL.map((o) => o.value));
const DEFAULT_IMAGE_GEN_MODEL = "@cf/black-forest-labs/flux-1-schnell";
function resolveImageGenModel(model: string): string {
  return VALID_IMAGE_GEN_MODELS.has(model) ? model : DEFAULT_IMAGE_GEN_MODEL;
}

/**
 * Image generation boundary (spec §4). `image_gen` calls a gen provider then
 * writes the image bytes to storage via the MediaAdapter, returning a
 * { url, key, contentType } reference so downstream `chat_output` (and the
 * agent's carry-media rule) attach it to the conversation.
 *
 * Registered as `image_gen` in buildRegistry, behind the same adapters as the
 * AI + media blocks: `adapters.ai` (generateImage) and `adapters.media` (R2).
 *
 * Failure is a hard error observation — no silent no-op (spec §4).
 */
export const imageGenExecutor = (ai: AiAdapter | undefined, media: MediaAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config) => {
      const provider = field<string>(config, "provider", "workers-ai");
      const model = resolveImageGenModel(field<string>(config, "model", "@cf/black-forest-labs/flux-1-schnell"));
      const prompt = field<string | undefined>(config, "prompt", undefined);
      const negativePrompt = field<string | undefined>(config, "negativePrompt", undefined);
      const imageUrl = field<string | undefined>(config, "image", undefined);
      const apiKey = field<string | undefined>(config, "apiKey", undefined);
      const { instanceId, sessionId } = contextOf(input);

      if (!ai?.generateImage) {
        throw new Error("Image generation not configured — bind Platform (Workers AI) before using image_gen");
      }
      requireField(config, "prompt");

      // Optional reference image (spec §4): a `/media/{key}` ref or any https
      // URL, passed to edit/img2img-capable models (FLUX.2, SDXL, gpt-image,
      // Nano Banana). Text-only generators (FLUX.1) ignore it.
      const images: MediaRef[] | undefined = imageUrl ? [{ url: imageUrl }] : undefined;
      const { bytes, contentType } = await ai.generateImage!({
        model,
        prompt: prompt as string,
        negativePrompt,
        ...(images ? { images } : {}),
        ...(apiKey ? { apiKey } : {}),
        signal: input.signal,
      });
      if (!media) {
        throw new Error("Media adapter not configured — bind R2 (ROOT_STORAGE) before using image_gen");
      }
      const out = await media.put({ key: "gen", data: bytes, contentType, instanceId, sessionId });
      return {
        provider,
        model,
        prompt,
        url: out.url,
        key: out.key,
        contentType: out.contentType,
        size: out.size,
        kind: "image",
        ok: true,
      };
    });
  };
};

/** Pull instance/session scope from the run input so media keys stay namespaced. */
function contextOf(input: ExecutorInput): { instanceId?: string; sessionId?: string } {
  const g = input.globals ?? {};
  return {
    instanceId: typeof g.instanceId === "string" ? g.instanceId : undefined,
    sessionId: typeof g.sessionId === "string" ? g.sessionId : undefined,
  };
}