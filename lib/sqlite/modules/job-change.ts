import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import type { WorkOrder } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { jobMeter } from "../job-meter";
import { jobMoney } from "../job-money";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { orderAmounts } from "../order-amount";
import { ownerSetter } from "../ownership";
import { pastJobs } from "../past-jobs";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);

/** The states a job's prices are not touched in: it is handed over, or given up. */
const LOCKED = ["completed", "delivered", "closed", "cancelled"];

/**
 * What a job's screen changes of the job itself, a field at a time as it is typed
 * (ux/oto-servis.md 1.2): whose it is, which vehicle, its kilometres, its type, whether its prices
 * have their VAT in them, what the customer is let off, what was said and found. One step back
 * undoes each.
 */
const jobChangeOperations = (world: ServiceWorld): ModuleOps => {
  const { workOrders, asset, party } = world.services;
  const past = pastJobs(world);
  const amounts = orderAmounts(world);
  const money = jobMoney(world);
  const meter = jobMeter(world);
  const setOwner = ownerSetter(world);
  const requiredOrder = (orderId: string): WorkOrder =>
    workOrders.getWorkOrder({ id: orderId }) ??
    notFound(world, "workOrder", "workOrderNotFound");

  const placeOwner = world.engine.context.db.prepare(
    `SELECT 1 FROM party_contact_address d JOIN party_account a ON a.contact_id = d.contact_id
      WHERE d.id = ? AND a.id = ?`
  );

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
        /** Off the job's prices, as they are typed; 0 takes the discount off. */
        discount: z.number().int().min(0).optional(),
        complaint: z.string().optional(),
        finding: z.string().optional(),
        note: z.string().optional(),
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
        ...words
      }) => {
        // The kilometres are corrected on a job of any state: they are the vehicle's.
        const isMeterOnly =
          account === undefined &&
          object === undefined &&
          type === undefined &&
          vatIncluded === undefined &&
          discount === undefined &&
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
          if (
            (vatIncluded !== undefined || discount !== undefined) &&
            LOCKED.includes(before.status)
          )
            throw serviceError("WRONG_STATUS", world.texts.jobLocked, {
              details: { reason: "jobLocked" },
            });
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
          if (discount !== undefined)
            amounts.setDiscount(before.id, { amount: discount, settled: null });
          if (vatIncluded !== undefined || discount !== undefined)
            world.registry.settle.order?.(before.id);
          move?.(requiredOrder(before.id));
          const owned = requiredOrder(before.id).objectId;
          if (isOwner && account !== undefined && owned !== null)
            setOwner(owned, account);
        };
        if (isMeterOnly) work();
        else past.change(workOrder, work);
        return { version: requiredOrder(workOrder).version };
      },
    }),
  });
};

export { jobChangeOperations };
