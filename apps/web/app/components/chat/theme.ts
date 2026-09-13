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

/** Root style filling the chat container with the brand theme as CSS vars. */
export function chatVars(theme: ChatTheme): CSSProperties {
  return {
    background: theme.bg,
    color: theme.text,
    ["--chat-bg" as string]: theme.bg,
    ["--chat-surface" as string]: theme.surface,
    ["--chat-primary" as string]: theme.primary,
    ["--chat-primary-soft" as string]: `color-mix(in srgb, ${theme.primary} 9%, transparent)`,
    ["--chat-primary-contrast" as string]: theme.surface,
    ["--chat-text" as string]: theme.text,
    ["--chat-muted" as string]: theme.muted,
    ["--chat-border" as string]: theme.border,
    ["--chat-radius" as string]: `${theme.radius}px`,
  } as CSSProperties;
}