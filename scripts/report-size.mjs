import { existsSync, readFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";

// The ES module of each entry is what a bundler reads; each has a gzip budget. The files ship
// unminified with their comments (the consumer's bundler minifies), so the budgets sit a little
// above the measured size: enough to catch another entry bundled in by a relative import (after
// M3 the pure entry is about 25.5 kB with its templates, the SQLite one 69.6 kB, the React one
// 13.4 kB with its screens, main 8.8 kB; after M4b the SQLite one is 101 kB with the reports'
// SQL and the React one 19.7 kB with the Reports and compare screens; after M5 main is 12.1 kB
// with the trial's guard and the scheduler's jobs, the React one 20.5 kB with the subscription;
// after M5b the React one 27.6 kB with the work order's editor, billing and the terms (2.2: 32.6 kB with the field editor and the part stock; 2.3: the pure one 32.0 kB with `termLookupOf`), testing
// 2.7 kB with the test license) or a peer copied into the build.
const BUDGETS = {
  // Engine 7.0 (15 Dec 2026): Personel's operations, words and statement template (index
  // measured 37.0 kB).
  "build/index.mjs": 40_000,
  // Area A of the audit (14 Dec 2026): the wait sync, the payment accounts, the receipt's
  // reference (sqlite, measured 113.7 kB); the approval queue and request, the plan dialog, the
  // parts waiting and purchase order screens (react, measured 54.6 kB).
  // Area B of the audit's second round (14 Dec 2026): the sample's moments, the delivery's
  // summary, the safekeeping sentences in the sector's word (sqlite, measured 116.9 kB).
  // Engine 3.0 (15 Dec 2026): the screens' views (work orders, objects, collections with the
  // names people read), the profile and the status colours (sqlite measured 117.0 kB, index
  // 34.9 kB).
  // Engine 7.0 (15 Dec 2026): Personel (the staff ledger's operations, the statement, R40, the
  // sample's staff), the till and bank movements (sqlite measured 127.2 kB).
  // Engine 8.0 (16 Dec 2026): the customer account (the work order's debt, the statement and
  // its printout, the debtors, the first start's posting; sqlite measured 134.0 kB).
  // Engine 8.1 (16 Dec 2026): the part page's operations, the labels, the proforma and its
  // template, the sample's shelves (sqlite measured 140.5 kB).
  // Engine 10.0 (18 Dec 2026): Bakımı gelenler's operations, the maintenance card and the
  // approved labels, the fourth migration step (sqlite measured 145.0 kB).
  "build/sqlite.mjs": 150_000,
  // Area A of the second round (14 Dec 2026): the printouts on their screens (output actions,
  // the work order's documents, the period statement), the delivery dialog, the reports' list
  // and detail (react, measured 60.7 kB).
  // Engine 3.0 (15 Dec 2026): the screens on app-kit's templates (react measured 40.0 kB).
  // Engine 5.1 (15 Dec 2026): the stock movements tab, the part line's warehouse and serial,
  // the commission screens (react measured 45.1 kB).
  // Engine 7.0 (15 Dec 2026): the Personel list, person page, its dialogs and the month's prim
  // wizard, the order rules' cards, the till and bank tab (react measured 54.2 kB).
  // Engine 8.0 (16 Dec 2026): the cari kart, Borçlular, the side card, Tahsil et, the
  // delivery's check and Bugün's receivables (react measured 59.0 kB).
  // Engine 8.1 (16 Dec 2026): the part page and its four dialogs, the supplier's order page,
  // the proformas on the work order (react measured 64.8 kB).
  // Engine 10.0 (18 Dec 2026): Bakımı gelenler, the vehicle's maintenance block and dialogs, the
  // line dialog's İşçilik, the intake's photo zone (react measured 68.3 kB).
  // Engine 10.1 (18 Dec 2026): Hizmetler, its page and form, the line dialog's service picker
  // (react measured 73.0 kB).
  "build/react.mjs": 76_000,
  "build/testing.mjs": 3_000,
  // Engine 3.0: the engine's part of startProgram only (measured 6.8 kB).
  "build/main.mjs": 8_000,
  "build/preload.mjs": 1_000,
};
const ENTRIES = ["index", "sqlite", "react", "testing", "main", "preload"];
const OUTPUTS = [
  ...Object.keys(BUDGETS),
  ...ENTRIES.map((entry) => `build/${entry}.cjs`),
  ...ENTRIES.map((entry) => `build/${entry}.d.ts`),
];

const missing = OUTPUTS.filter((file) => !existsSync(file));
if (missing.length > 0) {
  console.error(
    `report-size: missing ${missing.join(", ")}; run "npm run build" first`
  );
  process.exit(1);
}

const formatBytes = (bytes) => `${(bytes / 1000).toFixed(2)} kB`;

const rows = OUTPUTS.map((file) => {
  const content = readFileSync(file);
  return {
    file,
    raw: content.length,
    gzip: gzipSync(content, { level: 9 }).length,
    brotli: brotliCompressSync(content).length,
  };
});

console.log("| File | Raw | Gzip | Brotli | Gzip budget |");
console.log("| --- | --- | --- | --- | --- |");
for (const { file, raw, gzip, brotli } of rows) {
  const budget = BUDGETS[file];
  console.log(
    `| \`${file}\` | ${formatBytes(raw)} | ${formatBytes(gzip)} | ${formatBytes(brotli)} | ${budget === undefined ? "" : formatBytes(budget)} |`
  );
}

const over = rows.filter(
  ({ file, gzip }) => BUDGETS[file] !== undefined && gzip > BUDGETS[file]
);
for (const { file, gzip } of over) {
  console.error(
    `report-size: ${file} is ${gzip} B gzip, over its ${BUDGETS[file]} B budget`
  );
}
if (over.length > 0) process.exit(1);
console.log("\nEvery entry is within its gzip budget.");
