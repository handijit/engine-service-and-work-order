// What `perf.mjs` and `perf-earlier.mjs` share: the timing, the day end's and Bugün's screens as
// they open, every report as a flat list, and the document lists under each filter and order.
import { initialValues } from "@handijitcom/report";

const RUNS = 5;

/** One run after another over `world`: an operation's value or a list's page, refusals thrown. */
const caller = (world) => (channel, input) => {
  const answer = world.call(channel, input);
  // A list answers its page as it is.
  if (answer.ok === undefined) return answer;
  if (!answer.ok)
    throw new Error(`${channel}: ${answer.message ?? JSON.stringify(answer)}`);
  return "row" in answer ? answer.row : answer.value;
};

const timed = (fn) => {
  const begin = performance.now();
  fn();
  return performance.now() - begin;
};
const median = (fn) => {
  fn();
  const times = Array.from({ length: RUNS }, () => timed(fn));
  return times.sort((a, b) => a - b)[Math.floor(RUNS / 2)];
};
const row = (name, ms, target, result) =>
  console.log(
    `${name.padEnd(52)} ${ms.padStart(10)} ${target.padStart(7)}  ${result}`
  );
const heading = (title) => {
  console.log(`\n${title}`);
  row("Operation", "Median ms", "Target", "Result");
};
/** Each `[name, limit, fn]`, the median of five after a warm-up; a miss is printed, not failed. */
const measure = (title, list) => {
  heading(title);
  const misses = [];
  for (const [name, limit, fn] of list) {
    let ms;
    try {
      ms = median(fn);
    } catch (error) {
      misses.push(name);
      row(name, "error", String(limit), error.message);
      continue;
    }
    const isMet = ms <= limit;
    if (!isMet) misses.push(name);
    row(name, ms.toFixed(1), String(limit), isMet ? "pass" : "FAIL");
  }
  console.log(
    misses.length === 0 ? "Every target met." : `MISSED: ${misses.join("; ")}`
  );
  return misses.length === 0;
};
/** What is done once and has no limit: its time is written. */
const once = (name, fn) =>
  row(name, timed(fn).toFixed(1), "–", "once, no limit");

const OPEN_STATES = [
  "open",
  "in_progress",
  "awaiting_parts",
  "at_external_service",
  "completed",
];

/** The day end's screens and Bugün, each as its page reads it. */
const tillTargets = (world, { today, name }) => {
  const valueOf = caller(world);
  const month = `${today.slice(0, 7)}-01`;
  return [
    [
      "day end: the open day",
      300,
      () => {
        if (valueOf("billing.cashSession.current", {}) === null)
          throw new Error("no open day");
      },
    ],
    [
      "Bugün, all it reads",
      300,
      () => {
        valueOf("workorder.view.counts", {});
        valueOf("billing.receivables", {});
        valueOf("request.today", {});
        valueOf("field.day", { day: today });
        valueOf("recall.recall:list", {
          filters: { status: ["listed", "invited"] },
          limit: 1,
        });
        valueOf("workorder.view.list", { statuses: OPEN_STATES, limit: 100 });
        valueOf("shell.company.get", {});
        valueOf("personnel.summary", {});
      },
    ],
    ["till movements, every day", 300, () => valueOf("billing.movements", {})],
    [
      "till movements, this month",
      300,
      () => valueOf("billing.movements", { from: month, to: today }),
    ],
    [
      "till movements, a name",
      300,
      () => valueOf("billing.movements", { search: name }),
    ],
    [
      "closed days",
      300,
      () => valueOf("billing.cashSession.closed", { limit: 100 }),
    ],
  ];
};

/** The first day end of a till that was never opened, as its screen reads and closes it. */
const firstDayEnd = (world) => {
  const valueOf = caller(world);
  if (valueOf("billing.cashSession.current", {}) === null)
    once("day end: the day is opened", () =>
      valueOf("billing.cashSession.open", {})
    );
};
const closeDay = (world, name) => {
  const valueOf = caller(world);
  const { session, expected } = valueOf("billing.cashSession.current", {});
  once(name, () =>
    valueOf("billing.cashSession.close", {
      session: session.id,
      counted: expected,
      expected,
    })
  );
};

/**
 * Every report as a flat list (no grouping, its own order): with the values it opens with, of one
 * day, of one customer, and of every day there is.
 */
const reportTargets = (world, { today, day, name }) => {
  const valueOf = caller(world);
  return valueOf("dashboard.report.list", {})
    .flatMap(({ reports }) => reports)
    .flatMap(({ id }) => {
      const { definition } = valueOf("dashboard.report.get", { id });
      const opened = initialValues(definition, today);
      const ofType = (type, value) =>
        Object.fromEntries(
          definition.filters
            .filter((filter) => filter.type === type)
            .slice(0, 1)
            .map(({ key }) => [key, value])
        );
      const every = ofType("dateRange", { from: "2000-01-01", to: today });
      const oneDay = ofType("dateRange", { from: day, to: day });
      const customer = definition.filters.some(({ key }) => key === "account")
        ? { ...every, account: name }
        : {};
      const target = (what, limit, filters) => [
        `${id.replace("service.", "").toUpperCase()} ${what}`,
        limit,
        () =>
          valueOf("dashboard.report.page", {
            id,
            request: { filters, sort: null, grouping: null, limit: 200 },
          }),
      ];
      return [
        target("as it opens", 1000, opened),
        ...(Object.keys(oneDay).length === 0
          ? []
          : [target("one day", 1000, oneDay)]),
        ...(Object.keys(customer).length === 0
          ? []
          : [target("one customer", 1000, customer)]),
        target("every day", 3000, every),
      ];
    });
};

