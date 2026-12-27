// S28 "Hacim ve hız" (engine document section 9, ORTAK.md section 18): a separate measurement, not
// part of `npm run verify`. A small base is made through the operations (accounts, vehicles, work
// order types, catalog cards), then 100,000 work orders and 1,000,000 lines (with their totals,
// coverage, workflow history and the invoices of the finished ones) are written straight into the
// domain tables in one transaction. Each target operation is timed (one warm-up, then the median
// of five) against its limit. It always exits 0: a miss is printed, not failed.
// Then every report as a flat list, and the day end's screens over two years of payments: of a till
// whose day was never closed and of one closed every evening.
// PERF_KEEP=<file> keeps the file once its papers are in and measures nothing: `perf-again.mjs`
// measures over it.
// PERF_TRY_INDEXES=1 measures again after the candidate indexes below are created on this file.
import { copyFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { initialValues } from "@handijitcom/report";

import { createTestWorld } from "../build/testing.mjs";
import {
  closeDay,
  firstDayEnd,
  listTargets,
  measure as timed,
  orderTargets,
  reportTargets,
  tillTargets,
} from "./perf-tools.mjs";

/** `PERF_PART=100`: a hundredth of the volume, to try the script itself. */
const PART = Number(process.env.PERF_PART ?? 1);
const KEEP = process.env.PERF_KEEP;
const measure = KEEP === undefined ? timed : () => undefined;
const ORDERS = 100_000 / PART;
const LINES = 1_000_000 / PART;
const PARTIES = 1_500;
const DAYS = 730;
const NOW = Date.parse("2026-12-13T09:00:00.000Z");
const DAY = 86_400_000;

/** Candidate indexes, tried only with PERF_TRY_INDEXES=1 (the engine's schema owns the real ones). */
const TRY_INDEXES = [
  // R16's cost summed in SQL over the order's lines without reading the table rows.
  `CREATE INDEX IF NOT EXISTS perf_line_cost_idx ON workorder_line
     (work_order_id, kind, quantity, unit_cost, item_id, warehouse_id)
     WHERE deleted_at IS NULL`,
];

// --- Deterministic data ---------------------------------------------------------------------------
let seed = 28;
const random = () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
};
const pick = (list) => list[Math.floor(random() * list.length)];
/** A value of `[value, weight][]`. */
const weighted = (pairs) => {
  let left = random() * pairs.reduce((sum, [, weight]) => sum + weight, 0);
  for (const [value, weight] of pairs) {
    left -= weight;
    if (left <= 0) return value;
  }
  return pairs[pairs.length - 1][0];
};

let last = 0;
let counter = 0;
/** A UUIDv7-like id of an instant (36 characters, unique in this run). */
const uuid = (ms) => {
  counter = ms === last ? counter + 1 : 0;
  last = ms;
  const time = ms.toString(16).padStart(12, "0");
  const tail = Array.from({ length: 15 }, () =>
    Math.floor(random() * 16).toString(16)
  ).join("");
  const seq = (counter % 0x1000).toString(16).padStart(3, "0");
  return `${time.slice(0, 8)}-${time.slice(8)}-7${seq}-8${tail.slice(0, 3)}-${tail.slice(3)}`;
};
const iso = (ms) => new Date(ms).toISOString();
const dayOf = (ms) => iso(ms).slice(0, 10);
/** The search text the domain packages write: lower case, Turkish letters folded. */
const fold = (text) =>
  text
    .toLocaleLowerCase("tr")
    .replace(/[ıiİ]/g, "i")
    .replace(/ş/g, "s")
    .replace(/ğ/g, "g")
    .replace(/ü/g, "u")
    .replace(/ö/g, "o")
    .replace(/ç/g, "c");

