import { readPage, searchClause } from "@handijitcom/engine-kit/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { lira } from "../debt";
import { PURCHASE_DISPATCH_TYPE, PURCHASE_ORDER_TYPE } from "../documents";
import { ACCEPT, operation } from "../operation";
import type { OperationSpec } from "../operation";
import type { SupplierDebts } from "../supplier-debt";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";
import { moneyAccount } from "./billing";
import { MAIN_ACCOUNT_SQL } from "./party";

const id = z.string().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const kurus = z.number().int().positive().max(100_000_000_000);

/**
 * Who the shop buys from: a card opened as a supplier, or one goods were ordered from or a part
 * names (a file of an earlier version has its customers there).
 */
const IS_SUPPLIER = `(c.kind IN ('supplier', 'both') OR EXISTS (SELECT 1
  FROM commercialdocument_document o WHERE o.account_id = a.id AND o.deleted_at IS NULL
   AND o.type = '${PURCHASE_ORDER_TYPE}') OR EXISTS (SELECT 1
  FROM stock_item_policy p WHERE p.supplier_id = a.id AND p.deleted_at IS NULL))`;

type SupplierRow = {
  readonly id: string;
  readonly contact: string;
  readonly name: string;
  readonly phone: string;
  /** What we owe them today; below zero when it is they who owe. */
  readonly owed: number;
  readonly paid: number;
  readonly lastGoods: string | null;
  /** Nothing was ever bought from it here: its card can go. */
  readonly isUnused: number;
};