/** Every state and every order of an invoice or a purchase order, both ways. */
const DOCUMENT_STATES = [
  "draft",
  "needs_fix",
  "pending_approval",
  "approved",
  "final",
  "closed",
  "cancelled",
  "rejected",
];
const DOCUMENT_ORDERS = ["number", "date", "party_name", "status"];

/**
 * The invoice, purchase order and quote lists: as they open, under each filter, in each order, a
 * name searched, and what the screens ask together. `rows` says how many there are, so an empty
 * list is not taken for a fast one.
 */
const listTargets = (world, { name }) => {
  const valueOf = caller(world);
  const documents = [
    ["invoices", "billing.invoice:list"],
    ["purchase orders", "parts.purchase-order:list"],
  ].flatMap(([label, channel]) => {
    const { rows, total } = valueOf(channel, { limit: 1 });
    const target = (what, input) => [
      `${label} (${total}): ${what}`,
      300,
      () => valueOf(channel, { limit: 100, ...input }),
    ];
    const account = rows[0]?.account;
    const order = rows[0]?.work_order;
    return [
      target("as it opens", {}),
      target("a thousand rows", { limit: 1000 }),
      target("a name", { search: name }),
      ...DOCUMENT_STATES.map((state) =>
        target(`state ${state}`, { filters: { status: [state] } })
      ),
      target("not closed", {
        filters: { status: DOCUMENT_STATES.slice(0, 5) },
      }),
      ...DOCUMENT_ORDERS.flatMap((field) =>
        ["asc", "desc"].map((direction) =>
          target(`by ${field}, ${direction}`, { sort: { field, direction } })
        )
      ),
      target("final, by name", {
        filters: { status: ["final"] },
        sort: { field: "party_name", direction: "asc" },
      }),
      target("a name, by state", {
        search: name,
        sort: { field: "status", direction: "asc" },
      }),
      ...(account
        ? [
            target("an account", { filters: { account: [account] } }),
            target("an account's final ones", {
              filters: { account: [account], status: ["final"] },
            }),
          ]
        : []),
      ...(order
        ? [target("a job's", { filters: { "work-order": [order] } })]
        : []),
    ];
  });
  const { rows, total } = valueOf("sales.quote.list", { limit: 1 });
  const quotes = (what, channel, input) => [
    `quotes (${total}): ${what}`,
    300,
    () => valueOf(channel, input),
  ];
  const others = [
    "billing.invoice.unpaid",
    "workorder.view.collections",
  ].flatMap((channel) => [
    [channel, 300, () => valueOf(channel, { limit: 100 })],
    [
      `${channel}, a name`,
      300,
      () => valueOf(channel, { search: name, limit: 100 }),
    ],
  ]);
  return [
    ...documents,
    ...others,
    quotes("as it opens", "sales.quote.list", { limit: 100 }),
    quotes("a thousand rows", "sales.quote.list", { limit: 1000 }),
    quotes("a name", "sales.quote.list", { search: name, limit: 100 }),
    ...(rows.length === 0
      ? []
      : [
          quotes("a customer's", "sales.quote.list", {
            account: rows[0].customer.id,
            limit: 100,
          }),
        ]),
    quotes("its counts", "sales.quote.counts", {}),
  ];
};

/** The part with the most orders, and one of them that came in part. */
const mostOrdered = (world) =>
  world.read(
    `SELECT v.product_id AS product, COUNT(*) AS orders, MAX(CASE WHEN EXISTS (
         SELECT 1 FROM commercialdocument_line r WHERE r.source_line_id = l.id) THEN d.id END) AS purchase
       FROM commercialdocument_document d
       JOIN commercialdocument_line l ON l.document_id = d.id
       JOIN product_variant v ON v.id = l.item_id
      WHERE d.type = 'purchase_order' GROUP BY v.product_id ORDER BY orders DESC LIMIT 1`
  )[0];

/** An order's page, what is on its way of a part, and the call list. */
const orderTargets = (world, { name }) => {
  const valueOf = caller(world);
  const { product, orders, purchase } = mostOrdered(world);
  const recalls = (what, input) => [
    `call list (${valueOf("recall.recall:list", { limit: 1, ...input }).total}): ${what}`,
    300,
    () => valueOf("recall.recall:list", { limit: 200, ...input }),
  ];
  const open = { status: ["listed", "invited"] };
  return [
    [
      "purchase order, its page",
      300,
      () => {
        valueOf("parts.purchase-order:get", purchase);
        const { receipts } = valueOf("parts.purchaseOrder.lines", {
          id: purchase,
        });
        if (receipts.length === 0) throw new Error("no receipt");
      },
    ],
    [
      `part (${orders} orders), its page with what is on its way`,
      300,
      () => {
        if (!(valueOf("parts.part.view", { product }).stock.onOrder > 0))
          throw new Error("nothing on its way");
      },
    ],
    recalls("as its screen opens", { filters: open }),
    recalls("a name", { filters: open, search: name }),
    recalls("every state", {}),
    [
      "call list, printed",
      1000,
      () =>
        valueOf("outputs.render", {
          output: "call-list",
          record: "all",
          params: {},
        }),
    ],
  ];
};

/** R26 as `reportTargets` asks it. */
const reportTargetsOf = (world, asked, code) =>
  reportTargets(world, asked).filter(([target]) =>
    target.startsWith(`${code} `)
  );

export {
  caller,
  closeDay,
  firstDayEnd,
  listTargets,
  measure,
  once,
  orderTargets,
  reportTargets,
  reportTargetsOf,
  tillTargets,
};
