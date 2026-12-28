import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import { z } from "zod";

import { REFUNDED_SQL } from "../documents";
import { RETURNED_SQL } from "../job-money";
import { doneWorkSql } from "../finished-jobs";
import { WARRANTY_ENDS_SQL } from "../object-warranty";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import type { Clause } from "@handijitcom/engine-kit/sqlite";
import type { ServiceWorld } from "../world";

/**
 * The screens' views (engine 3.0): the lists the pages draw, each row with the names people read
 * (the customer and the phone, the plate or the code and the make, the type) read in one query,
 * searched in one box ("Plaka, müşteri ya da telefon") and counted per state for the tabs.
 */

const id = z.uuid();
const page = {
  search: z.string().max(100).optional(),
  limit: z.number().int().min(1).max(1000).default(100),
  offset: z.number().int().min(0).default(0),
};

/** A work order as a list and the home page show it. */
type WorkOrderView = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly status: string;
  /** Where the job is done: in the workshop, or at the customer's. */
  readonly flow: "workshop" | "field";
  readonly openedOn: string;
  readonly plannedStart: string | null;
  /** Who does it: the plan's staff member, else the labour's. */
  readonly staff: string;
  readonly total: number;
  readonly customerId: string | null;
  readonly customer: string;
  readonly phone: string;
  readonly objectId: string | null;
  readonly objectCode: string;
  readonly objectName: string;
  readonly typeName: string;
  readonly complaint: string;
};

/** An object (a vehicle, a device) as a list shows it, with its owner. */
type ObjectView = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly name: string;
  /** The object type's name. */
  readonly type: string;
  readonly ownerId: string | null;
  readonly ownerVersion: number;
  readonly owner: string;
  readonly phone: string;
  readonly lastVisit: string | null;
  readonly warrantyEndsOn: string | null;
};

/** A visit of a vehicle (a device) as its history tells it. */
type VisitView = {
  readonly id: string;
  readonly code: string;
  readonly status: string;
  readonly day: string;
  /** The kilometres written on that job; null for one without. */
  readonly meter: number | null;
  /** What was done: its services and what was written of it, then its parts. */
  readonly done: string;
  /** Whose it was then. */
  readonly customer: string;
  readonly customerId: string | null;
  readonly gross: number;
};

/** The search over a customer's name, phone and an object's code (each word starts a word). */
const searchAny = (columns: readonly string[], search: string): Clause => {
  const text = search.trim();
  if (text === "") return { sql: "", params: [] };
  const digits = text.replace(/\D/g, "");
  const clauses = columns.map((column) => searchClause(column, text));
  // A plate or a code as typed, with or without its spaces ("34 abc 123", "34ABC123").
  const compact = text.replace(/\s+/g, "").toLocaleUpperCase("tr-TR");
  const byCode =
    compact.length >= 3
      ? [
          {
            sql: "REPLACE(UPPER(COALESCE(service_object_code(o.id, o.code), '')), ' ', '') LIKE ?",
            params: [`%${compact}%`],
          },
        ]
      : [];
  const byPhone =
    digits.length >= 4
      ? [
          {
            sql: "REPLACE(c.phone_e164, '+', '') LIKE ?",
            params: [`%${digits}%`],
          },
        ]
      : [];
  const parts = [...clauses, ...byCode, ...byPhone].filter(
    (clause) => clause.sql !== ""
  );
  return {
    sql: parts.map((clause) => `(${clause.sql})`).join(" OR "),
    params: parts.flatMap((clause) => clause.params),
  };
};

