import { createStore } from "@handijitcom/data/sqlite";
import { z } from "zod";

import { jobLock } from "../job-lock";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { searchClause } from "@handijitcom/engine-kit/sqlite";
import { SERVICE_TABLE } from "../schema";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

type FaultRaw = {
  id: string;
  code: string;
  description: string;
  causes_json: string;
  brand_id: string | null;
  brand: string | null;
};

/** A fault code as the screens show it: its brand, its code, what it means, what to check. */
type FaultView = {
  readonly id: string;
  readonly code: string;
  readonly description: string;
  readonly causes: readonly string[];
  readonly brand: { readonly id: string; readonly name: string } | null;
};

const FAULT_SELECT = `f.id AS id, f.code AS code, f.description AS description,
  f.causes_json AS causes_json, f.brand_id AS brand_id, b.name AS brand
  FROM service_fault_code f LEFT JOIN service_brand b ON b.id = f.brand_id`;

const viewOf = (raw: FaultRaw): FaultView => ({
  id: raw.id,
  code: raw.code,
  description: raw.description,
  causes: JSON.parse(raw.causes_json) as string[],
  brand:
    raw.brand_id === null
      ? null
      : { id: raw.brand_id, name: raw.brand as string },
});

const id = z.string().min(1);

/**
 * The fault code library on the job (engine document section 4.2 Arıza kodu, section 1.1 the
 * kombi-servis row): a code found by its brand, code or words, and the one a work order's
 * technician found, kept on the order (`service_work_order_fault`) for its printout and the
 * fault and part frequency report.
 */
const faultOperations = (world: ServiceWorld): ModuleOps => {
  const refuseLocked = jobLock(world);
  const db = world.engine.context.db;
  const faults = createStore<{
    id: string;
    version: number;
    work_order_id: string;
    fault_code_id: string;
  }>(world.engine.context.data, SERVICE_TABLE.service_work_order_fault);

  const faultOf = (faultId: string): FaultView =>
    viewOf(
      (db
        .prepare(
          `SELECT ${FAULT_SELECT} WHERE f.id = ? AND f.deleted_at IS NULL`
        )
        .get(faultId) as FaultRaw | undefined) ??
        notFound(world, "faultCode", "faultCodeNotFound")
    );

  const rowOf = (workOrder: string) =>
    faults.list({
      where: "work_order_id = ? AND deleted_at IS NULL",
      params: [workOrder],
    })[0];

  return {
    ...operationTable(world, "catalog", {
      "catalog.faultCode.search": operation({
        input: z
          .object({
            search: z.string().optional(),
            limit: z.number().int().min(1).max(200).optional(),
          })
          .optional(),
        run: (input) => {
          const words = searchClause(
            "(f.search || ' ' || COALESCE(b.search, ''))",
            input?.search ?? ""
          );
          return (
            db
              .prepare(
                `SELECT ${FAULT_SELECT} WHERE f.deleted_at IS NULL
                   ${words.sql === "" ? "" : `AND ${words.sql}`}
                 ORDER BY b.name, f.code_key LIMIT ?`
              )
              .all(...words.params, input?.limit ?? 50) as FaultRaw[]
          ).map(viewOf);
        },
      }),
    }),
    ...operationTable(world, "workorder", {
      "workorder.fault.get": operation({
        input: z.object({ workOrder: id }),
        run: ({ workOrder }) => {
          const row = rowOf(workOrder);
          return {
            faultCode: row === undefined ? null : faultOf(row.fault_code_id),
          };
        },
      }),
      "workorder.fault.set": operation({
        input: z.object({ workOrder: id, faultCode: id.nullable() }),
        undo: "Arıza kodu değişti",
        run: ({ workOrder, faultCode }) => {
          if (
            db
              .prepare(
                "SELECT 1 FROM workorder_work_order WHERE id = ? AND deleted_at IS NULL"
              )
              .get(workOrder) === undefined
          )
            notFound(world, "workOrder", "workOrderNotFound");
          refuseLocked(workOrder);
          if (faultCode !== null) faultOf(faultCode);
          const row = rowOf(workOrder);
          if (faultCode === null) {
            if (row !== undefined) faults.remove(row.id, row.version);
          } else if (row === undefined)
            faults.insert({
              work_order_id: workOrder,
              fault_code_id: faultCode,
            });
          else faults.update(row.id, row.version, { fault_code_id: faultCode });
          // A code written once the job has ended is one of its end too.
          world.registry.settle.finish?.(workOrder);
          return {};
        },
      }),
    }),
  };
};

export type { FaultView };
export { faultOperations };
