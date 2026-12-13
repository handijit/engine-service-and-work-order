// Bundles what Electron cannot load as it is: the sandboxed preload (one CommonJS file) and the
// page (React). Main and the data process load the engine's build directly.
import { fileURLToPath } from "node:url";

import { build } from "vite";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));

await build({
  configFile: false,
  logLevel: "warn",
  build: {
    outDir: here("./out/preload"),
    emptyOutDir: true,
    minify: false,
    lib: {
      entry: here("./src/preload.mjs"),
      formats: ["cjs"],
      fileName: () => "preload.cjs",
    },
    rollupOptions: { external: ["electron"] },
  },
});

await build({
  configFile: false,
  // "use client" directives of the house packages mean nothing in this bundle.
  logLevel: "error",
  root: here("./src/renderer"),
  base: "./",
  // The engine's entries reach each other by the package's name: its build here.
  resolve: {
    alias: [
      {
        find: /^@handijitcom\/engine-service-and-work-order$/,
        replacement: here("../build/index.mjs"),
      },
    ],
  },
  oxc: { jsx: { runtime: "automatic" } },
  build: { outDir: here("./out/renderer"), emptyOutDir: true },
});
