import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterAll, describe, expect, it } from "vitest";

import { EARLIER_NOW, EARLIER_VERSIONS, withEarlier } from "../support/earlier";
import {
  deliver,
  reportRows,
  rowOf,
  save,
  setLabour,
  valueOf,
  writer,
} from "../support/world";
import type { Row } from "../support/world";

// What is unpaid of an invoice, "Ödenmemiş" and R26 are read by the job. Beside them the long way,
// over every invoice and every movement there is, on random books and on earlier versions' files.

const WORK = "workorder.work_order";
const START = Date.parse("2026-11-12T09:00:00.000Z");
const DAY = 86_400_000;
/** More worlds of more steps in a run of its own: `MONEY_WORLDS=60`. */
const WORLDS = Number(process.env.MONEY_WORLDS ?? 4);
const STEPS = 70;
const MINUTES = 60_000 * Math.max(3, WORLDS);

const STANDS = `d.status = 'final' AND d.deleted_at IS NULL
  AND NOT EXISTS (SELECT 1 FROM commercialdocument_event taken
    WHERE taken.document_id = d.id AND taken.kind IN ('cancelled', 'rejected'))`;

/** Every issued invoice with the debts of all its jobs, each found by all its lines. */
const OPEN_THE_LONG_WAY = `SELECT d.id AS id,
    MIN(d.payable_amount, COALESCE((SELECT SUM(o.open_amount)
      FROM party_open_item o JOIN party_movement m ON m.id = o.movement_id
      WHERE m.account_id = COALESCE((SELECT p.account_id FROM service_invoice_payer p
          WHERE p.document_id = d.id AND p.deleted_at IS NULL), d.account_id)
        AND m.source_type = '${WORK}' AND m.side = 'debit'
        AND m.source_id IN (
          SELECT h.origin_id FROM commercialdocument_document h
            WHERE h.id = d.id AND h.origin_type = '${WORK}'
          UNION SELECT l.origin_id FROM commercialdocument_line l
            WHERE l.document_id = d.id AND l.origin_type = '${WORK}' AND l.deleted_at IS NULL
          UNION SELECT w.work_order_id FROM commercialdocument_line l
            JOIN workorder_line w ON w.id = l.origin_id
            WHERE l.document_id = d.id AND l.origin_type = 'workorder.line'
              AND l.deleted_at IS NULL)), 0)) AS open
  FROM commercialdocument_document d WHERE d.type = 'sales_invoice' AND ${STANDS}`;

/** Every finished job's open debt of each account no standing invoice of the job is written to. */
const UNINVOICED_THE_LONG_WAY = `SELECT w.id AS id, SUM(o.open_amount) AS open_amount
  FROM workorder_work_order w
  JOIN party_movement m ON m.source_type = '${WORK}' AND m.source_id = w.id AND m.side = 'debit'
  JOIN party_open_item o ON o.movement_id = m.id
  WHERE w.deleted_at IS NULL AND w.status IN ('delivered', 'closed') AND o.open_amount > 0
    AND m.account_id NOT IN (
      SELECT COALESCE((SELECT p.account_id FROM service_invoice_payer p
          WHERE p.document_id = d.id AND p.deleted_at IS NULL), d.account_id)
        FROM commercialdocument_document d
        WHERE d.origin_type = '${WORK}' AND d.origin_id = w.id AND d.type = 'sales_invoice'
          AND ${STANDS})
  GROUP BY w.id, m.account_id`;

/** The invoices of a job whose two payers became one account: told by their part, not by the job. */
const IN_PARTS = `SELECT d.id AS id FROM commercialdocument_document d
  JOIN workorder_work_order w ON w.id = d.origin_id
  JOIN workorder_coverage c ON c.work_order_id = w.id AND c.deleted_at IS NULL
  WHERE d.origin_type = '${WORK}' AND c.payer_account_id = w.customer_account_id`;

