import { reactRouter } from "@react-router/dev/vite";
import { cloudflare } from "@cloudflare/vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const api = (env.VITE_API_URL || "").replace(/\/$/, "");
  return {
    plugins: [
      cloudflare({ viteEnvironment: { name: "ssr" } }),
      tailwindcss(),
      reactRouter(),
    ],
    resolve: {
      tsconfigPaths: true,
    },
    server: api
      ? {
          proxy: {
            // Chat-page API → same-origin (spec §4.1). The browser must see the
            // `flenq_visitor` cookie as FIRST-PARTY: SameSite=Lax is never sent on
            // a cross-site fetch, so without this the sidebar is empty on every
            // refresh. The dev server forwards only the API prefixes; the SPA
            // route `/chat/<pageId>` is still served by react-router below.
            "/chat/pages": { target: api, changeOrigin: true },
            "/chat/media": { target: api, changeOrigin: true },
          },
        }
      : {},
  };
});
