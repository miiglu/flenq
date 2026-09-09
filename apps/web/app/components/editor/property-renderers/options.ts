import { resolveLoadedOptions, type ResolvedOptions } from "@flenq/shared";

/**
 * Resolves `loadOptionsMethod`-driven option lists for the editor.
 * The canonical lists (providers, models, channels, connections, timezones)
 * live in @flenq/shared (catalog/model-options) so the editor pickers and the
 * voice-builder engine validate against the exact same values.
 */
export type { ResolvedOptions };

export function resolveOptions(method: string | undefined, config: Record<string, unknown> | undefined): ResolvedOptions {
  return resolveLoadedOptions(method, config);
}