const R26_THE_LONG_WAY = `WITH dep AS (SELECT m.source_id AS wo,
      SUM(CASE WHEN m.kind = 'down_payment' THEN m.amount ELSE 0 END) AS taken,
      SUM(COALESCE(oi.open_amount, 0)) AS unapplied
    FROM treasury_movement m LEFT JOIN party_open_item oi ON oi.movement_id = m.party_movement_id
    WHERE m.deleted_at IS NULL AND m.kind IN ('down_payment', 'collection')
      AND m.reversed_by IS NULL AND NOT EXISTS (SELECT 1 FROM treasury_movement back
        WHERE back.document_ref_type = 'treasury.movement' AND back.document_ref_id = m.id
          AND back.kind = 'refund')
      AND m.reversal_of IS NULL AND m.source_type = '${WORK}'
    GROUP BY m.source_id),
  inv AS (SELECT d.origin_id AS wo, SUM(d.payable_amount) AS invoiced
    FROM commercialdocument_document d
    WHERE ${STANDS} AND d.type = 'sales_invoice' AND d.origin_type = '${WORK}'
    GROUP BY d.origin_id),
  debt AS (SELECT m.source_id AS wo, SUM(COALESCE(oi.open_amount, 0)) AS open
    FROM party_movement m LEFT JOIN party_open_item oi ON oi.movement_id = m.id
    WHERE m.source_type = '${WORK}' AND m.side = 'debit' AND m.reversal_of IS NULL
      AND m.reversed_by IS NULL
    GROUP BY m.source_id)
  SELECT w.code AS code, COALESCE(dep.taken, 0) AS deposit,
    COALESCE(dep.unapplied, 0) AS unapplied, COALESCE(inv.invoiced, 0) AS invoiced,
    COALESCE(debt.open, 0) AS remaining
  FROM workorder_work_order w JOIN service_work_order_amount tot ON tot.work_order_id = w.id
  LEFT JOIN dep ON dep.wo = w.id LEFT JOIN inv ON inv.wo = w.id LEFT JOIN debt ON debt.wo = w.id
  WHERE w.deleted_at IS NULL AND (COALESCE(dep.unapplied, 0) > 0 OR (w.status <> 'cancelled'
    AND (COALESCE(dep.taken, 0) > 0 OR inv.wo IS NOT NULL))) ORDER BY w.code`;

/** What the compared books held, so that a run of empty ones is not taken for a proof. */
const seen = {
  invoices: 0,
  unpaid: 0,
  uninvoiced: 0,
  partlyPaid: 0,
  cancelled: 0,
  inParts: 0,
  deposits: 0,
  refunds: 0,
  byLines: 0,
  objects: 0,
};

const compare = (world: TestWorld): void => {
  const { rows, total } = world.call<{ rows: Row[]; total: number }>(
    "billing.invoice:list",
    { limit: 1000 }
  );
  expect(rows).toHaveLength(total);
  const open = new Map(
    world
      .read<{ id: string; open: number }>(OPEN_THE_LONG_WAY)
      .map((row) => [row.id, row.open])
  );
  const inParts = new Set(
    world.read<{ id: string }>(IN_PARTS).map((row) => row.id)
  );
  for (const row of rows) {
    if (inParts.has(row.id)) seen.inParts += 1;
    else
      expect([row.id, row.open_amount]).toEqual([
        row.id,
        open.get(row.id) ?? null,
      ]);
    if (row.status === "cancelled") seen.cancelled += 1;
    const left = Number(row.open_amount);
    if (left > 0 && left < Number(row.payable)) seen.partlyPaid += 1;
  }
  const unpaid = valueOf<{ rows: Row[]; total: number }>(
    world.call("billing.unpaid", { limit: 1000 })
  );
  const left = rows.filter((row) => Number(row.open_amount) > 0);
  const isJob = (row: Row): boolean => row.status === "job";
  expect(unpaid.rows.filter((row) => !isJob(row))).toEqual(left);
  // Beside them the finished jobs that owe and have no invoice of that payer.
  const uninvoiced = world.read<{ id: string; open_amount: number }>(
    UNINVOICED_THE_LONG_WAY
  );
  // A job of two payers is there once for each.
  const byId = (
    one: { id: unknown; open_amount: unknown },
    two: { id: unknown; open_amount: unknown }
  ): number =>
    String(one.id).localeCompare(String(two.id)) ||
    Number(one.open_amount) - Number(two.open_amount);
  expect(
    unpaid.rows
      .filter(isJob)
      .map((row) => ({ id: row.id, open_amount: row.open_amount }))
      .sort(byId)
  ).toEqual(uninvoiced.map((row) => ({ ...row })).sort(byId));
  expect(unpaid.total).toBe(left.length + uninvoiced.length);
  seen.uninvoiced += uninvoiced.length;
  const jobs = reportRows(world, "R26");
  // Each finished job by the names R16 gives it: its object's shown code, its customer, its type.
  const namesOf = (row: Record<string, unknown>): unknown[] => [
    row.object,
    row.account,
    row.type_name,
  ];
  const named = new Map(
    reportRows(world, "R16").map((row) => [row.code, namesOf(row)])
  );
  for (const row of jobs.filter(({ code }) => named.has(code))) {
    expect([row.code, ...namesOf(row)]).toEqual([
      row.code,
      ...(named.get(row.code) as unknown[]),
    ]);
    if (row.object !== "") seen.objects += 1;
  }
  const report = jobs
    .map(({ code, deposit, unapplied, invoiced, remaining }) => ({
      code,
      deposit,
      unapplied,
      invoiced,
      remaining,
    }))
    .sort((a, b) => (String(a.code) < String(b.code) ? -1 : 1));
  const longWay = world.read<Record<string, number>>(R26_THE_LONG_WAY);
  expect(report).toEqual(longWay.map((row) => ({ ...row })));
  seen.byLines += left.filter((row) => row.work_order === null).length;
  seen.invoices += rows.length;
  seen.unpaid += left.length;
  seen.deposits += longWay.filter((row) => Number(row.deposit) > 0).length;
  seen.refunds += (
    world.read<{ n: number }>(
      "SELECT COUNT(*) AS n FROM treasury_movement WHERE kind = 'refund'"
    )[0] as { n: number }
  ).n;
};

