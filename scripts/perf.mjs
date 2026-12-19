// S28 "Hacim ve hız" (engine document section 9, ORTAK.md section 18): a separate measurement, not
// part of `npm run verify`. A small base is made through the operations (accounts, vehicles, work
// order types, catalog cards), then 100,000 work orders and 1,000,000 lines (with their totals,
// coverage, workflow history and the invoices of the finished ones) are written straight into the
// domain tables in one transaction. Each target operation is timed (one warm-up, then the median
// of five) against its limit. It always exits 0: a miss is printed, not failed.
// PERF_TRY_INDEXES=1 measures again after the candidate indexes below are created on this file.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { initialValues } from "@handijitcom/report";

import { createTestWorld } from "../build/testing.mjs";

const ORDERS = 100_000;
const LINES = 1_000_000;
const PARTIES = 1_500;
const DAYS = 730;
const RUNS = 5;
const NOW = Date.parse("2026-12-13T09:00:00.000Z");
const DAY = 86_400_000;

/** Candidate indexes, tried only with PERF_TRY_INDEXES=1 (the engine's schema owns the real ones). */
const TRY_INDEXES = [
  // R16's cost summed in SQL over the order's lines without reading the table rows.
  `CREATE INDEX IF NOT EXISTS perf_line_cost_idx ON workorder_line
     (work_order_id, approval_status, kind, quantity, unit_cost, item_id, warehouse_id)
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
const OTHER = [
  ["service", "Klima gazı dolumu", 900_000],
  ["surcharge", "Atık bertaraf bedeli", 150_000],
  ["external_service", "Rot balans (dış servis)", 1_100_000],
];
/** A status by the order's age: the recent are still in the workshop, the old mostly closed. */
const statusOf = (age) =>
  age <= 14
    ? weighted([
        ["open", 25],
        ["in_progress", 25],
        ["awaiting_parts", 10],
        ["awaiting_approval", 8],
        ["completed", 14],
        ["delivered", 15],
        ["cancelled", 3],
      ])
    : weighted([
        ["closed", 72],
        ["delivered", 15],
        ["completed", 3],
        ["cancelled", 5],
        ["open", 2],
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
const FINISHED = new Set(["completed", "delivered", "closed"]);
/** The workflow steps to a status: [transition, from, to, from stage, to stage]. */
const STEPS = {
  start: ["start", "open", "in_progress", "kabul", "onarim"],
  await_parts: [
    "await_parts",
    "in_progress",
    "awaiting_parts",
    "onarim",
    "onarim",
  ],
  await_approval: [
    "await_approval",
    "in_progress",
    "awaiting_approval",
    "onarim",
    "onarim",
  ],
  complete: ["complete", "in_progress", "completed", "onarim", "hazir"],
  deliver: ["deliver", "completed", "delivered", "hazir", "hazir"],
  close: ["close", "delivered", "closed", "hazir", "hazir"],
  cancel: ["cancel", "open", "cancelled", "kabul", "kabul"],
};
const PATH = {
  open: [],
  in_progress: ["start"],
  awaiting_parts: ["start", "await_parts"],
  awaiting_approval: ["start", "await_approval"],
  completed: ["start", "complete"],
  delivered: ["start", "complete", "deliver"],
  closed: ["start", "complete", "deliver", "close"],
  cancelled: ["cancel"],
};
const STAGE = {
  open: "kabul",
  cancelled: "kabul",
  in_progress: "onarim",
  awaiting_parts: "onarim",
  awaiting_approval: "onarim",
  completed: "hazir",
  delivered: "hazir",
  closed: "hazir",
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
].map(([code, name]) =>
  save("workorder.type", { code, name, stage_set: "standart" })
);
const labours = [
  ["ISC", "İşçilik", 5_000_000],
  ["ISC-ELK", "Elektrik işçiliği", 6_000_000],
  ["ISC-KAP", "Kaporta işçiliği", 5_500_000],
  ["DIAG", "Arıza tespiti", 1_500_000],
].map(([code, name, price]) => ({
  name,
  price,
  product: save("catalog.product", {
    code,
    name,
    kind: "service",
    unit: "adet",
    sale_price: price,
    vat_rate: 2000,
  }).id,
}));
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
for (const id of labours)
  id.variant = world.read(
    "SELECT id FROM product_variant WHERE product_id = ?",
    id.product
  )[0].id;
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
  "stage",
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
  "from_stage",
  "to_stage",
  "stage_set",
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
  const open = !FINISHED.has(status) && status !== "cancelled";
  const at = iso(openedAt);
  const id = uuid(openedAt);
  const code = `IE${String(n + 2).padStart(6, "0")}`;
  const complaint = pick(COMPLAINTS);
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
    pick(types).id,
    party.account,
    "asset.object",
    party.object,
    status,
    STAGE[status],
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

  // The lines and the total they make.
  const sums = {
    labour: 0,
    part: 0,
    service: 0,
    surcharge: 0,
    external_service: 0,
  };
  const total = {
    count: 0,
    net: 0,
    vat: 0,
    pendingCount: 0,
    pending: 0,
    rejected: 0,
  };
  const counted = [];
  const lineCount = linesOf(n);
  for (let sort = 0; sort < lineCount; sort++) {
    const kind = weighted([
      ["labour", 30],
      ["part", 50],
      ["other", 20],
    ]);
    const quantity = 10_000 * (1 + Math.floor(random() * 3));
    let line;
    if (kind === "labour") {
      const labour = pick(labours);
      line = [
        "labour",
        labour.name,
        "product.variant",
        labour.variant,
        labour.price,
        null,
      ];
    } else if (kind === "part") {
      const [name, price, cost] = pick(PARTS);
      line = ["part", name, null, null, price, cost];
    } else {
      const [other, name, price] = pick(OTHER);
      line = [other, name, null, null, price, null];
    }
    const approval = open
      ? weighted([
          ["not_required", 85],
          ["approved", 7],
          ["pending", 5],
          ["rejected", 3],
        ])
      : weighted([
          ["not_required", 92],
          ["approved", 6],
          ["rejected", 2],
        ]);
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
      line[2],
      line[3],
      quantity,
      "C62",
      line[4],
      0,
      2000,
      line[5],
      1,
      approval,
      "",
      fold(line[1])
    );
    const net = Math.round((quantity * line[4]) / 1_000_000);
    if (approval === "pending") {
      total.pendingCount += 1;
      total.pending += net;
    } else if (approval === "rejected") total.rejected += net;
    else {
      sums[line[0]] += net;
      total.net += net;
      total.vat += Math.round((net * 2000) / 10_000);
      counted.push({
        id: lineId,
        line,
        quantity,
        net,
        position: counted.length + 1,
      });
    }
    total.count += 1;
  }
  written.lines += lineCount;
  totalInsert.run(
    id,
    "TRY",
    total.count,
    sums.labour,
    sums.part,
    sums.service,
    sums.surcharge,
    sums.external_service,
    total.net,
    total.vat,
    total.net + total.vat,
    total.net,
    0,
    total.pendingCount,
    total.pending,
    0,
    total.rejected
  );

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
    "kabul",
    "standart",
    null,
    "system",
    "",
    iso(stepAt),
    "{}"
  );
  PATH[status].forEach((key, index) => {
    const [transition, from, to, fromStage, toStage] = STEPS[key];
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
      fromStage,
      toStage,
      "standart",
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
        line[4],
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
const median = (fn) => {
  fn();
  const times = [];
  for (let run = 0; run < RUNS; run++) {
    const begin = performance.now();
    fn();
    times.push(performance.now() - begin);
  }
  return times.sort((a, b) => a - b)[Math.floor(RUNS / 2)];
};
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
  ["report R02 first page", 1000, reportPage("R02")],
  ["report R16 first page", 1000, reportPage("R16")],
  ["report R33 first page", 1000, reportPage("R33")],
];
const measure = (title) => {
  console.log(`\n${title}`);
  console.log(
    `${"Operation".padEnd(44)} ${"Median ms".padStart(10)} ${"Target".padStart(7)}  Result`
  );
  const misses = [];
  for (const [name, limit, fn] of targets) {
    let ms;
    try {
      ms = median(fn);
    } catch (error) {
      console.log(
        `${name.padEnd(44)} ${"error".padStart(10)} ${String(limit).padStart(7)}  FAIL (${error.message})`
      );
      misses.push(name);
      continue;
    }
    const pass = ms <= limit;
    if (!pass) misses.push(name);
    console.log(
      `${name.padEnd(44)} ${ms.toFixed(1).padStart(10)} ${String(limit).padStart(7)}  ${pass ? "pass" : "FAIL"}`
    );
  }
  console.log(
    misses.length === 0 ? "Every target met." : `MISSED: ${misses.join("; ")}`
  );
};
measure("S28 timings (median of 5 after one warm-up)");
if (process.env.PERF_TRY_INDEXES === "1" && TRY_INDEXES.length > 0) {
  const tuning = new DatabaseSync(join(world.directory, "data", "service.db"));
  for (const sql of TRY_INDEXES) tuning.exec(sql);
  tuning.close();
  world.restart();
  measure(`With the candidate indexes:\n  ${TRY_INDEXES.join("\n  ")}`);
}
world.close();
