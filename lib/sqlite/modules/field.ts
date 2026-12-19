import { addDays } from "@handijitcom/date";
import { refusalOf } from "@handijitcom/engine-kit";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import {
  DAY_LIST_TEMPLATE,
  FIELD_FORM_TEMPLATE,
  INSTALLATION_CHECKS,
  INSTALLATION_REPORT_TEMPLATE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** A field job of a day as the screens and the printouts read it. */
type FieldJob = {
  readonly workOrder: {
    readonly id: string;
    readonly version: number;
    readonly code: string;
    readonly status: string;
  };
  readonly technician: { readonly id: string; readonly name: string } | null;
  readonly startsAt: string;
  readonly endsAt: string;
  readonly customer: {
    readonly id: string;
    readonly name: string;
    readonly phone: string | null;
  };
  readonly address: string;
  readonly device: {
    readonly id: string;
    readonly label: string;
    readonly serial: string;
  } | null;
  readonly complaint: string;
  readonly workDone: string;
  readonly type: string;
};

type JobRaw = {
  id: string;
  version: number;
  code: string;
  status: string;
  complaint: string;
  work_done: string;
  account: string;
  customer: string;
  phone: string | null;
  location_id: string | null;
  origin_type: string | null;
  origin_id: string | null;
  object_id: string | null;
  object_code: string | null;
  object_name: string | null;
  type_name: string;
  completed_on: string | null;
  starts_at: string | null;
  ends_at: string | null;
  resources: string | null;
};

/** What the field return makes of a job: done, waiting for a part, or not done today. */
type Outcome = "done" | "parts" | "skip";

const id = z.string().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The states of a field job before the work starts. */
const BEFORE_WORK = ["open", "planned", "en_route"];

/** The setting naming the work types whose job prints the installation report. */
const INSTALLATION_TYPES = "workorder.installationTypes";

/**
 * The field module (`field`, section 5.2 field): a day's field jobs (a work order of a field work
 * type on the plan, with its technician, times, customer, address and device), the paper for the
 * road (`day-list`, a technician's day; `field-form`, one job), the field return that writes what
 * the technicians did in one go (each job done, waiting for a part or left for another day; what
 * was done and what was collected), and the installation report of an installation job
 * (`installation-report`, the work types of the setting `workorder.installationTypes`).
 */
const fieldOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const db = world.engine.context.db;

  /** Another module's operation: its row or value, its refusal thrown. */
  const call = <T>(channel: string, input?: unknown): T => {
    const answer = (
      ops[channel] as (input?: unknown) => Record<string, unknown>
    )(input);
    if (answer.ok !== true)
      throw serviceError(
        answer.code as ServiceRefusalCode,
        answer.message as string,
        {
          fields: answer.fields as { field: string; message: string }[],
          details: answer.details as never,
        }
      );
    return ("row" in answer ? answer.row : answer.value) as T;
  };

  const SELECT = `SELECT w.id AS id, w.version AS version, w.code AS code, w.status AS status,
      w.complaint AS complaint, w.work_done AS work_done, w.customer_account_id AS account,
      c.name AS customer, c.phone_e164 AS phone, w.location_id AS location_id,
      w.origin_type AS origin_type, w.origin_id AS origin_id, w.object_id AS object_id,
      o.code AS object_code, o.name AS object_name, y.name AS type_name,
      w.completed_on AS completed_on, p.starts_at AS starts_at, p.ends_at AS ends_at,
      p.resources AS resources
    FROM workorder_work_order w
    JOIN workorder_type y ON y.id = w.type_id
    JOIN party_account a ON a.id = w.customer_account_id
    JOIN party_contact c ON c.id = a.contact_id
    LEFT JOIN asset_object o ON o.id = w.object_id
    LEFT JOIN scheduling_plan p ON p.owner_type = '${WORK_ORDER_TYPE}' AND p.owner_id = w.id
      AND p.deleted_at IS NULL`;

  /** Where a job is done: its location, else what the caller said, else the customer's first. */
  const addressOf = (raw: JobRaw): string => {
    const location = (locationId: string): string => {
      const row = db
        .prepare(
          "SELECT address, district, city FROM party_contact_address WHERE id = ?"
        )
        .get(locationId) as { address: string; district: string; city: string };
      return [row.address, [row.district, row.city].filter(Boolean).join("/")]
        .filter((part) => part !== "")
        .join(", ");
    };
    if (raw.location_id !== null) return location(raw.location_id);
    if (raw.origin_type === "service.request" && raw.origin_id !== null) {
      const said = (
        db
          .prepare("SELECT address FROM service_request WHERE id = ?")
          .get(raw.origin_id) as { address: string } | undefined
      )?.address;
      if (said !== undefined && said !== "") return said;
    }
    const first = db
      .prepare(
        `SELECT d.id AS id FROM party_contact_address d JOIN party_account a ON a.contact_id = d.contact_id
          WHERE a.id = ? AND d.deleted_at IS NULL ORDER BY d.created_at, d.id LIMIT 1`
      )
      .get(raw.account) as { id: string } | undefined;
    return first === undefined ? "" : location(first.id);
  };

  /** The technician of a plan entry: its first resource. */
  const technicianOf = (
    resources: string | null
  ): { id: string; name: string } | null => {
    const [first] = JSON.parse(resources ?? "[]") as {
      resourceId: string;
    }[];
    if (first === undefined) return null;
    const row = db
      .prepare("SELECT name FROM scheduling_resource WHERE id = ?")
      .get(first.resourceId) as { name: string };
    return { id: first.resourceId, name: row.name };
  };

  const jobOf = (raw: JobRaw): FieldJob => ({
    workOrder: {
      id: raw.id,
      version: raw.version,
      code: raw.code,
      status: raw.status,
    },
    technician: technicianOf(raw.resources),
    startsAt: raw.starts_at ?? "",
    endsAt: raw.ends_at ?? "",
    customer: { id: raw.account, name: raw.customer, phone: raw.phone },
    address: addressOf(raw),
    device:
      raw.object_id === null
        ? null
        : {
            id: raw.object_id,
            label:
              raw.object_name === null || raw.object_name === ""
                ? (raw.object_code as string)
                : raw.object_name,
            serial: raw.object_code as string,
          },
    complaint: raw.complaint,
    workDone: raw.work_done,
    type: raw.type_name,
  });

  /** The field jobs planned on a day, a technician's or everyone's, in their order. */
  const dayJobs = (on: string, resource?: string): FieldJob[] =>
    (
      db
        .prepare(
          `${SELECT}
           WHERE w.deleted_at IS NULL AND y.workshop = 0 AND w.status <> 'cancelled'
             AND p.starts_at >= ? AND p.starts_at < ?
           ORDER BY p.starts_at, w.code_key`
        )
        .all(`${on}T00:00`, `${addDays(on, 1)}T00:00`) as JobRaw[]
    )
      .map(jobOf)
      .filter(
        (job) => resource === undefined || job.technician?.id === resource
      );

  const jobById = (orderId: string): FieldJob => {
    const raw = db
      .prepare(`${SELECT} WHERE w.id = ? AND w.deleted_at IS NULL`)
      .get(orderId) as JobRaw | undefined;
    return raw === undefined
      ? notFound(world, "workOrder", "workOrderNotFound")
      : jobOf(raw);
  };

  /** The last finished job on the same device before this one, in a line. */
  const previousOf = (job: FieldJob): string => {
    if (job.device === null) return "";
    const row = db
      .prepare(
        `SELECT completed_on, work_done, complaint FROM workorder_work_order
          WHERE object_id = ? AND id <> ? AND deleted_at IS NULL AND completed_on IS NOT NULL
          ORDER BY completed_on DESC LIMIT 1`
      )
      .get(job.device.id, job.workOrder.id) as
      | { completed_on: string; work_done: string; complaint: string }
      | undefined;
    if (row === undefined) return "";
    const done = row.work_done === "" ? row.complaint : row.work_done;
    return `${row.completed_on.split("-").reverse().join(".")} · ${done}`;
  };

  /** A wall time as the printouts write it (`20.12.2026 10:00`), "" for none. */
  const whenOf = (wall: string): string =>
    wall === ""
      ? ""
      : `${wall.slice(0, 10).split("-").reverse().join(".")} ${wall.slice(11, 16)}`;

  const labels = () => ({
    workOrderLabel: `${world.term("workOrder")} no`,
    resourceLabel: world.term("resource"),
    objectLabel: world.term("object"),
  });

  if (world.isModuleOn("field")) {
    world.registry.outputs.set("field-form", {
      code: "field-form",
      module: "field",
      layouts: { A4: FIELD_FORM_TEMPLATE },
      data: (orderId, company) => {
        const job = jobById(orderId);
        return {
          company,
          document: { title: "SAHA FORMU", subtitle: job.workOrder.code },
          ...labels(),
          job: {
            code: job.workOrder.code,
            when: whenOf(job.startsAt),
            technician: job.technician?.name ?? "",
            customer: job.customer.name,
            phone: job.customer.phone,
            address: job.address,
            device: job.device?.label ?? "",
            serial: job.device?.serial ?? "",
            complaint: job.complaint,
            previous: previousOf(job),
          },
        };
      },
    });
    world.registry.outputs.set("day-list", {
      code: "day-list",
      module: "field",
      layouts: { A4: DAY_LIST_TEMPLATE },
      data: (resourceId, company, params) => {
        const on = day.parse(params.day);
        const name = (
          db
            .prepare("SELECT name FROM scheduling_resource WHERE id = ?")
            .get(resourceId) as { name: string } | undefined
        )?.name;
        if (name === undefined) notFound(world, "resource", "resourceNotFound");
        return {
          company,
          document: {
            title: "GÜNLÜK İŞ LİSTESİ",
            subtitle: on.split("-").reverse().join("."),
          },
          ...labels(),
          technician: name,
          jobs: dayJobs(on, resourceId).map((job) => ({
            time: job.startsAt.slice(11, 16),
            code: job.workOrder.code,
            customer: job.customer.name,
            phone: job.customer.phone,
            address: job.address,
            device: job.device?.label ?? "",
            complaint: job.complaint,
          })),
        };
      },
    });
    world.registry.outputs.set("installation-report", {
      code: "installation-report",
      module: "field",
      layouts: { A4: INSTALLATION_REPORT_TEMPLATE },
      data: (orderId, company) => {
        const job = jobById(orderId);
        return {
          company,
          document: { title: "KURULUM TUTANAĞI", subtitle: job.workOrder.code },
          ...labels(),
          job: {
            code: job.workOrder.code,
            installedOn:
              (
                db
                  .prepare(
                    "SELECT completed_on FROM workorder_work_order WHERE id = ?"
                  )
                  .get(orderId) as { completed_on: string | null }
              ).completed_on ?? world.today(),
            technician: job.technician?.name ?? "",
            customer: job.customer.name,
            phone: job.customer.phone,
            address: job.address,
            device: job.device?.label ?? "",
            serial: job.device?.serial ?? "",
            workDone: job.workDone,
          },
          checks: INSTALLATION_CHECKS,
        };
      },
    });
  }

  /** Moves a job by its flow's transition, at its version now. */
  const move = (orderId: string, transition: string): void => {
    const { version } = call<{ version: number }>(
      "workorder.work-order:get",
      orderId
    );
    call("workorder.transition", { id: orderId, version, transition });
  };

  /** Writes one job's return: its outcome, what was done, what was collected. */
  const returnOne = (row: {
    workOrder: string;
    outcome: Outcome;
    workDone: string;
    collected: number;
    method: "cash" | "card" | "wire_transfer";
  }): void => {
    const job = jobById(row.workOrder);
    if (row.outcome === "skip") return;
    if (BEFORE_WORK.includes(job.workOrder.status))
      move(job.workOrder.id, "start");
    if (row.workDone !== "") {
      const { version } = call<{ version: number }>(
        "workorder.work-order:get",
        job.workOrder.id
      );
      call("workorder.work-order:save", {
        id: job.workOrder.id,
        version,
        work_done: row.workDone,
      });
    }
    move(job.workOrder.id, row.outcome === "done" ? "complete" : "await_parts");
    if (row.collected > 0)
      call("billing.payment.collect", {
        workOrder: job.workOrder.id,
        amount: row.collected,
        method: row.method,
      });
  };

  return operationTable(world, "field", {
    "field.day": operation({
      input: z.object({ day, resource: id.optional() }),
      run: ({ day: on, resource }) => ({
        jobs: dayJobs(on, resource),
        technicians: (
          db
            .prepare(
              "SELECT id, name FROM scheduling_resource WHERE deleted_at IS NULL AND kind = 'person' ORDER BY name"
            )
            .all() as { id: string; name: string }[]
        ).map((row) => ({ id: row.id, name: row.name })),
      }),
    }),
    "field.return.save": operation({
      input: z.object({
        rows: z
          .array(
            z.object({
              workOrder: id,
              outcome: z.enum(["done", "parts", "skip"]),
              workDone: z.string().trim().max(2000).default(""),
              collected: z.number().int().min(0).default(0),
              method: z.enum(["cash", "card", "wire_transfer"]).default("cash"),
            })
          )
          .min(1)
          .max(300),
      }),
      run: ({ rows }) =>
        rows.map((row) => {
          try {
            world.transaction(() => returnOne(row));
            return { workOrder: row.workOrder, ok: true, message: "" };
          } catch (error) {
            // A refusal of the job's own step is said in its row; a fault is thrown.
            return {
              workOrder: row.workOrder,
              ok: false,
              message: refusalOf(error).message,
            };
          }
        }),
    }),
    "field.papers": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        const type = db
          .prepare(
            `SELECT y.code AS code, y.workshop AS workshop FROM workorder_work_order w
               JOIN workorder_type y ON y.id = w.type_id WHERE w.id = ?`
          )
          .get(workOrder) as { code: string; workshop: number } | undefined;
        if (type === undefined)
          notFound(world, "workOrder", "workOrderNotFound");
        const { code, workshop } = type as { code: string; workshop: number };
        // A field job's form; an installation job's report besides.
        return {
          fieldForm: workshop === 0,
          installationReport: (
            world.setting(INSTALLATION_TYPES) as string[]
          ).includes(code),
        };
      },
    }),
  });
};

export type { FieldJob };
export { fieldOperations };