/** Every supplier's page and list, "Ödedim" and what was bought without a receipt here. */
const supplierOperations = (
  world: ServiceWorld,
  debts: SupplierDebts
): Readonly<Record<string, OperationSpec>> => {
  const { party, treasury } = world.services;
  const { db } = world.engine.context;
  const SELECT = `a.id AS id, c.id AS contact, c.name AS name, COALESCE(c.phone, '') AS phone,
    COALESCE((SELECT b.credit - b.debit FROM party_balance b WHERE b.account_id = a.id), 0) AS owed,
    COALESCE((SELECT -SUM(m.amount) FROM treasury_movement m WHERE m.party_account_id = a.id
      AND m.kind = 'payment' AND m.deleted_at IS NULL), 0) AS paid,
    (SELECT MAX(d.date) FROM commercialdocument_document d WHERE d.account_id = a.id
      AND d.type = '${PURCHASE_DISPATCH_TYPE}' AND d.status = 'final' AND d.deleted_at IS NULL) AS lastGoods,
    NOT EXISTS (SELECT 1 FROM party_movement m WHERE m.account_id = a.id)
      AND NOT EXISTS (SELECT 1 FROM commercialdocument_document d WHERE d.account_id = a.id
        AND d.deleted_at IS NULL)
      AS isUnused`;
  const FROM = `party_account a JOIN party_contact c ON c.id = a.contact_id`;
  const LIVE = `a.deleted_at IS NULL AND c.deleted_at IS NULL AND a.id = ${MAIN_ACCOUNT_SQL}`;
  const one = db.prepare(
    `SELECT ${SELECT} FROM ${FROM} WHERE ${LIVE} AND a.id = ?`
  );
  const supplierOf = (account: string): SupplierRow =>
    (one.get(account) as SupplierRow | undefined) ??
    notFound(world, "account", "accountNotFound");

  return {
    "parts.supplier.list": operation({
      input: z
        .object({
          search: z.string().optional(),
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(1000).default(300),
        })
        .prefault({}),
      run: ({ search, offset, limit }) => {
        const words = searchClause("c.search", search ?? "");
        const where = {
          sql: [LIVE, IS_SUPPLIER, words.sql].filter(Boolean).join(" AND "),
          params: words.params,
        };
        const { owed } = db
          .prepare(
            `SELECT COALESCE(SUM(MAX(0, COALESCE(b.credit - b.debit, 0))), 0) AS owed
               FROM ${FROM} LEFT JOIN party_balance b ON b.account_id = a.id WHERE ${where.sql}`
          )
          .get(...where.params) as { owed: number };
        const page = readPage<SupplierRow>(db, {
          select: SELECT,
          from: FROM,
          where,
          // Those owed the most first.
          orderBy: "owed DESC, c.name_sort, a.id",
          offset,
          limit,
        });
        return { ...page, owed };
      },
    }),
    "parts.supplier.view": operation({
      input: z.object({ account: id }),
      run: ({ account }) => supplierOf(account),
    }),
    // The name typed in a "Tedarikçi" field: its card, opened when there is none.
    "parts.supplier.open": operation({
      input: z.object({
        name: z.string().trim().min(1, "Tedarikçinin adını yazın.").max(200),
        phone: z.string().trim().optional(),
      }),
      undo: "Tedarikçi eklendi",
      run: ({ name, phone }) => {
        const same = name.toLocaleUpperCase("tr-TR");
        const known = (
          db
            .prepare(
              `SELECT a.id AS id, c.name AS name FROM ${FROM} WHERE ${LIVE} AND ${IS_SUPPLIER}`
            )
            .all() as { id: string; name: string }[]
        ).find((each) => each.name.toLocaleUpperCase("tr-TR") === same);
        if (known !== undefined) return { id: known.id, name: known.name };
        const contact = party.contacts.save({
          kind: "supplier",
          entity: "company",
          name,
          roles: ["supplier"],
          ...(phone === undefined || phone === "" ? {} : { phone }),
        });
        const { id: account } = db
          .prepare(`SELECT a.id AS id FROM ${FROM} WHERE ${LIVE} AND c.id = ?`)
          .get(contact.id) as { id: string };
        return { id: account, name: contact.name };
      },
    }),
    // "Ödedim": out of the till or the bank, off what is owed.
    "parts.supplier.pay": operation({
      input: z.object({
        account: id,
        amount: kurus,
        method: z.enum(["cash", "wire_transfer"]),
        accept: ACCEPT,
      }),
      write: true,
      run: ({ account, amount, method, accept }) => {
        const { name } = supplierOf(account);
        const owed = debts.owed(account);
        // A zero too many is typed at once; nothing owed here is goods this program did not see.
        if (owed > 0 && amount > owed && !accept.includes("over_owed"))
          throw serviceError(
            "INVALID",
            world.texts.overOwed
              .replace("{left}", lira(owed))
              .replace("{amount}", lira(amount)),
            { details: { reason: "overOwed", accept: "over_owed" } }
          );
        const { cash } = party.ledger.pay({
          accountId: account as never,
          date: world.today(),
          amount: amount as never,
          cashAccountId: moneyAccount(world, method),
          method,
          description: world.texts.supplierPaidNote.replace("{name}", name),
          allocate: "oldest",
          accept,
        });
        return { id: cash.sourceId };
      },
    }),
    "parts.supplier.payment.takeBack": operation({
      input: z.object({ payment: id }),
      write: true,
      run: ({ payment }) => {
        const movement = treasury.getMovement(payment as never);
        if (movement.kind !== "payment" || movement.reversalOf !== null)
          throw serviceError("INVALID", world.texts.notPayment, {
            details: { reason: "notPayment" },
          });
        treasury.takeBack(movement.id);
        party.ledger.settle(movement.partyAccountId as never);
        return {};
      },
    }),
    // Goods bought without a receipt here, or what was owed before the program.
    "parts.supplier.bought": operation({
      input: z.object({
        account: id,
        amount: kurus,
        date: day,
        description: z.string().trim().max(500).default(""),
      }),
      write: true,
      run: ({ account, ...bought }) => {
        supplierOf(account);
        return debts.bought(account, bought);
      },
    }),
    "parts.supplier.bought.takeBack": operation({
      input: z.object({ bought: id }),
      write: true,
      run: ({ bought }) => debts.takeBack(bought),
    }),
  };
};

export { supplierOperations };