const FIRST = ["Ahmet", "Mehmet", "Ayşe", "Fatma", "Mustafa", "Emine", "Ali"];
const FIRST2 = ["Hüseyin", "Zeynep", "Hasan", "Elif", "İbrahim", "Murat"];
const LAST = ["Yılmaz", "Kaya", "Demir", "Şahin", "Çelik", "Yıldız", "Öztürk"];
const LAST2 = ["Aydın", "Arslan", "Doğan", "Kılıç", "Aslan", "Çetin", "Koç"];
const CITIES = ["34", "06", "35", "16", "41", "07", "01", "42", "55", "27"];
const LETTERS = "ABCDEFGHJKLMNPRSTUVYZ";
const COMPLAINTS = [
  "Frenden ses geliyor",
  "Periyodik bakım",
  "Motor arıza lambası yanıyor",
  "Klima soğutmuyor",
  "Debriyaj kayıyor",
  "Ön düzen ayarı",
  "Akü şarj tutmuyor",
  "Yağ kaçağı var",
  "Lastik değişimi",
  "Egzozdan duman geliyor",
];
const PARTS = [
  ["Fren balatası", 1_200_000, 800_000],
  ["Yağ filtresi", 350_000, 200_000],
  ["Hava filtresi", 400_000, 240_000],
  ["Motor yağı 5W-30", 650_000, 450_000],
  ["Debriyaj seti", 9_500_000, 7_000_000],
  ["Akü 72 Ah", 4_200_000, 3_100_000],
  ["Polen filtresi", 300_000, 180_000],
  ["Triger seti", 6_800_000, 5_000_000],
];
/** A status by the order's age: the recent are still in the workshop, the old mostly closed. */
const statusOf = (age) =>
  age <= 14
    ? weighted([
        ["in_progress", 55],
        ["awaiting_parts", 12],
        ["closed", 30],
        ["cancelled", 3],
      ])
    : weighted([
        ["closed", 87],
        ["delivered", 5],
        ["cancelled", 5],
        ["in_progress", 2],
        ["awaiting_parts", 1],
      ]);
/** A Turkish plate: one letter with 4 digits, two with 3 or 4, three with 2 or 3. */
const plateOf = () => {
  const letters = 1 + Math.floor(random() * 3);
  const [low, high] = [
    [1_000, 9_999],
    [100, 9_999],
    [10, 999],
  ][letters - 1];
  return `${pick(CITIES)} ${Array.from({ length: letters }, () => pick(LETTERS)).join("")} ${low + Math.floor(random() * (high - low))}`;
};
const FINISHED = new Set(["delivered", "closed"]);
/** The workflow steps to a status: [transition, from, to]. */
const STEPS = {
  start: ["start", "open", "in_progress"],
  await_parts: ["await_parts", "in_progress", "awaiting_parts"],
  complete: ["complete", "in_progress", "completed"],
  deliver: ["deliver", "completed", "delivered"],
  close: ["close", "delivered", "closed"],
  cancel: ["cancel", "in_progress", "cancelled"],
};
const PATH = {
  in_progress: ["start"],
  awaiting_parts: ["start", "await_parts"],
  delivered: ["start", "complete", "deliver"],
  closed: ["start", "complete", "deliver", "close"],
  cancelled: ["start", "cancel"],
};

// --- The base, through the operations ------------------------------------------------------------
const valueOf = (channel, input) => {
  const answer = world.call(channel, input);
  if (!answer.ok)
    throw new Error(`${channel}: ${answer.message ?? JSON.stringify(answer)}`);
  return answer.value ?? answer.row;
};
const save = (channel, input) => valueOf(`${channel}:save`, input);

const world = createTestWorld({ now: () => NOW });
const started = performance.now();
const types = [
  ["BAKIM", "Periyodik bakım"],
  ["ONARIM", "Mekanik onarım"],
  ["KAPORTA", "Kaporta ve boya"],
].map(([code, name]) => save("workorder.type", { code, name }));
/** A job's one labour amount (`Price4`). */
const LABOURS = [5_000_000, 6_000_000, 12_500_000, 1_500_000];
/** Who works on the jobs, and the prim they get of the labour. */
const staff = ["Ali Usta", "Veli Usta", "Hasan Usta", "Murat Usta"].map(
  (name) => save("staff.employee", { name }).id
);
save("commission.rule", {
  name: "İşçilik primi",
  method: "percent",
  rate: 1000,
});
const plates = new Set();
const parties = [];
for (let n = 0; n < PARTIES; n++) {
  const first = pick(n % 2 ? FIRST : FIRST2);
  const name = `${first} ${pick(n % 3 ? LAST : LAST2)}`;
  let plate;
  do plate = plateOf();
  while (plates.has(plate.replace(/\s/g, "")));
  plates.add(plate.replace(/\s/g, ""));
  const account = save("party.account", {
    name,
    kind: "individual",
    phone: `05${String(30 + (n % 30))} ${String(100 + (n % 900))} ${String(10 + (n % 90))} ${String(10 + (Math.floor(n / 90) % 90))}`,
  });
  const vehicle = save("vehicle.profile", { plate, owner: account.id });
  parties.push({ account: account.id, name, object: vehicle.object, plate });
}
const based = performance.now();
const series = world.read(
  "SELECT id FROM commercialdocument_series WHERE document_type = 'sales_invoice' AND deleted_at IS NULL"
)[0].id;

