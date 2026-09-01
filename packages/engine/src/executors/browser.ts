import type { Executor, ExecutorInput } from "../types";
import { runExecutor, field, requireField } from "./util";

/** Definitions of what a browser action yields, kept rich for later Browser Run wiring. */
export interface BrowserAdapter {
  extract(params: { url: string; selector?: string; prompt?: string; maxSeconds?: number; signal?: AbortSignal }): Promise<{ data: unknown }>;
  navigate(params: { url: string; selector?: string; maxSeconds?: number; signal?: AbortSignal }): Promise<{ ok: true }>;
  /**
   * Capture a full-page screenshot. Returns raw bytes — the adapter (e.g.
   * apps/engine's stagehand adapter) is responsible for persisting them to R2
   * and attaching `url`/`key` when the block requests storage.
   */
  screenshot?(params: { url: string; selector?: string; maxSeconds?: number; signal?: AbortSignal; saveToStorage?: boolean; fileName?: string }): Promise<{ data: ArrayBuffer; contentType: string; url?: string; key?: string }>;
}

/**
 * Browser executor (spec §9.5 / §5.5 — Cloudflare Browser Run). Two behaviors:
 * `navigate` for goto/click/fill, `extract` for data + AI extraction. Falls
 * back gracefully before the Browser Run DO-backed session is wired.
 */
export const browserExecutor = (adapter: BrowserAdapter | undefined): Executor => {
  return async (input: ExecutorInput): Promise<Record<string, unknown>> => {
    return runExecutor(input, async (config, step) => {
      requireField(config, "url");
      const url = field<string>(config, "url", "");
      const action = field<string>(config, "action", "goto");
      const selector = field<string | undefined>(config, "selector", undefined);
      const prompt = field<string | undefined>(config, "prompt", undefined);
      const saveToStorage = field<boolean>(config, "saveToStorage", false);
      const fileName = field<string | undefined>(config, "fileName", undefined);
      const maxSeconds = field<number>(config, "maxSeconds", 10);

      if (!adapter) {
        throw new Error(`Browser adapter not configured — bind the Browser (Stagehand) resource before using ${action}`);
      }
      if (action === "screenshot" && !adapter.screenshot) {
        throw new Error("Browser adapter has no screenshot support");
      }
      const out = await step<{ data?: unknown; ok?: boolean; url?: string; key?: string }>(`browser:${action}`, () => {
        if (action === "screenshot") {
          return adapter.screenshot!({ url, selector, maxSeconds, signal: input.signal, saveToStorage, fileName });
        }
        if (action === "goto" || action === "click" || action === "fill") {
          return adapter.navigate({ url, selector, maxSeconds, signal: input.signal });
        }
        return adapter.extract({ url, selector, prompt, maxSeconds, signal: input.signal });
      });
      return { action, url, ...out };
    });
  };
};
