// Checks the built entries the way a process loads them (section 21): each entry imports only
// what its process can load (the pure entry never Node nor data's SQLite layer, and another entry
// only by the package's published name), ES modules and CommonJS export the same names, and
// every path package.json promises exists.
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// The pure entry may load the pure entries of access, app-kit, domain-commercial-document,
// domain-product, domain-work-order, engine-kit and tr, never Node, React or a SQLite layer; the
// SQLite entry adds the SQLite layers of the packages of the migration chain, the pure entries it
// needs and Zod, and reaches the pure one by the package's published name, and Node's files, paths
// and SQLite by name, since it runs in the data process only; the React entry only app-kit, ui and
// its table cells, engine-kit, domain-dynamic-form's and domain-product's pure entries,
// domain-commercial-document's (the exemption code) and domain-treasury's (the day end's screen)
// pure and React entries, report, program-identity's pure and React entries (the logo), tr and
// React; the testing entry Node, data and the engine's own entries.
const SQLITE = [
  "access",
  "doc-template",
  "domain-asset",
  "domain-attachment",
  "domain-billing-schedule",
  "domain-case-file",
  "domain-commercial-document",
  "domain-commission",
  "domain-communication",
  "domain-contract",
  "domain-custom-field",
  "domain-dynamic-form",
  "domain-employee",
  "domain-field-visit",
  "domain-opportunity",
  "domain-party",
  "domain-product",
  "domain-reminder",
  "domain-safekeeping",
  "domain-scheduling",
  "domain-sla",
  "domain-stock",
  "domain-tax",
  "domain-treasury",
  "domain-vehicle",
  "domain-work-order",
  "engine-kit",
  "print",
  "report",
  "workflow",
].map((name) => `@handijitcom/${name}/sqlite`);
const ALLOWED = {
  index: [
    "@handijitcom/access",
    // 15.1: the company's VAT rate, its setting (app-kit's pure entry, without React or Electron).
    "@handijitcom/app-kit",
    // 16.0: a card's exemption code, its field (the pure entry, without React or Node).
    "@handijitcom/domain-commercial-document",
    "@handijitcom/domain-product",
    "@handijitcom/domain-work-order",
    "@handijitcom/engine-kit",
    // 13.0: a model's key folded the Turkish way (pure, no dependency of its own).
    "@handijitcom/tr",
  ],
  sqlite: [
    ...SQLITE,
    // 15.0: a file of an earlier version is set aside before it is opened (`earlier-file.ts`):
    // whether it is there, its new name, the list of those set aside.
    "node:fs",
    // Its place in the data folder.
    "node:path",
    // Its tables, which say whether it is an earlier version's.
    "node:sqlite",
    "@handijitcom/access",
    // 15.1: the company's VAT rate read for a line (app-kit's pure entry).
    "@handijitcom/app-kit",
    // 8.1: the part and shelf labels (pure, no dependency of their own).
    "@handijitcom/barcode",
    "@handijitcom/data",
    "@handijitcom/data/sqlite",
    "@handijitcom/data/electron",
    "@handijitcom/date",
    "@handijitcom/decimal",
    "@handijitcom/domain-asset",
    "@handijitcom/domain-attachment",
    // A contract's fee posts its accrual lines on the ledger (`BILLING_SCHEDULE_MOVEMENT_KINDS`).
    "@handijitcom/domain-billing-schedule",
    "@handijitcom/domain-commercial-document",
    "@handijitcom/domain-commission",
    "@handijitcom/domain-communication",
    "@handijitcom/domain-dynamic-form",
    "@handijitcom/domain-employee",
    "@handijitcom/domain-party",
    // 8.1: the cards that keep no stock (`STOCKLESS_KINDS`, its pure entry).
    "@handijitcom/domain-product",
    "@handijitcom/domain-safekeeping",
    "@handijitcom/domain-scheduling",
    // 11.2: a grade by hand checked as domain-sla checks it (its pure entry).
    "@handijitcom/domain-sla",
    "@handijitcom/domain-stock",
    "@handijitcom/domain-treasury",
    "@handijitcom/domain-vehicle",
    "@handijitcom/domain-work-order",
    "@handijitcom/engine-kit",
    "@handijitcom/engine-service-and-work-order",
    "@handijitcom/report",
    "@handijitcom/report/print",
    "@handijitcom/tr",
    "@handijitcom/workflow",
    "zod",
  ],
  react: [
    "@handijitcom/app-kit",
    "@handijitcom/app-kit/react",
    "@handijitcom/app-kit/program-react",
    "@handijitcom/app-kit/records",
    // 13.8: a record's files are its panel, over its client (both without Node).
    "@handijitcom/domain-attachment",
    "@handijitcom/domain-attachment/react",
    // 16.0: GİB's exemption codes and which lines need one (the pure entry).
    "@handijitcom/domain-commercial-document",
    // 16.0: the one question for the code, shared by every program that invoices.
    "@handijitcom/domain-commercial-document/react",
    // 15.1: a measurement with its unit in words (`withUnit`, the pure entry).
    "@handijitcom/domain-dynamic-form",
    // 15.1: a card's VAT rate in words, its own or its group's (the pure entry).
    "@handijitcom/domain-product",
    // 14.3: a till's difference in the words of its report (the pure entry, without React or Node).
    "@handijitcom/domain-treasury",
    // 16.0: the day end's one screen, shared by every program with a till.
    "@handijitcom/domain-treasury/react",
    "@handijitcom/ui",
    // 15.0: a table's cells edited in place; ui gives them by this address only.
    "@handijitcom/ui/table-cells",
    "@handijitcom/engine-kit",
    "@handijitcom/engine-service-and-work-order",
    "@handijitcom/program-identity",
    "@handijitcom/program-identity/react",
    "@handijitcom/report/react",
    // 13.0: an IMEI typed at the intake picks the phone's type (pure, no dependency of its own).
    "@handijitcom/tr",
    "react",
    "react/jsx-runtime",
    "react-bootstrap-icons",
  ],
  preload: ["@handijitcom/app-kit/preload"],
  main: [
    "node:fs/promises",
    "node:path",
    "electron",
    "zod",
    "@handijitcom/app-kit/main",
    "@handijitcom/data",
    "@handijitcom/data/electron",
    "@handijitcom/data/node",
    "@handijitcom/data/sheet",
    "@handijitcom/domain-attachment",
    "@handijitcom/domain-attachment/electron",
    "@handijitcom/domain-attachment/node",
    "@handijitcom/domain-vehicle",
    "@handijitcom/electron/main",
    "@handijitcom/engine-kit",
    "@handijitcom/engine-service-and-work-order",
    "@handijitcom/print/electron",
  ],

  testing: [
    "node:fs",
    "node:os",
    "node:path",
    "node:sqlite",
    "@handijitcom/data",
    "@handijitcom/engine-kit",
    "@handijitcom/engine-service-and-work-order",
    "@handijitcom/engine-service-and-work-order/sqlite",
  ],
};

