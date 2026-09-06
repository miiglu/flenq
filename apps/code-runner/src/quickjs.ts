/**
 * QuickJS WASM loader.
 *
 * Cloudflare Workers forbid both `eval`/`new Function` (V8 "code generation from
 * strings") and runtime compilation of `.wasm` bytes. The workaround the QuickJS
 * project ships for Workers is to import the `.wasm` file as a static ES module
 * and hand the pre-compiled `WebAssembly.Module` to Emscripten via `newVariant`.
 * See the official example: quickjs-emscripten/examples/cloudflare-workers.
 */

import { newQuickJSWASMModuleFromVariant, newVariant, type QuickJSWASMModule } from "quickjs-emscripten-core";
import baseVariant from "@jitl/quickjs-wasmfile-release-sync";
import wasmModule from "./quickjs.wasm";

const cloudflareVariant = newVariant(baseVariant, {
  wasmModule,
});

let modulePromise: Promise<QuickJSWASMModule> | undefined;

export function getQuickJS(): Promise<QuickJSWASMModule> {
  modulePromise ??= newQuickJSWASMModuleFromVariant(cloudflareVariant);
  return modulePromise;
}