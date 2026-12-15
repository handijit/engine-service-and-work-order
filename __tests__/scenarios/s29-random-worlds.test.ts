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
  readonly kind: "labour" | "stocked" | "cardless";
};
type Request = {
  readonly id: string;
  readonly code: string | null;
  readonly lines: readonly string[];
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
  readonly labour: string;
  readonly parts: readonly string[];
  readonly bins: readonly string[];
  readonly orders: string[];
  readonly lines: Line[];
  readonly requests: Request[];
  readonly invoices: string[];
  readonly items: Item[];
  /** Answered approvals as first seen (invariant 4). */
  readonly answered: Map<string, string>;
  /** The rows the steps made that the trial counts (invariant 8). */
  readonly tally: { is_emri: number; saklama_kaydi: number };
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
const COUNTED = new Set(["not_required", "approved"]);
const DONE = ["completed", "delivered", "closed"];
const OPEN = ["open", "in_progress", "awaiting_parts"];
const WRONG_LABEL = "YANLIS-ETIKET";
/** The flow's next step from a status (the `standart` stage set's workshop flow). */
const FORWARD: Readonly<Record<string, readonly string[]>> = {
  open: ["start"],
  in_progress: ["complete", "complete", "await_parts"],
  awaiting_parts: ["resume"],
  completed: ["deliver", "deliver", "reopen"],
  delivered: ["close", "close", "reopen"],
};
const TRANSITIONS = [
  "start",
  "complete",
  "reopen",
  "deliver",
  "close",
  "await_parts",
  "resume",
  "cancel",
];

/** One of `list` by a draw (`undefined` for an empty list). */
const pick = <T>(draw: number | undefined, list: readonly T[]): T =>
  list[Math.floor((draw ?? 0) * list.length)] as T;

/** Another six digits than the code. */
const wrongOf = (code: string): string =>
  String((Number(code) + 1) % 1_000_000).padStart(6, "0");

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
      stage_set: "standart",
    }).id;
    const labour = save(world, "catalog.product", {
      code: "ISC",
      name: "İşçilik",
      kind: "service",
      unit: "adet",
      sale_price: 5_000_000,
      vat_rate: 2000,
    }).id;
    const parts = ["BALATA", "DISK", "FILTRE"].map(
      (code) => partCard(world, code).id
    );
    const supplier = save(world, "party.account", {
      name: "Yedek Parça A",
      kind: "corporate",
    }).id;
    // A few units each: enough for some lines, short for others (K-6, R37).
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
      labour,
      parts,
      bins,
      orders: [order],
      lines: [],
      requests: [],
      invoices: [],
      items: [],
      answered: new Map(),
      tally: { is_emri: 1, saklama_kaydi: 0 },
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
      state.tally.is_emri += 1;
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
    const kind = pick(b, ["labour", "stocked", "cardless"] as const);
    const quantity = pick(c, [10_000, 20_000, 30_000]);
    const input =
      kind === "labour"
        ? { kind: "labour", product: state.labour }
        : kind === "stocked"
          ? { kind: "part", product: pick(d, state.parts) }
          : {
              kind: "part",
              description: "Serbest parça",
              unitPrice: 1_250_000,
              vatRate: 2000,
            };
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
  setApproval: (state, [a, b]) => {
    if (state.lines.length === 0) return nothing;
    const line = pick(a, state.lines);
    const status = pick(b, [
      "approved",
      "rejected",
      "deferred",
      "not_required",
      "pending",
    ]);
    const ref = {
      id: line.id,
      version: versionOf(state, "workorder_line", line.id),
    };
    return told(
      status === "deferred"
        ? call(state, "workorder.line.defer", {
            ...ref,
            urgency: "soon",
            until: "2027-01-15",
          })
        : call(state, "workorder.line.setApproval", { lines: [ref], status })
    );
  },
  ask: (state, [a, b, c, d]) => {
    if (state.orders.length === 0) return nothing;
    const order = pick(a, ordersIn(state, OPEN));
    const own = state.lines.filter((line) => line.order === order);
    if (own.length === 0) return nothing;
    const first = pick(b, own);
    const second = pick(c, own);
    const lines = [...new Set([first.id, second.id])];
    const coded = (d ?? 0) < 0.6;
    const answer = call(state, "approval.request", {
      workOrder: order,
      lines,
      ...(coded
        ? { mode: "code", channel: "sms", recipient: "0532 123 45 60" }
        : { mode: "codeless", channel: "phone" }),
    });
    if (answer.ok) {
      const { request, code } = answer.value as {
        request: string;
        code: string | null;
      };
      state.requests.push({ id: request, code, lines });
    }
    return told(answer);
  },
  answer: (state, [a, b, ...outcomes]) => {
    if (state.requests.length === 0) return nothing;
    const request = pick(a, state.requests);
    const wrong = request.code !== null && (b ?? 0) < 0.35;
    const answer = call(state, "approval.answer", {
      request: request.id,
      replyChannel: request.code === null ? "phone" : "sms",
      ...(request.code === null
        ? { responder: "Ayşe Yılmaz" }
        : { code: wrong ? wrongOf(request.code) : request.code }),
      lines: request.lines.map((line, index) => {
        const outcome = pick(outcomes[index], [
          "approved",
          "approved",
          "rejected",
          "deferred",
        ]);
        return {
          line,
          outcome,
          ...(outcome === "deferred"
            ? { urgency: "watch", until: "2027-02-01" }
            : {}),
        };
      }),
    });
    // Section 3.4.4: a wrong code never records an answer.
    if (
      wrong &&
      answer.ok &&
      (answer.value as { status: string }).status === "recorded"
    )
      throw new Error(`approval ${request.id} recorded on a wrong code`);
    return told(answer);
  },
  transition: (state, [a, b, c]) => {
    if (state.orders.length === 0) return nothing;
    const order = pick(a, state.orders);
    const status = state.read<{ status: string }>(
      "SELECT status FROM workorder_work_order WHERE id = ?",
      order
    )[0]?.status as string;
    // Mostly the flow's next step from where the order is, now and then any other.
    const next = FORWARD[status];
    const transition =
      (b ?? 0) < 0.75 && next !== undefined
        ? pick(c, next)
        : pick(c, TRANSITIONS);
    return `${transition}: ${told(
      call(state, "workorder.transition", {
        id: order,
        version: versionOf(state, "workorder_work_order", order),
        transition,
        ...(transition === "reopen" || transition === "cancel"
          ? { reason: "Müşteri yeniden geldi" }
          : {}),
      })
    )}`;
  },
  invoice: (state, [a, b]) => {
    if (state.orders.length === 0) return nothing;
    const order = pick(a, ordersIn(state, DONE));
    // Now and then the order is first driven to its completion (refusals are fine).
    if ((b ?? 0) < 0.5)
      for (const transition of ["start", "complete"])
        call(state, "workorder.transition", {
          id: order,
          version: versionOf(state, "workorder_work_order", order),
          transition,
        });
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
      state.tally.saklama_kaydi += 1;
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
  closeKept: (state, [a]) => {
    // An order with a set still kept, driven to `closed`: the close must be refused.
    const kept = state.items.filter((item) => item.order !== null);
    if (kept.length === 0) return nothing;
    const order = pick(a, kept).order as string;
    const results = ["start", "complete", "deliver", "close"].map(
      (transition) =>
        `${transition}=${told(
          call(state, "workorder.transition", {
            id: order,
            version: versionOf(state, "workorder_work_order", order),
            transition,
          })
        )}`
    );
    return results.join(" ");
  },
  wait: (state) => {
    // Past an approval code's 72 hours now and then.
    state.clock.now += 30 * HOUR;
    return "+30h";
  },
  sample: (state, [a]) =>
    told(call(state, (a ?? 0) < 0.7 ? "sample.load" : "sample.clear")),
};

