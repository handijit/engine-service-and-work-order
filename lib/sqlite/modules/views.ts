import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import { z } from "zod";

import { REFUNDED_SQL, spacedPlate } from "../documents";
import { RETURNED_SQL } from "../job-money";
import { doneWorkSql } from "../finished-jobs";
import { jobFigures } from "../job-figures";
import type { JobFigures, JobTotals } from "../job-figures";
import { objectFigures } from "../party-figures";
import type { ObjectFigures } from "../party-figures";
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

/** Which jobs a list shows. */
const JOBS_ASKED = {
  statuses: z.array(z.string()).optional(),
  account: id.optional(),
  object: id.optional(),
  /** The days they came in, both in it. */
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  search: page.search,
};
const JOBS_FROM = `workorder_work_order w JOIN workorder_type t ON t.id = w.type_id
  LEFT JOIN service_work_order_amount tt ON tt.work_order_id = w.id
  LEFT JOIN party_account a ON a.id = w.customer_account_id
  LEFT JOIN party_contact c ON c.id = a.contact_id
  LEFT JOIN asset_object o ON o.id = w.object_id`;

/** A work order as a list and the home page show it. */
type WorkOrderView = JobFigures & {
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
  /** What it comes to; null for one nobody owes (it was cancelled). */
  readonly total: number | null;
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
type ObjectView = ObjectFigures & {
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
  /** Paid for it and still owed of it, by all its payers. */
  readonly paid: number;
  readonly remaining: number;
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

/** What a list of the collections is asked for: words, and the days they were taken on. */
const COLLECTIONS_ASKED = {
  search: z.string().optional(),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
};
const COLLECTIONS_FROM =
  "treasury_movement m LEFT JOIN party_account a ON a.id = m.party_account_id";
const collectionsWhere = ({
  search,
  from,
  to,
}: {
  readonly search?: string | undefined;
  readonly from?: string | undefined;
  readonly to?: string | undefined;
}) =>
  allOf([
    {
      sql: "m.deleted_at IS NULL AND m.kind IN ('collection', 'down_payment') AND m.reversal_of IS NULL",
      params: [],
    },
    from === undefined
      ? { sql: "", params: [] }
      : { sql: "m.date >= ?", params: [from] },
    to === undefined
      ? { sql: "", params: [] }
      : { sql: "m.date <= ?", params: [to] },
    search === undefined || search.trim() === ""
      ? { sql: "", params: [] }
      : // The customer's card (a phone too), or what the money was taken for (a job, a plate).
        searchClause(
          "(COALESCE(a.search, '') || ' ' || customfield_fold(COALESCE(m.party_name, '') || ' ' || COALESCE(m.description, '')))",
          spacedPlate(search)
        ),
  ]);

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

  const figures = jobFigures(world);
  const figuresOfObjects = objectFigures(world);
  const sameAs = (column: string, value: string | undefined): Clause =>
    value === undefined
      ? { sql: "", params: [] }
      : { sql: `${column} = ?`, params: [value] };
  const jobsWhere = ({
    statuses,
    account,
    object,
    from,
    to,
    search = "",
  }: z.output<z.ZodObject<typeof JOBS_ASKED>>): Clause =>
    allOf([
      { sql: "w.deleted_at IS NULL", params: [] },
      inClause("w.status", statuses),
      sameAs("w.customer_account_id", account),
      object === undefined
        ? { sql: "", params: [] }
        : {
            sql: "w.object_type = 'asset.object' AND w.object_id = ?",
            params: [object],
          },
      from === undefined
        ? { sql: "", params: [] }
        : { sql: "w.opened_on >= ?", params: [from] },
      to === undefined
        ? { sql: "", params: [] }
        : { sql: "w.opened_on <= ?", params: [to] },
      searchAny(
        ["w.search", "a.search", "o.search", ...vehicleJoin().search],
        search
      ),
    ]);

  return operationTable(world, "workorder", {
    "workorder.view.list": operation({
      input: z.object({
        ...JOBS_ASKED,
        /** By the day they are gone to, the ones without a day last; else the last opened first. */
        byDay: z.boolean().default(false),
        limit: page.limit,
        offset: page.offset,
      }),
      run: ({ limit, offset, byDay, ...asked }) => {
        const vehicle = vehicleJoin();
        const from = `${JOBS_FROM} ${vehicle.join}`;
        const orderBy = `${byDay ? "w.planned_start IS NULL, w.planned_start, " : ""}w.opened_on DESC, w.code DESC`;
        // Which jobs first: what a row says is read of the page's, not of every job sorted.
        const page = readPage<{ id: string }>(db, {
          select: "w.id AS id",
          from,
          where: jobsWhere(asked),
          orderBy,
          offset,
          limit,
        });
        const ids = page.rows.map((row) => row.id);
        const rows = db
          .prepare(
            `SELECT w.id AS id, w.version AS version, w.code AS code, w.status AS status,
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
            CASE w.status WHEN 'cancelled' THEN NULL ELSE COALESCE(tt.gross, 0) END AS total,
            w.customer_account_id AS customerId, COALESCE(a.name, '') AS customer,
            COALESCE(c.phone, '') AS phone, w.object_id AS objectId,
            COALESCE(service_object_code(o.id, o.code), '') AS objectCode,
            COALESCE(${vehicle.name}, '') AS objectName, t.name AS typeName,
            w.complaint AS complaint
              FROM ${from} WHERE w.id IN (SELECT value FROM json_each(?)) ORDER BY ${orderBy}`
          )
          .all(JSON.stringify(ids)) as Omit<WorkOrderView, keyof JobFigures>[];
        const figuresOf = figures(ids);
        return {
          ...page,
          rows: rows.map((row) => ({ ...row, ...figuresOf(row.id) })),
        };
      },
    }),
    // The sentence under the list: its jobs, what they come to and what is still owed.
    "workorder.view.totals": operation({
      input: z.object(JOBS_ASKED),
      run: (asked): JobTotals => {
        const where = jobsWhere(asked);
        return db
          .prepare(
            `WITH found AS (SELECT w.id AS id, CASE w.status WHEN 'cancelled' THEN 0 ELSE tt.gross END AS gross
                 FROM ${JOBS_FROM} ${vehicleJoin().join} WHERE ${where.sql})
             SELECT COUNT(*) AS count, COALESCE(SUM(gross), 0) AS total,
               COALESCE((SELECT SUM(o.open_amount) FROM party_open_item o
                 JOIN party_movement m ON m.id = o.movement_id
                WHERE o.side = 'debit' AND m.source_type = '${WORK_ORDER_TYPE}'
                  AND m.source_id IN (SELECT id FROM found)), 0) AS remaining
               FROM found`
          )
          .get(...where.params) as JobTotals;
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
        const page = readPage<Omit<ObjectView, keyof ObjectFigures>>(db, {
          select: `o.id AS id, o.version AS version, ${WARRANTY_ENDS_SQL} AS warrantyEndsOn, COALESCE(service_object_code(o.id, o.code), o.code) AS code,
            COALESCE(${vehicle.name}, NULLIF(o.name, ''), '') AS name,
            (SELECT t.name FROM asset_type t WHERE t.id = o.type_id) AS type, a.id AS ownerId,
            COALESCE(a.version, 0) AS ownerVersion, COALESCE(a.name, '') AS owner, COALESCE(c.phone, '') AS phone,
            (SELECT MAX(w.opened_on) FROM workorder_work_order w
              WHERE w.object_type = 'asset.object' AND w.object_id = o.id AND w.deleted_at IS NULL) AS lastVisit`,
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
        const figuresOf = figuresOfObjects(page.rows.map((row) => row.id));
        return {
          ...page,
          rows: page.rows.map((row) => ({ ...row, ...figuresOf(row.id) })),
        };
      },
    }),
    // What a form's name and phone fields offer: the customers found by name, phone or plate; the
    // latest seen while nothing is typed.
    "workorder.view.customers": operation({
      input: z.object({
        search: z.string().max(100).default(""),
        limit: z.number().int().min(1).max(50).default(8),
      }),
      run: ({ search, limit }) => {
        const text = search.trim();
        const digits = text.replace(/\D/g, "");
        const compact = text.replace(/\s+/g, "").toLocaleUpperCase("tr-TR");
        const found: Clause[] =
          text === ""
            ? [
                {
                  sql: `a.id IN (SELECT id FROM (SELECT customer_account_id AS id FROM workorder_work_order
                    WHERE deleted_at IS NULL ORDER BY opened_on DESC, code_key DESC LIMIT 200))`,
                  params: [],
                },
              ]
            : [
                searchClause("a.search", text),
                ...(digits.length >= 4
                  ? [
                      {
                        sql: "REPLACE(c.phone_e164, '+', '') LIKE ?",
                        params: [`%${digits.replace(/^0/, "")}%`],
                      },
                    ]
                  : []),
                ...(compact.length >= 3 && digits !== ""
                  ? [
                      {
                        sql: `a.id IN (SELECT s.party_id FROM asset_object o JOIN asset_ownership s ON s.object_id = o.id
                          AND s.role = 'owner' AND s.to_date IS NULL AND s.deleted_at IS NULL
                          WHERE o.deleted_at IS NULL AND REPLACE(UPPER(o.code), ' ', '') LIKE ?)`,
                        params: [`%${compact}%`],
                      },
                    ]
                  : []),
              ];
        const last = `(SELECT MAX(w.opened_on) FROM workorder_work_order w
          WHERE w.customer_account_id = a.id AND w.deleted_at IS NULL)`;
        return (
          db
            .prepare(
              `SELECT a.id AS id, a.name AS name, COALESCE(c.phone, '') AS phone,
                 (SELECT group_concat(code, char(10)) FROM (SELECT service_object_code(o.id, o.code) AS code
                    FROM asset_ownership s JOIN asset_object o ON o.id = s.object_id
                   WHERE s.party_id = a.id AND s.role = 'owner' AND s.to_date IS NULL
                     AND s.deleted_at IS NULL AND o.deleted_at IS NULL AND o.code <> ''
                   ORDER BY s.from_date DESC, o.code LIMIT 4)) AS codes
               FROM party_account a JOIN party_contact c ON c.id = a.contact_id
              WHERE a.deleted_at IS NULL AND c.kind <> 'employee'
                AND (${found.map(({ sql }) => `(${sql})`).join(" OR ")})
              ORDER BY ${text === "" ? `${last} DESC, ` : ""}a.search, a.id LIMIT ?`
            )
            .all(...found.flatMap(({ params }) => params), limit) as {
            id: string;
            name: string;
            phone: string;
            codes: string | null;
          }[]
        ).map(({ codes, ...row }) => ({
          ...row,
          codes: codes === null ? [] : codes.split("\n"),
        }));
      },
    }),
    // The makes, the models and the device names written before, the most used first.
    "workorder.view.known": operation({
      input: z.object({
        field: z.enum(["make", "model", "name"]),
        search: z.string().max(100).default(""),
        /** The make the models are of. */
        make: z.string().optional(),
        /** The device type the names are of. */
        type: id.optional(),
      }),
      run: ({ field, search, make = "", type }) => {
        const [column, from, more, params] =
          field === "name"
            ? [
                "o.name",
                "asset_object o",
                type === undefined ? "" : " AND o.type_id = ?",
                type === undefined ? [] : [type],
              ]
            : [
                `v.${field}`,
                "vehicle_profile v",
                field === "model" && make.trim() !== ""
                  ? " AND customfield_fold(v.make) = customfield_fold(?)"
                  : "",
                field === "model" && make.trim() !== "" ? [make.trim()] : [],
              ];
        return (
          db
            .prepare(
              `SELECT MAX(${column}) AS value FROM ${from}
                WHERE ${from.at(-1) as string}.deleted_at IS NULL AND ${column} <> ''${more}
                  AND customfield_fold(${column}) LIKE '%' || customfield_fold(?) || '%'
                GROUP BY customfield_fold(${column}) ORDER BY COUNT(*) DESC, value LIMIT 10`
            )
            .all(...params, search.trim()) as { value: string }[]
        ).map(({ value }) => value);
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
        const visits = db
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
               WHERE w.object_type = 'asset.object' AND w.object_id = ? AND w.deleted_at IS NULL
               ORDER BY w.opened_on DESC, w.code_key DESC`
          )
          .all(object) as (Omit<
          VisitView,
          "meter" | "done" | "paid" | "remaining"
        > & {
          work: string;
          parts: string;
          hasLabour: number;
        })[];
        const figuresOf = figures(visits.map((visit) => visit.id));
        return visits.map(({ work, parts, hasLabour, ...visit }): VisitView => {
          const done = [work, parts].filter((text) => text !== "").join(", ");
          return {
            ...visit,
            paid: figuresOf(visit.id).paid,
            remaining: figuresOf(visit.id).remaining,
            meter: meters.get(visit.id) ?? null,
            // What was asked for is never told as done.
            done: done === "" && hasLabour === 1 ? "İşçilik" : done,
          };
        });
      },
    }),
    "workorder.view.collections": operation({
      input: z.object({ ...COLLECTIONS_ASKED, ...page }),
      run: ({ limit, offset, ...asked }) =>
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
          from: COLLECTIONS_FROM,
          where: collectionsWhere(asked),
          orderBy: "m.date DESC, m.created_at DESC",
          offset,
          limit,
        }),
    }),
    // Their number and sum, what was cancelled or given back taken off (Tahsilatlar, Bugün).
    "workorder.view.collectionTotals": operation({
      input: z.object(COLLECTIONS_ASKED),
      run: (asked) => {
        const where = collectionsWhere(asked);
        return db
          .prepare(
            `SELECT COUNT(*) AS count, COALESCE(SUM(CASE
                 WHEN m.reversed_by IS NOT NULL OR ${REFUNDED_SQL} THEN 0
                 ELSE m.amount - ${RETURNED_SQL} END), 0) AS amount
               FROM ${COLLECTIONS_FROM} WHERE ${where.sql}`
          )
          .get(...where.params) as { count: number; amount: number };
      },
    }),
  });
};

export type { ObjectView, VisitView, WorkOrderView };
export { searchAny, viewsOperations };
