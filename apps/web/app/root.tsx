import {
  isRouteErrorResponse,
  Links,
  Meta,
  Outlet,
  Scripts,
  ScrollRestoration,
} from "react-router";

import type { Route } from "./+types/root";
import "./styles/global.css";
import "./styles/theme.scss";
import { cssVarsForTheme } from "./styles/theme";

export const links: Route.LinksFunction = () => [
  { rel: "preconnect", href: "https://fonts.googleapis.com" },
  { rel: "preconnect", href: "https://fonts.gstatic.com", crossOrigin: "anonymous" },
  {
    rel: "stylesheet",
    href: "https://fonts.googleapis.com/css2?family=Geist:wght@100..900&display=swap",
  },
];

export function Layout({ children }: { children: React.ReactNode }) {
  // Official Carbon theming for SSR: the server decides the theme from the
  // `flenq-theme` cookie (written by the boot script on previous visits; fall
  // back to white). The resolved theme is injected as a global + <html>
  // attribute so SSR markup, the client's first render, and the first paint
  // all agree — no flash, no hydration mismatch.
  const serverTheme =
    typeof document === "undefined"
      ? ((globalThis as Record<string, unknown>).__FLENQ_SSR_THEME__ as string) || "white"
      : (typeof window !== "undefined" && (window as unknown as Record<string, unknown>).__FLENQ_THEME__) || "white";

  const themeBootScript = `(function(){
    var t = null;
    try { t = localStorage.getItem("flenq-theme"); } catch (e) {}
    if (t !== "g100" && t !== "white") {
      t = window.matchMedia && window.matchMedia("(prefers-color-scheme: dark)").matches ? "g100" : "white";
    }
    // Persist for the server on the next SSR render (official SSR theming).
    try { document.cookie = "flenq-theme=" + t + ";path=/;max-age=31536000;samesite=lax"; } catch (e) {}
    window.__FLENQ_THEME__ = t;
    document.documentElement.setAttribute("data-carbon-theme", t);
    document.documentElement.classList.toggle("dark", t === "g100");
    // Match the browser's own default page background (loading window, overscroll).
    document.documentElement.style.colorScheme = t === "g100" ? "dark" : "light";
  })();`;

  return (
    <html lang="en" data-carbon-theme={serverTheme}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <script dangerouslySetInnerHTML={{ __html: themeBootScript }} />
        <Meta />
        <Links />
        <style dangerouslySetInnerHTML={{ __html: cssVarsForTheme("white") + cssVarsForTheme("g100") }} />
      </head>
      <body>
        {children}
        <ScrollRestoration />
        <Scripts />
      </body>
    </html>
  );
}

export default function App() {
  return <Outlet />;
}

export function ErrorBoundary({ error }: Route.ErrorBoundaryProps) {
  let message = "Oops!";
  let details = "An unexpected error occurred.";
  let stack: string | undefined;

  if (isRouteErrorResponse(error)) {
    message = error.status === 404 ? "404" : "Error";
    details =
      error.status === 404
        ? "The requested page could not be found."
        : error.statusText || details;
  } else if (import.meta.env.DEV && error && error instanceof Error) {
    details = error.message;
    stack = error.stack;
  }

  return (
    <main className="pt-16 p-4 container mx-auto">
      <h1>{message}</h1>
      <p>{details}</p>
      {stack && (
        <pre className="w-full p-4 overflow-x-auto">
          <code>{stack}</code>
        </pre>
      )}
    </main>
  );
}
