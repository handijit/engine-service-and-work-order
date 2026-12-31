import { createStore } from "@handijitcom/data/sqlite";
import { z } from "zod";

import { jobLock } from "../job-lock";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { SERVICE_TABLE } from "../schema";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** A work order's own intake field (`service_work_order_field`). */
type FieldRow = {
  readonly id: string;
  readonly version: number;
  readonly work_order_id: string;
  readonly key: string;
  readonly value: string;
};

/** A field's key as a program names it (`IntakeField.key`): lower-case ASCII. */
const key = z.string().regex(/^[a-z][a-z0-9_]*$/);

/**
 * A work order's own intake fields (`ux/service-and-work-order.md` section 1.3: a phone's screen
 * lock is a plain intake field, ORTAK section 9): `workorder.fields.get` reads them as a map,
 * `workorder.fields.save` sets them (an empty value removes the field). The intake writes through
 * `.save`; the work order's Özet reads and edits them.
 */
const workOrderFieldOperations = (world: ServiceWorld): ModuleOps => {
  const { workOrders } = world.services;
  const store = createStore<FieldRow>(
    world.engine.context.data,
    SERVICE_TABLE.service_work_order_field
  );
  const refuseLocked = jobLock(world);
  const requiredOrder = (orderId: string): string =>
    workOrders.getWorkOrder({ id: orderId })?.id ??
    notFound(world, "workOrder", "workOrderNotFound");
  const rowsOf = (orderId: string): readonly FieldRow[] =>
    store.list({
      where: "work_order_id = ?",
      params: [orderId],
      orderBy: "key",
    });
  const mapOf = (orderId: string): Record<string, string> =>
    Object.fromEntries(rowsOf(orderId).map((row) => [row.key, row.value]));

  return operationTable(world, "workorder", {
    "workorder.fields.get": operation({
      input: z.object({ workOrder: z.string().min(1) }),
      run: ({ workOrder }) => mapOf(requiredOrder(workOrder)),
    }),
    "workorder.fields.save": operation({
      input: z.object({
        workOrder: z.string().min(1),
        fields: z.record(key, z.string().max(500)),
      }),
      undo: "Kabul bilgileri kaydedildi",
      run: ({ workOrder, fields }) => {
        const orderId = requiredOrder(workOrder);
        refuseLocked(orderId);
        const rows = new Map(rowsOf(orderId).map((row) => [row.key, row]));
        for (const [field, given] of Object.entries(fields)) {
          const value = given.trim();
          const row = rows.get(field);
          if (row === undefined) {
            if (value !== "")
              store.insert({ work_order_id: orderId, key: field, value });
          } else if (value === "") store.remove(row.id, row.version);
          else if (value !== row.value)
            store.update(row.id, row.version, { value });
        }
        return mapOf(orderId);
      },
    }),
  });
};

export { workOrderFieldOperations };
