import { library, patterns } from "@handijitcom/config/eslint";

// One layer per entry (section 21): where its code runs decides what it may import, and
// scripts/verify-build.mjs checks the same on the built files. An entry reaches another only by
// its published name, so a program that loads several holds one copy of each.
const otherEntries = (own) => ({
  group: [
    ...["shared", "sqlite", "react", "testing", "main", "preload", "types"]
      .filter((entry) => entry !== own)
      .flatMap((entry) => [`../${entry}/*`, `../../${entry}/*`]),
    "../index",
    "../../index",
    `@handijitcom/engine-service-and-work-order/${own}`,
  ],
  message:
    "Import another entry by its published name: @handijitcom/engine-service-and-work-order or @handijitcom/engine-service-and-work-order/<entry>.",
});

const NO_ELECTRON = {
  ...patterns.electron,
  message:
    "The package never imports Electron: the program opens the file and passes the connection in.",
};

const NO_REACT = {
  regex: "^react(-dom)?(/.*)?$",
  message: "Only the react entry carries React.",
};

const NO_COMPONENTS = {
  group: ["@handijitcom/ui", "@handijitcom/ui/*", "@handijitcom/app-kit/*"],
  message: "Only the react entry carries components.",
};

export default [
  ...library({
    rootDir: import.meta.dirname,
    // The host shell is a thin Electron program outside the package (ORTAK.md section 18).
    ignores: ["host/**"],
    react: ["lib/react/**/*.{ts,tsx}"],
    layers: {
      // The pure entry loads in every process: main, the data process, a preload and a page.
      index: {
        environment: "shared",
        files: ["lib/index.ts", "lib/shared/**/*.ts", "lib/types/**/*.ts"],
        zod: "forbid",
        restrict: [
          {
            group: [
              "@handijitcom/engine-service-and-work-order",
              "@handijitcom/engine-service-and-work-order/*",
            ],
            message:
              "The pure entry stands alone; it depends on no other entry.",
          },
          NO_REACT,
          NO_COMPONENTS,
          NO_ELECTRON,
        ],
      },
      // The data process (Electron's utility process, or Node in a test): node:sqlite. Its
      // hand-written operations read their input with Zod (engine document section 5).
      sqlite: {
        environment: "main",
        zod: "allow",
        restrict: [
          otherEntries("sqlite"),
          NO_REACT,
          NO_COMPONENTS,
          NO_ELECTRON,
        ],
      },
      // The screens, in the renderer.
      react: {
        environment: "renderer",
        restrict: [otherEntries("react"), NO_ELECTRON],
      },
      // A program's main process: Electron, the data process's client, the backup, the scheduler.
      main: {
        environment: "main",
        zod: "allow",
        restrict: [
          otherEntries("main"),
          NO_REACT,
          {
            group: [
              "@handijitcom/ui",
              "@handijitcom/ui/*",
              "@handijitcom/app-kit/react",
              "@handijitcom/app-kit/records",
            ],
            message: "Only the react entry carries components.",
          },
        ],
      },
      // A program's preload: app-kit's bridge and channel names only.
      preload: {
        environment: "preload",
        restrict: [otherEntries("preload")],
      },
      // Tests of a program or a package that builds on the engine (a test world).
      testing: {
        environment: "main",
        zod: "forbid",
        restrict: [
          otherEntries("testing"),
          NO_REACT,
          NO_COMPONENTS,
          NO_ELECTRON,
        ],
      },
    },
  }),
  {
    files: ["scripts/**/*.mjs"],
    rules: { "no-console": "off" },
  },
];