// --- The volume, straight into the tables --------------------------------------------------------
const db = new DatabaseSync(join(world.directory, "data", "service.db"));
const insert = (table, columns) =>
  db.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
  );
const orderInsert = insert("workorder_work_order", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "code",
  "code_key",
  "type_id",
  "customer_account_id",
  "object_type",
  "object_id",
  "status",
  "currency",
  "complaint",
  "finding",
  "work_done",
  "note",
  "opened_on",
  "completed_on",
  "return_job",
  "search",
]);
const coverageInsert = insert("workorder_coverage", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "work_order_id",
  "coverage_type",
  "currency",
  "reference",
  "note",
]);
const lineInsert = insert("workorder_line", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "work_order_id",
  "sort_order",
  "kind",
  "description",
  "item_type",
  "item_id",
  "quantity",
  "unit_code",
  "unit_price",
  "discount_rate",
  "vat_rate",
  "unit_cost",
  "employee_id",
  "coverage_included",
  "approval_status",
  "note",
  "search",
]);
const totalInsert = insert("workorder_total", [
  "work_order_id",
  "currency",
  "line_count",
  "labour_net",
  "part_net",
  "service_net",
  "surcharge_net",
  "external_service_net",
  "net",
  "vat",
  "gross",
  "covered_net",
  "uncovered_net",
  "pending_count",
  "pending_net",
  "deferred_net",
  "rejected_net",
]);
const amountInsert = insert("service_work_order_amount", [
  "work_order_id",
  "labour_net",
  "part_net",
  "net",
  "vat",
  "gross",
]);
const finishInsert = insert("service_job_finish", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "work_order_id",
  "day",
  "delivered_on",
  "step",
  "type_id",
  "account_id",
  "labour_net",
  "part_net",
  "net",
  "vat",
  "gross",
  "cost",
]);
const stepInsert = insert("workflow_transition", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "workflow_key",
  "subject_type",
  "subject_id",
  "seq",
  "kind",
  "transition_key",
  "from_state",
  "to_state",
  "actor_user_id",
  "source",
  "reason",
  "occurred_at",
  "details",
]);
const documentInsert = insert("commercialdocument_document", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "type",
  "direction",
  "status",
  "series_id",
  "number",
  "revision_no",
  "date",
  "account_id",
  "party_name",
  "currency",
  "rate",
  "prices_include_vat",
  "vat_rounding",
  "origin_type",
  "origin_id",
  "line_total",
  "discount_total",
  "document_discount",
  "subtotal",
  "otv_total",
  "other_tax_total",
  "vat_total",
  "withholding_total",
  "stopaj_total",
  "grand_total",
  "payable_amount",
  "subtotal_base",
  "otv_total_base",
  "other_tax_total_base",
  "vat_total_base",
  "withholding_total_base",
  "stopaj_total_base",
  "grand_total_base",
  "payable_base",
  "finalized_at",
  "lines_version",
  "search",
]);
const documentLineInsert = insert("commercialdocument_line", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "document_id",
  "position",
  "description",
  "quantity",
  "unit_code",
  "unit_price",
  "discount_amount",
  "vat_rate",
  "other_taxes_json",
  "tracks_stock",
  "serial_numbers_json",
  "origin_type",
  "origin_id",
  "inclusion",
  "gross_amount",
  "line_discount",
  "allocated_discount",
  "base_amount",
  "otv_amount",
  "other_tax_amount",
  "vat_amount",
  "withholding_amount",
  "stopaj_amount",
  "line_total",
  "payable_amount",
  "finalized_at",
  "search",
]);
const taxInsert = insert("commercialdocument_tax", [
  "id",
  "version",
  "created_at",
  "updated_at",
  "document_id",
  "position",
  "tax_type",
  "code",
  "tax_rate",
  "base_amount",
  "amount",
  "adjustment",
]);

/** The lines of order `n` (0-based): 5 to 15, ten on average, a million in all. */
const linesOf = (n) =>
  n === ORDERS - 1 ? LINES - written.lines : 10 + ((n % 11) - 5);
