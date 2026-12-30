import type { DataTable } from "@handijitcom/data";
import { calculateCommercialDocument } from "@handijitcom/domain-commercial-document";
import type {
  CommercialDocument,
  LineInput,
} from "@handijitcom/domain-commercial-document";
import { zonedTimeToInstant } from "@handijitcom/date";
import { PARTY_TEXTS } from "@handijitcom/domain-party";
import type { AccountId, MovementId } from "@handijitcom/domain-party";
import { TREASURY_TEXTS } from "@handijitcom/domain-treasury";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { workText } from "@handijitcom/engine-kit/sqlite";
import { formatLira } from "@handijitcom/tr";

import { discountOn, percentOff, wholeOf } from "./order-amount";
import type { JobDiscount } from "./order-amount";
import { STANDS_SQL } from "./documents";
import { jobWork } from "./job-figures";
import { objectCodeLabel } from "./object-card";
import type { DraftPlan, PlanLine } from "./payer-split";
import type { ServiceWorld } from "./world";

/** The invoice type the engine issues: a document of the work, never its debt again (ORTAK §17). */
const SALES_INVOICE = "sales_invoice";

/** The ledger source of a contract fee's accrual line (domain-billing-schedule). */
const ACCRUAL_SOURCE = "billingschedule.accrual";
/** The ledger source of a debt written by hand ("Borç yaz"). */
const CHARGE_SOURCE = "service.charge";

/** An amount as the screens write it ("1.388,00 TL"). */
const lira = (kurus: number): string =>
  `${formatLira(kurus as never, { symbol: false })} TL`;

/**
 * A balance in words, as app-kit's `formatBalance` writes it on the screens (TASARIM §9):
 * "1.200,00 TL borçlu", "50,00 TL alacaklı", "—"; never a signed amount.
 */
const balanceText = (kurus: number): string =>
  kurus === 0
    ? "—"
    : kurus > 0
      ? `${lira(kurus)} borçlu`
      : `${lira(-kurus)} alacaklı`;

/**
 * An invoice's work orders (its origin's, its lines' and their work order lines'): `origin_id`.
 * The `+` keeps the lines read by their document; by their origin they are every invoice's.
 */
const INVOICE_ORDERS_SQL = `SELECT d.origin_id FROM commercialdocument_document d
     WHERE d.id = ? AND d.origin_type = ?
   UNION SELECT l.origin_id FROM commercialdocument_line l
     WHERE l.document_id = ? AND +l.origin_type = ? AND l.deleted_at IS NULL
   UNION SELECT w.work_order_id FROM commercialdocument_line l
     JOIN workorder_line w ON w.id = l.origin_id
     WHERE l.document_id = ? AND +l.origin_type = 'workorder.line' AND l.deleted_at IS NULL`;

/** The parameters of `INVOICE_ORDERS_SQL` for one invoice. */
const invoiceOrdersParams = (invoiceId: string): string[] => [
  invoiceId,
  WORK_ORDER_TYPE,
  invoiceId,
  WORK_ORDER_TYPE,
  invoiceId,
];

/** A day as the printouts write it (`12.11.2026`). */
const dayText = (value: string): string => value.split("-").reverse().join(".");

/** What the debt reads of billing: the payer split and an invoice's line of a planned line. */
type DebtParts = {
  readonly plansOf: (
    order: WorkOrder
  ) => { account: string; plan: DraftPlan }[];
  readonly invoiceLine: (order: WorkOrder, line: PlanLine) => LineInput;
  readonly isVatIncluded: (orderId: string) => boolean;
  readonly discountOf: (orderId: string) => JobDiscount | null;
};

/** A row of the customer's statement (Hesap), each opening its document (TASARIM §6). */
type StatementLine = {
  readonly id: string;
  readonly date: string;
  /**
   * The document it opens: a work order, a collection (its receipt), the devir, a contract (its
   * fee's accrual line).
   */
  readonly document:
    | "workOrder"
    | "collection"
    | "opening"
    | "contract"
    | "charge"
    // A supplier's: the order its goods came on, goods written by hand, a part sent back.
    | "goods"
    | "bought"
    | "part";
  /** The document's id (the account's own for the devir). */
  readonly documentId: string;
  /** The document as its row names it ("IE000041 · Fatura SFT…", "Tahsilat · Nakit · TH-…", "Devir"). */
  readonly number: string;
  /** The document in words, for the printout ("İş emri IE000041", "Tahsilat TH-…"). */
  readonly label: string;
  /** What the row is, in a word ("İş emri", "Tahsilat", "Borç"), and its number alone. */
  readonly type: string;
  readonly no: string;
  /** The vehicle (the device) it is about. */
  readonly about: { readonly id: string; readonly label: string } | null;
  /** What was done, how it was paid, what a debt was written for. */
  readonly description: string;
  readonly debit: number;
  readonly credit: number;
  /** What the customer owes after this row (debt positive). */
  readonly balance: number;
};

/** An account's state (Güncel borç): the cari kart's header, the side card, the tiles. */
type AccountState = {
  readonly balance: number;
  /** The earliest payment day among the open debts, or null. */
  readonly dueDate: string | null;
  readonly overdueDays: number;
  readonly oldestOpenDate: string | null;
  /** The open debt by where its work is, and the devir still open. */
  readonly workshop: number;
  readonly delivered: number;
  readonly opening: number;
  /** A contract's fee charged and still open (its accrual lines). */
  readonly contracts: number;
  /** Written by hand and still open ("Borç yaz"). */
  readonly charges: number;
};

