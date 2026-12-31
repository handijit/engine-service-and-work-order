import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { restReturner } from "../cancel-job";
import { lira } from "../debt";
import { jobLock } from "../job-lock";
import { jobMeter } from "../job-meter";
import { jobMoney } from "../job-money";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { orderAmounts } from "../order-amount";
import { ownerSetter } from "../ownership";
import { callOf } from "../typed-customer";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);

/** What was said of the money taken over what a job comes to with its discount. */
const REFUNDED = "money_refunded";
const KEPT = "money_kept";

/**
 * What a job's screen changes of the job itself, "Düzenle"'s fields at once and the money's own as
 * they are typed (ux/oto-servis.md 1.2): whose it is, which vehicle, its kilometres, its type, whether its prices
 * have their VAT in them, what the customer is let off, what was said and found. One step back
 * undoes each.
 */
const jobChangeOperations = (
  world: ServiceWorld,
  ops: ModuleOps
): ModuleOps => {
  const call = callOf(ops);
  const { workOrders, asset, party } = world.services;
  const refuseLocked = jobLock(world);
  const amounts = orderAmounts(world);
  const money = jobMoney(world);
  const returnRest = restReturner(world);
  const meter = jobMeter(world);
  const setOwner = ownerSetter(world);
  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");

  const placeOwner = world.engine.context.db.prepare(
    `SELECT 1 FROM party_contact_address d JOIN party_account a ON a.contact_id = d.contact_id
      WHERE d.id = ? AND a.id = ?`
  );

  const setDiscount = (
    order: WorkOrder,
    discount: { amount: number } | { rate: number } | null
  ): void => {
    if (discount === null) {
      amounts.setDiscount(order.id, null);
      return;
    }
    if ("rate" in discount) {
      amounts.setDiscount(order.id, { ...discount, amount: 0, settled: null });
      return;
    }
    const most = amounts.customerPart(order.id);
    if (discount.amount > most) {
      const said = world.texts.discountTooMuch.replace("{amount}", lira(most));
      throw serviceError("INVALID", said, {
        fields: [{ field: "discount", message: said }],
        details: { reason: "discountTooMuch", most },
      });
    }
    amounts.setDiscount(order.id, { rate: null, ...discount, settled: null });
  };

  return operationTable(world, "workorder", {
    "workorder.change": operation({
      input: z.object({
        workOrder: id,
        account: id.optional(),
        /** The new customer owns the vehicle too. */
        isOwner: z.boolean().optional(),
        object: id.nullable().optional(),
        meter: z.number().int().min(0).nullable().optional(),
        /** What was asked and answered yes (`details.accept`). */
        accept: z.array(z.string()).default([]),
        type: id.optional(),
        vatIncluded: z.boolean().optional(),
        /** "İskonto": an amount off the job's prices as they are typed, or a percent; null takes it off. */
        discount: z
          .union([
            z.strictObject({ amount: z.number().int().positive() }),
            z.strictObject({ rate: z.number().int().min(1).max(10_000) }),
          ])
          .nullable()
          .optional(),
        complaint: z.string().optional(),
        finding: z.string().optional(),
        note: z.string().optional(),
        /** The program's own fields that changed ("Ekran kilidi"), by their keys. */
        fields: z.record(z.string(), z.string()).optional(),
        /** The code of the library; null takes it off. */
        faultCode: id.nullable().optional(),
      }),
      undo: "Değişiklik kaydedildi",
      run: ({
        workOrder,
        account,
        isOwner = false,
        object,
        meter: reading,
        accept,
        type,
        vatIncluded,
        discount,
        fields,
        faultCode,
        ...words
      }) => {
        // The kilometres are the vehicle's: written alone, the job itself is not touched.
        const isMeterOnly =
          account === undefined &&
          object === undefined &&
          type === undefined &&
          vatIncluded === undefined &&
          discount === undefined &&
          fields === undefined &&
          faultCode === undefined &&
          Object.values(words).every((value) => value === undefined);
        const work = (): void => {
          const before = requiredOrder(workOrder);
          if (
            account !== undefined &&
            party.accounts.get(account as never) === null
          )
            notFound(world, "account", "accountNotFound");
          if (
            object !== undefined &&
            object !== null &&
            asset.objects.get(object as never) === null
          )
            notFound(world, "object", "objectNotFound");
          const isMoved =
            account !== undefined && account !== before.customerAccountId;
          const isOther = object !== undefined && object !== before.objectId;
          const own = meter.of(before);
          // Its kilometres are the vehicle's they were read on: they go to the right one.
          if (
            isOther &&
            own !== null &&
            reading === undefined &&
            object === null
          )
            meter.set(before, own.objectId, null, true);
          if (
            object !== null &&
            (reading !== undefined || (isOther && own !== null))
          ) {
            const target = object ?? before.objectId;
            if (target !== null)
              meter.set(
                before,
                target,
                reading === undefined
                  ? (own as { value: number }).value
                  : reading,
                accept.includes("meter")
              );
          }
          const wasOver = money.of(before).toReturn;
          const move = isMoved ? money.moving(before) : null;
          if (!isMeterOnly)
            workOrders.updateWorkOrder({
              id: before.id,
              version: before.version,
              ...words,
              ...(type === undefined ? {} : { typeId: type }),
              ...(account === undefined
                ? {}
                : {
                    customerAccountId: account,
                    // An address of the other customer's is not this one's.
                    ...(before.locationId !== null &&
                    placeOwner.get(before.locationId, account) === undefined
                      ? { locationId: null }
                      : {}),
                  }),
              ...(object === undefined
                ? {}
                : {
                    objectType: object === null ? null : OBJECT_ENTITY,
                    objectId: object,
                  }),
            });
          if (vatIncluded !== undefined)
            amounts.setVatIncluded(before.id, vatIncluded);
          if (discount !== undefined) setDiscount(before, discount);
          if (vatIncluded !== undefined || discount !== undefined)
            world.registry.settle.order?.(before.id);
          const changed = requiredOrder(before.id);
          // Only what this discount leaves over is asked of, not what was over before it.
          if (discount !== undefined && money.of(changed).toReturn > wasOver)
            returnRest(
              changed,
              accept.includes(REFUNDED)
                ? "refunded"
                : accept.includes(KEPT)
                  ? "kept"
                  : undefined,
              accept,
              { accept: REFUNDED, refuse: KEPT }
            );
          move?.(requiredOrder(before.id));
          const owned = requiredOrder(before.id).objectId;
          if (isOwner && account !== undefined && owned !== null)
            setOwner(owned, account);
        };
        refuseLocked(workOrder);
        work();
        if (fields !== undefined)
          call("workorder.fields.save", { workOrder, fields });
        if (faultCode !== undefined)
          call("workorder.fault.set", { workOrder, faultCode });
        return { version: requiredOrder(workOrder).version };
      },
    }),
  });
};

export { jobChangeOperations };