const written = { lines: 0, steps: 0, invoices: 0, invoiceLines: 0 };
const numbers = new Map();
const start = NOW - DAYS * DAY;
let sampleOrder = null;
db.exec("BEGIN");
for (let n = 0; n < ORDERS; n++) {
  const party = parties[Math.floor(random() * PARTIES)];
  const openedAt = start + Math.floor((n * DAYS * DAY) / ORDERS);
  const age = Math.floor((NOW - openedAt) / DAY);
  const status = statusOf(age);
  const at = iso(openedAt);
  const id = uuid(openedAt);
  const code = `IE${String(n + 2).padStart(6, "0")}`;
  const complaint = pick(COMPLAINTS);
  const type = pick(types).id;
  const completedAt = FINISHED.has(status)
    ? Math.min(openedAt + Math.floor(random() * 3) * DAY + 3_600_000, NOW)
    : null;
  orderInsert.run(
    id,
    1,
    at,
    at,
    code,
    code,
    type,
    party.account,
    "asset.object",
    party.object,
    status,
    "TRY",
    complaint,
    "",
    "",
    "",
    dayOf(openedAt),
    completedAt === null ? null : dayOf(completedAt),
    0,
    `${fold(code)} ${fold(complaint)}`
  );
  coverageInsert.run(uuid(openedAt), 1, at, at, id, "paid", "TRY", "", "");

  // The one labour, the parts and the total they make (the VAT on top).
  const sums = { labour: 0, part: 0, cost: 0 };
  const total = { count: 0, net: 0, vat: 0 };
  const counted = [];
  const lineCount = linesOf(n);
  for (let sort = 0; sort < lineCount; sort++) {
    const quantity =
      sort === 0 ? 10_000 : 10_000 * (1 + Math.floor(random() * 3));
    let line;
    if (sort === 0) line = ["labour", "İşçilik", pick(LABOURS), null];
    else {
      const [name, price, cost] = pick(PARTS);
      line = ["part", name, price, cost];
    }
    const lineAt = iso(openedAt + 60_000 * (sort + 1));
    const lineId = uuid(openedAt + 60_000 * (sort + 1));
    lineInsert.run(
      lineId,
      1,
      lineAt,
      lineAt,
      id,
      sort,
      line[0],
      line[1],
      null,
      null,
      quantity,
      "C62",
      line[2],
      0,
      2000,
      line[3],
      sort === 0 ? pick(staff) : null,
      1,
      "not_required",
      "",
      fold(line[1])
    );
    const net = Math.round((quantity * line[2]) / 1_000_000);
    sums[line[0]] += net;
    sums.cost += Math.round((quantity * (line[3] ?? 0)) / 1_000_000);
    total.net += net;
    total.vat += Math.round((net * 2000) / 10_000);
    counted.push({
      id: lineId,
      line,
      quantity,
      net,
      position: counted.length + 1,
    });
    total.count += 1;
  }
  written.lines += lineCount;
  totalInsert.run(
    id,
    "TRY",
    total.count,
    sums.labour,
    sums.part,
    0,
    0,
    0,
    total.net,
    total.vat,
    total.net + total.vat,
    total.net,
    0,
    0,
    0,
    0,
    0
  );
  amountInsert.run(
    id,
    sums.labour,
    sums.part,
    total.net,
    total.vat,
    total.net + total.vat
  );

  // Its end, on its day: what the period reports read.
  if (FINISHED.has(status)) {
    const ended = dayOf(completedAt);
    finishInsert.run(
      uuid(completedAt),
      1,
      iso(completedAt),
      iso(completedAt),
      id,
      ended,
      status === "completed" ? null : ended,
      1,
      type,
      party.account,
      sums.labour,
      sums.part,
      total.net,
      total.vat,
      total.net + total.vat,
      sums.cost
    );
  }

  // The workflow history the timeline reads.
  let stepAt = openedAt + 1_000;
  stepInsert.run(
    uuid(stepAt),
    1,
    iso(stepAt),
    iso(stepAt),
    "workorder.workshop",
    "workorder.work_order",
    id,
    1,
    "start",
    null,
    null,
    "open",
    null,
    "system",
    "",
    iso(stepAt),
    "{}"
  );
  PATH[status].forEach((key, index) => {
    const [transition, from, to] = STEPS[key];
    stepAt =
      transition === "complete" && completedAt !== null
        ? completedAt
        : stepAt + 3_600_000;
    stepInsert.run(
      uuid(stepAt),
      1,
      iso(stepAt),
      iso(stepAt),
      "workorder.workshop",
      "workorder.work_order",
      id,
      index + 2,
      "transition",
      transition,
      from,
      to,
      "system",
      "user",
      "",
      iso(stepAt),
      "{}"
    );
  });
  written.steps += 1 + PATH[status].length;

  // The invoice of a finished order: issued, its counted lines.
  if (FINISHED.has(status) && counted.length > 0) {
    const issuedAt = completedAt + 1_800_000;
    const date = dayOf(issuedAt);
    const year = date.slice(0, 4);
    const next = (numbers.get(year) ?? 0) + 1;
    numbers.set(year, next);
    const number = `SFT${year}${String(next).padStart(9, "0")}`;
    const documentId = uuid(issuedAt);
    const docAt = iso(issuedAt);
    const gross = total.net + total.vat;
    documentInsert.run(
      documentId,
      2,
      docAt,
      docAt,
      "sales_invoice",
      "sales",
      "final",
      series,
      number,
      0,
      date,
      party.account,
      party.name,
      "TRY",
      1_000_000,
      0,
      "line",
      "workorder.work_order",
      id,
      total.net,
      0,
      0,
      total.net,
      0,
      0,
      total.vat,
      0,
      0,
      gross,
      gross,
      total.net,
      0,
      0,
      total.vat,
      0,
      0,
      gross,
      gross,
      docAt,
      0,
      `${fold(number)} ${fold(party.name)}`
    );
    for (const { id: origin, line, quantity, net, position } of counted) {
      const vat = Math.round((net * 2000) / 10_000);
      documentLineInsert.run(
        uuid(issuedAt),
        2,
        docAt,
        docAt,
        documentId,
        position,
        line[1],
        quantity,
        "C62",
        line[2],
        0,
        2000,
        "[]",
        0,
        "[]",
        "workorder.line",
        origin,
        "included",
        net,
        0,
        0,
        net,
        0,
        0,
        vat,
        0,
        0,
        net + vat,
        net + vat,
        docAt,
        fold(line[1])
      );
    }
    taxInsert.run(
      uuid(issuedAt),
      1,
      docAt,
      docAt,
      documentId,
      1,
      "kdv",
      "0015",
      2000,
      total.net,
      total.vat,
      0
    );
    written.invoices += 1;
    written.invoiceLines += counted.length;
  }
  if (n === Math.floor(ORDERS * 0.6))
    sampleOrder = { id, code, lines: lineCount };
}
db.prepare(
  "UPDATE data_sequence SET value = ? WHERE key = 'workorder.work_order'"
).run(ORDERS + 1);
const sequence = db.prepare(
  "INSERT INTO data_sequence (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value"
);
for (const [year, value] of numbers)
  sequence.run(`commercialdocument.${series}.${year}`, value);