// Statements only, at the start of a line as Rollup writes them: a comment that mentions
// `from "@handijitcom/data/sqlite"` is no import.
const IMPORT_PATTERNS = [
  /^(?:import|export)\b[^;]*?\bfrom\s*["']([^"'\s]+)["']/gm,
  /^import\s*["']([^"'\s]+)["']/gm,
  /\bimport\(\s*["']([^"'\s]+)["']\s*\)/g,
  /\brequire\(\s*["']([^"'\s]+)["']\s*\)/g,
];

const importsOf = (file) => {
  const source = readFileSync(file, "utf8");
  const found = new Set();
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of source.matchAll(pattern)) found.add(match[1]);
  }
  return [...found];
};

const isAllowed = (specifier, allowed) =>
  allowed.some((rule) =>
    rule.endsWith("*")
      ? specifier.startsWith(rule.slice(0, -1))
      : specifier === rule
  );

const failures = [];
const fail = (message) => failures.push(message);

for (const [entry, allowed] of Object.entries(ALLOWED)) {
  for (const extension of ["mjs", "cjs"]) {
    const file = `build/${entry}.${extension}`;
    if (!existsSync(file)) {
      fail(`${file} is missing; run "npm run build" first`);
      continue;
    }
    for (const specifier of importsOf(file)) {
      if (!isAllowed(specifier, allowed))
        fail(`${file} imports "${specifier}", which its process may not load`);
    }
  }
}

// Same names from both formats. The entries import each other by the package's own name, which
// resolves to this package's build (self-reference through "exports"). `main` and `preload` load
// only inside Electron: their names are read from the files instead.
const require = createRequire(import.meta.url);
const ELECTRON_ENTRIES = new Set(["main", "preload"]);
const exportedNames = (file) =>
  [...readFileSync(file, "utf8").matchAll(/^export \{([^}]*)\}/gm)]
    .flatMap((match) => match[1].split(","))
    .map((part) =>
      part
        .trim()
        .split(/\s+as\s+/)
        .at(-1)
    )
    .filter(Boolean)
    .sort();
const cjsExportNames = (file) =>
  [...readFileSync(file, "utf8").matchAll(/^exports\.([A-Za-z_$][\w$]*) =/gm)]
    .map((match) => match[1])
    .sort();
for (const entry of ELECTRON_ENTRIES) {
  const esm = exportedNames(`build/${entry}.mjs`);
  const cjs = cjsExportNames(`build/${entry}.cjs`);
  if (esm.length === 0 || JSON.stringify(esm) !== JSON.stringify(cjs))
    fail(
      `build/${entry}: ES module exports [${esm}] but CommonJS exports [${cjs}]`
    );
}
for (const entry of Object.keys(ALLOWED).filter(
  (name) => !ELECTRON_ENTRIES.has(name)
)) {
  const esmNames = Object.keys(
    await import(pathToFileURL(`build/${entry}.mjs`).href)
  ).sort();
  const cjsNames = Object.keys(require(`../build/${entry}.cjs`)).sort();
  if (JSON.stringify(esmNames) !== JSON.stringify(cjsNames)) {
    fail(
      `build/${entry}: ES module exports [${esmNames}] but CommonJS exports [${cjsNames}]`
    );
  }
}

const manifest = JSON.parse(readFileSync("package.json", "utf8"));
const promised = new Set([manifest.main, manifest.module, manifest.types]);
const collect = (target) => {
  if (typeof target === "string") promised.add(target);
  else if (target !== null && typeof target === "object") {
    Object.values(target).forEach(collect);
  }
};
collect(manifest.exports);
collect(manifest.typesVersions);
for (const path of promised) {
  if (!existsSync(path))
    fail(`package.json promises ${path}, which the build lacks`);
}

if (failures.length > 0) {
  for (const message of failures) console.error(`verify-build: ${message}`);
  process.exit(1);
}
console.log(
  `verify-build: ${Object.keys(ALLOWED).length} entries, ${promised.size} promised paths OK`
);
