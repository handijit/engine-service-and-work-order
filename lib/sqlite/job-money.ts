import type { MovementId } from "@handijitcom/domain-party";
import type { TreasuryAccountId } from "@handijitcom/domain-treasury";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";

import type { Debts } from "./debt";
import { elsewhereSql } from "./elsewhere";
import type { ServiceWorld } from "./world";

/** What was taken for a job into one till, bank or POS and is still here. */
type MoneyPlace = {
  /** The till, the bank or the POS it was taken into; null for a credit no till took (a devir). */
  readonly account: string | null;
  readonly name: string;
  readonly method: string;
  readonly amount: number;
};

/** The customer's money of a job (`İş emri`'s Toplam, Alınan, Kalan). */
type JobMoney = {
  /** What the job comes to for its customer. */
  readonly total: number;
  /** What was taken for it, not given back and not closing another debt. */
  readonly received: number;
  /**
   * What was taken for it and closed another debt of the customer: an earlier version gave a
   * deposit to the oldest debt, and what it closed stays closed. Of a cancelled job it is not told.
   */
  readonly elsewhere: number;
  readonly remaining: number;
  /**
   * What the customer is to be given back of it ("Geri verilecek"): more was taken than the job
   * comes to, and no other debt of the customer took it.
   */
  readonly toReturn: number;
  /** What the customer owes in all, this job among it; below zero while they are owed. */
  readonly balance: number;
  /** Where the money is, the last taken first. */
  readonly places: readonly MoneyPlace[];
};

/** A payment that closed a part of a job, with what it closed. */
type JobCredit = MoneyPlace & {
  readonly id: string;
  /** Its movement of the till, the bank or the POS; null for a credit no till took. */
  readonly movement: string | null;
  /** The day it was taken. */
  readonly date: string;
  readonly isOwn: boolean;
};

type JobMoneys = {
  readonly of: (order: WorkOrder) => JobMoney;
  /** The payments of a job as they stand: read before a cancel, whose debt frees them. */
  readonly credits: (order: WorkOrder) => readonly JobCredit[];
  /**
   * Gives this much of a job's money back today, out of the till, the bank or the POS it was taken
   * into, the last taken first; `credits` are the payments it was taken with.
   */
  readonly refund: (
    order: WorkOrder,
    amount: number,
    credits: readonly JobCredit[],
    /** What was asked and answered yes: a till that holds less goes below zero. */
    accept: readonly string[]
  ) => void;
  /** What was given back of a job's money since a moment (its cancel) and stands. */
  readonly refunded: (order: WorkOrder, since: string) => number;
  /**
   * What was given back since then never left, or came back: the refund is taken off while its till
   * day is open, else the money is taken again today.
   */
  readonly takeRefundsBack: (order: WorkOrder, since: string) => void;
  /**
   * A payment is taken back whole: what was given back of it never was either. Those refunds go
   * first (the till has the money for the payment again); the answer, called once the payment is
   * gone, writes again what they gave back of other payments.
   */
  readonly cancelling: (credit: string) => () => void;
  /**
   * What was taken for a job itself goes with it to another customer: read before the change, the
   * answer writes it on the new one's account and takes it off the old one's.
   */
  readonly moving: (order: WorkOrder) => (moved: WorkOrder) => void;
};

/** Money given back over a job (the movement `t`), as it stands; a payment's own cancel is none. */
const STANDING_REFUND_SQL = `t.source_type = '${WORK_ORDER_TYPE}' AND t.kind = 'refund'
  AND t.deleted_at IS NULL AND t.reversal_of IS NULL AND t.reversed_by IS NULL
  AND t.document_ref_type IS NOT 'treasury.movement'`;

/** What was given back of the payment `m` of a query (kuruş). */
const RETURNED_SQL = `(SELECT COALESCE(SUM(a.amount), 0) FROM party_allocation a
   JOIN treasury_movement t ON t.party_movement_id = a.debit_id
  WHERE a.credit_id = m.party_movement_id AND a.reversal_of IS NULL AND a.reversed_by IS NULL
    AND ${STANDING_REFUND_SQL})`;