db.exec("COMMIT");
db.close();
world.restart();
const filled = performance.now();
console.log(
  `Base through operations: ${PARTIES} accounts and vehicles in ${((based - started) / 1000).toFixed(1)} s`
);
console.log(
  `Bulk fill: ${ORDERS} work orders, ${written.lines} lines, ${written.steps} workflow steps, ` +
    `${written.invoices} invoices with ${written.invoiceLines} lines in ${((filled - based) / 1000).toFixed(1)} s`
);

// --- The measurement -----------------------------------------------------------------------------
const reportPage = (code) => {
  const id = `service.${code.toLowerCase()}`;
  const opened = valueOf("dashboard.report.get", { id });
  const request = {
    filters: initialValues(opened.definition, opened.today),
    limit: 200,
  };
  return () => {
    const page = valueOf("dashboard.report.page", { id, request });
    if (page.rows.length === 0) throw new Error(`${code}: no rows`);
  };
};
/** Ayın primi as its screen opens; every person of the month is there. */
const primOf = (month) => () => {
  const { entries } = valueOf("commission.month", { month });
  if (entries.length !== staff.length) throw new Error(`${month}: no prim`);
  return entries;
};
/** The last twelve months approved, as a year of use leaves them. */
const approveYear = () => {
  const [year, number] = dayOf(NOW).split("-").map(Number);
  for (let back = 12; back >= 1; back--) {
    const month = dayOf(Date.UTC(year, number - 1 - back, 1)).slice(0, 7);
    valueOf("commission.period.approve", {
      month,
      expected: primOf(month)().map(({ staffId, payableAmount }) => ({
        staffId,
        amount: payableAmount,
      })),
    });
  }
};
const sample = parties[Math.floor(PARTIES / 3)];
/** A search's hits hold one of `kind`, or the measurement is void. */
const expect = (hits, kind) => {
  if (!hits.some((hit) => hit.kind === kind)) throw new Error(`no ${kind} hit`);
};
const targets = [
  [
    `shell.search plate "${sample.plate}"`,
    150,
    () => expect(valueOf("shell.search", { text: sample.plate }), "object"),
  ],
  [
    `shell.search name "${sample.name.split(" ")[1]}"`,
    150,
    () =>
      expect(
        valueOf("shell.search", { text: sample.name.split(" ")[1] }),
        "account"
      ),
  ],
  [
    `shell.search number "${sampleOrder.code}"`,
    150,
    () =>
      expect(valueOf("shell.search", { text: sampleOrder.code }), "work-order"),
  ],
  [
    `shell.search number "ie ${Number(sampleOrder.code.slice(2))}"`,
    150,
    () =>
      expect(
        valueOf("shell.search", {
          text: `ie ${Number(sampleOrder.code.slice(2))}`,
        }),
        "work-order"
      ),
  ],
  [
    `asset.object.lookup "${sample.plate}"`,
    200,
    () => {
      if (valueOf("asset.object.lookup", { code: sample.plate }).length !== 1)
        throw new Error("the plate was not found");
    },
  ],
  [
    `work order screen (${sampleOrder.lines} lines)`,
    300,
    () => {
      valueOf("workorder.work-order:get", sampleOrder.id);
      const { lines } = valueOf("workorder.line.list", {
        workOrder: sampleOrder.id,
      });
      if (lines.length !== sampleOrder.lines)
        throw new Error("the lines did not all come");
      valueOf("workorder.timeline", { id: sampleOrder.id });
    },
  ],
  ["prim: open month, no month approved", 300, primOf("2026-12")],
  ["prim: whole month, no month approved", 300, primOf("2026-10")],
  ["report R01 first page", 1000, reportPage("R01")],
  ["report R02 first page", 1000, reportPage("R02")],
  ["report R16 first page", 1000, reportPage("R16")],
  ["report R24 first page", 1000, reportPage("R24")],
  ["report R33 first page", 1000, reportPage("R33")],
];
/** The same screen after a year of approvals. */
const primTargets = [
  ["prim: open month, 12 approved", 300, primOf("2026-12")],
  ["prim: approved month, 12 approved", 300, primOf("2026-11")],
  ["prim: whole open month, 12 approved", 300, primOf("2025-11")],
];
measure("S28 timings (median of 5 after one warm-up)", targets);
if (KEEP === undefined) {
  const approving = performance.now();
  approveYear();
  console.log(
    `\nTwelve months approved in ${((performance.now() - approving) / 1000).toFixed(1)} s`
  );
}
measure("Prim after a year of approvals", primTargets);
// --- The till over the years ---------------------------------------------------------------------
const today = dayOf(NOW);
const asked = { today, day: "2026-11-10", name: "Yılmaz" };
if (KEEP === undefined)
  measure("Every report, a flat list", reportTargets(world, asked));

