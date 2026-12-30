import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { SQLInputValue } from "node:sqlite";

import { createDataContext } from "@handijitcom/data/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import { ledgerInvariants } from "@handijitcom/domain-stock/testing";
import { checkWorlds, runWorld } from "@handijitcom/engine-kit/testing";
import type { Invariant, WorldStep } from "@handijitcom/engine-kit/testing";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { orderAndReceive, partCard } from "../support/parts";
import { save, SLOW, valueOf } from "../support/world";

type Line = {
  readonly id: string;
  readonly order: string;
  readonly kind: "stocked" | "cardless";
};
type Item = {
  readonly id: string;
  readonly label: string;
  readonly order: string | null;
};

/** A world of S29: the engine over its file, the seeded base and what the steps made. */
type World = {
  readonly world: TestWorld;
  /** One read-only connection to the file for the whole world (opening one per read is slow). */
  readonly db: DatabaseSync;
  readonly read: <R>(sql: string, ...params: SQLInputValue[]) => R[];
  readonly clock: { now: number };
  readonly accounts: readonly string[];
  readonly car: string;
  readonly type: string;
  readonly parts: readonly string[];
  readonly bins: readonly string[];
  readonly orders: string[];
  readonly lines: Line[];
  readonly invoices: string[];
  readonly items: Item[];
};

type Answer = {
  ok: boolean;
  value?: unknown;
  row?: { id: string };
  code?: string;
  details?: { reason?: unknown };
};

const START = Date.parse("2026-11-12T09:00:00.000Z");
const HOUR = 3_600_000;
const DONE = ["completed", "delivered", "closed"];
const OPEN = ["open", "in_progress", "awaiting_parts"];
const WRONG_LABEL = "YANLIS-ETIKET";
/** The user's steps (Teslim et, the parts' mark and the invoice are operations of their own). */
const TRANSITIONS = ["start", "resume", "reopen", "cancel", "restore"];

/** One of `list` by a draw (`undefined` for an empty list). */
const pick = <T>(draw: number | undefined, list: readonly T[]): T =>
  list[Math.floor((draw ?? 0) * list.length)] as T;

/** An operation's answer; a refusal is an answer too, a fault is thrown. */
const call = (state: World, channel: string, input?: unknown): Answer => {
  try {
    return state.world.call<Answer>(channel, input);
  } catch (error) {
    const { name, code } = error as { name?: string; code?: string };
    if (name === "ServiceError" && code !== undefined && code !== "FAULT")
      return { ok: false, code };
    throw error;
  }
};

/** What a step answered, for the replay's log. */
const told = (answer: Answer): string =>
  answer.ok
    ? "ok"
    : `refused ${String(answer.code)}${
        answer.details?.reason === undefined
          ? ""
          : `:${String(answer.details.reason)}`
      }`;

const versionOf = (state: World, table: string, id: string): number =>
  state.read<{ version: number }>(
    `SELECT version FROM ${table} WHERE id = ?`,
    id
  )[0]?.version ?? 1;

/** The orders in one of these statuses; all of them when none is. */
const ordersIn = (state: World, statuses: readonly string[]): string[] => {
  const found = state
    .read<{ id: string }>(
      `SELECT id FROM workorder_work_order WHERE status IN (${statuses
        .map(() => "?")
        .join(", ")})`,
      ...statuses
    )
    .map((row) => row.id)
    .filter((id) => state.orders.includes(id));
  return found.length === 0 ? state.orders : found;
};