const viewsOperations = (world: ServiceWorld): ModuleOps => {
  const db = world.engine.context.db;
  // Every file has the vehicle's table (the migration chain makes the domain packages' tables
  // whatever the module set); a file without vehicles has no row in it.
  const vehicleJoin = (): {
    join: string;
    name: string;
    search: readonly string[];
  } => ({
    join: "LEFT JOIN vehicle_profile v ON v.object_id = o.id AND v.deleted_at IS NULL",
    name: "TRIM(COALESCE(NULLIF(TRIM(v.make || ' ' || v.model), ''), o.name))",
    search: ["v.search"],
  });

  return operationTable(world, "workorder", {
    "workorder.view.list": operation({
      input: z.object({
        statuses: z.array(z.string()).optional(),
        account: id.optional(),
        object: id.optional(),
        ...page,
      }),
      run: ({ statuses, account, object, search, limit, offset }) => {
        const vehicle = vehicleJoin();
        return readPage<WorkOrderView>(db, {
          select: `w.id AS id, w.version AS version, w.code AS code, w.status AS status,
            CASE t.workshop WHEN 1 THEN 'workshop' ELSE 'field' END AS flow,
            COALESCE((SELECT r.name FROM scheduling_plan p
                JOIN scheduling_allocation al ON al.owner_type = 'scheduling.plan' AND al.owner_id = p.id
                JOIN scheduling_resource r ON r.id = al.resource_id
               WHERE p.owner_type = '${WORK_ORDER_TYPE}' AND p.owner_id = w.id
                 AND p.deleted_at IS NULL LIMIT 1),
              (SELECT e.name FROM workorder_line l JOIN employee_staff e ON e.id = l.employee_id
                WHERE l.work_order_id = w.id AND l.kind IN ('labour', 'service') AND l.deleted_at IS NULL
                ORDER BY l.kind, l.sort_order, l.id
                LIMIT 1), '') AS staff,
            w.opened_on AS openedOn, w.planned_start AS plannedStart,
            COALESCE(tt.gross, 0) AS total,
            w.customer_account_id AS customerId, COALESCE(a.name, '') AS customer,
            COALESCE(c.phone, '') AS phone, w.object_id AS objectId,
            COALESCE(service_object_code(o.id, o.code), '') AS objectCode,
            COALESCE(${vehicle.name}, '') AS objectName, t.name AS typeName,
            w.complaint AS complaint`,
          from: `workorder_work_order w JOIN workorder_type t ON t.id = w.type_id
            LEFT JOIN service_work_order_amount tt ON tt.work_order_id = w.id
            LEFT JOIN party_account a ON a.id = w.customer_account_id
            LEFT JOIN party_contact c ON c.id = a.contact_id
            LEFT JOIN asset_object o ON o.id = w.object_id ${vehicle.join}`,
          where: allOf([
            { sql: "w.deleted_at IS NULL", params: [] },
            inClause("w.status", statuses),
            account === undefined
              ? { sql: "", params: [] }
              : { sql: "w.customer_account_id = ?", params: [account] },
            object === undefined
              ? { sql: "", params: [] }
              : { sql: "w.object_id = ?", params: [object] },
            searchAny(
              ["w.search", "a.search", "o.search", ...vehicle.search],
              search ?? ""
            ),
          ]),
          orderBy: "w.opened_on DESC, w.code DESC",
          offset,
          limit,
        });
      },
    }),
    "workorder.view.counts": operation({
      input: z.object({}).optional(),
      run: () => {
        const rows = db
          .prepare(
            `SELECT status, COUNT(*) AS count FROM workorder_work_order
              WHERE deleted_at IS NULL GROUP BY status`
          )
          .all() as { status: string; count: number }[];
        const counts: Record<string, number> = Object.fromEntries(
          rows.map((row) => [row.status, row.count])
        );
        counts.all = rows.reduce((sum, row) => sum + row.count, 0);
        return counts;
      },
    }),
    "workorder.view.objects": operation({
      input: z.object({ id: id.optional(), owner: id.optional(), ...page }),
      run: ({ id: objectId, owner, search, limit, offset }) => {
        const vehicle = vehicleJoin();
        const ownerOf = `(SELECT s.party_id FROM asset_ownership s WHERE s.object_id = o.id
          AND s.role = 'owner' AND s.to_date IS NULL AND s.deleted_at IS NULL
          ORDER BY s.from_date DESC LIMIT 1)`;
        return readPage<ObjectView>(db, {
          select: `o.id AS id, o.version AS version, ${WARRANTY_ENDS_SQL} AS warrantyEndsOn, COALESCE(service_object_code(o.id, o.code), o.code) AS code,
            COALESCE(${vehicle.name}, NULLIF(o.name, ''), '') AS name,
            (SELECT t.name FROM asset_type t WHERE t.id = o.type_id) AS type, a.id AS ownerId,
            COALESCE(a.version, 0) AS ownerVersion, COALESCE(a.name, '') AS owner, COALESCE(c.phone, '') AS phone,
            (SELECT MAX(w.opened_on) FROM workorder_work_order w
              WHERE w.object_id = o.id AND w.deleted_at IS NULL) AS lastVisit`,
          from: `asset_object o ${vehicle.join}
            LEFT JOIN party_account a ON a.id = ${ownerOf}
            LEFT JOIN party_contact c ON c.id = a.contact_id`,
          where: allOf([
            { sql: "o.deleted_at IS NULL", params: [] },
            inClause("o.id", objectId === undefined ? undefined : [objectId]),
            owner === undefined
              ? { sql: "", params: [] }
              : { sql: `${ownerOf} = ?`, params: [owner] },
            searchAny(
              ["o.search", "a.search", ...vehicle.search],
              search ?? ""
            ),
          ]),
          orderBy: "lastVisit IS NULL, lastVisit DESC, o.code",
          offset,
          limit,
        });
      },
    }),
    "workorder.view.stockMovements": operation({
      input: z.object({ ...page }),
      run: ({ search, limit, offset }) =>
        readPage<{
          id: string;
          date: string;
          kind: string;
          direction: number;
          quantity: number;
          product: string;
          productId: string;
          code: string;
          warehouse: string;
          sourceType: string | null;
          isReversal: number;
          workOrder: string | null;
          workOrderId: string | null;
        }>(db, {
          select: `m.id AS id, m.date AS date, m.kind AS kind, m.direction AS direction,
            m.quantity AS quantity, p.name AS product, p.id AS productId, p.code AS code,
            COALESCE(w.name, '') AS warehouse, m.source_type AS sourceType,
            m.reverses_id IS NOT NULL AS isReversal,
            COALESCE((SELECT o.code FROM workorder_work_order o WHERE o.id = m.source_id),
              (SELECT o.code FROM workorder_line l JOIN workorder_work_order o
                ON o.id = l.work_order_id WHERE l.id = m.source_id)) AS workOrder,
            COALESCE((SELECT o.id FROM workorder_work_order o WHERE o.id = m.source_id),
              (SELECT l.work_order_id FROM workorder_line l
                WHERE l.id = m.source_id)) AS workOrderId`,
          from: `stock_movement m JOIN product_variant v ON v.id = m.variant_id
            JOIN product_product p ON p.id = v.product_id
            LEFT JOIN stock_warehouse w ON w.id = m.warehouse_id`,
          where: allOf([
            { sql: "m.deleted_at IS NULL", params: [] },
            search === undefined || search.trim() === ""
              ? { sql: "", params: [] }
              : searchClause(
                  "customfield_fold(p.name || ' ' || p.code)",
                  search
                ),
          ]),
          orderBy: "m.date DESC, m.occurred_at DESC",
          offset,
          limit,
        }),
    }),
    // "Araç geçmişi": every job of a vehicle, the last first, with what was done at how many
    // kilometres and whose it was then.
    "workorder.history": operation({
      input: z.object({ object: id }),
      run: ({ object }) => {
        const meters = new Map(
          world.services.asset.meters
            .history(object as never)
            .filter(({ voided }) => !voided)
            .map(({ source, value }) => [source?.id, value])
        );
        return (
          db
            .prepare(
              `SELECT w.id AS id, w.code AS code, w.status AS status, w.opened_on AS day,
                 ${doneWorkSql("w")} AS work,
                 EXISTS (SELECT 1 FROM workorder_line l WHERE l.work_order_id = w.id
                   AND l.kind = 'labour' AND l.deleted_at IS NULL) AS hasLabour,
                 (SELECT COALESCE(group_concat(p.description, ', '), '')
                    FROM (SELECT description FROM workorder_line WHERE work_order_id = w.id
                      AND kind = 'part' AND deleted_at IS NULL ORDER BY sort_order, id) p) AS parts,
                 COALESCE(a.name, '') AS customer, w.customer_account_id AS customerId,
                 COALESCE(t.gross, 0) AS gross
               FROM workorder_work_order w
                 LEFT JOIN party_account a ON a.id = w.customer_account_id
                 LEFT JOIN service_work_order_amount t ON t.work_order_id = w.id
               WHERE w.object_id = ? AND w.deleted_at IS NULL
               ORDER BY w.opened_on DESC, w.code_key DESC`
            )
            .all(object) as (Omit<VisitView, "meter" | "done"> & {
            work: string;
            parts: string;
            hasLabour: number;
          })[]
        ).map(({ work, parts, hasLabour, ...visit }): VisitView => {
          const done = [work, parts].filter((text) => text !== "").join(", ");
          return {
            ...visit,
            meter: meters.get(visit.id) ?? null,
            // What was asked for is never told as done.
            done: done === "" && hasLabour === 1 ? "İşçilik" : done,
          };
        });
      },
    }),
    "workorder.view.collections": operation({
      input: z.object({ ...page }),
      run: ({ search, limit, offset }) =>
        readPage<{
          id: string;
          date: string;
          amount: number;
          method: string | null;
          customerId: string | null;
          customer: string;
          description: string | null;
          kind: string;
          isCancelled: number;
          /** What was given back of it ("36.000,00 TL geri verildi"). */
          returned: number;
        }>(db, {
          select: `m.id AS id, m.date AS date, m.amount AS amount, m.method AS method, m.kind AS kind,
                (m.reversed_by IS NOT NULL OR ${REFUNDED_SQL}) AS isCancelled,
                ${RETURNED_SQL} AS returned,
                a.id AS customerId, COALESCE(a.name, m.party_name, '') AS customer,
                m.description AS description`,
          from: "treasury_movement m LEFT JOIN party_account a ON a.id = m.party_account_id",
          where: allOf([
            {
              sql: "m.deleted_at IS NULL AND m.kind IN ('collection', 'down_payment') AND m.reversal_of IS NULL",
              params: [],
            },
            search === undefined || search.trim() === ""
              ? { sql: "", params: [] }
              : searchClause("a.search", search),
          ]),
          orderBy: "m.date DESC, m.created_at DESC",
          offset,
          limit,
        }),
    }),
  });
};

export type { ObjectView, VisitView, WorkOrderView };
export { searchAny, viewsOperations };