/** A live source debt of a work order: one per payer, two of one account once two payers were merged. */
type LiveDebt = {
  readonly id: string;
  readonly account: string;
  readonly amount: number;
  readonly open: number;
  readonly dueOn: string | null;
  /** Whether a merge brought it beside the account's own (domain-party's `part_id`). */
  readonly isBrought: number;
};

/** The customer account's work (`createDebts`), `billing`'s port in the world's registry. */
type Debts = {
  /** What a payer's part of an order comes to on its invoice, with the VAT. */
  readonly payableOf: (order: WorkOrder, plan: DraftPlan) => number;
  /** The live invoices of an order, drafts among them. */
  readonly invoicesOf: (
    orderId: string
  ) => ReturnType<ServiceWorld["services"]["documents"]["list"]>["rows"];
  /** Whose part of a job an invoice bills, told by its shares' words; null for the whole job's. */
  readonly partOf: (
    order: WorkOrder,
    invoiceId: string
  ) => DraftPlan["payer"] | null;
  readonly sync: (orderId: string) => void;
  readonly orderDebt: (order: WorkOrder) => {
    amount: number;
    open: number;
    dueOn: string | null;
  };
  /**
   * The money taken for this order itself (its deposit, what is paid at Teslim et) closes the
   * order's debt first; what is left of it closes the oldest one, as every other collection does.
   */
  readonly settleOwn: (order: WorkOrder) => void;
  /** The discount of a payer's part, as its papers take it: the customer's alone has one. */
  readonly discountOn: (
    order: WorkOrder,
    plan: DraftPlan
  ) => ReturnType<typeof discountOn>;
  /** The discount that brings the customer's part of an order down to this much (kuruş). */
  readonly discountTo: (order: WorkOrder, target: number) => JobDiscount;
  readonly setDue: (order: WorkOrder, dueOn: string) => void;
  readonly invoiceOpen: (invoice: {
    id: string;
    accountId: string | null;
    status: string;
    payable: number;
  }) => number | null;
  /** Whose debt an invoice is of: its payer, else who it is made out to. */
  readonly payerOf: (invoice: {
    id: string;
    accountId: string | null;
  }) => string | null;
  readonly state: (accountId: string) => AccountState;
  readonly statement: (
    accountId: string,
    range?: { from?: string | undefined; to?: string | undefined }
  ) => { opening: number; rows: StatementLine[]; closing: number };
  readonly statementData: (
    accountId: string,
    customer: { name: string; phone: string | null },
    params: Readonly<Record<string, unknown>>
  ) => Readonly<Record<string, unknown>>;
  readonly statementTable: (
    accountId: string,
    params: Readonly<Record<string, unknown>>
  ) => { tables: DataTable[] };
  /** The same two of a supplier's account, as what we owe it. */
  readonly supplierData: Debts["statementData"];
  readonly supplierTable: Debts["statementTable"];
};

/**
 * The day a change of a source's debt is written on: today, so that the days before keep what was
 * owed on them; none while the debt is as old as today. What is written and changed on one day is
 * one debt.
 */
const changeDay = (
  world: ServiceWorld,
  sourceType: string
): ((source: string, account: string) => { readonly reversedOn?: string }) => {
  // Something was owed for the source before today: the amount standing as today began, or one that
  // stood until a day.
  const owedBefore = world.engine.context.db.prepare(
    `SELECT EXISTS (SELECT 1 FROM party_movement m
         LEFT JOIN party_movement k ON k.id = m.reversed_by
       WHERE m.source_type = ? AND m.source_id = ? AND m.account_id = ? AND m.created_at < ?
         AND CASE WHEN m.reversal_of IS NOT NULL THEN m.counts_from IS NOT NULL
           ELSE k.id IS NULL OR k.created_at >= ? END) AS isOwed`
  );
  return (source, account) => {
    const today = world.bookedOn();
    const start = new Date(
      zonedTimeToInstant(today, "00:00", { timeZone: world.timeZone })
    ).toISOString();
    const { isOwed } = owedBefore.get(
      sourceType,
      source,
      account,
      start,
      start
    ) as { isOwed: number };
    return isOwed === 1 ? { reversedOn: today } : {};
  };
};

/**
 * The customer account (cari, ORTAK §17, section 5.2 billing, section 3.4 invariant 10): a work
 * order is one debt movement per payer on domain-party's ledger (`setSourceDebt`), what its
 * share of the lines comes to in the payer split, set again whenever the order changes (a line,
 * the coverage, the customer, a cancel); a change of a later day is written on that day, the days
 * before keep what was owed. An invoice adds no debt. A collection
 * closes the oldest debt first (`collect`, `allocate: "oldest"`). The statement, the account's
 * state, the debtors and the payment day (veresiye) read the same ledger.
 */
