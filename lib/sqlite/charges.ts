import { newId } from "@handijitcom/data";
import { serviceError } from "@handijitcom/engine-service-and-work-order";

import { changeDay, CHARGE_SOURCE, lira } from "./debt";
import type { ServiceWorld } from "./world";

/** A debt written by hand, as its window asks it (kuruş, ISO day). */
type Charge = {
  readonly amount: number;
  readonly date: string;
  readonly description: string;
};
/** What a change or a removal answers: whose it is and what it was, so it can be put back. */
type ChargeBefore = Charge & { readonly account: string };

type Charges = {
  /** Writes a new one and answers its id. */
  readonly write: (account: string, charge: Charge) => string;
  /** Writes one under an id of its own (a kept set's fee): one of a record. */
  readonly put: (id: string, account: string, charge: Charge) => void;
  /** What stands under an id, or null. */
  readonly of: (id: string) => ChargeBefore | null;
  readonly change: (
    id: string,
    charge: Charge,
    accept: readonly string[]
  ) => ChargeBefore;
  /** Takes it off the account; `change` writes it again. */
  readonly reverse: (id: string, accept: readonly string[]) => ChargeBefore;
};

/** Said yes to: what was collected of it stays the customer's money. */
const COLLECTED = "collected";

/**
 * The debts written by hand (KABUK-VE-CIKTI R): the customer's alone, of no job and no invoice, so
 * neither the till, the stock, the turnover nor the VAT knows of them. Each is one debt of
 * domain-party's ledger under its own id; one changed later is taken back on the day it is changed.
 */
const createCharges = (world: ServiceWorld): Charges => {
  const { ledger } = world.services.party;
  const { db } = world.engine.context;
  const changedOn = changeDay(world, CHARGE_SOURCE);
  const rowOf = db.prepare(
    `SELECT m.id AS id, m.account_id AS account, m.amount AS amount, m.date AS date,
       COALESCE(m.description, '') AS description, m.reversed_by IS NULL AS isLive,
       COALESCE(o.open_amount, 0) AS open
     FROM party_movement m LEFT JOIN party_open_item o ON o.movement_id = m.id
    WHERE m.source_type = '${CHARGE_SOURCE}' AND m.source_id = ?
      AND m.side = 'debit' AND m.reversal_of IS NULL
    ORDER BY m.reversed_by IS NULL DESC, m.created_at DESC, m.id DESC LIMIT 1`
  );
  const set = (
    account: string,
    id: string,
    { amount, date, description }: Charge
  ): void => {
    if (date > world.today())
      throw serviceError("INVALID", world.texts.chargeAhead, {
        fields: [{ field: "date", message: world.texts.chargeAhead }],
        details: { reason: "chargeAhead" },
      });
    ledger.setSourceDebt({
      accountId: account as never,
      sourceType: CHARGE_SOURCE,
      sourceId: id,
      amount: amount as never,
      date,
      description,
      ...changedOn(id, account),
    });
  };
  /** Writes `next` in the place of what stands; asked first when more was collected of it. */
  const replace = (
    id: string,
    next: Charge | null,
    accept: readonly string[]
  ): ChargeBefore => {
    const row = rowOf.get(id) as
      (ChargeBefore & { isLive: number; open: number }) | undefined;
    if (row === undefined)
      throw serviceError("NOT_FOUND", world.texts.notFound, {
        details: { reason: "chargeNotFound" },
      });
    const { account, amount, date, description, isLive, open } = row;
    const collected = isLive === 1 ? amount - open : 0;
    if ((next?.amount ?? 0) < collected && !accept.includes(COLLECTED))
      throw serviceError(
        "INVALID",
        world.texts.chargeCollected.replace("{amount}", lira(collected)),
        { details: { reason: "chargeCollected", accept: COLLECTED } }
      );
    set(account, id, next ?? { amount: 0, date, description });
    return { account, amount, date, description };
  };
  return {
    write: (account, charge) => {
      const id = newId();
      set(account, id, charge);
      return id;
    },
    put: (id, account, charge) => set(account, id, charge),
    of: (id) => {
      const row = rowOf.get(id) as
        (ChargeBefore & { isLive: number }) | undefined;
      if (row === undefined || row.isLive === 0) return null;
      const { account, amount, date, description } = row;
      return { account, amount, date, description };
    },
    change: replace,
    reverse: (id, accept) => replace(id, null, accept),
  };
};

export type { Charge, Charges };
export { createCharges };