/** The seeded base (engine document section 9, S29): every world starts from it. */
const setup = (): World => {
  const clock = { now: START };
  const world = createTestWorld({ now: () => clock.now });
  try {
    const accounts = ["Ayşe Yılmaz", "Murat Çelik"].map(
      (name, index) =>
        save(world, "party.account", {
          name,
          kind: "individual",
          phone: `0532 123 45 6${String(index)}`,
        }).id
    );
    const car = save(world, "vehicle.profile", {
      plate: "34 ABC 123",
      owner: accounts[0],
    }).object as string;
    const type = save(world, "workorder.type", {
      code: "ONR",
      name: "Onarım",
    }).id;
    const parts = ["BALATA", "DISK", "FILTRE"].map(
      (code) => partCard(world, code).id
    );
    const supplier = save(world, "party.account", {
      name: "Yedek Parça A",
      kind: "corporate",
    }).id;
    // A few units each: enough for some lines, short for others (R37).
    orderAndReceive(
      world,
      parts.map((product) => ({ supplier, product, quantity: 30_000 }))
    );
    const bins = ["A-01", "A-02", "A-03"];
    bins.forEach((code, index) =>
      valueOf(
        world.call("safekeeping.bin.save", {
          code,
          zone: "A",
          pickOrder: index,
        })
      )
    );
    const order = save(world, "workorder.work-order", {
      type,
      account: accounts[0],
      object: car,
    }).id;
    const db = new DatabaseSync(join(world.directory, "data", "service.db"), {
      readOnly: true,
    });
    return {
      world,
      db,
      read: <R>(sql: string, ...params: SQLInputValue[]) =>
        db.prepare(sql).all(...params) as R[],
      clock,
      accounts,
      car,
      type,
      parts,
      bins,
      orders: [order],
      lines: [],
      invoices: [],
      items: [],
    };
  } catch (error) {
    world.close();
    throw error;
  }
};

const nothing = "skip (nothing to act on)";

/** The steps (engine document section 9, S29): what a counter, a workshop and a till do. */
const STEPS: Readonly<
  Record<string, (state: World, draws: readonly number[]) => string>