/** Works on the file itself, the world closed over it opened anew after. */
const inFile = (work) => {
  const file = new DatabaseSync(join(world.directory, "data", "service.db"));
  file.exec("PRAGMA foreign_keys = OFF; BEGIN");
  work(file);
  file.exec("COMMIT");
  file.close();
  world.restart();
};
/** A copy of a row the engine wrote, with what differs. */
const copier = (file, table, sample) => {
  const columns = Object.keys(sample);
  const statement = file.prepare(
    `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`
  );
  return (more) =>
    statement.run(...columns.map((column) => ({ ...sample, ...more })[column]));
};
// A given quote and an issued purchase order through the engine; the rest are copies of theirs.
const PAPERS = 20_000 / PART;
const paperSamples = () => {
  const { id: quote } = valueOf("sales.quote.create", {
    account: sample.account,
    subject: "Fren bakımı",
  });
  const lineOf = { quantity: 10_000, unitPrice: 5_000_000 };
  valueOf("sales.quote.line.save", {
    id: quote,
    version: valueOf("sales.quote.get", { id: quote }).version,
    option: "s1",
    kind: "part",
    description: "Fren balatası",
    ...lineOf,
  });
  valueOf("sales.quote.give", {
    id: quote,
    version: valueOf("sales.quote.get", { id: quote }).version,
  });
  const supplier = save("party.account", {
    name: "Yedek Parça A",
    kind: "corporate",
  }).id;
  const products = Array.from(
    { length: 100 },
    (_, n) =>
      save("catalog.product", {
        code: `P${n}`,
        name: `Fren balatası ${n}`,
        kind: "stock",
        unit: "adet",
        sale_price: 6_000_000,
        purchase_price: 4_000_000,
        vat_rate: 2000,
      }).id
  );
  const [purchase] = valueOf("parts.purchaseOrder.draft", {
    items: [{ supplier, product: products[0], ...lineOf }],
  });
  valueOf("parts.purchaseOrder.issue", {
    id: purchase,
    version: valueOf("parts.purchase-order:get", purchase).version,
  });
  const [{ id: line }] = valueOf("parts.purchaseOrder.lines", {
    id: purchase,
  }).lines;
  valueOf("parts.receive", {
    order: purchase,
    lines: [{ line, quantity: 4_000 }],
  });
  const [{ id: receipt }] = valueOf("parts.purchaseOrder.lines", {
    id: purchase,
  }).receipts;
  return [quote, purchase, receipt];
};
const papers = paperSamples();
const variants = world.read(
  "SELECT v.id AS id FROM product_variant v JOIN product_product p ON p.id = v.product_id WHERE p.code GLOB 'P[0-9]*' ORDER BY p.code"
);
/** Each order's line, for the receipt that brings it. */
const orderLines = [];
inFile((file) => {
  for (const paper of papers) {
    const rowsOf = (table, column) =>
      file
        .prepare(
          `SELECT * FROM commercialdocument_${table} WHERE ${column} = ?`
        )
        .all(paper);
    const [document] = rowsOf("document", "id");
    const copy = copier(file, "commercialdocument_document", document);
    const under = ["line", "tax", "event"].flatMap((table) =>
      rowsOf(table, "document_id").map((each) =>
        copier(file, `commercialdocument_${table}`, each)
      )
    );
    for (let n = 0; n < PAPERS; n++) {
      const at = start + Math.floor((n * DAYS * DAY) / PAPERS);
      const party = parties[n % PARTIES];
      const id = uuid(at);
      const number = `${document.number}-${n}`;
      const times = { created_at: iso(at), updated_at: iso(at) };
      copy({
        ...times,
        id,
        number,
        date: dayOf(at),
        account_id: party.account,
        party_name: party.name,
        search: `${fold(number)} ${fold(party.name)}`,
      });
      for (const each of under) {
        const own = uuid(at);
        // An order's part, one after another; its receipt names the order's line.
        const isOrder = document.type === "purchase_order";
        if (isOrder) orderLines[n] ??= own;
        each({
          ...times,
          id: own,
          document_id: id,
          ...(document.direction === "purchase"
            ? { item_id: variants[n % variants.length].id }
            : {}),
          ...(document.type === "purchase_dispatch"
            ? { source_line_id: orderLines[n] }
            : {}),
        });
      }
    }
  }
});
// A yearly plan of every vehicle, called each two months: the last call still to make.
const plans = parties.map(
  ({ object }) =>
    save("asset.plan", {
      object,
      name: "Yıllık bakım",
      interval_unit: "month",
      interval_every: 12,
      start_on: dayOf(start),
      reminder_days: 15,
    }).id
);
const CALLS = 12;
inFile((file) => {
  const call = file.prepare(
    `INSERT INTO service_recall (id, created_at, updated_at, source_type, source_id, account_id,
       object_id, reason_code, due_on, status) VALUES (?, ?, ?, 'asset.plan_rule', ?, ?, ?, 'maintenance', ?, ?)`
  );
  parties.forEach(({ account, object }, n) => {
    for (let back = CALLS; back > 0; back--) {
      const at = NOW - (back - 1) * 60 * DAY - (n % 60) * DAY;
      call.run(
        uuid(at),
        iso(at),
        iso(at),
        plans[n],
        account,
        object,
        dayOf(at),
        back === 1 ? "listed" : "converted"
      );
    }
  });
});
console.log(
  `\nThe papers: ${PAPERS} quotes, ${PAPERS} purchase orders, each received in part, and ${PARTIES * CALLS} calls`
);
if (KEEP !== undefined) {
  const file = new DatabaseSync(join(world.directory, "data", "service.db"));
  file.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  file.close();
  copyFileSync(join(world.directory, "data", "service.db"), KEEP);
  world.close();
  console.log(`Kept: ${KEEP}`);
  process.exit(0);
}
measure("Orders and calls", orderTargets(world, asked));
measure("The document lists", listTargets(world, asked));