/** Numbers of a seed, the same every time. */
const drawer = (seed: number): (() => number) => {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
};

/** A business's days by a draw; what an operation refuses is left out. */
const randomBooks = (seed: number, check: (world: TestWorld) => void): void => {
  const draw = drawer(seed);
  const pick = <T>(list: readonly T[]): T =>
    list[Math.floor(draw() * list.length)] as T;
  const clock = { now: START };
  const world = createTestWorld({ now: () => clock.now });
  try {
    const accounts = ["Ayşe", "Murat", "Zeynep", "Ali", "Filo", "Sigorta"].map(
      (name) =>
        save(world, "party.account", {
          name,
          kind: "corporate",
          ...(draw() < 0.4 ? { opening_balance: 5_000 + seed } : {}),
        })
    );
    const type = save(world, "workorder.type", { code: "ONR", name: "Onarım" });
    const jobs: string[] = [];
    const invoices = (): string[] =>
      world
        .read<{ id: string }>(
          "SELECT id FROM commercialdocument_document WHERE type = 'sales_invoice' AND deleted_at IS NULL"
        )
        .map((row) => row.id);
    const payments = (): string[] =>
      world
        .read<{ id: string }>(
          "SELECT id FROM treasury_movement WHERE kind IN ('collection', 'down_payment') AND reversal_of IS NULL"
        )
        .map((row) => row.id);
    const amount = (): number => 1_000 + Math.floor(draw() * 200_000);
    const method = (): string => pick(["cash", "card", "wire_transfer"]);
    const handOver = (): void => {
      const workOrder = pick(jobs);
      const { version } = valueOf<{ version: number }>(
        world.call("workorder.delivery", { workOrder })
      );
      world.call("workorder.deliver", {
        workOrder,
        version,
        vatIncluded: draw() < 0.5,
        invoice: draw() < 0.7,
        ...(draw() < 0.4
          ? { payment: { amount: amount(), method: method() } }
          : {}),
      });
    };
    const open = (): void => {
      const split = draw();
      const job = save(world, "workorder.work-order", {
        type: type.id,
        account: pick(accounts).id,
        ...(split < 0.3
          ? {
              coverage_type: "insurance",
              payer: pick(accounts).id,
              deductible: amount(),
            }
          : split < 0.5
            ? {
                coverage_type: "fleet",
                payer: pick(accounts).id,
                cap_amount: amount(),
              }
            : {}),
      });
      setLabour(world, job.id, { unitPrice: amount() * 100 });
      if (draw() < 0.6)
        world.call("workorder.line.add", {
          workOrder: job.id,
          description: "Parça",
          quantity: 10_000,
          unitPrice: amount() * 100,
        });
      jobs.push(job.id);
    };
    const steps: readonly (readonly [number, () => void])[] = [
      [6, open],
      [6, handOver],
      [
        3,
        () =>
          world.call("billing.deposit.take", {
            workOrder: pick(jobs),
            amount: amount(),
            method: method(),
          }),
      ],
      [
        4,
        () =>
          world.call("billing.payment.collect", {
            account: pick(accounts).id,
            amount: amount(),
            method: method(),
          }),
      ],
      [
        2,
        () =>
          world.call("billing.payment.collect", {
            invoice: pick(invoices()) ?? "",
            amount: amount(),
            method: method(),
          }),
      ],
      [
        3,
        () =>
          world.call("billing.payment.cancel", {
            payment: pick(payments()) ?? "",
          }),
      ],
      [
        2,
        () =>
          world.call("billing.invoice.cancel", {
            invoice: pick(invoices()) ?? "",
          }),
      ],
      [
        3,
        () =>
          world.call("billing.invoice.issueWorkOrder", {
            workOrder: pick(jobs),
          }),
      ],
      [
        2,
        () =>
          world.call("billing.invoice.fromWorkOrder", {
            workOrder: pick(jobs),
          }),
      ],
      [
        2,
        () => {
          clock.now += DAY;
        },
      ],
      [
        2,
        () => {
          // The day closed: a payment of it taken back later is a refund.
          const day = valueOf<{
            session: { id: string };
            expected: number;
          } | null>(world.call("billing.cashSession.current", {}));
          if (day === null) world.call("billing.cashSession.open", {});
          else
            world.call("billing.cashSession.close", {
              session: day.session.id,
              counted: day.expected,
              expected: day.expected,
            });
          clock.now += DAY;
        },
      ],
      [
        1,
        () => {
          // As an earlier version's period invoice: its jobs are told by its lines alone.
          const file = writer(world);
          file
            .prepare(
              "UPDATE commercialdocument_document SET origin_type = NULL, origin_id = NULL WHERE id = ?"
            )
            .run(pick(invoices()) ?? "");
          file.close();
        },
      ],
      [
        0.4,
        () => {
          if (accounts.length < 4) return;
          const kept = pick(accounts);
          const gone = pick(accounts.filter((each) => each !== kept));
          valueOf(
            world.call("party.duplicates.merge", {
              keep: kept.id,
              merge: gone.id,
              version: world.read<{ version: number }>(
                "SELECT c.version FROM party_contact c JOIN party_account a ON a.contact_id = c.id WHERE a.id = ?",
                gone.id
              )[0]?.version,
            })
          );
          accounts.splice(accounts.indexOf(gone), 1);
        },
      ],
    ];
    const weight = steps.reduce((sum, [each]) => sum + each, 0);
    open();
    for (let step = 1; step <= STEPS; step++) {
      let left = draw() * weight;
      const [, work] = steps.find(([each]) => (left -= each) < 0) ?? [0, open];
      try {
        work();
      } catch (error) {
        if ((error as { name?: string }).name !== "ServiceError") throw error;
      }
      if (step % 35 === 0) check(world);
    }
  } finally {
    world.close();
  }
};

