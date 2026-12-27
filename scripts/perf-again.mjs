// Measures again over a file `PERF_KEEP=<file> node scripts/perf.mjs` kept, in about a minute: R26 and
// R24, the month's prim, an order's page, what is on its way of a part, the call list and Bakımı
// gelenler. A second argument measures only what has it in its name. Exits 1 on a miss.
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { createTestWorld } from "../build/testing.mjs";
import {
  caller,
  measure,
  orderTargets,
  reportTargetsOf,
} from "./perf-tools.mjs";

const [file, only = ""] = process.argv.slice(2);
if (file === undefined)
  throw new Error("node scripts/perf-again.mjs <the kept file> [a name]");
const NOW = Date.parse("2026-12-13T09:00:00.000Z");
const asked = { today: "2026-12-13", day: "2026-11-10", name: "Yılmaz" };
const world = createTestWorld({ now: () => NOW, file });
const valueOf = caller(world);

/** Works on the copy itself, the world opened anew after. */
const inFile = (sql) => {
  const db = new DatabaseSync(join(world.directory, "data", "service.db"));
  db.exec(`BEGIN; ${sql} COMMIT;`);
  db.close();
  world.restart();
};

/**
 * Every vehicle's maintenance is past its day, as a shop's old customers' is, and a thousand
 * deferred works of an earlier version have come with it.
 */
const bringDue = () => {
  valueOf("maintenance.plans.ensure", {});
  inFile(`
    UPDATE asset_plan_rule SET start_on = '2025-11-20' WHERE kind = 'periyodik_bakim';
    DELETE FROM asset_plan_state;
    INSERT INTO service_recall (id, version, created_at, updated_at, source_type, source_id,
        account_id, object_id, reason_code, due_on, status)
      SELECT l.id, 1, l.created_at, l.updated_at, 'workorder.line', l.id,
        w.customer_account_id, w.object_id, 'deferred', '2026-12-01', 'listed'
      FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
      WHERE l.kind = 'labour' LIMIT 1000;`);
};
const duePage = (search) => () => {
  const { rows } = valueOf(
    "maintenance.due",
    search === undefined ? {} : { search }
  );
  if (!rows.some((row) => row.recall) || !rows.some((row) => row.plan))
    throw new Error("a plan or a deferred work is not listed");
};

const groups = [
  () => [
    "Prim and staff",
    [
      ...["2026-12", "2026-10"].map((month) => [
        `prim of ${month}`,
        300,
        () => {
          const { entries } = valueOf("commission.month", { month });
          if (entries.length === 0) throw new Error(`${month}: no prim`);
        },
      ]),
      ...reportTargetsOf(world, asked, "R24"),
    ],
  ],
  () => {
    // The kept file has a handful of prices; here every job's is its own.
    inFile(
      "UPDATE workorder_line SET unit_price = unit_price + rowid WHERE kind = 'labour';"
    );
    return [
      "R24, no two prices alike",
      reportTargetsOf(world, asked, "R24").slice(-1),
    ];
  },
  () => ["Orders and calls", orderTargets(world, asked)],
  // R26 opens with a fifth of the limit to spare on a quiet machine.
  () => [
    "R26",
    reportTargetsOf(world, asked, "R26").map(([name, limit, fn]) => [
      name,
      name.endsWith("as it opens") ? 800 : limit,
      fn,
    ]),
  ],
  () => {
    bringDue();
    const { total } = valueOf("maintenance.due", {});
    return [
      "Bakımı gelenler",
      [
        [`Bakımı gelenler (${total}): as it opens`, 300, duePage()],
        [`Bakımı gelenler (${total}): a name`, 300, duePage(asked.name)],
        // Bugün's box and the tab Hatırlatmalar count the call list, deferred works among it.
        [
          "Hatırlatmalar: the box and the tab's count",
          300,
          () =>
            valueOf("recall.recall:list", {
              filters: { status: ["listed", "invited"] },
              limit: 1,
            }),
        ],
      ],
    ];
  },
];
try {
  const met = groups.flatMap((group) => {
    if (only !== "" && !group.toString().includes(only)) return [];
    const [title, targets] = group();
    return [measure(title, targets)];
  });
  process.exitCode = met.every(Boolean) ? 0 : 1;
} finally {
  world.close();
}