// One payment of each kind through the engine; the rest are copies of theirs.
for (const method of ["cash", "card", "wire_transfer"])
  valueOf("billing.payment.collect", {
    account: sample.account,
    amount: 100_000,
    method,
  });
const PAYMENTS = 100_000 / PART;
let opened;
inFile((file) => {
  const samples = file
    .prepare("SELECT * FROM treasury_movement WHERE deleted_at IS NULL")
    .all();
  const copies = samples.map((each) => copier(file, "treasury_movement", each));
  for (let n = 0; n < PAYMENTS; n++) {
    const at = start + Math.floor((n * DAYS * DAY) / PAYMENTS);
    const party = parties[n % PARTIES];
    copies[n % 10 < 7 ? 0 : (n % 2) + 1]({
      id: uuid(at),
      created_at: iso(at),
      updated_at: iso(at),
      number: null,
      date: dayOf(at),
      value_date: null,
      party_account_id: party.account,
      party_name: party.name,
      party_movement_id: null,
      group_id: null,
      session_id: null,
      source_type: null,
      source_id: null,
      printed_series: null,
      printed_no: null,
      search: fold(party.name),
    });
  }
  file.exec(`UPDATE treasury_balance SET
    balance = (SELECT SUM(amount) FROM treasury_movement m WHERE m.account_id = treasury_balance.account_id),
    balance_base = (SELECT SUM(amount_base) FROM treasury_movement m WHERE m.account_id = treasury_balance.account_id)`);
});
console.log(`\nThe till: ${PAYMENTS} payments over ${DAYS} days`);
firstDayEnd(world);
measure("Never opened a day before", tillTargets(world, asked));