describe("what is unpaid, read by the job", () => {
  it(
    "is what every invoice's lines and every movement say, on random books",
    () => {
      for (let seed = 1; seed <= WORLDS; seed++) randomBooks(seed, compare);
    },
    MINUTES
  );

  it(
    "is the same on the files of earlier versions",
    () => {
      const versions =
        WORLDS > 4 ? EARLIER_VERSIONS : (["11.0.0", "14.5.2"] as const);
      for (const version of versions)
        withEarlier(version, (file) => {
          const world = createTestWorld({ now: () => EARLIER_NOW, file });
          try {
            compare(world);
          } finally {
            world.close();
          }
        });
    },
    MINUTES
  );

  // A job of 1.000,00 TL: 300,00 the customer's, 700,00 the insurer's, each invoiced; then the two
  // cards are one. What is owed of each invoice is worked out by hand.
  type Case = {
    readonly customer: number;
    readonly insurer: number;
    /** Before the two become one, or after. */
    readonly then?: (books: Books) => void;
    readonly after?: (books: Books) => void;
    readonly own: number | null;
    readonly insurers: number | null;
  };
  type Books = {
    readonly own: string;
    readonly insurers: string;
    readonly pay: (sum: number) => void;
    readonly takeBack: (sum: number) => void;
    readonly cancel: (invoice: string) => void;
    readonly closeDay: () => void;
  };
  const cases: Readonly<Record<string, Case>> = {
    "nothing paid": {
      customer: 0,
      insurer: 0,
      own: 30_000,
      insurers: 70_000,
    },
    "a part of each paid": {
      customer: 10_000,
      insurer: 25_000,
      own: 20_000,
      insurers: 45_000,
    },
    "the insurer's payment cancelled the same day": {
      customer: 10_000,
      insurer: 25_000,
      then: ({ takeBack }) => takeBack(25_000),
      own: 20_000,
      insurers: 70_000,
    },
    "the insurer's payment given back after its day was closed": {
      customer: 10_000,
      insurer: 25_000,
      then: ({ closeDay, takeBack }) => {
        closeDay();
        takeBack(25_000);
      },
      own: 20_000,
      insurers: 70_000,
    },
    "the insurer's payment cancelled once they are one": {
      customer: 10_000,
      insurer: 25_000,
      after: ({ takeBack }) => takeBack(25_000),
      own: 20_000,
      insurers: 70_000,
    },
    "the customer's payment given back once they are one, its day closed": {
      customer: 10_000,
      insurer: 25_000,
      after: ({ closeDay, takeBack }) => {
        closeDay();
        takeBack(10_000);
      },
      own: 30_000,
      insurers: 45_000,
    },
    "the insurer's invoice cancelled": {
      customer: 10_000,
      insurer: 25_000,
      after: ({ cancel, insurers }) => cancel(insurers),
      own: 20_000,
      insurers: null,
    },
    "the customer's invoice cancelled": {
      customer: 10_000,
      insurer: 25_000,
      after: ({ cancel, own }) => cancel(own),
      own: null,
      insurers: 45_000,
    },
    "all the rest paid once they are one": {
      customer: 10_000,
      insurer: 25_000,
      after: ({ pay }) => pay(65_000),
      own: 0,
      insurers: 0,
    },
  };
  it.each(Object.entries(cases))(
    "tells what is owed of a job's two invoices whose payers became one: %s",
    (_name, { customer, insurer, then, after, own, insurers }) => {
      const clock = { now: START };
      const world = createTestWorld({ now: () => clock.now });
      try {
        const card = (name: string): string =>
          save(world, "party.account", { name, kind: "corporate" }).id;
        const [keep, gone] = [card("Veli Can"), card("Güven Sigorta")];
        const type = save(world, "workorder.type", {
          code: "O",
          name: "Onarım",
        });
        const { id: job } = save(world, "workorder.work-order", {
          type: type.id,
          account: keep,
          coverage_type: "insurance",
          payer: gone,
          deductible: 30_000,
        });
        setLabour(world, job, { unitPrice: 10_000_000, workDone: "Kaporta" });
        const made = deliver(world, job, { invoice: true }).invoices.map((id) =>
          rowOf(world.call("billing.invoice:get", id))
        );
        const of = (account: string): string =>
          (made.find((row) => row.account === account) as Row).id;
        const pay = (account: string, amount: number): void => {
          if (amount > 0)
            valueOf(
              world.call("billing.payment.collect", {
                account,
                amount,
                method: "cash",
              })
            );
        };
        const books: Books = {
          own: of(keep),
          insurers: of(gone),
          pay: (sum) => pay(keep, sum),
          takeBack: (sum) => {
            const [payment] = world.read<{ id: string }>(
              "SELECT id FROM treasury_movement WHERE kind = 'collection' AND amount = ?",
              sum
            );
            valueOf(
              world.call("billing.payment.cancel", { payment: payment?.id })
            );
            // Of a closed day it goes out as a refund, else the payment itself is undone.
            expect(
              world.read(
                "SELECT 1 FROM treasury_movement WHERE kind = 'refund'"
              )
            ).toHaveLength(clock.now === START ? 0 : 1);
          },
          cancel: (invoice) =>
            valueOf(world.call("billing.invoice.cancel", { invoice })),
          closeDay: () => {
            const day = valueOf<{ session: { id: string }; expected: number }>(
              world.call("billing.cashSession.current", {})
            );
            valueOf(
              world.call("billing.cashSession.close", {
                session: day.session.id,
                counted: day.expected,
                expected: day.expected,
              })
            );
            clock.now += DAY;
          },
        };
        valueOf(world.call("billing.cashSession.open", {}));
        pay(keep, customer);
        pay(gone, insurer);
        then?.(books);
        const { version } = rowOf(world.call("party.account:get", gone));
        valueOf(
          world.call("party.duplicates.merge", { keep, merge: gone, version })
        );
        after?.(books);
        const openOf = (id: string): unknown =>
          rowOf(world.call("billing.invoice:get", id)).open_amount;
        expect([openOf(books.own), openOf(books.insurers)]).toEqual([
          own,
          insurers,
        ]);
        compare(world);
      } finally {
        world.close();
      }
    },
    MINUTES
  );

  afterAll(() => {
    if (WORLDS > 4) process.stdout.write(`${JSON.stringify(seen)}\n`);
    for (const [what, count] of Object.entries(seen))
      expect(count, what).toBeGreaterThan(0);
  });
});
