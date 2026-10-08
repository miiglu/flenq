import { Sun, Moon } from "@carbon/icons-react";
import type { AppTheme } from "~/lib/theme";

/**
 * Shared light/dark pill switch — the single theme-toggle design for the whole
 * app (marketing pages AND the dashboard header). Same `theme`/`onToggle`
 * contract everywhere; the actual state lives in `useAppTheme` (shared
 * `flenq-theme` localStorage + cookie + `data-carbon-theme` on <html>).
 * Styles: `.flenq-theme-switch` in styles/global.css.
 */
export function ThemeToggle({ theme, onToggle }: { theme: AppTheme; onToggle: () => void }) {
  const isDark = theme === "g100";
  return (
    <button
      type="button"
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
      title={isDark ? "Light theme" : "Dark theme"}
      className={`flenq-theme-switch${isDark ? " is-dark" : ""}`}
      onClick={onToggle}
    >
      <span className="flenq-theme-switch__knob" aria-hidden="true" />
      <span className={`flenq-theme-switch__icon${!isDark ? " is-active" : ""}`} aria-hidden="true">
        <Sun size={14} />
      </span>
      <span className={`flenq-theme-switch__icon${isDark ? " is-active" : ""}`} aria-hidden="true">
        <Moon size={14} />
      </span>
    </button>
  );
}

/**
 * Pill switch sized for Carbon's `HeaderGlobalBar`: the bar stretches its
 * children, so without an explicit centering wrapper the fixed-height pill
 * top-aligns while the neighbouring `HeaderGlobalAction` buttons center
 * themselves. This wrapper keeps the pill optically centered like its
 * neighbours (dashboard, settings, editor headers).
 */
export function HeaderThemeToggle({ theme, onToggle }: { theme: AppTheme; onToggle: () => void }) {
  return (
    <span style={{ display: "flex", alignItems: "center", height: "100%", padding: "0 0.25rem" }}>
      <ThemeToggle theme={theme} onToggle={onToggle} />
    </span>
  );
}
