import type { CSSProperties } from "react";

/**
 * White-label chat theming. The public page is Carbon-free — the entire visual
 * comes from a small set of CSS custom properties derived from page `config.theme`,
 * with sensible day-1 defaults. Branding (full color/avatar control) lands in the
 * settings-page phase; here primary influences everything and the rest stays calm.
 */
export type ChatTheme = {
  primary: string;
  bg: string;
  surface: string;
  text: string;
  muted: string;
  border: string;
  radius: number;
};

export type ChatMode = "light" | "dark";

const DEFAULTS: ChatTheme = {
  primary: "#0f62fe",
  bg: "#f6f7f9",
  surface: "#ffffff",
  text: "#1a1a1e",
  muted: "#6b7280",
  border: "#e5e7eb",
  radius: 12,
};

export function chatThemeFromConfig(config: Record<string, unknown>): ChatTheme {
  const theme = (config.theme ?? {}) as Record<string, unknown>;
  const pick = (name: string): string | undefined =>
    typeof theme[name] === "string" && theme[name] ? (theme[name] as string) : undefined;
  const radius = typeof theme.radius === "number" ? theme.radius : typeof theme.radius === "string" ? Number(theme.radius) : undefined;
  return {
    primary: pick("primary") ?? DEFAULTS.primary,
    bg: pick("bg") ?? DEFAULTS.bg,
    surface: pick("surface") ?? DEFAULTS.surface,
    text: pick("text") ?? DEFAULTS.text,
    muted: pick("muted") ?? DEFAULTS.muted,
    border: pick("border") ?? DEFAULTS.border,
    radius: radius && Number.isFinite(radius) ? radius : DEFAULTS.radius,
  };
}

/** Root style filling the chat container with the brand theme as CSS vars.
 *  `mode` switches between the config-provided (light) palette and a Carbon
 *  dark palette (gray-100/90, light text) — the brand primary + radius carry
 *  over so the toggle never breaks the white-label look. */
export function chatVars(theme: ChatTheme, mode: ChatMode): CSSProperties {
  const t =
    mode === "dark"
      ? { bg: "#161616", surface: "#262626", text: "#f4f4f4", muted: "#a8a8a8", border: "#393939" }
      : { bg: theme.bg, surface: theme.surface, text: theme.text, muted: theme.muted, border: theme.border };
  return {
    background: t.bg,
    color: t.text,
    colorScheme: mode,
    ["--chat-bg" as string]: t.bg,
    ["--chat-surface" as string]: t.surface,
    ["--chat-primary" as string]: theme.primary,
    ["--chat-primary-soft" as string]: `color-mix(in srgb, ${theme.primary} ${mode === "dark" ? 22 : 9}%, transparent)`,
    ["--chat-primary-contrast" as string]: mode === "dark" ? "#ffffff" : theme.surface,
    ["--chat-text" as string]: t.text,
    ["--chat-muted" as string]: t.muted,
    ["--chat-border" as string]: t.border,
    ["--chat-radius" as string]: `${theme.radius}px`,
    // Skeleton needs its own tones: light uses the border slate (subtle, clean —
    // mixing toward text reads as dirty gray bands); dark lifts off gray-100
    // with clearly lighter blocks instead of recycling surface.
    ["--chat-skeleton" as string]: mode === "dark" ? "#3c3c3c" : theme.border,
    ["--chat-skeleton-lift" as string]: mode === "dark" ? "#4c4c4c" : `color-mix(in srgb, ${theme.border} 55%, ${theme.surface})`,
  } as CSSProperties;
}