> = {
  open: (state, [a, b]) => {
    const answer = call(state, "workorder.work-order:save", {
      type: state.type,
      account: pick(a, state.accounts),
      ...((b ?? 0) < 0.5 ? { object: state.car } : {}),
    });
    if (answer.ok) {
      state.orders.push((answer.row as { id: string }).id);
    }
    return told(answer);
  },
  line: (state, [a, b, c, d, e]) => {
    if (state.orders.length === 0) return nothing;
    // Mostly an order still being worked on; now and then a locked one.
    const order = pick(
      a,
      (e ?? 0) < 0.85 ? ordersIn(state, OPEN) : state.orders
    );
    const kind = pick(b, ["stocked", "cardless"] as const);
    const quantity = pick(c, [10_000, 20_000, 30_000]);
    const input =
      kind === "stocked"
        ? { product: pick(d, state.parts) }
        : { description: "Serbest parça", unitPrice: 1_250_333 };
    const answer = call(state, "workorder.line.add", {
      workOrder: order,
      quantity,
      ...input,
    });
    if (answer.ok)
      state.lines.push({ id: answer.value as string, order, kind });
    return told(answer);
  },
  quantity: (state, [a, b]) => {
    if (state.lines.length === 0) return nothing;
    const line = pick(a, state.lines);
    return told(
      call(state, "workorder.line.update", {
        id: line.id,
        version: versionOf(state, "workorder_line", line.id),
        quantity: pick(b, [10_000, 20_000, 40_000]),
      })
    );
  },
  // Somebody counts a shelf, now and then from an old screen, or takes a count back.
  count: (state, [a, b, c]) => {
    const product = pick(a, state.parts);
    const [taken] = state.read<{ id: string }>(
      "SELECT id FROM stock_movement WHERE kind = 'stock_correction' ORDER BY created_at DESC LIMIT 1"
    );
    if (taken !== undefined && (c ?? 0) < 0.25)
      return `take back: ${told(
        call(state, "parts.stock.takeBack", { movement: taken.id })
      )}`;
    const [held] = state.read<{ quantity: number }>(
      `SELECT COALESCE(SUM(s.quantity), 0) AS quantity FROM stock_summary s
         JOIN product_variant v ON v.id = s.variant_id WHERE v.product_id = ?`,
      product
    );
    return told(
      call(state, "parts.stock.count", {
        product,
        counted: pick(b, [0, 10_000, 40_000]),
        seen: (held?.quantity ?? 0) + ((c ?? 0) > 0.9 ? 10_000 : 0),
      })
    );
  },
  labour: (state, [a, b]) =>
    told(
      call(state, "workorder.labour.save", {
        workOrder: pick(a, ordersIn(state, OPEN)),
        unitPrice: pick(b, [0, 4_500_000, 12_345_600]),
      })
    ),
  transition: (state, [a, b, c]) => {
    const order = pick(a, state.orders);
    const transition = pick(b, TRANSITIONS);
    return `${transition}: ${told(
      call(state, "workorder.transition", {
        id: order,
        version: versionOf(state, "workorder_work_order", order),
        transition,
        ...(transition === "reopen" || transition === "cancel"
          ? { reason: "Müşteri yeniden geldi" }
          : {}),
        // What became of the money: asked only when some was taken, or given back.
        ...(transition === "cancel"
          ? { money: pick(c, ["refunded", "kept"]) }
          : transition === "restore"
            ? { money: pick(c, ["given", "here"]) }
            : {}),
      })
    )}`;
  },
  // The top of the job: its VAT, its discount, its customer.
  change: (state, [a, b, c]) =>
    told(
      call(state, "workorder.change", {
        workOrder: pick(a, ordersIn(state, OPEN)),
        ...pick<object>(b, [
          { vatIncluded: (c ?? 0) < 0.5 },
          {
            discount: pick<object | null>(c, [
              null,
              { amount: 12_345 },
              { amount: 99_999 },
              { rate: 1000 },
              { rate: 333 },
            ]),
            accept: ["money_kept"],
          },
          { account: pick(c, state.accounts) },
        ]),
      })
    ),
  // "Para geri ver": all of what is to be given back.
  refund: (state, [a]) => {
    const order = pick(a, state.orders);
    const { value } = call(state, "workorder.money", { workOrder: order });
    const { toReturn } = value as { toReturn: number };
    return toReturn === 0
      ? nothing
      : told(
          call(state, "workorder.refund", {
            workOrder: order,
            amount: toReturn,
          })
        );
  },
  partsWaiting: (state, [a, b]) =>
    told(
      call(state, "workorder.partsWaiting.set", {
        workOrder: pick(a, ordersIn(state, OPEN)),
        waiting: (b ?? 0) < 0.6,
      })
    ),
  // Teslim et with what its window shows: paid whole, in part or not at all, what is left on credit
  // or let off, with or without its invoice.
  deliver: (state, [a, b, c, d]) => {
    const order = pick(a, ordersIn(state, OPEN));
    const read = call(state, "workorder.delivery", { workOrder: order });
    const asked = read.value as {
      version: number;
      money: { remaining: number };
    };
    const { remaining: due } = asked.money;
    const amount = pick(c, [0, Math.floor(due / 3), due]);
    const answer = call(state, "workorder.deliver", {
      workOrder: order,
      version: asked.version,
      invoice: (d ?? 0) < 0.5,
      reissue: (d ?? 0) < 0.25,
      overpaid: pick(b, ["refunded", "kept"]),
      ...(amount === 0 ? {} : { payment: { amount, method: "cash" } }),
      ...(amount < due
        ? pick<object>(b, [{ dueOn: "2027-06-01" }, {}, { letOff: true }])
        : {}),
    });
    if (answer.ok)
      state.invoices.push(...(answer.value as { invoices: string[] }).invoices);
    return told(answer);
  },
  invoice: (state, [a]) => {
    if (state.orders.length === 0) return nothing;
    const order = pick(a, ordersIn(state, DONE));
    const drafted = call(state, "billing.invoice.fromWorkOrder", {
      workOrder: order,
    });
    if (!drafted.ok) return told(drafted);
    const drafts = drafted.value as string[];
    if (drafts.length === 0) return "drafted 0";
    const issued = call(state, "billing.invoice.issue", {
      invoices: drafts.map((id) => ({
        id,
        version: versionOf(state, "commercialdocument_document", id),
      })),
    });
    if (issued.ok) state.invoices.push(...drafts);
    return `drafted ${String(drafts.length)}, issue ${told(issued)}`;
  },
  pay: (state, [a, b, c]) => {
    const method = pick(c, ["cash", "card"]);
    // Without an invoice, a payment on account (it closes the oldest open items).
    if (state.invoices.length === 0)
      return `on account: ${told(
        call(state, "billing.payment.collect", {
          account: pick(a, state.accounts),
          amount: 50_000,
          method,
        })
      )}`;
    const invoice = pick(a, state.invoices);
    const { row } = state.world.call<Answer>("billing.invoice:get", invoice);
    const open = (row as unknown as { open_amount: number }).open_amount;
    const amount = (b ?? 0) < 0.5 ? open : Math.floor(open / 3);
    return told(
      call(state, "billing.payment.collect", {
        invoice,
        amount: Math.max(amount, 100),
        method,
      })
    );
  },
  receive: (state, [a, b]) => {
    const order =
      state.orders.length === 0 || (b ?? 0) < 0.2
        ? null
        : pick(a, state.orders);
    const answer = call(state, "safekeeping.item.receive", {
      ...(order === null
        ? { account: state.accounts[1] }
        : { workOrder: order }),
      type: "tire_set",
      tire: { size: "205/55 r16", season: "winter" },
    });
    if (answer.ok) {
      const { id, label } = answer.value as { id: string; label: string };
      state.items.push({ id, label, order });
    }
    return told(answer);
  },
  place: (state, [a, b, c]) => {
    if (state.items.length === 0) return nothing;
    const item = pick(a, state.items);
    const wrong = (c ?? 0) < 0.3;
    return told(
      call(state, "safekeeping.place", {
        binScan: pick(b, state.bins).toLowerCase(),
        labelScan: wrong ? WRONG_LABEL : item.label,
      })
    );
  },
  release: (state, [a, b]) => {
    const kept = state.items.filter((item) => item.order !== null);
    if (kept.length === 0) return nothing;
    const item = pick(a, kept);
    // A wrong label: another order's set or none of the shelf's.
    const others = state.items.filter((other) => other.order !== item.order);
    const wrong = (b ?? 0) < 0.4;
    const label = wrong
      ? (others[0]?.label ?? WRONG_LABEL)
      : item.label.toLowerCase();
    const custody = () =>
      state.read<{ n: number }>(
        "SELECT COUNT(*) AS n FROM safekeeping_custody"
      )[0]?.n;
    const before = custody();
    const answer = call(state, "safekeeping.release", {
      workOrder: item.order,
      labelScan: label,
      handedTo: "Ayşe Yılmaz",
    });
    // Section 3.4.5: a wrong label never hands a set back and writes nothing.
    if (wrong && (answer.ok || custody() !== before))
      throw new Error(`item released or written on a wrong label (${label})`);
    return told(answer);
  },
  wait: (state) => {
    // Past midnight now and then.
    state.clock.now += 30 * HOUR;
    return "+30h";
  },
  sample: (state, [a]) =>
    told(call(state, (a ?? 0) < 0.7 ? "sample.load" : "sample.clear")),
};

