/** The CAD kernel (OpenCascade, through replicad) for scripts and tests in Node. */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);

let ready;
export function kernel() {
  ready ??= (async () => {
    const wasm = require.resolve("replicad-opencascadejs/wasm");
    // the kernel's loader still looks for these CommonJS names in Node
    globalThis.require ??= require;
    globalThis.__dirname ??= dirname(wasm);
    const { default: init } = await import("replicad-opencascadejs");
    const r = await import("replicad");
    // it prints a statistics page for every STEP file it writes
    r.setOC(await init({ wasmBinary: readFileSync(wasm), print: () => {} }));
    return r;
  })();
  return ready;
}