const total = (rows: readonly { readonly amount: number }[]): number =>
  rows.reduce((sum, { amount }) => sum + amount, 0);

/** Opens the day of a till that has none, at what it holds: its money always moves in a day. */
const openTill = (world: ServiceWorld, accountId: TreasuryAccountId): void => {
  const { treasury } = world.services;
  if (
    treasury.getAccount(accountId).kind === "cash" &&
    treasury.currentSession(accountId) === null
  )
    treasury.openSession({ accountId, date: world.today() });
};

/**
 * The money of a job (ux/oto-servis.md 1.2): its own payments (a deposit, what is paid at Teslim et)
 * whole, and of the customer's other payments what closed the job's debt, less what was given back.
 */
const jobMoney = (world: ServiceWorld): JobMoneys => {
  const { treasury, party, workOrders } = world.services;
  const { db } = world.engine.context;
  const debts = (): Debts => world.registry.debts.port as Debts;

  const creditsOf = db.prepare(
    `WITH part AS (
       SELECT m.id AS id FROM party_movement m
        WHERE m.source_type = ?1 AND m.source_id = ?2 AND m.account_id = ?3
          AND m.side = 'debit' AND m.reversal_of IS NULL AND m.reversed_by IS NULL
       UNION SELECT t.party_movement_id FROM treasury_movement t
        WHERE t.source_type = ?1 AND t.source_id = ?2 AND t.kind = 'refund'
          AND t.deleted_at IS NULL AND t.reversal_of IS NULL AND t.reversed_by IS NULL
          AND t.document_ref_type IS NOT 'treasury.movement'),
     closed AS (
       SELECT a.credit_id AS id, SUM(a.amount) AS amount FROM party_allocation a
        WHERE a.debit_id IN (SELECT id FROM part) AND a.reversal_of IS NULL
          AND a.reversed_by IS NULL GROUP BY a.credit_id),
     own AS (
       SELECT t.party_movement_id AS id FROM treasury_movement t
        WHERE t.source_type = ?1 AND t.source_id = ?2 AND t.deleted_at IS NULL
          AND t.reversal_of IS NULL AND t.reversed_by IS NULL AND t.kind <> 'refund')
     SELECT p.id AS id, p.id IN (SELECT id FROM own) AS isOwn,
        CASE WHEN p.id IN (SELECT id FROM own) THEN p.amount ELSE closed.amount END AS amount,
        t.id AS movement, COALESCE(t.date, '') AS date, t.account_id AS account, COALESCE(a.name, '') AS name, COALESCE(t.method, 'cash') AS method
       FROM party_movement p LEFT JOIN closed ON closed.id = p.id
       LEFT JOIN treasury_movement t ON t.party_movement_id = p.id AND t.deleted_at IS NULL
       LEFT JOIN treasury_account a ON a.id = t.account_id
      WHERE p.id IN (SELECT id FROM own UNION SELECT id FROM closed)
        AND p.account_id = ?3 AND p.side = 'credit' AND p.reversed_by IS NULL
      ORDER BY p.created_at DESC, p.id DESC`
  );
  const keyOf = (order: WorkOrder): [string, string, string] => [
    WORK_ORDER_TYPE,
    order.id,
    // The engine's orders have their customer (the record requires the account).
    order.customerAccountId as string,
  ];
  const credits = (order: WorkOrder): JobCredit[] =>
    (
      creditsOf.all(...keyOf(order)) as (MoneyPlace & {
        id: string;
        movement: string | null;
        date: string;
        isOwn: number;
      })[]
    ).map((row) => ({ ...row, isOwn: row.isOwn === 1 }));

  type Refund = {
    readonly id: string;
    readonly account: string;
    readonly amount: number;
    readonly method: string;
  };
  const refundsOf = db.prepare(
    `SELECT t.id AS id, t.account_id AS account, p.amount AS amount,
        COALESCE(t.method, 'cash') AS method
       FROM treasury_movement t JOIN party_movement p ON p.id = t.party_movement_id
      WHERE t.source_type = ?1 AND t.source_id = ?2 AND t.kind = 'refund'
        AND t.deleted_at IS NULL AND t.reversal_of IS NULL AND t.reversed_by IS NULL
        AND t.document_ref_type IS NOT 'treasury.movement' AND p.account_id = ?3
        AND t.created_at >= ?4
      ORDER BY t.created_at, t.id`
  );
  const refunds = (order: WorkOrder, since = ""): Refund[] =>
    refundsOf.all(...keyOf(order), since) as Refund[];

  /** The payments by where they went, less what was given back out of there. */
  const placesOf = (
    rows: readonly JobCredit[],
    given: readonly Pick<Refund, "account" | "amount">[]
  ): MoneyPlace[] => {
    const places = new Map<string | null, MoneyPlace>();
    for (const { account, name, method, amount } of rows)
      places.set(account, {
        ...(places.get(account) ?? { account, name, method }),
        amount: (places.get(account)?.amount ?? 0) + amount,
      });
    let left = total(given);
    // Out of where it was given first; what is more than that place had, of the others.
    for (const { account, amount } of [
      ...given,
      ...[...places.values()].map(({ account: place }) => ({
        account: place,
        amount: left,
      })),
    ]) {
      const place = places.get(account);
      if (place === undefined) continue;
      const taken = Math.min(place.amount, amount, left);
      left -= taken;
      places.set(account, { ...place, amount: place.amount - taken });
    }
    return [...places.values()].filter(({ amount }) => amount > 0);
  };

  const balanceOf = db.prepare(
    "SELECT debit - credit AS balance FROM party_balance WHERE account_id = ?"
  );
  const spentOf = db.prepare(
    `SELECT t.account_id AS account, ${elsewhereSql("t.source_id", "t.party_movement_id")} AS amount
       FROM treasury_movement t JOIN party_movement p ON p.id = t.party_movement_id
      WHERE t.source_type = ?1 AND t.source_id = ?2 AND p.account_id = ?3 AND t.kind <> 'refund'
        AND t.deleted_at IS NULL AND t.reversal_of IS NULL AND t.reversed_by IS NULL
        AND p.reversed_by IS NULL`
  );
  const of = (order: WorkOrder): JobMoney => {
    const debt = debts().orderDebt(order);
    const spent =
      order.status === "cancelled"
        ? []
        : (spentOf.all(...keyOf(order)) as Pick<
            Refund,
            "account" | "amount"
          >[]);
    const places = placesOf(credits(order), [...refunds(order), ...spent]);
    const received = total(places);
    const { balance } = (balanceOf.get(order.customerAccountId) ?? {
      balance: 0,
    }) as { balance: number };
    return {
      total: debt.amount,
      received,
      elsewhere: total(spent),
      remaining: debt.open,
      toReturn: Math.max(0, Math.min(received - debt.amount, 0 - balance)),
      balance,
      places,
    };
  };

  const closing = db.prepare(
    `SELECT a.debit_id AS movementId, a.amount AS amount FROM party_allocation a
      WHERE a.credit_id = ? AND a.reversal_of IS NULL AND a.reversed_by IS NULL
      ORDER BY a.created_at, a.id`
  );
  const amountOf = db.prepare("SELECT amount FROM party_movement WHERE id = ?");
  /** Closes a refund with the payments it gives back, not with the customer's other money. */
  const close = (
    refund: { readonly partyMovementId: string },
    amount: number,
    rows: readonly JobCredit[]
  ): void => {
    let left = amount;
    for (const credit of rows.filter(({ isOwn }) => !isOwn)) {
      const part = Math.min(left, credit.amount);
      left -= part;
      let room = (amountOf.get(credit.id) as { amount: number }).amount - part;
      const others = (
        closing.all(credit.id) as { movementId: string; amount: number }[]
      ).map((row) => {
        const kept = Math.min(row.amount, room);
        room -= kept;
        return { movementId: row.movementId, amount: kept };
      });
      party.ledger.reallocate(
        credit.id as MovementId,
        [
          { movementId: refund.partyMovementId, amount: part },
          ...others,
        ].filter((row) => row.amount > 0) as never
      );
    }
  };

  const write = (
    order: WorkOrder,
    kind: "refund" | "collection",
    place: Pick<MoneyPlace, "account" | "method">,
    amount: number,
    note: string = world.texts.refundTakenNote,
    accept: readonly string[] = []
  ) => {
    // A credit no till took is given back out of the default one.
    const accountId = (place.account ??
      (
        treasury.listAccounts({ kind: "cash" })[0] as {
          id: string;
        }
      ).id) as TreasuryAccountId;
    openTill(world, accountId);
    return treasury.recordMovement({
      accountId,
      kind,
      amount: amount as never,
      date: world.today(),
      method: place.method as never,
      partyAccountId: order.customerAccountId as never,
      sourceType: WORK_ORDER_TYPE,
      sourceId: order.id,
      description: note.replace("{code}", order.code),
      accept: accept as never,
    });
  };

  const takeRefundBack = (order: WorkOrder, refund: Refund): void => {
    const { sessionId } = treasury.getMovement(refund.id as never);
    const isDayOpen =
      sessionId === null ||
      treasury.sessionSummary(sessionId).session.status === "open";
    if (isDayOpen)
      treasury.takeBack(refund.id as never, {
        reason: world.texts.refundTakenNote.replace("{code}", order.code),
      });
    else write(order, "collection", refund, refund.amount);
  };
  const takeRefundsBack: JobMoneys["takeRefundsBack"] = (order, since) => {
    for (const refund of refunds(order, since)) takeRefundBack(order, refund);
    debts().settleOwn(order);
  };

  const refundsClosedBy = db.prepare(
    `SELECT t.id AS id, t.source_id AS job, t.account_id AS account, p.amount AS amount,
        COALESCE(t.method, 'cash') AS method, SUM(a.amount) AS closed
       FROM party_allocation a JOIN party_movement p ON p.id = a.debit_id
       JOIN treasury_movement t ON t.party_movement_id = p.id
      WHERE a.credit_id = ? AND a.reversal_of IS NULL AND a.reversed_by IS NULL
        AND ${STANDING_REFUND_SQL}
      GROUP BY t.id ORDER BY t.created_at, t.id`
  );

  return {
    of,
    credits,
    refund: (order, amount, rows, accept) => {
      const places = placesOf(rows, refunds(order));
      let left = amount;
      for (const place of places) {
        const part = Math.min(left, place.amount);
        if (part === 0) break;
        left -= part;
        const { partyMovementId } = write(
          order,
          "refund",
          place,
          part,
          world.texts.refundNote,
          accept
        );
        close(
          { partyMovementId: partyMovementId as string },
          part,
          rows.filter(({ account }) => account === place.account)
        );
      }
      debts().settleOwn(order);
    },
    refunded: (order, since) => total(refunds(order, since)),
    cancelling: (credit) => {
      const given = refundsClosedBy.all(credit) as (Refund & {
        job: string;
        closed: number;
      })[];
      const taken = given.map(({ job, closed, ...refund }) => {
        const order = workOrders.getWorkOrder({ id: job }) as WorkOrder;
        takeRefundBack(order, refund);
        return { order, refund, rest: refund.amount - closed };
      });
      return () => {
        for (const { order, refund, rest } of taken) {
          // Given back already: the till is not asked about it again.
          if (rest > 0)
            write(order, "refund", refund, rest, world.texts.refundNote, [
              "insufficient_balance",
            ]);
          debts().settleOwn(order);
        }
      };
    },
    takeRefundsBack,
    moving: (order) => {
      const places = placesOf(
        credits(order).filter(({ isOwn }) => isOwn),
        refunds(order)
      );
      return (moved) => {
        for (const place of places)
          write(
            moved,
            "collection",
            place,
            place.amount,
            world.texts.moneyMoved
          );
        takeRefundsBack(order, "");
        for (const { movement } of credits(order).filter(({ isOwn }) => isOwn))
          treasury.takeBack(movement as never, {
            reason: world.texts.moneyMoved.replace("{code}", order.code),
          });
        debts().settleOwn(order);
        debts().settleOwn(moved);
      };
    },
  };
};

export type { JobCredit, JobMoney, JobMoneys, MoneyPlace };
export { jobMoney, openTill, RETURNED_SQL };
