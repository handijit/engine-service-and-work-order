import { newId } from "@handijitcom/data";
import { workText } from "@handijitcom/engine-kit/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";

import { DOCUMENT_TYPE } from "./documents";
import type { ServiceWorld, StatementSource } from "./world";

/** What is owed for a goods receipt, for goods written by hand, and what a return takes off. */
const GOODS_SOURCE = "service.goods_debt";
const BOUGHT_SOURCE = "service.supplier_charge";
const RETURN_SOURCE = "service.supplier_return";

/** Goods written on a supplier's account by hand, as the window asks them (kuruş, ISO day). */
type Bought = {
  readonly amount: number;
  readonly date: string;
  readonly description: string;
};

type SupplierDebts = {
  /** Writes what a goods receipt comes to; a receipt without a price owes nothing. */
  readonly goods: (receipt: {
    readonly id: string;
    readonly account: string;
    readonly date: string;
    readonly number: string;
    readonly amount: number;
    readonly paper: string;
  }) => void;
  readonly bought: (account: string, bought: Bought) => string;
  readonly takeBack: (id: string) => Bought & { readonly account: string };
  /** A part went back: what its receipt wrote for one of it is owed no more. */
  readonly returned: (
    movement: string,
    serial: string,
    account: string
  ) => void;
  /** What we owe the account today; 0 when it is they who owe. */
  readonly owed: (account: string) => number;
};

/**
 * What the shop owes its suppliers: a credit of domain-party's ledger for each goods receipt, taken
 * down by what is paid ("Ödedim"). Receipts of before the debt was kept owe nothing: whether they
 * were paid is not known.
 */
const createSupplierDebts = (world: ServiceWorld): SupplierDebts => {
  const { ledger } = world.services.party;
  const { db } = world.engine.context;
  const owe = (
    source: string,
    id: string,
    account: string,
    { amount, date, description }: Bought,
    reference = "",
    side: "credit" | "debit" = "credit"
  ): void => {
    ledger.post({
      accountId: account as never,
      date,
      kind: "charge",
      side,
      amount: amount as never,
      sourceType: source,
      sourceId: id,
      reference,
      description,
    });
    ledger.settle(account as never);
  };
  const balanceOf = db.prepare(
    "SELECT credit - debit AS owed FROM party_balance WHERE account_id = ?"
  );
  // What the last receipt of a serial wrote for one of it, while that debt stands.
  const boughtFor = db.prepare(
    `SELECT CAST(ROUND(l.payable_amount * 10000.0 / l.quantity) AS INTEGER) AS amount
       FROM stock_movement s JOIN commercialdocument_line l ON l.id = s.source_line_id
       JOIN party_movement m ON m.source_type = '${GOODS_SOURCE}' AND m.source_id = s.source_id
        AND m.reversal_of IS NULL AND m.reversed_by IS NULL
      WHERE s.serial_id = ? AND s.kind = 'receipt' AND s.source_type = '${DOCUMENT_TYPE}'
        AND m.account_id = ?
      ORDER BY s.occurred_at DESC, s.id DESC LIMIT 1`
  );
  const notAhead = (date: string): void => {
    if (date > world.today())
      throw serviceError("INVALID", world.texts.chargeAhead, {
        fields: [{ field: "date", message: world.texts.chargeAhead }],
        details: { reason: "chargeAhead" },
      });
  };
  return {
    goods: ({ id, account, date, number, amount, paper }) => {
      if (amount > 0)
        owe(
          GOODS_SOURCE,
          id,
          account,
          { amount, date, description: paper },
          number
        );
    },
    bought: (account, bought) => {
      notAhead(bought.date);
      const id = newId();
      owe(BOUGHT_SOURCE, id, account, bought);
      return id;
    },
    takeBack: (id) => {
      const movement = ledger.findBySource(BOUGHT_SOURCE, id);
      if (movement === null)
        throw serviceError("NOT_FOUND", world.texts.notFound, {
          details: { reason: "chargeNotFound" },
        });
      ledger.reverse(movement.id, { date: world.today() });
      ledger.settle(movement.accountId);
      const { accountId, amount, date, description } = movement;
      return { account: accountId, amount, date, description };
    },
    returned: (movement, serial, account) => {
      const row = boughtFor.get(serial, account) as
        { amount: number } | undefined;
      if (row !== undefined && row.amount > 0)
        owe(
          RETURN_SOURCE,
          movement,
          account,
          { amount: row.amount, date: world.today(), description: "" },
          "",
          "debit"
        );
    },
    owed: (account) =>
      Math.max(
        0,
        (balanceOf.get(account) as { owed: number } | undefined)?.owed ?? 0
      ),
  };
};

/** The words of a supplier's statement rows, for `registry.statementSources`. */
const nameSupplierRows = (world: ServiceWorld): void => {
  const { db } = world.engine.context;
  const { texts } = world;
  const { statementSources } = world.registry;
  const row = (
    document: StatementSource["document"],
    documentId: string,
    type: string,
    no: string,
    description: string
  ): StatementSource => {
    const label = [type, no].filter(Boolean).join(" ");
    return {
      document,
      documentId,
      number: label,
      label,
      type,
      no,
      description,
    };
  };
  const receipt = db.prepare(
    `SELECT d.number AS number, COALESCE(d.external_ref, '') AS paper,
       (SELECT o.document_id FROM commercialdocument_line l
          JOIN commercialdocument_line o ON o.id = l.source_line_id
         WHERE l.document_id = d.id AND l.deleted_at IS NULL LIMIT 1) AS purchase,
       (SELECT json_group_array(name) FROM (SELECT l.description AS name
          FROM commercialdocument_line l WHERE l.document_id = d.id AND l.deleted_at IS NULL
         ORDER BY l.position)) AS parts
     FROM commercialdocument_document d WHERE d.id = ?`
  );
  statementSources.set(GOODS_SOURCE, (id) => {
    const read = receipt.get(id) as {
      number: string;
      paper: string;
      purchase: string;
      parts: string;
    };
    return row(
      "goods",
      read.purchase,
      texts.statementGoods,
      read.number,
      // The first of them and how many more: a delivery of sixty parts is one line too.
      [workText(read.parts), read.paper].filter(Boolean).join(" · ")
    );
  });
  const written = db.prepare(
    `SELECT COALESCE(description, '') AS description FROM party_movement
      WHERE source_type = '${BOUGHT_SOURCE}' AND source_id = ? AND reversal_of IS NULL
      ORDER BY created_at DESC LIMIT 1`
  );
  statementSources.set(BOUGHT_SOURCE, (id) =>
    row(
      "bought",
      id,
      texts.statementCharge,
      "",
      (written.get(id) as { description: string }).description
    )
  );
  const returnedPart = db.prepare(
    `SELECT p.id AS id, p.name AS name FROM stock_movement s
       JOIN product_variant v ON v.id = s.variant_id
       JOIN product_product p ON p.id = v.product_id WHERE s.id = ?`
  );
  statementSources.set(RETURN_SOURCE, (id) => {
    const part = returnedPart.get(id) as { id: string; name: string };
    return row("part", part.id, texts.statementReturn, "", part.name);
  });
};

export type { SupplierDebts };
export { createSupplierDebts, nameSupplierRows };