/** Section 3.4's promises, checked after every step. */
const INVARIANTS: readonly Invariant<World>[] = [
  {
    // 1. The job's total is its lines' sum; its amount and its debt are one figure, and its
    // invoices too, unless it was opened again: an issued invoice stays as it is.
    name: "total",
    check: (state) =>
      state.orders.flatMap((order) => {
        const listed = state.world.call<Answer>("workorder.line.list", {
          workOrder: order,
        });
        const {
          lines,
          amount: { before: total },
          money: job,
        } = listed.value as {
          lines: { net: number }[];
          amount: { before: number };
          money: {
            total: number;
            received: number;
            remaining: number;
            toReturn: number;
          };
        };
        const sum = lines.reduce((all, line) => all + line.net, 0);
        // What was paid for a cancelled job stays the customer's money and may have closed another
        // debt of theirs since; of any other job none of it can.
        const [{ spent, status }] = state.read<{
          spent: number;
          status: string;
        }>(
          `SELECT w.status AS status, CASE WHEN w.status <> 'cancelled' THEN 0 ELSE COALESCE((
               SELECT SUM(a.amount) FROM treasury_movement t
                 JOIN party_allocation a ON a.credit_id = t.party_movement_id
                   AND a.reversal_of IS NULL AND a.reversed_by IS NULL
                 JOIN party_movement d ON d.id = a.debit_id
                  AND d.source_type <> 'treasury.movement'
                WHERE t.source_id = w.id AND t.deleted_at IS NULL AND t.reversal_of IS NULL
                  AND t.reversed_by IS NULL AND t.kind <> 'refund'), 0) END AS spent
             FROM workorder_work_order w WHERE w.id = ?`,
          order
        ) as [{ spent: number; status: string }];
        const [money] = state.read<{
          gross: number;
          debt: number;
          invoiced: number | null;
          reopened: number;
        }>(
          `SELECT COALESCE((SELECT gross FROM service_work_order_amount
                WHERE work_order_id = w.id), 0) AS gross,
             COALESCE((SELECT SUM(amount) FROM party_movement
                WHERE source_id = w.id AND side = 'debit' AND reversal_of IS NULL
                  AND reversed_by IS NULL), 0) AS debt,
             (SELECT SUM(payable_base) FROM commercialdocument_document
                WHERE origin_id = w.id AND type = 'sales_invoice'
                  AND status NOT IN ('draft', 'cancelled') AND deleted_at IS NULL) AS invoiced,
             EXISTS (SELECT 1 FROM workflow_transition t
                WHERE t.subject_id = w.id
                  AND t.transition_key IN ('reopen', 'restore', 'restore_open')) AS reopened
           FROM workorder_work_order w
          WHERE w.id = ? AND w.status IN ('delivered', 'closed')`,
          order
        );
        return [
          ...(sum === total
            ? []
            : [`order ${order}: total ${String(total)} ≠ ${String(sum)}`]),
          // Toplam, Alınan and Kalan always agree on the job's screen.
          ...(job.remaining === Math.max(0, job.total - job.received) &&
          (job.remaining === 0 || job.toReturn === 0) &&
          job.total + spent === job.remaining + job.received - job.toReturn
            ? []
            : [`order ${order}: ${JSON.stringify({ spent, status, ...job })}`]),
          ...(money === undefined ||
          (money.gross === money.debt &&
            (money.invoiced === null ||
              money.reopened === 1 ||
              money.invoiced === money.debt))
            ? []
            : [`order ${order}: ${JSON.stringify(money)}`]),
        ];
      }),
  },
  {
    // 2. One open reservation a line; a done order's stocked parts issued, cardless ones never.
    name: "reservation",
    check: (state) => {
      const twice = state
        .read<{ source: string; n: number }>(
          `SELECT source_id AS source, COUNT(*) AS n FROM stock_reservation
            WHERE released_at IS NULL AND deleted_at IS NULL
            GROUP BY source_type, source_id HAVING COUNT(*) > 1`
        )
        .map((row) => `${row.source}: ${String(row.n)} open reservations`);
      // A done order's stocked part left the stock once, by its quantity; any other
      // part line of it took nothing (S14: only the difference moves).
      const done = state
        .read<{
          id: string;
          status: string;
          quantity: number;
          net: number;
          issues: number;
        }>(
          `WITH moved AS (
             SELECT source_line_id AS line, -SUM(direction * quantity) AS net,
               SUM(direction = -1) AS issues
             FROM stock_movement WHERE source_line_id IS NOT NULL AND deleted_at IS NULL
             GROUP BY source_line_id)
           SELECT l.id, w.status, l.quantity,
             COALESCE(m.net, 0) AS net, COALESCE(m.issues, 0) AS issues
           FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
             LEFT JOIN moved m ON m.line = l.id
           WHERE l.deleted_at IS NULL AND l.kind = 'part' AND l.item_id IS NOT NULL
             AND l.warehouse_id IS NOT NULL
             AND w.status IN (${DONE.map(() => "?").join(", ")})`,
          ...DONE
        )
        .flatMap((row) => {
          const expected = row.quantity;
          return row.issues === 0 || row.net !== expected
            ? [
                `line ${row.id} of a ${row.status} order: ${String(row.issues)} issues, ${String(row.net)} out for ${String(expected)}`,
              ]
            : [];
        });
      const cardless = state.lines
        .filter((line) => line.kind === "cardless")
        .map((line) => line.id);
      const free =
        cardless.length === 0
          ? []
          : state
              .read<{ id: string }>(
                `SELECT source_line_id AS id FROM stock_movement
                  WHERE source_line_id IN (${cardless.map(() => "?").join(", ")})
                 UNION SELECT source_id FROM stock_reservation
                  WHERE source_id IN (${cardless.map(() => "?").join(", ")})`,
                ...cardless,
                ...cardless
              )
              .map((row) => `cardless line ${row.id} touched the stock`);
      return [...twice, ...done, ...free];
    },
  },
  {
    // 3. Ledger against balance: the account ledger, the till, the stock.
    name: "ledger",
    check: ({ db, world }) => {
      const party = db
        .prepare(
          `SELECT e.account_id AS account FROM (
               SELECT account_id,
                 SUM(CASE side WHEN 'debit' THEN amount ELSE 0 END) AS debit,
                 SUM(CASE side WHEN 'credit' THEN amount ELSE 0 END) AS credit,
                 SUM(CASE side WHEN 'debit' THEN amount_base ELSE 0 END) AS debit_base,
                 SUM(CASE side WHEN 'credit' THEN amount_base ELSE 0 END) AS credit_base
               FROM party_movement GROUP BY account_id) e
             LEFT JOIN party_balance b ON b.account_id = e.account_id
             WHERE b.account_id IS NULL OR b.debit <> e.debit OR b.credit <> e.credit
               OR b.debit_base <> e.debit_base OR b.credit_base <> e.credit_base`
        )
        .all()
        .map((row) => `party account ${String(row.account)} off its movements`);
      const till = db
        .prepare(
          `SELECT a.id FROM treasury_account a
               LEFT JOIN treasury_balance b ON b.account_id = a.id
              WHERE COALESCE(b.balance, 0) <>
                    COALESCE((SELECT SUM(amount) FROM treasury_movement m WHERE m.account_id = a.id), 0)
                 OR COALESCE(b.balance_base, 0) <>
                    COALESCE((SELECT SUM(amount_base) FROM treasury_movement m WHERE m.account_id = a.id), 0)`
        )
        .all()
        .map((row) => `till ${String(row.id)} off its movements`);
      // A connection of its own: a long-lived one reads an FTS5 index the sample data rebuilt
      // as corrupt (its structure cached), which the stock check's quick_check sees.
      const fresh = new DatabaseSync(
        join(world.directory, "data", "service.db"),
        { readOnly: true }
      );
      try {
        const stock = createStockService(createDataContext(fresh), {
          negativeStock: () => "warn",
        });
        return [
          ...party,
          ...till,
          ...ledgerInvariants(fresh, () => stock.verify(false), {
            forbid: false,
          }),
        ];
      } finally {
        fresh.close();
      }
    },
  },
  {
    // 4. No closed order with a set still kept.
    name: "safekeeping",
    check: (state) =>
      state
        .read<{ id: string }>(
          `SELECT DISTINCT w.id FROM workorder_work_order w
             JOIN safekeeping_item i ON i.job_id = w.id AND i.deleted_at IS NULL
             JOIN safekeeping_position p ON p.item_id = i.id
            WHERE w.status = 'closed' AND p.status IN ('received', 'stored', 'out')`
        )
        .map((row) => `closed order ${row.id} keeps a set`),
  },
];

