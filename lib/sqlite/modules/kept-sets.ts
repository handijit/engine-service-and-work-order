import type { Item, TireInput } from "@handijitcom/domain-safekeeping";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { createCharges } from "../charges";
import { lira } from "../debt";
import { shownCode } from "../object-card";
import { operation } from "../operation";
import type { ModuleOps, OperationSpec } from "../operation";
import { callOf } from "../typed-customer";
import { registerObject, takeObject, TYPED_OBJECT } from "../typed-object";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);
const kurus = z.number().int().min(0);
/** What was asked and answered (`details.accept`, `details.refuse`). */
const accept = z.array(z.string()).default([]);
/** What was paid at once and how; the rest stays the customer's debt. */
const payment = z
  .object({ amount: z.number().int().positive(), method: z.string().min(1) })
  .optional();

/** Said yes to: the goods go although their owner owes. */
const IN_DEBT = "in_debt";

/** A label typed without its letter and its zeros ("1", "e1") is `E000001`. */
const SHORT_LABEL = /^e?(\d{1,6})$/i;

/** What `kept-sets` needs of the safekeeping module it is a part of. */
type KeptParts = {
  readonly warehouse: () => string;
  readonly required: (itemId: string) => Item;
  /** Tells the engine that goods were handed back. */
  readonly released: (itemId: string) => string;
};

type KeptSets = {
  /** The set's storage fee (kuruş); 0 without one. */
  readonly feeOf: (itemId: string) => number;
  readonly debtOf: (accountId: string) => number;
  /** Writes, changes or takes back (0) a set's fee. */
  readonly setFee: (
    item: Item,
    amount: number,
    date: string,
    accepted: readonly string[]
  ) => void;
  readonly labelOf: (scan: string) => string;
  readonly operations: (
    tire: z.ZodType<TireInput>
  ) => Record<string, OperationSpec>;
};

/**
 * What a tyre hotel does with a kept set beside keeping it: its storage fee, its hand-back with the
 * owner's debt before the eyes, the hand-back taken back, the intake of another car's put right or
 * deleted, two sets' bins changed, and the season change in one write.
 *
 * The fee is a debt written by hand (`createCharges`) under the set's own id: one of a set, on its
 * owner's statement, invoiced and collected as every other debt.
 */
