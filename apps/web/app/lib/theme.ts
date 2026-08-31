import { useCallback, useEffect, useState } from "react";

const THEME_KEY = "flenq-theme";

export type AppTheme = "white" | "g100";

/** Read the saved/system theme synchronously (no effect round-trip → no flash). */
function initialTheme(): AppTheme {
  if (typeof window === "undefined") {
    // SSR: the entry.server.tsx resolved the theme from the cookie — the page
    // must render the SAME theme class as the client's first render.
    return ((globalThis as Record<string, unknown>).__FLENQ_SSR_THEME__ as AppTheme) || "white";
  }
  // The root boot script resolves the theme before paint and exposes it here —
  // this is the single source of truth for the client's first render.
  const injected = (window as unknown as Record<string, unknown>).__FLENQ_THEME__;
  if (injected === "g100" || injected === "white") return injected;
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "g100" || saved === "white") return saved;
  } catch {
    /* ignore */
  }
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "g100" : "white";
}

function applyTheme(t: AppTheme) {
  document.documentElement.setAttribute("data-carbon-theme", t);
  document.documentElement.classList.toggle("dark", t === "g100");
  // Match the browser's own default page background (loading window, overscroll)
  // to the app theme. Element backgrounds themselves come from Carbon tokens
  // via the html attribute (official mechanism) — no element overrides needed.
  document.documentElement.style.colorScheme = t === "g100" ? "dark" : "light";
}

/**
 * Shared light/dark theme state for the app shell (dashboard, settings).
 * Persists to localStorage (`flenq-theme`) and applies the Carbon `data-carbon-theme`
 * attribute + `.dark` class on <html> so every route (including the editor) shares it.
 *
 * The initial state is resolved synchronously from localStorage on the first
 * render, so the page paints in the correct theme immediately — no white flash
 * when navigating between routes.
 */
export function useAppTheme() {
  const [theme, setTheme] = useState<AppTheme>(initialTheme);

  // Keep <html> in sync (idempotent after the root pre-paint boot script).
  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === "white" ? "g100" : "white";
      localStorage.setItem(THEME_KEY, next);
      applyTheme(next);
      return next;
    });
  }, []);

  return { theme, toggleTheme };
}