// The day opened long ago and never closed: all the years are in it.
inFile((file) => {
  opened = file
    .prepare("SELECT * FROM treasury_session WHERE status = 'open'")
    .get();
  file
    .prepare(
      `UPDATE treasury_session SET opening_count = 0, opening_date = ?, opened_at = ? WHERE id = ?`
    )
    .run(dayOf(start), iso(start), opened.id);
  file
    .prepare("UPDATE treasury_movement SET session_id = ? WHERE account_id = ?")
    .run(opened.id, opened.account_id);
});
measure("One day open for two years", tillTargets(world, asked));
closeDay(world, "day end: the first close, two years in it");

// Closed every evening.
inFile((file) => {
  const close = copier(
    file,
    "treasury_session",
    file.prepare("SELECT * FROM treasury_session").get()
  );
  const move = file.prepare(
    "UPDATE treasury_movement SET session_id = ? WHERE account_id = ? AND date = ?"
  );
  file.exec("UPDATE treasury_movement SET session_id = NULL");
  file.exec("DELETE FROM treasury_session");
  for (let back = DAYS; back >= 0; back--) {
    const at = NOW - back * DAY;
    const id = uuid(at);
    const isOpen = back === 0;
    close({
      id,
      created_at: iso(at),
      updated_at: iso(at),
      opened_at: iso(at),
      opening_date: dayOf(at),
      opening_count: 0,
      ...(isOpen
        ? {
            status: "open",
            closed_at: null,
            closing_date: null,
            expected: null,
            counted: null,
            difference: null,
          }
        : { closed_at: iso(at + DAY / 3), closing_date: dayOf(at) }),
    });
    move.run(id, opened.account_id, dayOf(at));
  }
});
measure("Closed every evening", tillTargets(world, asked));
closeDay(world, "day end: the close of one day");

if (process.env.PERF_TRY_INDEXES === "1" && TRY_INDEXES.length > 0) {
  const tuning = new DatabaseSync(join(world.directory, "data", "service.db"));
  for (const sql of TRY_INDEXES) tuning.exec(sql);
  tuning.close();
  world.restart();
  measure(
    `With the candidate indexes:\n  ${TRY_INDEXES.join("\n  ")}`,
    targets
  );
}
world.close();
