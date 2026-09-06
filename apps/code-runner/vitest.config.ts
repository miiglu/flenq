import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

/**
 * Cloudflare Workers require `.wasm` files to be imported as static ES modules
 * that evaluate to a pre-compiled `WebAssembly.Module`. Vite (vitest) does not
 * do that for `.wasm` by default, so this plugin emulates the wrangler behavior
 * in tests: load the bytes and construct the `WebAssembly.Module` at import time.
 */
export default defineConfig({
  plugins: [
    {
      name: "wasm-as-precompiled-module",
      enforce: "pre",
      resolveId(id, importer) {
        if (id.endsWith(".wasm")) {
          return importer ? resolve(importer, "..", id) : id;
        }
      },
      load(id) {
        if (!id.endsWith(".wasm")) return;
        const base64 = readFileSync(id).toString("base64");
        return `const __bytes = Uint8Array.from(atob("${base64}"), c => c.charCodeAt(0));\nexport default new WebAssembly.Module(__bytes);`;
      },
    },
  ],
  test: {
    environment: "node",
  },
});