const createDebts = (world: ServiceWorld, parts: DebtParts): Debts => {
  const { party, workOrders, documents } = world.services;
  const db = world.engine.context.db;
  const { ledger } = party;

  /** The discount is the customer's: another payer's part is as it is. */
  const discountOnPlan = (
    order: WorkOrder,
    plan: DraftPlan,
    discount: Pick<JobDiscount, "rate" | "amount"> | null = parts.discountOf(
      order.id
    )
  ) =>
    plan.payer === "customer"
      ? discountOn(discount, wholeOf(plan.lines))
      : null;
  /** What a part comes to; with this much off it (kuruş) instead of its discount, when given. */
  const payableOf = (
    order: WorkOrder,
    plan: DraftPlan,
    amount?: number
  ): number =>
    calculateCommercialDocument({
      date: order.openedOn,
      pricesIncludeVat: parts.isVatIncluded(order.id),
      documentDiscount: discountOnPlan(
        order,
        plan,
        amount === undefined ? undefined : { rate: null, amount }
      ),
      lines: plan.lines.map((line) => parts.invoiceLine(order, line)),
    }).totals.payable;

  /**
   * Each payer's debt now: the payable of its share as its invoice would print it; what is let off
   * to the kuruş is, though the VAT's rounding leaves the paper one kuruş over it.
   */
  const amountsOf = (order: WorkOrder): Map<string, number> => {
    const amounts = new Map<string, number>();
    if (order.status === "cancelled") return amounts;
    const settled = parts.discountOf(order.id)?.settled ?? null;
    for (const { account, plan } of parts.plansOf(order)) {
      const payable = payableOf(order, plan);
      amounts.set(
        account,
        (amounts.get(account) ?? 0) +
          (plan.payer === "customer" &&
          settled !== null &&
          Math.abs(payable - settled) <= 1
            ? settled
            : payable)
      );
    }
    return amounts;
  };

  const discountTo = (order: WorkOrder, target: number): JobDiscount => {
    // Asked of a job its customer still owes: it has their part.
    const { plan } = parts
      .plansOf(order)
      .find((part) => part.plan.payer === "customer") as { plan: DraftPlan };
    const whole = wholeOf(plan.lines);
    const full = payableOf(order, plan, 0);
    // Near it by the job's own share of VAT, then by the kuruş: each line rounds its VAT.
    let amount = Math.round((whole * (full - target)) / full);
    while (amount < whole && payableOf(order, plan, amount) > target)
      amount += 1;
    while (amount > 0 && payableOf(order, plan, amount - 1) <= target)
      amount -= 1;
    // Where no discount comes to it, the paper says the kuruş over it.
    if (payableOf(order, plan, amount) < target) amount -= 1;
    // A percent said before stays one: what is let off now is over it.
    const rate = parts.discountOf(order.id)?.rate ?? null;
    return {
      rate,
      amount: Math.max(0, amount - percentOff(rate, whole)),
      settled: target,
    };
  };

  const liveDebts = (orderId: string): LiveDebt[] =>
    db
      .prepare(
        `SELECT m.id AS id, m.account_id AS account, m.amount AS amount,
           m.part_id IS NOT NULL AS isBrought,
           COALESCE(o.open_amount, 0) AS open,
           (SELECT d.due_on FROM party_item_due d
             WHERE d.movement_id = m.id AND d.deleted_at IS NULL) AS dueOn
         FROM party_movement m LEFT JOIN party_open_item o ON o.movement_id = m.id
         WHERE m.source_type = ? AND m.source_id = ? AND m.side = 'debit'
           AND m.reversal_of IS NULL AND m.reversed_by IS NULL
         ORDER BY m.created_at, m.id`
      )
      .all(WORK_ORDER_TYPE, orderId) as LiveDebt[];

  const changedOn = changeDay(world, WORK_ORDER_TYPE);

  /**
   * Posts the order's debts as they are now; an account no longer paying, or a removed order, is
   * taken off.
   */
  const sync = (orderId: string): void => {
    const order = workOrders.getWorkOrder({ id: orderId });
    const wanted =
      order === null ? new Map<string, number>() : amountsOf(order);
    const accounts = new Set([
      ...wanted.keys(),
      ...liveDebts(orderId).map((debt) => debt.account),
    ]);
    for (const account of accounts) {
      const key = {
        accountId: account as AccountId,
        sourceType: WORK_ORDER_TYPE,
        sourceId: orderId,
        ...changedOn(orderId, account),
      };
      const amount = wanted.get(account) ?? 0;
      // A removed order wants nothing: only a live order reaches the else.
      if (amount === 0) ledger.removeSourceDebt(key);
      else
        ledger.setSourceDebt({
          ...key,
          amount: amount as never,
          date: (order as WorkOrder).openedOn,
          reference: (order as WorkOrder).code,
        });
    }
    // The ledger settles oldest first: the order's own money comes back to it.
    if (order !== null) settleOwn(order);
  };

  /** The parts of an order's debt on its customer's account, the oldest first. */
  const customerDebts = (order: WorkOrder): LiveDebt[] =>
    liveDebts(order.id).filter(
      (debt) => debt.account === order.customerAccountId
    );

  /**
   * The customer's debt of an order: what is unpaid of it and its earliest payment day (the
   * delivery's question, "Bu işin X TL'si ödenmedi").
   */
  const orderDebt: Debts["orderDebt"] = (order) => {
    const parts = customerDebts(order);
    return {
      amount: parts.reduce((sum, { amount }) => sum + amount, 0),
      open: parts.reduce((sum, { open }) => sum + open, 0),
      dueOn:
        parts
          .flatMap(({ dueOn }) => (dueOn === null ? [] : [dueOn]))
          .sort()[0] ?? null,
    };
  };

  /** The live money taken for an order on its customer's account, the oldest first. */
  const ownCredits = (order: WorkOrder): { id: string; amount: number }[] =>
    db
      .prepare(
        `SELECT p.id AS id, p.amount AS amount
         FROM treasury_movement t JOIN party_movement p ON p.id = t.party_movement_id
         WHERE t.source_type = ? AND t.source_id = ? AND t.deleted_at IS NULL
           AND t.reversal_of IS NULL AND t.reversed_by IS NULL AND p.reversed_by IS NULL
           AND p.account_id = ? AND p.side = 'credit'
         ORDER BY p.created_at, p.id`
      )
      .all(WORK_ORDER_TYPE, order.id, order.customerAccountId) as {
      id: string;
      amount: number;
    }[];
  const closedBy = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) AS amount FROM party_allocation
      WHERE credit_id = ? AND debit_id = ? AND reversal_of IS NULL AND reversed_by IS NULL`
  );

  /** What an earlier version closed with a payment of a job, of the customer's other debts. */
  const earlierMatches = db.prepare(
    `SELECT a.debit_id AS movementId, SUM(a.amount) AS amount FROM party_allocation a
      WHERE a.credit_id = ? AND EXISTS (SELECT 1 FROM service_earlier_match e
          WHERE e.credit_id = a.credit_id AND e.debit_id = a.debit_id)
        AND a.reversal_of IS NULL AND a.reversed_by IS NULL
      GROUP BY a.debit_id`
  );

  /** What was given back of an order's money: its own payments close it before its debt. */
  const givenBack = db.prepare(
    `SELECT p.id AS id, COALESCE(o.open_amount, 0) AS open
       FROM treasury_movement t JOIN party_movement p ON p.id = t.party_movement_id
       LEFT JOIN party_open_item o ON o.movement_id = p.id
      WHERE t.source_type = ? AND t.source_id = ? AND t.kind = 'refund' AND t.deleted_at IS NULL
        AND t.reversal_of IS NULL AND t.reversed_by IS NULL AND p.account_id = ?
        AND p.side = 'debit' AND p.reversal_of IS NULL AND p.reversed_by IS NULL
      ORDER BY p.created_at, p.id`
  );

  const settleOwn = (order: WorkOrder): void => {
    const given = (
      givenBack.all(WORK_ORDER_TYPE, order.id, order.customerAccountId) as {
        id: string;
        open: number;
      }[]
    ).map((refund) => ({ ...refund, isRefund: true }));
    const debts = [
      ...given,
      ...customerDebts(order).map(({ id, open }) => ({
        id,
        open,
        isRefund: false,
      })),
    ];
    for (const credit of ownCredits(order)) {
      const kept = earlierMatches.all(credit.id) as {
        movementId: MovementId;
        amount: never;
      }[];
      const free =
        credit.amount - kept.reduce((sum, { amount }) => sum + amount, 0);
      const here = debts.map(
        ({ id }) => (closedBy.get(credit.id, id) as { amount: number }).amount
      );
      const closed = here.reduce((sum, amount) => sum + amount, 0);
      const open = debts.reduce((sum, debt) => sum + debt.open, 0);
      // Nothing more to close, and no refund left open beside a debt this payment closed.
      const isRefundOpen = debts.some((debt) => debt.isRefund && debt.open > 0);
      const closesDebt = debts.some(
        (debt, index) => !debt.isRefund && (here[index] as number) > 0
      );
      if (
        Math.min(free, closed + open) === closed &&
        !(isRefundOpen && closesDebt)
      )
        continue;
      let left = free;
      const plan = debts.map((debt, index) => {
        const room = debt.open + (here[index] as number);
        const amount = Math.min(left, room);
        left -= amount;
        debt.open = room - amount;
        return { movementId: debt.id as MovementId, amount: amount as never };
      });
      ledger.reallocate(credit.id as MovementId, [
        ...kept,
        ...plan.filter(({ amount }) => amount > 0),
      ]);
    }
    ledger.settle(order.customerAccountId as AccountId);
  };

  /** Sets the payment day (vade) of an order's debt that is open ("Veresiye bırak"). */
  const setDue = (order: WorkOrder, dueOn: string): void => {
    if (dueOn < world.today())
      throw serviceError("INVALID", world.texts.dueBeforeToday, {
        fields: [{ field: "dueOn", message: world.texts.dueBeforeToday }],
        details: { reason: "dueBeforeToday" },
      });
    for (const { id, open } of customerDebts(order))
      if (open > 0) ledger.setDue({ movementId: id as MovementId, dueOn });
  };

  const payerRow = db.prepare(
    "SELECT account_id AS id FROM service_invoice_payer WHERE document_id = ? AND deleted_at IS NULL"
  );
  const payerOf = (invoice: {
    id: string;
    accountId: string | null;
  }): string | null =>
    (payerRow.get(invoice.id) as { id: string } | undefined)?.id ??
    invoice.accountId;

  const hasOnePayerTwice = db.prepare(
    `SELECT w.id AS id FROM commercialdocument_document d
       JOIN workorder_work_order w ON w.id = d.origin_id
       JOIN workorder_coverage c ON c.work_order_id = w.id AND c.deleted_at IS NULL
      WHERE d.id = ? AND d.origin_type = '${WORK_ORDER_TYPE}'
        AND w.customer_account_id = ? AND c.payer_account_id = w.customer_account_id`
  );

  const partOf: Debts["partOf"] = (order, invoiceId) => {
    const said = new Set(
      (documents.get(invoiceId) as CommercialDocument).lines.map(
        ({ description }) => description
      )
    );
    const says = (text: string): boolean =>
      said.has(text.replace("{code}", order.code));
    const { capRest, coveredLines, deductibleRest } = world.texts;
    if (says(coveredLines)) return "payer";
    return says(deductibleRest) || says(capRest) ? "customer" : null;
  };

  const invoicesOf: Debts["invoicesOf"] = (orderId) =>
    documents
      .list({
        types: [SALES_INVOICE],
        origin: { type: WORK_ORDER_TYPE, id: orderId },
      })
      .rows.filter(
        ({ status }) => status !== "cancelled" && status !== "rejected"
      );

  /** What the journal says a row's column was changed from and to, the oldest first. */
  const changesOf = (
    table: string,
    rowId: string,
    column: string
  ): { seq: number; from: unknown; to: unknown }[] =>
    world.engine.context.data.journal
      .read({ table, rowId, limit: Number.MAX_SAFE_INTEGER })
      .flatMap(({ changes, op, seq }) => {
        const change = changes[column];
        return op === "update" && Array.isArray(change)
          ? [{ seq, from: change[0], to: change[1] }]
          : [];
      });
  const coverageRow = db.prepare(
    "SELECT id FROM workorder_coverage WHERE work_order_id = ? AND deleted_at IS NULL"
  );
  /**
   * Whose part the debt a merge brought is: the payer's when that merge moved the order's payer too,
   * else the customer's. A later merge moves both parts and says nothing of it.
   */
  const broughtPart = (
    orderId: string,
    debts: readonly LiveDebt[]
  ): DraftPlan["payer"] => {
    // Two debts of one order on one account: one of them came with a merge.
    const { id } = debts.find(({ isBrought }) => isBrought === 1) as LiveDebt;
    const marked = changesOf("party_movement", id, "part_id").findLast(
      ({ to }) => to !== null
    );
    const move = changesOf("party_movement", id, "account_id").find(
      ({ seq }) => marked !== undefined && seq > marked.seq
    );
    const coverage = coverageRow.get(orderId) as { id: string };
    return changesOf(
      "workorder_coverage",
      coverage.id,
      "payer_account_id"
    ).some(({ from, to }) => from === move?.from && to === move?.to)
      ? "payer"
      : "customer";
  };

  /**
   * What is open of the part an invoice bills, of a job whose two payers were merged; null when the
   * job has no such two parts. The parts are two debts as they were before the merge; once the job
   * changed they are one, and then what is paid is the invoiced part's first, the older invoice's.
   */
  const partOpen = (
    invoice: {
      id: string;
      payable: number;
    },
    payer: string
  ): number | null => {
    const found = hasOnePayerTwice.get(invoice.id, payer) as
      { id: string } | undefined;
    if (found === undefined) return null;
    const order = workOrders.getWorkOrder({ id: found.id }) as WorkOrder;
    const plans = parts.plansOf(order);
    const part = partOf(order, invoice.id);
    const other = plans.find(({ plan }) => plan.payer !== part)?.plan;
    if (part === null || plans.length < 2 || other === undefined) return null;
    const debts = customerDebts(order);
    if (debts.length > 1) {
      const own = debts.find(
        (debt) =>
          debt.amount === invoice.payable &&
          (debt.isBrought === 1) === (part === broughtPart(order.id, debts))
      );
      if (own !== undefined) return own.open;
    }
    const issued = invoicesOf(order.id)
      .filter(({ status }) => status !== "draft")
      .sort((a, b) =>
        `${String(a.finalizedAt)}${a.id}`.localeCompare(
          `${String(b.finalizedAt)}${b.id}`
        )
      );
    const isOlder = issued
      .slice(
        0,
        issued.findIndex(({ id }) => id === invoice.id)
      )
      .some(({ id }) => partOf(order, id) === other.payer);
    const open = debts.reduce((sum, debt) => sum + debt.open, 0);
    return isOlder ? open : Math.max(0, open - payableOf(order, other));
  };

  const openOfOrders = db.prepare(
    `SELECT COALESCE(SUM(o.open_amount), 0) AS open
     FROM party_open_item o JOIN party_movement m ON m.id = o.movement_id
     WHERE m.account_id = ? AND m.source_type = ? AND m.side = 'debit'
       AND m.source_id IN (${INVOICE_ORDERS_SQL})`
  );
  const isOfCancelled = db.prepare(
    `SELECT 1 FROM (
       SELECT COUNT(*) AS jobs, SUM(status = 'cancelled') AS cancelled
         FROM workorder_work_order WHERE id IN (${INVOICE_ORDERS_SQL}))
      WHERE jobs > 0 AND jobs = cancelled`
  );
  /**
   * What is unpaid of an issued invoice: its work orders' debts on its payer's account that are still
   * open, never more than it asks; of a job in two parts on one account, its own part's. Null for a
   * draft, a cancelled invoice and one whose jobs were all cancelled (an earlier version left it).
   */
  const invoiceOpen = (invoice: {
    id: string;
    accountId: string | null;
    status: string;
    payable: number;
  }): number | null => {
    if (
      invoice.accountId === null ||
      invoice.status === "draft" ||
      invoice.status === "cancelled" ||
      invoice.status === "rejected" ||
      isOfCancelled.get(...invoiceOrdersParams(invoice.id)) !== undefined
    )
      return null;
    const payer = payerOf(invoice) as string;
    const own = partOpen(invoice, payer);
    if (own !== null) return Math.min(own, invoice.payable);
    const { open } = openOfOrders.get(
      payer,
      WORK_ORDER_TYPE,
      ...invoiceOrdersParams(invoice.id)
    ) as { open: number };
    return Math.min(open, invoice.payable);
  };

  /** The account's state on today: the balance, the payment day, the open debt by its work. */
  const state = (accountId: string): AccountState => {
    const summary = ledger.accountSummary(accountId as AccountId, {
      today: world.today(),
    });
    const split = db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN m.source_type = ? AND w.status IN ('delivered', 'closed')
             THEN o.open_amount END), 0) AS delivered,
           COALESCE(SUM(CASE WHEN m.source_type = ? AND (w.status IS NULL
             OR w.status NOT IN ('delivered', 'closed')) THEN o.open_amount END), 0) AS workshop,
           COALESCE(SUM(CASE WHEN m.kind = 'opening' THEN o.open_amount END), 0) AS opening,
           COALESCE(SUM(CASE WHEN m.source_type = ? THEN o.open_amount END), 0) AS contracts,
           COALESCE(SUM(CASE WHEN m.source_type = '${CHARGE_SOURCE}' THEN o.open_amount END), 0) AS charges
         FROM party_open_item o JOIN party_movement m ON m.id = o.movement_id
         LEFT JOIN workorder_work_order w ON w.id = m.source_id
         WHERE o.account_id = ? AND m.side = 'debit'`
      )
      .get(WORK_ORDER_TYPE, WORK_ORDER_TYPE, ACCRUAL_SOURCE, accountId) as {
      delivered: number;
      workshop: number;
      opening: number;
      contracts: number;
      charges: number;
    };
    return {
      balance: summary.balance,
      dueDate: summary.dueDate,
      overdueDays: summary.overdueDays,
      oldestOpenDate: summary.oldestOpenDate,
      ...split,
    };
  };

  /**
   * What an account's jobs were invoiced with up to a day, by the job: " · Fatura SFT…" with the
   * e-document recorded for it (ORTAK §13), so the two are matched on paper too. An invoice is a
   * document of the work and owes nothing itself (§17), so it has no row of its own.
   */
  const invoicesOn = (
    accountId: string,
    to = "9999-12-31"
  ): ReadonlyMap<string, string> => {
    const found = new Map<string, string>();
    for (const { job, number, eDocument } of db
      .prepare(
        `WITH issued AS (SELECT d.* FROM commercialdocument_document d
            WHERE d.type = '${SALES_INVOICE}' AND d.account_id = ? AND d.date <= ? AND ${STANDS_SQL})
         SELECT o.job AS job, i.number AS number, i.edocument_number AS eDocument
           FROM (SELECT id, origin_id AS job FROM issued WHERE origin_type = '${WORK_ORDER_TYPE}'
             UNION SELECT i.id, l.origin_id FROM issued i
               JOIN commercialdocument_line l ON l.document_id = i.id AND l.deleted_at IS NULL
              WHERE l.origin_type = '${WORK_ORDER_TYPE}'
             UNION SELECT i.id, w.work_order_id FROM issued i
               JOIN commercialdocument_line l ON l.document_id = i.id AND l.deleted_at IS NULL
               JOIN workorder_line w ON w.id = l.origin_id
              WHERE l.origin_type = 'workorder.line') o
           JOIN issued i ON i.id = o.id
          ORDER BY i.date, i.number`
      )
      .all(accountId, to) as {
      job: string;
      number: string;
      eDocument: string | null;
    }[])
      found.set(
        job,
        `${found.get(job) ?? ""} · ${world.texts.statementInvoice} ${number}${
          eDocument === null
            ? ""
            : ` · ${world.texts.statementEDocument} ${eDocument}`
        }`
      );
    return found;
  };

  /** The vehicles and the words of the statement's rows, one query of a kind for them all. */
  const wordsOf = (
    rows: readonly { documentType: string; documentId: string; id: string }[]
  ) => {
    const read = <Row extends { id: string }>(
      ids: readonly string[],
      sql: string
    ): ReadonlyMap<string, Row> =>
      new Map(
        (db.prepare(sql).all(JSON.stringify(ids)) as Row[]).map((row) => [
          row.id,
          row,
        ])
      );
    type Payment = {
      id: string;
      kind: string;
      method: string | null;
      job: string | null;
    };
    const payments = read<Payment>(
      rows.map(({ documentId }) => documentId),
      `SELECT id, kind, method, CASE source_type WHEN '${WORK_ORDER_TYPE}' THEN source_id END AS job
         FROM treasury_movement WHERE id IN (SELECT value FROM json_each(?1))`
    );
    const jobs = rows
      .filter(({ documentType }) => documentType === WORK_ORDER_TYPE)
      .map(({ documentId }) => documentId);
    const objects = read<{ id: string; object: string; code: string }>(
      [...jobs, ...[...payments.values()].flatMap(({ job }) => job ?? [])],
      `SELECT w.id AS id, o.id AS object, service_object_code(o.id, o.code) AS code
         FROM workorder_work_order w JOIN asset_object o ON o.id = w.object_id
        WHERE w.id IN (SELECT value FROM json_each(?1))`
    );
    const charges = read<{ id: string; description: string }>(
      rows
        .filter(({ documentType }) => documentType === CHARGE_SOURCE)
        .map(({ id }) => id),
      `SELECT id, COALESCE(description, '') AS description FROM party_movement WHERE id IN (SELECT value FROM json_each(?1))`
    );
    const aboutOf = (job: string | null): StatementLine["about"] => {
      const object = job === null ? undefined : objects.get(job);
      return object === undefined
        ? null
        : { id: object.object, label: object.code };
    };
    return {
      payment: (id: string) => {
        // Every other row is a payment: its movement stays, taken back or not.
        const { method, job, kind } = payments.get(id) as Payment;
        return {
          about: aboutOf(job),
          // Paid to a supplier ("Ödedim"), not given back to a customer.
          isPaid: kind === "payment",
          method:
            method === null
              ? ""
              : TREASURY_TEXTS.methods[
                  method as keyof typeof TREASURY_TEXTS.methods
                ],
        };
      },
      about: aboutOf,
      work: jobWork(world)(jobs),
      charge: (id: string) =>
        (charges.get(id) as { description: string }).description,
    };
  };

  /** A ledger row's document and its words on the statement. */
  const documentOf = (
    row: {
      id: string;
      kind: string;
      documentType: string;
      documentId: string;
      documentLabel: string;
      isReversal?: true;
    },
    invoices: ReadonlyMap<string, string>,
    words: ReturnType<typeof wordsOf>
  ): Omit<StatementLine, "id" | "date" | "debit" | "credit" | "balance"> => {
    const { texts } = world;
    const { documentId } = row;
    if (row.kind === "opening")
      return {
        document: "opening",
        documentId,
        number: texts.statementOpening,
        label: texts.statementOpening,
        type: texts.statementOpening,
        no: "",
        about: null,
        description: "",
      };
    if (row.documentType === WORK_ORDER_TYPE) {
      const note = invoices.get(documentId) ?? "";
      const type = world.term("workOrder");
      return {
        document: "workOrder",
        documentId,
        number: `${row.documentLabel}${note}`,
        label: `${type} ${row.documentLabel}${note}`,
        type,
        no: row.documentLabel,
        about: words.about(documentId),
        description:
          `${workText(words.work.get(documentId) ?? [])}${note}`.replace(
            /^ · /,
            ""
          ),
      };
    }
    if (row.documentType === CHARGE_SOURCE) {
      const type =
        row.isReversal === true
          ? texts.statementChargeBack
          : texts.statementCharge;
      const description = words.charge(row.id);
      const label = [type, description].filter(Boolean).join(" · ");
      return {
        document: "charge",
        documentId,
        number: label,
        label,
        type,
        no: "",
        about: null,
        description,
      };
    }
    // A debt of another module's source (a contract's fee) is named by that module.
    const source =
      world.registry.statementSources.get(row.documentType)?.(documentId) ??
      null;
    if (source !== null)
      return {
        ...source,
        ...(row.isReversal === true
          ? { type: texts.statementTakenBack.replace("{type}", source.type) }
          : {}),
        about: null,
      };
    // Money given back to the customer (a refund of domain-treasury), a payment cancelled on a later
    // day, or a collection or a deposit (its receipt).
    const { about, method, isPaid } = words.payment(documentId);
    const isRefund = row.kind === "payment" && row.isReversal !== true;
    const type = isPaid
      ? row.isReversal === true
        ? texts.statementTakenBack.replace("{type}", texts.statementPaid)
        : texts.statementPaid
      : isRefund
        ? texts.statementRefund
        : row.isReversal === true
          ? (PARTY_TEXTS.cancelledKinds.collection as string)
          : texts.statementCollection;
    const label =
      isRefund || row.isReversal === true
        ? `${type} ${row.documentLabel}`.trim()
        : // How it was paid is what the customer remembers; its receipt's number follows.
          [type, method, row.documentLabel].filter(Boolean).join(" · ");
    return {
      document: "collection",
      documentId,
      number: label,
      label,
      type,
      no: row.documentLabel,
      about,
      description: method,
    };
  };

  /**
   * The customer's statement (Hesap, `account-statement`): the balance before `from`, every live
   * movement (the work orders with the invoices they were given, the collections, the devir) in
   * their order, each with what is owed after it.
   */
  const statement = (
    accountId: string,
    range: { from?: string | undefined; to?: string | undefined } = {}
  ): { opening: number; rows: StatementLine[]; closing: number } => {
    const read = ledger.accountStatement({
      accountId: accountId as AccountId,
      ...(range.from === undefined ? {} : { from: range.from }),
      ...(range.to === undefined ? {} : { to: range.to }),
    });
    const invoices = invoicesOn(accountId, range.to);
    const words = wordsOf(read.rows);
    const rows = read.rows.map((row): StatementLine => ({
      id: row.id,
      date: row.date,
      ...documentOf(row, invoices, words),
      debit: row.debit,
      credit: row.credit,
      balance: row.runningBalance,
    }));
    return { opening: read.opening, rows, closing: read.closing };
  };

  /** The statement's printout and Excel file (`account-statement`) for a range. */
  const statementOf = (
    accountId: string,
    params: Readonly<Record<string, unknown>>
  ) => {
    const from = typeof params.from === "string" ? params.from : undefined;
    const to = typeof params.to === "string" ? params.to : undefined;
    const read = statement(accountId, { from, to });
    return {
      read,
      from,
      to,
      period:
        from === undefined && to === undefined
          ? world.texts.statementAll
          : `${from === undefined ? "…" : dayText(from)} – ${to === undefined ? dayText(world.today()) : dayText(to)}`,
    };
  };
  const statementData = (
    accountId: string,
    customer: { name: string; phone: string | null },
    params: Readonly<Record<string, unknown>>
  ) => {
    const { read, from, period } = statementOf(accountId, params);
    return {
      document: { title: "HESAP DÖKÜMÜ", subtitle: customer.name },
      // From the first movement on there is nothing before it to carry.
      isCarried: from !== undefined,
      customer,
      period,
      opening: balanceText(read.opening),
      rows: read.rows.map((row) => ({
        ...row,
        plate: row.about?.label ?? "",
        // What was paid stands below zero, as on the screen.
        paid: -row.credit,
        balance: balanceText(row.balance),
      })),
      aboutLabel: objectCodeLabel(world),
      totals: {
        debit: read.rows.reduce((sum, row) => sum + row.debit, 0),
        credit: read.rows.reduce((sum, row) => sum + row.credit, 0),
      },
      // The last word is the customer's: what they owe, what is theirs, or that nothing is left.
      closingLabel: read.closing < 0 ? "Alacağınız" : "Toplam borcunuz",
      closing: read.closing === 0 ? "Yok" : lira(Math.abs(read.closing)),
    };
  };
  /** What we owe a supplier, over the same range: goods add to it, what is paid takes it down. */
  const supplierData = (
    accountId: string,
    supplier: { name: string; phone: string | null },
    params: Readonly<Record<string, unknown>>
  ) => {
    const { read, from, period } = statementOf(accountId, params);
    const sum = (side: "debit" | "credit"): number =>
      read.rows.reduce((all, row) => all + row[side], 0);
    return {
      document: { title: "HESAP DÖKÜMÜ", subtitle: supplier.name },
      isCarried: from !== undefined,
      customer: supplier,
      period,
      owed: {
        opening: -read.opening,
        rows: read.rows.map(
          ({ date, type, no, description, debit, credit, balance }) => ({
            date,
            type,
            no,
            description,
            bought: credit,
            paid: -debit,
            left: -balance,
          })
        ),
        bought: sum("credit"),
        paid: -sum("debit"),
        closing: -read.closing,
      },
    };
  };
  const supplierTable = (
    accountId: string,
    params: Readonly<Record<string, unknown>>
  ): { tables: DataTable[] } => {
    const { read, from } = statementOf(accountId, params);
    const amount = (kurus: number): number | null =>
      kurus === 0 ? null : kurus / 100;
    return {
      tables: [
        {
          name: "Hesap dökümü",
          columns: [
            { header: "Tarih", kind: "date" },
            { header: "Tür", width: 16 },
            { header: "No", width: 16 },
            { header: "Açıklama", width: 40 },
            { header: "Tutar", kind: "money" },
            { header: "Ödenen", kind: "money" },
            { header: "Kalan", kind: "money" },
          ],
          rows: [
            ...(from === undefined
              ? []
              : [
                  [
                    null,
                    world.texts.statementCarried,
                    null,
                    null,
                    null,
                    null,
                    -read.opening / 100,
                  ],
                ]),
            ...read.rows.map((row) => [
              new Date(`${row.date}T00:00:00.000Z`),
              row.type,
              row.no,
              row.description,
              amount(row.credit),
              amount(-row.debit),
              -row.balance / 100,
            ]),
          ],
        },
      ],
    };
  };
  const statementTable = (
    accountId: string,
    params: Readonly<Record<string, unknown>>
  ): { tables: DataTable[] } => {
    const { read, from } = statementOf(accountId, params);
    return {
      tables: [
        {
          name: "Hesap dökümü",
          columns: [
            { header: "Tarih", kind: "date" },
            { header: "Tür", width: 16 },
            { header: "No", width: 16 },
            { header: objectCodeLabel(world), width: 16 },
            { header: "Açıklama", width: 40 },
            { header: "Tutar", kind: "money" },
            { header: "Ödenen", kind: "money" },
            // Below zero while the customer is in credit.
            { header: "Kalan borç", kind: "money" },
          ],
          rows: [
            // From the first movement on there is nothing before it to carry.
            ...(from === undefined
              ? []
              : [
                  [
                    null,
                    world.texts.statementCarried,
                    null,
                    null,
                    null,
                    null,
                    null,
                    read.opening / 100,
                  ],
                ]),
            ...read.rows.map((row) => [
              new Date(`${row.date}T00:00:00.000Z`),
              row.type,
              row.no,
              row.about?.label ?? "",
              row.description,
              row.debit === 0 ? null : row.debit / 100,
              row.credit === 0 ? null : -row.credit / 100,
              row.balance / 100,
            ]),
          ],
        },
      ],
    };
  };

  return {
    payableOf: (order, plan) => payableOf(order, plan),
    invoicesOf,
    partOf,
    statementData,
    statementTable,
    supplierData,
    supplierTable,
    sync,
    orderDebt,
    settleOwn,
    discountOn: (order, plan) => discountOnPlan(order, plan),
    discountTo,
    setDue,
    invoiceOpen,
    payerOf,
    state,
    statement,
  };
};

export type { AccountState, Debts, StatementLine };
export {
  ACCRUAL_SOURCE,
  changeDay,
  CHARGE_SOURCE,
  createDebts,
  lira,
  SALES_INVOICE,
};
