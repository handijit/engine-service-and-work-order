import { fileURLToPath } from "node:url";

import { library } from "@handijitcom/config/vitest";
import { mergeConfig } from "vitest/config";

const lib = fileURLToPath(new URL("./lib/", import.meta.url));

// Testing Library's cleanup and act environment; the jsdom project only.
const DOM_SETUP = "./vitest.setup.dom.ts";

// Node (node:sqlite in memory) and jsdom projects, 100 % coverage. The logic-free entry barrels
// and the type-only files are measured by the surface tests. The screens (engine 3.0: app-kit's
// templates) and the Electron glue of `startProgram` are measured where they run: in a built
// program, by its QA gates and task tests (desktop-app-template, `tests/e2e/qa.e2e.ts`).
const preset = library({
  barrels: [
    "lib/index.ts",
    "lib/sqlite.ts",
    "lib/react.ts",
    "lib/testing.ts",
    "lib/types/**",
    "lib/react/**",
    "lib/main/service-program.ts",
  ],
});

// Every test opens a world of its own before it starts: over ten seconds on a busy machine.
const HOOK_TIMEOUT = 60_000;
const projects = preset.test?.projects?.map((project) =>
  typeof project === "object" &&
  "test" in project &&
  project.test?.name === "jsdom"
    ? // Rendering whole screens takes a few seconds on a shared CI runner: a looser default.
      mergeConfig(project, {
        test: {
          setupFiles: [DOM_SETUP],
          testTimeout: 30_000,
          hookTimeout: HOOK_TIMEOUT,
        },
      })
    : typeof project === "object"
      ? mergeConfig(project, { test: { hookTimeout: HOOK_TIMEOUT } })
      : project
);

export default mergeConfig(
  { ...preset, test: { ...preset.test, projects } },
  {
    test: {
      // The house packages that import Electron go through Vite, so the alias above reaches them.
      server: {
        deps: { inline: [/@handijitcom\/(electron|license|app-kit|domain-)/] },
      },
    },
    resolve: {
      // The published names of this package's entries point at their barrels, as in
      // tsconfig.json: the entries import each other by those names, as consumers do.
      alias: [
        // Electron runs only in the host shell; the tests get a fake (ORTAK.md section 18).
        {
          find: /^electron$/,
          replacement: fileURLToPath(
            new URL("./__tests__/support/electron.ts", import.meta.url)
          ),
        },
        {
          find: /^@handijitcom\/engine-service-and-work-order$/,
          replacement: `${lib}index.ts`,
        },
        {
          find: /^@handijitcom\/engine-service-and-work-order\/(sqlite|react|testing|main|preload)$/,
          replacement: `${lib}$1.ts`,
        },
      ],
    },
  }
);