const keptSets = (
  world: ServiceWorld,
  ops: ModuleOps,
  parts: KeptParts
): KeptSets => {
  const { safekeeping } = world.services;
  const { db } = world.engine.context;
  const charges = createCharges(world);
  const call = callOf(ops);

  /** "Saklama ücreti · 34 ABC 123 · 205/55 R16". */
  const feeWords = (item: Item): string => {
    const object =
      item.asset === null
        ? null
        : world.services.asset.objects.get(item.asset.id as never);
    return [
      world.texts.storageFee,
      object === null ? "" : shownCode(world, object.id, object.code),
      item.tire?.size ?? item.description,
    ]
      .filter((text) => text !== "")
      .join(" · ");
  };
  const feeOf = (itemId: string): number => charges.of(itemId)?.amount ?? 0;
  /** Writes, changes or takes back (0) the set's fee; what was collected of it is asked about. */
  const setFee = (
    item: Item,
    amount: number,
    date: string,
    accepted: readonly string[]
  ): void => {
    const was = charges.of(item.id);
    if (was === null) {
      if (amount > 0)
        charges.put(item.id, item.accountId, {
          amount,
          date,
          description: feeWords(item),
        });
      return;
    }
    if (amount === 0) charges.reverse(item.id, accepted);
    else if (amount !== was.amount)
      charges.change(
        item.id,
        { amount, date: was.date, description: feeWords(item) },
        accepted
      );
  };
  const balance = db.prepare(
    "SELECT debit - credit AS balance FROM party_balance WHERE account_id = ?"
  );
  /** What a customer owes in all today; 0 for one who is owed. */
  const debtOf = (accountId: string): number =>
    Math.max(
      0,
      (balance.get(accountId) as { balance: number } | undefined)?.balance ?? 0
    );
  /** The label as the program writes it, however short it was typed. */
  const labelOf = (scan: string): string => {
    const digits = SHORT_LABEL.exec(scan.trim())?.[1];
    return digits === undefined || safekeeping.byLabel(scan) !== null
      ? scan
      : `E${digits.padStart(6, "0")}`;
  };
  /** The work type a season change is opened with: the intake's, else the first there is. */
  const seasonType = (): string => {
    const row = db
      .prepare(
        `SELECT id FROM workorder_type WHERE deleted_at IS NULL AND active = 1
          ORDER BY code = ? DESC, code LIMIT 1`
      )
      .get(String(world.setting("intake.workType"))) as
      { id: string } | undefined;
    if (row === undefined)
      throw serviceError("INVALID", world.texts.seasonNoType, {
        details: { reason: "seasonNoType" },
      });
    return row.id;
  };

  const operations = (
    tire: z.ZodType<TireInput>
  ): Record<string, OperationSpec> => ({
    // Teslim et: the fee not written yet, what is paid now, then the set goes. Somebody who still
    // owes is asked about: the set is the one thing they come back for.
    "safekeeping.handOver": operation({
      input: z.object({
        item: id,
        labelScan: z.string().optional(),
        handedTo: z.string().optional(),
        fee: kurus.optional(),
        payment,
        accept,
      }),
      write: true,
      run: ({
        item: itemId,
        labelScan,
        handedTo,
        fee,
        payment: paid,
        accept: yes,
      }) => {
        const item = parts.required(itemId);
        if (fee !== undefined) setFee(item, fee, world.today(), yes);
        if (paid !== undefined)
          call("billing.payment.collect", {
            account: item.accountId,
            ...paid,
            accept: yes,
          });
        const debt = debtOf(item.accountId);
        if (debt > 0 && !yes.includes(IN_DEBT))
          throw serviceError(
            "INVALID",
            world.texts.keptInDebt
              .replace("{name}", item.accountName)
              .replace("{amount}", lira(debt)),
            { details: { reason: "keptInDebt", accept: IN_DEBT } }
          );
        const done = safekeeping.release({
          itemId: item.id,
          // Chosen on screen: the label is scanned only by who wants to.
          ...(labelScan === undefined || labelScan.trim() === ""
            ? { override: { reason: world.texts.keptChosen } }
            : { labelScan: labelOf(labelScan) }),
          ...(handedTo === undefined ? {} : { handedTo }),
        });
        return { id: parts.released(done.id) };
      },
    }),
    "safekeeping.handOver.undo": operation({
      input: z.object({ item: id }),
      write: true,
      run: ({ item }) => {
        const back = safekeeping.undoRelease({ itemId: item as never });
        world.emit({ type: "safekeeping.item.returned", id: back.id });
        return { id: back.id, bin: back.bin?.code ?? null };
      },
    }),
    // The set of another car or of another customer: both are put right, and the fee goes with it.
    "safekeeping.item.assign": operation({
      input: z.object({
        item: id,
        version: z.number().int().min(1),
        object: id.optional(),
        card: TYPED_OBJECT,
        accept,
      }),
      write: true,
      run: ({ item: itemId, version, object, card, accept: yes }) => {
        const item = parts.required(itemId);
        const typed =
          object === undefined
            ? registerObject(world, call, card, yes)
            : takeObject(world, call, object, card, yes);
        const account = typed.account ?? item.accountId;
        const fee = charges.of(item.id);
        if (fee !== null) charges.reverse(item.id, yes);
        const moved = safekeeping.update({
          id: item.id,
          version,
          accountId: account as never,
          asset: { type: OBJECT_ENTITY, id: typed.object },
        });
        if (fee !== null) setFee(moved, fee.amount, fee.date, yes);
        world.emit({ type: "safekeeping.item.assigned", id: item.id });
        return { id: item.id };
      },
    }),
    "safekeeping.fee.set": operation({
      input: z.object({ item: id, amount: kurus, accept }),
      write: true,
      run: ({ item, amount, accept: yes }) => {
        setFee(parts.required(item), amount, world.today(), yes);
        return { fee: feeOf(item) };
      },
    }),
    // Yanlış kabulü sil: the set, its fee and its reminders are gone, its bin and label are free.
    "safekeeping.item.discard": operation({
      input: z.object({
        item: id,
        version: z.number().int().min(1),
        accept,
      }),
      write: true,
      run: ({ item: itemId, version, accept: yes }) => {
        const item = parts.required(itemId);
        setFee(item, 0, world.today(), yes);
        safekeeping.remove({ itemId: item.id, version });
        world.emit({ type: "safekeeping.item.discarded", id: item.id });
        return {};
      },
    }),
    "safekeeping.swap": operation({
      input: z.object({ item: id, other: id }),
      undo: "Gözler değiştirildi",
      run: ({ item, other }) => {
        const [moved] = safekeeping.swapBins(item as never, other as never);
        return { id: moved.id, bin: (moved.bin as { code: string }).code };
      },
    }),
    // Sezon değişimi: the kept set goes on the car, the one taken off takes its bin, and the work is
    // a job of its own, delivered with what was paid. Without a fee there is no job; without a set
    // taken off (the customer takes it along) the bin is free.
    "safekeeping.season.change": operation({
      input: z.object({
        item: id,
        incoming: z
          .object({ tire, pieces: z.number().int().min(1).max(99) })
          .nullable(),
        fee: kurus,
        payment,
        handedTo: z.string().optional(),
        accept,
      }),
      write: true,
      run: ({
        item: itemId,
        incoming,
        fee,
        payment: paid,
        handedTo,
        accept: yes,
      }) => {
        const item = parts.required(itemId);
        const to = handedTo === undefined ? {} : { handedTo };
        // The job is opened first: the season's reminder of this set is answered by it.
        const order =
          fee === 0
            ? null
            : call<{ id: string; code: string }>("workorder.work-order:save", {
                type: seasonType(),
                account: item.accountId,
                ...(item.asset === null ? {} : { object: item.asset.id }),
              });
        const received =
          incoming === null
            ? (safekeeping.release({
                itemId: item.id,
                override: { reason: world.texts.keptChosen },
                ...to,
              }),
              null)
            : safekeeping.exchange({
                itemId: item.id,
                ...to,
                incoming: {
                  warehouseId: parts.warehouse() as never,
                  accountId: item.accountId,
                  type: item.type,
                  asset: item.asset,
                  tire: incoming.tire,
                  pieceCount: incoming.pieces,
                  description: [incoming.tire.size, incoming.tire.brand]
                    .filter(Boolean)
                    .join(" "),
                  // The set on the car and one more of the same car may both be kept.
                  accept: ["same_asset"],
                },
              }).received;
        parts.released(item.id);
        const prints: object[] = [];
        if (order !== null) {
          call("workorder.labour.save", {
            workOrder: order.id,
            unitPrice: fee * 100,
            name: world.texts.seasonChange,
          });
          const { version } = call<{ version: number }>(
            "workorder.work-order:get",
            order.id
          );
          const own = Math.min(paid?.amount ?? 0, fee);
          const done = call<{ prints: readonly object[] }>(
            "workorder.deliver",
            {
              workOrder: order.id,
              version,
              ...(paid === undefined
                ? {}
                : { payment: { ...paid, amount: own } }),
              ...to,
              accept: yes,
            }
          );
          prints.push(...done.prints);
        }
        // What is paid over the fee closes what was owed before.
        const over = (paid?.amount ?? 0) - fee;
        if (paid !== undefined && over > 0)
          call("billing.payment.collect", {
            account: item.accountId,
            ...paid,
            amount: over,
            accept: yes,
          });
        if (received !== null)
          prints.push({
            output: "label",
            record: received.id,
            params: { kind: "item" },
          });
        return {
          workOrder: order === null ? null : { id: order.id, code: order.code },
          received:
            received === null
              ? null
              : {
                  id: received.id,
                  label: received.labelCode,
                  bin: received.bin?.code ?? null,
                },
          prints,
        };
      },
    }),
  });
  return { feeOf, debtOf, setFee, labelOf, operations };
};

export type { KeptSets };
export { keptSets };
