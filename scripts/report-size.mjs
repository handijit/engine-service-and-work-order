import { existsSync, readFileSync } from "node:fs";
import { brotliCompressSync, gzipSync } from "node:zlib";

// The ES module of each entry is what a bundler reads; each has a gzip budget. The files ship
// unminified with their comments (the consumer's bundler minifies), so the budgets sit a little
// above the measured size: enough to catch another entry bundled in by a relative import or a
// peer copied into the build.
const BUDGETS = {
  // The records, texts, catalog and outputs with Personel's operations, words and statement
  // template, the call's statuses, grades and triage, the contract's words, the field, external
  // service, brand claims and quote printouts, the quality classes, model prices and the work
  // order's case forms, and the profile's tiles, tabs and intake helpers, the document choices and the job's
  // money, discount and undo words, with 18.0.0 the cases of the part's word and the labour's
  // ready works (measured 58,558 B; one per cent over it).
  "build/index.mjs": 59_150,
  // Every module's operations and views, the reports' SQL, the sample (a device program's too),
  // Personel, the customer account, the part page, the maintenance card, the labels, the calls,
  // the contracts, the tyre hotel's storage, rack layout and season, the field day and return,
  // the external service, the warranty and its brand claims, the quotes, the support periods, the
  // intake's own fields and the model prices, the e-invoice file and the e-Fatura series, the
  // devices, measurements, fault codes, montaj paketleri, priority rules and sector reports, and
  // the migration steps, what a cleared sample leaves to the company, the jobs of a past day, the slips kept as
  // printed, the removal of a customer or an object, the ends of the jobs day by day that keep a past
  // day's reports, the stock correction, the month's prim before its approval and the move that opens
  // the file of every published version in place, what a record keeps of its customer's card, the job's own
  // money, discount, cancelling and moving, the debts by hand, the suppliers' accounts, a kept set's fee and
  // season change, the hand-typed customers and objects and the names of the outputs' files, with 18.0.0
  // the services carried into the labour, the jobs by their day and the reports' short words (measured
  // 296,074 B; one per cent over it).
  "build/sqlite.mjs": 299_050,
  // The screens on app-kit's templates: work orders, parts and purchase orders, the
  // printouts, the reports, the commission and Personel screens, the cari kart and Borçlular, the
  // part page, Bakımı gelenler, the intake's photo zone, Hizmetler, Çağrılar, the contracts' list
  // and page, Bugün's tiles, the tyre hotel's Takım kabul, Lastik deposu, set page and
  // settings, Gün planı, Gönderimler and the external service's dialogs, Marka hakedişi,
  // Teklifler with the quote page, Model fiyatları, the quality section,
  // the support period, the invoice's e-Belge part and the
  // customer's Fatura bilgileri, the devices, the measurement forms, the fault codes, the montaj
  // paketleri, Öncelik kuralları, the message dialog with Mesaj metinleri and the e-Arşiv portal
  // sheet, the past days, the parts typed in their cells, the slips given, the removal dialog, the duplicate
  // customers' merge and its way back, who an invoice is made out to, the stock typed in its cell, the
  // month's prim on one screen, the measurement's forms in one window, the rows of Hizmetler and the
  // question about an earlier file beside the open one, the exemption code of a sale without VAT, the work
  // order on one screen with its payments and history, the suppliers, the goods come without an order, the
  // debts by hand, the figures bar and the tabs' states, with 18.0.0 the
  // work order's head and labour, a customer's last jobs and movements and the lists' second lines
  // (measured 226,891 B; one per cent over it).
  "build/react.mjs": 229_150,
  "build/testing.mjs": 3_000,
  // The engine's part of startProgram only (measured 6.8 kB).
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
