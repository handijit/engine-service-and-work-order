import typescript from "@rollup/plugin-typescript";
import { dts } from "rollup-plugin-dts";

// One build per entry and no chunks shared between them (section 21). The sqlite, react and
// testing entries import the pure one by the package's own name, so a program that loads several
// entries holds one copy of the engine's records, texts and catalog. `main` is a
// program's main process.
const ENTRIES = [
  { name: "index", isClient: false },
  { name: "sqlite", isClient: false },
  // Components: client modules for React Server Components bundlers.
  { name: "react", isClient: true },
  { name: "testing", isClient: false },
  { name: "main", isClient: false },
  { name: "preload", isClient: false },
];

// The peers, Node's own modules and the package's own entry names are never bundled.
const external = [
  /^node:/,
  /^react($|\/|-bootstrap-icons$)/,
  /^zod($|\/)/,
  /^electron$/,
  /^@handijitcom\//,
];

// TypeScript alone downlevels to the tsconfig target; no Babel anywhere.
const ts = () =>
  typescript({ tsconfig: "./tsconfig.json", noEmitOnError: true });

// The linter's own directives say nothing in a published file. Their lines stay, empty, so the
// source maps still point right.
const withoutLintDirectives = () => ({
  name: "without-lint-directives",
  renderChunk: (code) => ({
    code: code.replace(/^[ \t]*\/\/ eslint-disable.*$/gmu, ""),
    map: null,
  }),
});

export default ENTRIES.flatMap(({ name, isClient }) => {
  const input = `./lib/${name}.ts`;
  // Rollup drops module-level directives, so the boundary is written on the output files.
  const banner = isClient ? '"use client";' : undefined;
  return [
    {
      input,
      external,
      output: [
        { file: `./build/${name}.mjs`, format: "es", sourcemap: true, banner },
        {
          file: `./build/${name}.cjs`,
          format: "cjs",
          exports: "named",
          sourcemap: true,
          banner,
        },
      ],
      plugins: [ts(), withoutLintDirectives()],
    },
    {
      // One bundled declaration per entry, written twice: TypeScript reads the format of a
      // declaration file from its extension, so the ESM entry needs a .d.mts next to the .d.ts.
      input,
      external,
      output: [
        { file: `./build/${name}.d.ts`, format: "es" },
        { file: `./build/${name}.d.mts`, format: "es" },
      ],
      plugins: [dts({ tsconfig: "./tsconfig.json" })],
    },
  ];
});
