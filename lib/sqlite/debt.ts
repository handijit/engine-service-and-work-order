import type { DataTable } from "@handijitcom/data";
import { calculateCommercialDocument } from "@handijitcom/domain-commercial-document";
import type {
  CommercialDocument,
  LineInput,
} from "@handijitcom/domain-commercial-document";
import { zonedTimeToInstant } from "@handijitcom/date";
import { PARTY_TEXTS } from "@handijitcom/domain-party";
import type { AccountId, MovementId } from "@handijitcom/domain-party";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { formatLira } from "@handijitcom/tr";

import type { DraftPlan, PlanLine } from "./payer-split";
import type { ServiceWorld } from "./world";

/** The invoice type the engine issues: a document of the work, never its debt again (ORTAK §17). */
const SALES_INVOICE = "sales_invoice";

/** The ledger source of a contract fee's accrual line (domain-billing-schedule). */
const ACCRUAL_SOURCE = "billingschedule.accrual";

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
};

/** A row of the customer's statement (Hesap), each opening its document (TASARIM §6). */
type StatementLine = {
  readonly id: string;
  readonly date: string;
  /**
   * The document it opens: a work order, an invoice, a collection (its receipt), the devir, a
   * contract (its fee's accrual line).
   */
  readonly document:
    "workOrder" | "invoice" | "collection" | "opening" | "contract";
  /** The document's id (the account's own for the devir). */
  readonly documentId: string;
  /** The document's own number as its page names it (`IE000041`, `SFT…`), "Devir" for the devir. */
  readonly number: string;
  /** The document in words, for the printout ("İş emri IE000041", "Tahsilat TH-…"). */
  readonly label: string;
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

/**
 * A printout's account line: "Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz", each in
 * words; `paid` is null when nothing was paid for the document or since it.
 */
type AccountLine = {
  readonly previous: string;
  readonly document: string;
  readonly paid: string | null;
  readonly total: string;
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
  /** The customer's share of an order with the VAT in its prices, or on top of them. */
  readonly customerAmount: (order: WorkOrder, isVatIncluded: boolean) => number;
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
  readonly accountLine: (
    accountId: string,
    document: number,
    own?: readonly string[]
  ) => AccountLine;
  readonly orderLine: (order: WorkOrder) => AccountLine;
  readonly invoiceLine: (invoice: {
    id: string;
    accountId: string;
    payable: number;
  }) => AccountLine | null;
  readonly statementData: (
    accountId: string,
    customer: { name: string; phone: string | null },
    params: Readonly<Record<string, unknown>>
  ) => Readonly<Record<string, unknown>>;
  readonly statementTable: (
    accountId: string,
    params: Readonly<Record<string, unknown>>
  ) => { fileName: string; tables: DataTable[] };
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

  const payableOf = (
    order: WorkOrder,
    plan: DraftPlan,
    pricesIncludeVat = parts.isVatIncluded(order.id)
  ): number =>
    calculateCommercialDocument({
      date: order.openedOn,
      pricesIncludeVat,
      lines: plan.lines.map((line) => parts.invoiceLine(order, line)),
    }).totals.payable;

  /** Each payer's debt now: the payable of its share as its invoice would print it. */
  const amountsOf = (
    order: WorkOrder,
    pricesIncludeVat = parts.isVatIncluded(order.id)
  ): Map<string, number> => {
    const amounts = new Map<string, number>();
    if (order.status === "cancelled") return amounts;
    for (const { account, plan } of parts.plansOf(order))
      amounts.set(
        account,
        (amounts.get(account) ?? 0) + payableOf(order, plan, pricesIncludeVat)
      );
    return amounts;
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

  // Something was owed for the source before today: the amount standing as today began, or one that
  // stood until a day. What is written and changed on one day is one debt.
  const owedBefore = db.prepare(
    `SELECT EXISTS (SELECT 1 FROM party_movement m
         LEFT JOIN party_movement k ON k.id = m.reversed_by
       WHERE m.source_type = ? AND m.source_id = ? AND m.account_id = ? AND m.created_at < ?
         AND CASE WHEN m.reversal_of IS NOT NULL THEN m.counts_from IS NOT NULL
           ELSE k.id IS NULL OR k.created_at >= ? END) AS isOwed`
  );
  /**
   * The day a change of an order's debt is written on: today, so that the days before keep what was
   * owed on them; none while the debt is as old as today.
   */
  const changedOn = (
    orderId: string,
    account: string
  ): { readonly reversedOn?: string } => {
    const today = world.bookedOn();
    const start = new Date(
      zonedTimeToInstant(today, "00:00", { timeZone: world.timeZone })
    ).toISOString();
    const { isOwed } = owedBefore.get(
      WORK_ORDER_TYPE,
      orderId,
      account,
      start,
      start
    ) as { isOwed: number };
    return isOwed === 1 ? { reversedOn: today } : {};
  };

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
           AND p.account_id = ?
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

  const settleOwn = (order: WorkOrder): void => {
    const debts = customerDebts(order).map(({ id, open }) => ({ id, open }));
    for (const credit of ownCredits(order)) {
      const here = debts.map(
        ({ id }) => (closedBy.get(credit.id, id) as { amount: number }).amount
      );
      const closed = here.reduce((sum, amount) => sum + amount, 0);
      const open = debts.reduce((sum, debt) => sum + debt.open, 0);
      if (Math.min(credit.amount, closed + open) === closed) continue;
      let left = credit.amount;
      const plan = debts.map((debt, index) => {
        const room = debt.open + (here[index] as number);
        const amount = Math.min(left, room);
        left -= amount;
        debt.open = room - amount;
        return { movementId: debt.id as MovementId, amount: amount as never };
      });
      ledger.reallocate(
        credit.id as MovementId,
        plan.filter(({ amount }) => amount > 0)
      );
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
  /**
   * What is unpaid of an issued invoice: its work orders' debts on its payer's account that are still
   * open, never more than it asks; of a job in two parts on one account, its own part's. Null for a
   * draft or a cancelled invoice.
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
      invoice.status === "rejected"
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

  /** An invoice's work orders: its origin's, its lines' and their work order lines'. */
  const invoiceOrders = (invoiceId: string): string[] =>
    (
      db.prepare(INVOICE_ORDERS_SQL).all(...invoiceOrdersParams(invoiceId)) as {
        origin_id: string;
      }[]
    ).map((row) => row.origin_id);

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
           COALESCE(SUM(CASE WHEN m.source_type = ? THEN o.open_amount END), 0) AS contracts
         FROM party_open_item o JOIN party_movement m ON m.id = o.movement_id
         LEFT JOIN workorder_work_order w ON w.id = m.source_id
         WHERE o.account_id = ? AND m.side = 'debit'`
      )
      .get(WORK_ORDER_TYPE, WORK_ORDER_TYPE, ACCRUAL_SOURCE, accountId) as {
      delivered: number;
      workshop: number;
      opening: number;
      contracts: number;
    };
    return {
      balance: summary.balance,
      dueDate: summary.dueDate,
      overdueDays: summary.overdueDays,
      oldestOpenDate: summary.oldestOpenDate,
      ...split,
    };
  };

  /** A ledger row's document and its words on the statement. */
  const documentOf = (row: {
    kind: string;
    documentType: string;
    documentId: string;
    documentLabel: string;
    isReversal?: true;
  }): Pick<StatementLine, "document" | "documentId" | "number" | "label"> => {
    if (row.kind === "opening")
      return {
        document: "opening",
        documentId: row.documentId,
        number: world.texts.statementOpening,
        label: world.texts.statementOpening,
      };
    if (row.documentType === WORK_ORDER_TYPE)
      return {
        document: "workOrder",
        documentId: row.documentId,
        number: row.documentLabel,
        label: `${world.term("workOrder")} ${row.documentLabel}`,
      };
    // A debt of another module's source (a contract's fee) is named by that module.
    const source =
      world.registry.statementSources.get(row.documentType)?.(row.documentId) ??
      null;
    if (source !== null) return source;
    // Every credit of a customer is a collection or a deposit of domain-treasury (its receipt); its
    // reversal is that payment, cancelled on a later day.
    if (row.isReversal === true) {
      const label = `${PARTY_TEXTS.cancelledKinds.collection as string} ${row.documentLabel}`;
      return {
        document: "collection",
        documentId: row.documentId,
        number: label,
        label,
      };
    }
    return {
      document: "collection",
      documentId: row.documentId,
      number: row.documentLabel,
      label: `${world.texts.statementCollection} ${row.documentLabel}`,
    };
  };

  /**
   * The customer's statement (Hesap, `account-statement`): the balance before `from`, every live
   * movement (the work orders, the collections, the devir) and the issued invoices as rows of no
   * amount (a document of the work, ORTAK §17), in their order, each with what is owed after it.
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
    // Each movement's moment: its source's first posting, the ledger's own order (by age).
    const moment = db.prepare(
      `SELECT COALESCE((SELECT MIN(f.created_at) FROM party_movement f
         WHERE f.source_type = m.source_type AND f.source_id = m.source_id
           AND f.account_id = m.account_id AND f.reversal_of IS NULL), m.created_at) AS at
       FROM party_movement m WHERE m.id = ?`
    );
    const moves = read.rows.map((row) => ({
      at: `${row.date}|${(moment.get(row.id) as { at: string }).at}`,
      line: {
        id: row.id,
        date: row.date,
        ...documentOf(row),
        debit: row.debit,
        credit: row.credit,
        balance: row.runningBalance,
      } as StatementLine,
    }));
    const invoices = documents
      .list({ types: [SALES_INVOICE], accountIds: [accountId], limit: 2000 })
      .rows.filter(
        (invoice) =>
          invoice.number !== null &&
          invoice.status !== "cancelled" &&
          invoice.status !== "rejected" &&
          (range.from === undefined || invoice.date >= range.from) &&
          (range.to === undefined || invoice.date <= range.to)
      )
      .map((invoice) => ({
        at: `${invoice.date}|${invoice.finalizedAt as string}`,
        invoice,
      }))
      .sort((a, b) => a.at.localeCompare(b.at));
    const rows: StatementLine[] = [];
    let balance: number = read.opening;
    let next = 0;
    // An invoice comes where it was issued among the day's movements (by its moment).
    const invoicesBefore = (at: string | null): void => {
      for (
        let entry = invoices[next];
        entry !== undefined && (at === null || entry.at < at);
        entry = invoices[next]
      ) {
        rows.push({
          id: entry.invoice.id,
          date: entry.invoice.date,
          document: "invoice",
          documentId: entry.invoice.id,
          number: entry.invoice.number as string,
          // The e-document recorded for it (ORTAK §13), so the two are matched on paper too.
          label: `${world.texts.statementInvoice} ${entry.invoice.number as string}${
            entry.invoice.eDocumentNumber === null
              ? ""
              : ` · ${world.texts.statementEDocument} ${entry.invoice.eDocumentNumber}`
          }`,
          debit: 0,
          credit: 0,
          balance,
        });
        next += 1;
      }
    };
    for (const move of moves) {
      invoicesBefore(move.at);
      rows.push(move.line);
      balance = move.line.balance;
    }
    invoicesBefore(null);
    return { opening: read.opening, rows, closing: read.closing };
  };

  /**
   * What was taken for these work orders themselves (a deposit, the payment at Teslim et): the
   * ids. Asked for a document on the account, so with one id at least.
   */
  const depositsOf = (orders: readonly string[]): ReadonlySet<string> =>
    new Set(
      (
        db
          .prepare(
            `SELECT id FROM treasury_movement
             WHERE deleted_at IS NULL AND kind IN ('down_payment', 'collection')
               AND reversed_by IS NULL AND reversal_of IS NULL
               AND source_type = ? AND source_id IN (${orders.map(() => "?").join(", ")})`
          )
          .all(WORK_ORDER_TYPE, ...orders) as { id: string }[]
      ).map((row) => row.id)
    );

  const closedDebts = db.prepare(
    `SELECT a.debit_id AS debt, a.amount AS amount
     FROM party_allocation a
     WHERE a.credit_id = ? AND a.reversal_of IS NULL AND a.reversed_by IS NULL`
  );
  /** How much a credit closed of these debts (rows of the statement). */
  const closedOf = (credit: string, debts: ReadonlySet<string>): number =>
    (closedDebts.all(credit) as { debt: string; amount: number }[])
      .filter(({ debt }) => debts.has(debt))
      .reduce((sum, { amount }) => sum + amount, 0);

  /**
   * "Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz" of a document given to the customer
   * (ORTAK §17), told from the account's rows around the document's own debt (`own`: the work
   * orders, or the invoice, whose postings it is): the balance before its first posting, the
   * document, what was paid since then and the deposits taken on it whenever they came (a
   * collection at the delivery, a down payment), and their sum. A later document's debt is its
   * own slip's. A document not on the account (nothing posted yet) is in the balance now.
   *
   * Each other document counts once, as it stands now, at the place of its first row: a payment
   * cancelled on a later day was not paid, and a job's debt changed on a later day is no payment.
   * What a payment closed of a later document is that one's, as its debt is: the sum is what the
   * customer owes now, without the later documents.
   */
  const accountLine = (
    accountId: string,
    document: number,
    own: readonly string[] = []
  ): AccountLine => {
    const { rows, closing } = statement(accountId);
    const isOwn = (row: StatementLine): boolean => own.includes(row.documentId);
    const first = rows.findIndex((row) => isOwn(row) && row.debit > 0);
    if (first === -1)
      return {
        previous: balanceText(closing - document),
        document: lira(document),
        paid: null,
        total: balanceText(closing),
      };
    const deposits = depositsOf(own);
    /** The debts written after this document's. */
    const later = new Set<string>();
    /** What each other document adds to the debt, in the order of their first rows. */
    const others = new Map<
      string,
      { isBefore: boolean; isPayment: boolean; amount: number }
    >();
    rows.forEach((row, index) => {
      if (isOwn(row)) return;
      const other = others.get(row.documentId) ?? {
        // The devir is what was owed before the program, whenever it is written.
        isBefore: index < first || row.document === "opening",
        isPayment: row.document === "collection",
        amount: 0,
      };
      other.amount += row.debit - row.credit;
      others.set(row.documentId, other);
      if (!other.isBefore && !other.isPayment) later.add(row.id);
    });
    for (const row of rows) {
      const other = others.get(row.documentId);
      if (other !== undefined && row.credit > 0)
        other.amount += closedOf(row.id, later);
    }
    let previous = 0;
    let paid = 0;
    for (const [id, { isBefore, isPayment, amount }] of others)
      // The document's own deposit: paid for it, never an older credit.
      if (deposits.has(id) || (isPayment && !isBefore)) paid -= amount;
      else if (isBefore) previous += amount;
    // An invoice of one of a job's two parts on this account: the other part is owed beside it.
    // (A debt changed on a later day has rows of its own days too: it is one debt all the same.)
    const isInParts = own.some(
      (source) =>
        liveDebts(source).filter(({ account }) => account === accountId)
          .length > 1
    );
    if (isInParts)
      previous +=
        rows
          .filter(isOwn)
          .reduce((sum, row) => sum + row.debit - row.credit, 0) - document;
    return {
      previous: balanceText(previous),
      document: lira(document),
      paid: paid === 0 ? null : lira(paid),
      total: balanceText(previous + document - paid),
    };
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
    const { read, period } = statementOf(accountId, params);
    return {
      document: { title: "HESAP DÖKÜMÜ", subtitle: customer.name },
      customer,
      period,
      opening: balanceText(read.opening),
      rows: read.rows.map((row) => ({
        ...row,
        balance: balanceText(row.balance),
      })),
      totals: {
        debit: read.rows.reduce((sum, row) => sum + row.debit, 0),
        credit: read.rows.reduce((sum, row) => sum + row.credit, 0),
      },
      closing: balanceText(read.closing),
    };
  };
  const statementTable = (
    accountId: string,
    params: Readonly<Record<string, unknown>>
  ): { fileName: string; tables: DataTable[] } => {
    const { read, from, to } = statementOf(accountId, params);
    return {
      fileName: `hesap-dokumu-${from ?? "baslangic"}-${to ?? world.today()}.xlsx`,
      tables: [
        {
          name: "Hesap dökümü",
          columns: [
            { header: "Tarih", kind: "date" },
            { header: "Belge", width: 30 },
            { header: "Borç", kind: "money" },
            { header: "Ödenen", kind: "money" },
            { header: "Kalan borç", width: 22 },
          ],
          rows: [
            [
              null,
              world.texts.statementCarried,
              null,
              null,
              balanceText(read.opening),
            ],
            ...read.rows.map((row) => [
              new Date(`${row.date}T00:00:00.000Z`),
              row.label,
              row.debit / 100,
              row.credit / 100,
              balanceText(row.balance),
            ]),
          ],
        },
      ],
    };
  };

  /** A work order's printout's account line: the customer's debt of it is the document's. */
  const orderLine = (order: WorkOrder): AccountLine =>
    // The engine's orders have their customer (the record requires the account).
    accountLine(order.customerAccountId as string, orderDebt(order).amount, [
      order.id,
    ]);

  /**
   * An invoice's line: its work orders' debt (or its own, a sale's) on its account; none on one made
   * out to somebody who owes nothing for it.
   */
  const invoiceLine = (invoice: {
    id: string;
    accountId: string;
    payable: number;
  }): AccountLine | null =>
    payerOf(invoice) === invoice.accountId
      ? accountLine(invoice.accountId, invoice.payable, [
          invoice.id,
          ...invoiceOrders(invoice.id),
        ])
      : null;

  return {
    payableOf: (order, plan) => payableOf(order, plan),
    invoicesOf,
    partOf,
    accountLine,
    orderLine,
    invoiceLine,
    statementData,
    statementTable,
    sync,
    orderDebt,
    settleOwn,
    customerAmount: (order, isVatIncluded) =>
      amountsOf(order, isVatIncluded).get(order.customerAccountId as string) ??
      0,
    setDue,
    invoiceOpen,
    payerOf,
    state,
    statement,
  };
};

export type { AccountState, Debts, StatementLine };
export { createDebts, lira, SALES_INVOICE };
