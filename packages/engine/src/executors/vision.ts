import { runExecutor, field } from "./util";
import type { Executor, ExecutorInput } from "../types";
import type { AiAdapter, MediaRef } from "./ai";
import { DEFAULT_VISION_MODEL } from "./ai";

/**
 * Vision block / tool (spec §2.3). Analyzes a single image and returns a text
 * description the rest of the flow — or an agent — reasons over. The image is a
 * `MediaRef` URL: an engine `/media/{key}` ref (the adapter resolves it from R2
 * without an HTTP round-trip) or any https URL (the adapter downloads it to
 * base64). BYOK providers (openai/claude/gemini) read images natively; a
 * Workers AI provider resolves to the vision model when none is pinned, since
 * that is this block's entire purpose.
 *
 * As a block it runs in the graph as any AI node. As an agent tool it is
 * invoked through the same executor via `runTool`, so the agent can decide to
 * "look" at an image mid-reasoning and act on the description.
 */
export const visionExecutor = (adapter: AiAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      const provider = field<string>(config, "provider", "workers-ai");
      const model = field<string>(config, "model", DEFAULT_VISION_MODEL);
      const question = field<string>(config, "question", "Describe this image in detail, including any text you can read.");
      const imageUrl = field<string>(config, "imageUrl", "");
      const maxOutputTokens = field<number>(config, "maxOutputTokens", 0);

      if (!adapter) {
        throw new Error("AI adapter not configured — bind the AI resource before using the vision block");
      }
      if (!imageUrl) {
        throw new Error("Vision block needs an image — provide a /media/{key} ref or an https image URL (e.g. {{ step.<chat_input>.media[0].url }})");
      }
      if (!model) {
        throw new Error(`Vision block requires a model — pick one in the inspector (e.g. ${DEFAULT_VISION_MODEL})`);
      }

      const images: MediaRef[] = [{ url: imageUrl }];
      const out = await step("vision", () =>
        adapter.generate({
          provider,
          model,
          prompt: question,
          images,
          maxOutputTokens: maxOutputTokens > 0 ? maxOutputTokens : undefined,
          signal: input.signal,
        }),
      );
      return {
        description: out.text,
        provider,
        model,
        imageUrl,
        ...(out.usage ? { usage: out.usage } : {}),
      };
    });
  };
};