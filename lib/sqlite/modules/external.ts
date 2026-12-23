import { uniqueKey } from "@handijitcom/data";
import { createSequences, createStore } from "@handijitcom/data/sqlite";
import {
  EXTERNAL_DISPATCH_TEMPLATE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import {
  allOf,
  inClause,
  readPage,
  searchClause,
} from "@handijitcom/engine-kit/sqlite";
import { SERVICE_TABLE } from "../schema";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

type JobRaw = {
  id: string;
  version: number;
  dispatch_no: string;
  work_order_id: string;
  kind: string;
  vendor_account_id: string | null;
  destination_note: string;
  sent_on: string;
  expected_on: string | null;
  returned_on: string | null;
  package_no: string;
  cost: number | null;
  status: string;
};

/** A job sent out as Gönderimler and the work order show it. */
type ExternalRow = {
  readonly id: string;
  readonly version: number;
  readonly dispatchNo: string;
  readonly workOrder: { readonly id: string; readonly code: string };
  readonly customer: { readonly id: string; readonly name: string };
  readonly device: string;
  readonly kind: string;
  readonly vendor: { readonly id: string; readonly name: string } | null;
  readonly destination: string;
  readonly sentOn: string;
  readonly expectedOn: string | null;
  readonly returnedOn: string | null;
  readonly packageNo: string;
  readonly cost: number | null;
  readonly status: string;
  /** Out past its expected day (the list's red). */
  readonly isLate: boolean;
};

const id = z.string().min(1);
const version = z.number().int().min(1);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

/** The number of a job sent out: `DS-000001` (section 3.1, the external job's number). */
const EXTERNAL_SERIES = { key: "service.external", prefix: "DS-", width: 6 };

/** Gönderimler's tabs and the statuses each holds. */
const TABS: Readonly<Record<string, readonly string[]>> = Object.freeze({
  sent: ["sent"],
  returned: ["returned"],
  all: [],
});

/**
 * External service (section 5.2 workorder, `service_external_job`; S37): a device of a work order
 * sent out for repair or to another branch ("Dış servise gönder": the place, the day it is
 * expected back, the package number; the dispatch slip `external-dispatch`), its return (the
 * day, the cost, optionally a line on the work order at the customer's price) and a package
 * received by scanning its devices' labels. While a job is out the work order waits in "Dış
 * serviste" and is neither resumed nor cancelled by hand (the engine's requirement
 * `service.open_external_job`); the return resumes it.
 */
const externalOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const { context } = world.engine;
  const db = context.db;
  const rows = createStore<JobRaw & Record<string, unknown>>(
    context.data,
    SERVICE_TABLE.service_external_job
  );
  const sequences = createSequences(context.data);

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

  const requiredJob = (jobId: string): JobRaw =>
    rows.get(jobId) ?? notFound(world, "id", "externalJobNotFound");

  /** A job still out, at the version the user saw. */
  const outJob = (jobId: string, stored: number): JobRaw => {
    const job = requiredJob(jobId);
    if (job.status !== "sent")
      throw serviceError("WRONG_STATUS", world.texts.externalJobClosed, {
        details: { reason: "externalJobClosed" },
      });
    if (job.version !== stored)
      throw serviceError("CONFLICT", world.texts.requestChanged, {
        details: { reason: "externalJobChanged" },
      });
    return job;
  };

  const shown = (job: JobRaw): ExternalRow => {
    const order = db
      .prepare(
        `SELECT w.code AS code, w.customer_account_id AS account, c.name AS customer,
            coalesce(nullif(o.name, ''), o.code, '') AS device
          FROM workorder_work_order w
          JOIN party_account a ON a.id = w.customer_account_id
          JOIN party_contact c ON c.id = a.contact_id
          LEFT JOIN asset_object o ON o.id = w.object_id
          WHERE w.id = ?`
      )
      .get(job.work_order_id) as {
      code: string;
      account: string;
      customer: string;
      device: string;
    };
    const vendor =
      job.vendor_account_id === null
        ? null
        : {
            id: job.vendor_account_id,
            name: (
              db
                .prepare(
                  "SELECT c.name AS name FROM party_account a JOIN party_contact c ON c.id = a.contact_id WHERE a.id = ?"
                )
                .get(job.vendor_account_id) as { name: string }
            ).name,
          };
    return {
      id: job.id,
      version: job.version,
      dispatchNo: job.dispatch_no,
      workOrder: { id: job.work_order_id, code: order.code },
      customer: { id: order.account, name: order.customer },
      device: order.device,
      kind: job.kind,
      vendor,
      destination: job.destination_note,
      sentOn: job.sent_on,
      expectedOn: job.expected_on,
      returnedOn: job.returned_on,
      packageNo: job.package_no,
      cost: job.cost,
      status: job.status,
      isLate:
        job.status === "sent" &&
        job.expected_on !== null &&
        job.expected_on < world.today(),
    };
  };

  /** Moves the job's work order by its flow, at its version now. */
  const move = (orderId: string, transition: string): void => {
    const { version: stored } = call<{ version: number }>(
      "workorder.work-order:get",
      orderId
    );
    call("workorder.transition", { id: orderId, version: stored, transition });
  };

  /** A job back: its day, its cost, the work order going on. */
  const bringBack = (
    job: JobRaw,
    returnedOn: string,
    cost: number | null
  ): JobRaw => {
    const back = rows.update(job.id, job.version, {
      status: "returned",
      returned_on: returnedOn,
      cost,
    });
    move(job.work_order_id, "resume");
    return back;
  };

  // The work order module's: every program has it, a file of fewer modules has no dispatch.
  if (world.isModuleOn("workorder"))
    world.registry.outputs.set("external-dispatch", {
      code: "external-dispatch",
      module: "workorder",
      layouts: { A5: EXTERNAL_DISPATCH_TEMPLATE },
      data: (jobId, company) => {
        const job = shown(requiredJob(jobId));
        return {
          company,
          document: { title: "DIŞ SERVİS SEVK FİŞİ", subtitle: job.dispatchNo },
          workOrderLabel: `${world.term("workOrder")} no`,
          objectLabel: world.term("object"),
          job: {
            ...job,
            kindLabel:
              job.kind === "branch_transfer"
                ? "Başka şubeye gönderim"
                : "Dış servise onarım",
            vendorName: job.vendor?.name ?? "",
          },
        };
      },
    });

  return operationTable(world, "workorder", {
    "workorder.external.list": operation({
      input: z
        .object({
          tab: z.enum(["sent", "returned", "all"]),
          workOrder: id.optional(),
          search: z.string().default(""),
          offset: z.number().int().min(0).default(0),
          limit: z.number().int().min(1).max(1000).default(200),
        })
        .default({ tab: "sent", search: "", offset: 0, limit: 200 }),
      run: ({ tab, workOrder, search, offset, limit }) => {
        const where = (statuses: readonly string[]) =>
          allOf([
            { sql: "j.deleted_at IS NULL", params: [] },
            workOrder === undefined
              ? { sql: "", params: [] }
              : { sql: "j.work_order_id = ?", params: [workOrder] },
            searchClause(
              "(j.dispatch_no || ' ' || j.package_no || ' ' || j.destination_note || ' ' || w.search)",
              search
            ),
            inClause("j.status", statuses),
          ]);
        const from =
          "service_external_job j JOIN workorder_work_order w ON w.id = j.work_order_id";
        const page = readPage<{ id: string }>(db, {
          select: "j.id AS id",
          from,
          where: where(TABS[tab] as readonly string[]),
          orderBy: "j.sent_on DESC, j.dispatch_key DESC",
          offset,
          limit,
        });
        const counts = Object.fromEntries(
          Object.entries(TABS).map(([key, statuses]) => {
            const clause = where(statuses);
            return [
              key,
              (
                db
                  .prepare(
                    `SELECT COUNT(*) AS n FROM ${from} WHERE ${clause.sql}`
                  )
                  .get(...(clause.params as never[])) as { n: number }
              ).n,
            ];
          })
        );
        return {
          rows: page.rows.map((row) => shown(requiredJob(row.id))),
          total: page.total,
          counts,
        };
      },
    }),
    "workorder.external.send": operation({
      input: z.object({
        workOrder: id,
        kind: z
          .enum(["external_repair", "branch_transfer"])
          .default("external_repair"),
        vendor: id.optional(),
        destination: z.string().trim().max(500).default(""),
        expectedOn: day.optional(),
        packageNo: z.string().trim().max(100).default(""),
      }),
      undo: "Dış servise gönderildi",
      run: (input) => {
        if (input.vendor === undefined && input.destination === "")
          throw serviceError("INVALID", world.texts.externalWhere, {
            fields: [{ field: "vendor", message: world.texts.externalWhere }],
            details: { reason: "externalWhere" },
          });
        // The work order goes to "Dış serviste" first: only work in hand is sent out.
        move(input.workOrder, "send_external");
        const number = sequences.next(EXTERNAL_SERIES.key, {
          prefix: EXTERNAL_SERIES.prefix,
          width: EXTERNAL_SERIES.width,
          node: false,
        });
        const job = rows.insert({
          dispatch_no: number.text,
          dispatch_key: uniqueKey(number.text),
          work_order_id: input.workOrder,
          kind: input.kind,
          vendor_account_id: input.vendor ?? null,
          destination_note: input.destination,
          sent_on: world.today(),
          expected_on: input.expectedOn ?? null,
          returned_on: null,
          package_no: input.packageNo,
          shipment_ref: null,
          cost: null,
          currency: "TRY",
          rate: null,
          rate_date: null,
          status: "sent",
        });
        return { id: job.id, dispatchNo: job.dispatch_no };
      },
    }),
    "workorder.external.return": operation({
      input: z.object({
        id,
        version,
        returnedOn: day.optional(),
        cost: z.number().int().min(0).optional(),
        // What the customer pays for it, as a line of the work order (none: not charged).
        price: z.number().int().min(0).optional(),
        vatRate: z.number().int().min(0).max(10_000).default(2000),
      }),
      undo: "Dış servisten döndü",
      run: ({
        id: jobId,
        version: stored,
        returnedOn,
        cost,
        price,
        vatRate,
      }) => {
        const job = bringBack(
          outJob(jobId, stored),
          returnedOn ?? world.today(),
          cost ?? null
        );
        if (price !== undefined && price > 0)
          call("workorder.line.add", {
            workOrder: job.work_order_id,
            kind: "external_service",
            description: `Dış servis (${job.dispatch_no})`,
            quantity: 10_000,
            unitPrice: price * 100,
            vatRate,
            ...(cost === undefined ? {} : { unitCost: cost * 100 }),
          });
        return { version: job.version };
      },
    }),
    "workorder.external.cancel": operation({
      input: z.object({ id, version }),
      undo: "Dış servis gönderimi iptal edildi",
      run: ({ id: jobId, version: stored }) => {
        const job = rows.update(jobId, outJob(jobId, stored).version, {
          status: "cancelled",
        });
        move(job.work_order_id, "resume");
        return { version: job.version };
      },
    }),
    "workorder.external.receivePackage": operation({
      input: z.object({
        packageNo: z.string().trim().min(1),
        codes: z.array(z.string().trim().min(1)).max(500),
      }),
      undo: "Paket teslim alındı",
      run: ({ packageNo, codes }) => {
        // A label is the work order's number or the dispatch's, as the scanner reads it.
        const scanned = new Set(codes.map(uniqueKey));
        const inPackage = rows.list({
          where: "package_no = ? AND status = 'sent'",
          params: [packageNo] as never,
          orderBy: "dispatch_key",
        });
        if (inPackage.length === 0)
          notFound(world, "packageNo", "packageNotFound");
        const received: string[] = [];
        const missing: string[] = [];
        for (const job of inPackage) {
          const code = (
            db
              .prepare("SELECT code_key FROM workorder_work_order WHERE id = ?")
              .get(job.work_order_id) as { code_key: string }
          ).code_key;
          if (scanned.has(code) || scanned.has(uniqueKey(job.dispatch_no))) {
            bringBack(job, world.today(), job.cost);
            received.push(job.dispatch_no);
          } else missing.push(job.dispatch_no);
        }
        return { received, missing };
      },
    }),
  });
};

export type { ExternalRow };
export { externalOperations };