/** The operations a step draws from; one listed twice is drawn twice as often. */
const OPS: readonly string[] = [
  "open",
  "open",
  "line",
  "line",
  "line",
  "line",
  "quantity",
  "labour",
  "labour",
  "partsWaiting",
  "deliver",
  "deliver",
  "deliver",
  "transition",
  "transition",
  "change",
  "change",
  "refund",
  "invoice",
  "invoice",
  "pay",
  "pay",
  "receive",
  "place",
  "release",
  "wait",
  "sample",
];

const run = (steps: readonly WorldStep[], log?: (line: string) => void) =>
  runWorld<World>({
    steps,
    setup,
    exec: (state, step) =>
      (STEPS[step.op] as (typeof STEPS)[string])(state, step.draws),
    invariants: INVARIANTS,
    teardown: (state) => {
      state.db.close();
      state.world.close();
    },
    ...(log === undefined ? {} : { log }),
  });

// S29 (engine document section 9, section 3.4; ORTAK section 18): 200 random worlds over the
// counter, the workshop, the till and the tyre hotel, section 3.4's promises
// checked after every step.
describe("S29: random worlds keep section 3.4's promises", () => {
  // In four parts: a fault names its quarter, and no part holds the run up for long.
  it.each([1, 51, 101, 151])(
    "keeps every invariant over 50 seeds from %i on",
    (first) => {
      expect(
        checkWorlds({
          seeds: Array.from({ length: 50 }, (_, index) => first + index),
          length: 40,
          ops: OPS,
          run,
        })
      ).toEqual([]);
    },
    // Each work order's debt is posted on the customer's ledger inside its writes: a part takes
    // over a minute here alone, five beside other runs with coverage on.
    10 * SLOW
  );
});