/** Section 3.4's promises, checked after every step. */
const INVARIANTS: readonly Invariant<World>[] = [
  {
    // 1. The total is the not_required and approved lines' sum.
    name: "total",
    check: (state) =>
      state.orders.flatMap((order) => {
        const listed = state.world.call<Answer>("workorder.line.list", {
          workOrder: order,
        });
        const { lines, total } = listed.value as {
          lines: { approvalStatus: string; net: number }[];
          total: { net: number };
        };
        const counted = lines
          .filter((line) => COUNTED.has(line.approvalStatus))
          .reduce((sum, line) => sum + line.net, 0);
        return counted === total.net
          ? []
          : [
              `order ${order}: total ${String(total.net)} ≠ lines ${String(counted)}`,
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
      // A done order's counted stocked part left the stock once, by its quantity; any other
      // part line of it took nothing (S14: only the difference moves).
      const done = state
        .read<{
          id: string;
          status: string;
          quantity: number;
          counted: number;
          net: number;
          issues: number;
        }>(
          `WITH moved AS (
             SELECT source_line_id AS line, -SUM(direction * quantity) AS net,
               SUM(direction = -1) AS issues
             FROM stock_movement WHERE source_line_id IS NOT NULL AND deleted_at IS NULL
             GROUP BY source_line_id)
           SELECT l.id, w.status, l.quantity,
             l.approval_status IN ('not_required', 'approved') AS counted,
             COALESCE(m.net, 0) AS net, COALESCE(m.issues, 0) AS issues
           FROM workorder_line l JOIN workorder_work_order w ON w.id = l.work_order_id
             LEFT JOIN moved m ON m.line = l.id
           WHERE l.deleted_at IS NULL AND l.kind = 'part' AND l.item_id IS NOT NULL
             AND l.warehouse_id IS NOT NULL
             AND w.status IN (${DONE.map(() => "?").join(", ")})`,
          ...DONE
        )
        .flatMap((row) => {
          const expected = row.counted === 1 ? row.quantity : 0;
          return (row.counted === 1 && row.issues === 0) || row.net !== expected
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
    // 4. An answered approval never changes.
    name: "approval",
    check: (state) => {
      const rows = state.read<{ id: string; body: string }>(
        `SELECT r.id, json_object('result', json_array(r.version, r.mode, r.code_verified,
            r.responded_at, r.approved_amount, r.deleted_at),
            'lines', (SELECT json_group_array(json_array(l.id, l.version, l.outcome,
              l.approved_amount, l.deleted_at)) FROM (SELECT * FROM customerapproval_result_line
              WHERE result_id = r.id ORDER BY id) l)) AS body
           FROM customerapproval_result r`
      );
      const now = new Map(rows.map((row) => [row.id, row.body]));
      const changed = [...state.answered].flatMap(([id, body]) =>
        now.get(id) === body ? [] : [`answer ${id} changed`]
      );
      for (const [id, body] of now)
        if (!state.answered.has(id)) state.answered.set(id, body);
      return changed;
    },
  },
  {
    // 5. No closed order with a set still kept.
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
  {
    // 8. The sample rows count toward no trial counter.
    name: "trial",
    check: (state) => {
      const usage = valueOf<Record<string, number>>(
        state.world.call("core.trial.usage", {})
      );
      const expected = {
        is_emri: state.tally.is_emri,
        saklama_kaydi: state.tally.saklama_kaydi,
        arac: 1,
        parca: state.parts.length,
      };
      return Object.entries(expected).flatMap(([key, count]) =>
        usage[key] === count
          ? []
          : [`${key}: ${String(usage[key])} counted, ${String(count)} made`]
      );
    },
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
  "setApproval",
  "setApproval",
  "ask",
  "ask",
  "answer",
  "answer",
  "transition",
  "transition",
  "transition",
  "transition",
  "invoice",
  "invoice",
  "pay",
  "pay",
  "receive",
  "place",
  "release",
  "closeKept",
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

// S29 (engine document section 9, section 3.4; FAZ4 section 5): 200 random worlds over the
// counter, the workshop, the approval, the till and the tyre hotel, section 3.4's promises
// checked after every step.
describe("S29: random worlds keep section 3.4's promises", () => {
  it(
    "keeps every invariant over 200 seeds",
    () => {
      expect(
        checkWorlds({
          seeds: Array.from({ length: 200 }, (_, index) => index + 1),
          length: 40,
          ops: OPS,
          run,
        })
      ).toEqual([]);
    },
    // 8.0 posts each work order's debt on the customer's ledger inside its writes (about 5 min
    // here, twice that on a shared CI runner).
    20 * SLOW
  );
});
