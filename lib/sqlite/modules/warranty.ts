import { uniqueKey } from "@handijitcom/data";
import { slugify } from "@handijitcom/tr";
import type { DataTable } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import { addMonths } from "@handijitcom/domain-asset";
import type { WorkOrderEvent } from "@handijitcom/domain-work-order";
import {
  BRAND_CLAIMS_TEMPLATE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import type { ServiceRefusalCode } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { SERVICE_TABLE } from "../schema";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

type BrandRaw = {
  id: string;
  version: number;
  name: string;
  warranty_months: number;
  account_id: string | null;
};

type ClaimRaw = {
  id: string;
  version: number;
  work_order_id: string;
  brand_id: string;
  period: string;
  amount: number | null;
  status: string;
  reported_at: string | null;
  note: string;
};

/** A claim as Marka hakedişi lists it and its printout reads it. */
type ClaimRow = {
  readonly id: string;
  readonly version: number;
  readonly brand: { readonly id: string; readonly name: string };
  readonly period: string;
  readonly workOrder: { readonly id: string; readonly code: string };
  /** A claimed job has been completed (a reopening keeps its day). */
  readonly completedOn: string;
  readonly customer: { readonly id: string; readonly name: string };
  readonly device: string;
  readonly serial: string;
  readonly complaint: string;
  readonly workDone: string;
  readonly amount: number;
  readonly status: string;
};

const id = z.string().min(1);
const period = z.string().regex(/^\d{4}-\d{2}$/);

/**
 * Güvence ve marka hakedişi (`warranty`, section 5.2 warranty; ux "Marka hakedişi"): a service
 * slip under the maker's warranty ("Garantili", the coverage `warranty` whose payer is the brand's
 * paying company) is not invoiced for its covered lines: when it is completed its claim is written
 * for the brand (`service_brand_claim`: the month, the covered lines' net), listed by month and
 * brand, printed and written to Excel as the brand's monthly list, marked reported, paid or
 * rejected. The warranty a device is under is suggested from its brand (the brand whose name
 * starts the device's) and its installation or sale day plus the brand's warranty months
 * (6502 sayılı Kanun m.56: at least two years from the delivery).
 */
const warrantyOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const { context } = world.engine;
  const db = context.db;
  const claims = createStore<ClaimRaw & Record<string, unknown>>(
    context.data,
    SERVICE_TABLE.service_brand_claim
  );
  const brands = createStore<BrandRaw & Record<string, unknown>>(
    context.data,
    SERVICE_TABLE.service_brand
  );

  /** Another module's record channel: its row, its refusal thrown. */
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
    return answer.row as T;
  };

  const requiredBrand = (brandId: string): BrandRaw =>
    brands.get(brandId) ?? notFound(world, "brand", "brandNotFound");

  /** The brand a warranty job's payer is (the brand's paying company), or none. */
  const brandOfOrder = (orderId: string): BrandRaw | null => {
    const row = db
      .prepare(
        `SELECT b.id AS id FROM workorder_coverage c
           JOIN service_brand b ON b.account_id = c.payer_account_id AND b.deleted_at IS NULL
          WHERE c.work_order_id = ? AND c.deleted_at IS NULL AND c.coverage_type = 'warranty'
          ORDER BY b.created_at LIMIT 1`
      )
      .get(orderId) as { id: string } | undefined;
    return row === undefined ? null : requiredBrand(row.id);
  };

  /** The covered lines' net of a work order (K, net of VAT, kuruş). */
  const coveredNet = (orderId: string): number =>
    world.services.workOrders
      .listLines({ workOrderId: orderId })
      .filter(
        (line) =>
          line.coverageIncluded &&
          (line.approvalStatus === "not_required" ||
            line.approvalStatus === "approved")
      )
      .reduce((total, line) => total + Number(line.net), 0);

  /** Writes (or writes again) a completed warranty job's claim for its brand. */
  const claim = (orderId: string): void => {
    const brand = brandOfOrder(orderId);
    if (brand === null) return;
    const amount = coveredNet(orderId);
    const month = world.today().slice(0, 7);
    const [stored] = claims.list({
      where: "work_order_id = ?",
      params: [orderId] as never,
    });
    if (stored === undefined)
      claims.insert({
        work_order_id: orderId,
        brand_id: brand.id,
        period: month,
        operation_code: "",
        amount,
        currency: "TRY",
        status: "ready",
        reported_at: null,
        note: "",
      });
    // A claim not reported yet follows the work done again (a reopened job completed anew).
    else if (stored.status === "ready")
      claims.update(stored.id, stored.version, {
        brand_id: brand.id,
        period: month,
        amount,
      });
  };

  if (world.isModuleOn("warranty"))
    context.events.on("workorder.work_order.transitioned", (raised) => {
      const event = raised as unknown as Extract<
        WorkOrderEvent,
        { type: "workorder.work_order.transitioned" }
      >;
      if (event.to === "completed") claim(event.workOrderId);
    });

  const shown = (raw: ClaimRaw): ClaimRow => {
    const order = db
      .prepare(
        `SELECT w.code AS code, w.completed_on AS completed_on, w.complaint AS complaint,
            w.work_done AS work_done, w.customer_account_id AS account, c.name AS customer,
            coalesce(o.name, '') AS device, coalesce(o.code, '') AS serial
          FROM workorder_work_order w
          JOIN party_account a ON a.id = w.customer_account_id
          JOIN party_contact c ON c.id = a.contact_id
          LEFT JOIN asset_object o ON o.id = w.object_id
          WHERE w.id = ?`
      )
      .get(raw.work_order_id) as {
      code: string;
      completed_on: string;
      complaint: string;
      work_done: string;
      account: string;
      customer: string;
      device: string;
      serial: string;
    };
    return {
      id: raw.id,
      version: raw.version,
      brand: { id: raw.brand_id, name: requiredBrand(raw.brand_id).name },
      period: raw.period,
      workOrder: { id: raw.work_order_id, code: order.code },
      completedOn: order.completed_on,
      customer: { id: order.account, name: order.customer },
      device: order.device,
      serial: order.serial,
      complaint: order.complaint,
      workDone: order.work_done,
      // A claim is written with its amount (the column is nullable for an imported one).
      amount: raw.amount as number,
      status: raw.status,
    };
  };

  /** The claims of a month, a brand's or every brand's. */
  const ofMonth = (month: string, brand?: string): ClaimRow[] =>
    claims
      .list({
        where:
          brand === undefined ? "period = ?" : "period = ? AND brand_id = ?",
        params: (brand === undefined ? [month] : [month, brand]) as never,
        orderBy: "created_at, id",
      })
      .map(shown);

  /** A month as the printouts write it ("Aralık 2026"). */
  const monthName = (month: string): string =>
    new Date(`${month}-15T12:00:00Z`).toLocaleDateString("tr-TR", {
      month: "long",
      year: "numeric",
    });

  if (world.isModuleOn("warranty"))
    world.registry.outputs.set("brand-claims", {
      code: "brand-claims",
      module: "warranty",
      layouts: { "A4-landscape": BRAND_CLAIMS_TEMPLATE },
      data: (brandId, company, params) => {
        const month = period.parse(params.period);
        const brand = requiredBrand(brandId);
        const rows = ofMonth(month, brand.id);
        return {
          company,
          document: {
            title: "MARKA HAKEDİŞ DÖKÜMÜ",
            subtitle: `${brand.name} · ${monthName(month)}`,
          },
          workOrderLabel: `${world.term("workOrder")} no`,
          objectLabel: world.term("object"),
          rows: rows.map((row, index) => ({
            ...row,
            position: index + 1,
          })),
          total: rows.reduce((sum, row) => sum + row.amount, 0),
        };
      },
      excel: (brandId, params) => {
        const month = period.parse(params.period);
        const brand = requiredBrand(brandId);
        const table: DataTable = {
          name: "Hakediş",
          columns: [
            { header: `${world.term("workOrder")} no` },
            { header: "Tamamlanma" },
            { header: "Müşteri", width: 24 },
            { header: world.term("object"), width: 24 },
            { header: "Seri no" },
            { header: "Şikâyet", width: 32 },
            { header: "Yapılan işlem", width: 32 },
            { header: "Tutar (KDV hariç)", kind: "money" },
          ],
          rows: ofMonth(month, brand.id).map((row) => [
            row.workOrder.code,
            row.completedOn,
            row.customer.name,
            row.device,
            row.serial,
            row.complaint,
            row.workDone,
            row.amount,
          ]),
        };
        return {
          fileName: `hakedis-${slugify(brand.name)}-${month}.xlsx`,
          tables: [table],
        };
      },
    });

  /** Claims by their ids, each at the status it may leave. */
  const mark = (
    ids: readonly string[],
    from: readonly string[],
    patch: Partial<ClaimRaw>
  ): number => {
    for (const claimId of ids) {
      const stored =
        claims.get(claimId) ?? notFound(world, "ids", "claimNotFound");
      if (!from.includes(stored.status))
        throw serviceError("WRONG_STATUS", world.texts.claimStatus, {
          details: { reason: "claimStatus" },
        });
      claims.update(stored.id, stored.version, patch);
    }
    return ids.length;
  };

  return operationTable(world, "warranty", {
    "warranty.suggest": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        const order = db
          .prepare(
            `SELECT o.name AS name, o.in_service_on AS since FROM workorder_work_order w
               LEFT JOIN asset_object o ON o.id = w.object_id WHERE w.id = ?`
          )
          .get(workOrder) as
          { name: string | null; since: string | null } | undefined;
        if (order === undefined)
          notFound(world, "workOrder", "workOrderNotFound");
        const { name, since } = order as {
          name: string | null;
          since: string | null;
        };
        // The brand whose name starts the device's ("Arçelik 9120 M" is an Arçelik).
        const key = uniqueKey(name ?? "");
        const brand =
          brands
            .list({ where: "active = 1", orderBy: "name_key" })
            .find(
              (each) =>
                key === uniqueKey(each.name) ||
                key.startsWith(`${uniqueKey(each.name)} `)
            ) ?? null;
        const endsOn =
          brand === null || since === null
            ? null
            : addMonths(since, brand.warranty_months);
        return {
          brand:
            brand === null
              ? null
              : {
                  id: brand.id,
                  name: brand.name,
                  months: brand.warranty_months,
                },
          since,
          endsOn,
          isCovered: endsOn !== null && world.today() <= endsOn,
        };
      },
    }),
    "warranty.coverage.set": operation({
      input: z.object({
        workOrder: id,
        version: z.number().int().min(1),
        brand: id.nullable(),
      }),
      undo: "Ödeme şekli değişti",
      run: ({ workOrder, version, brand: brandId }) => {
        if (brandId === null) {
          call("workorder.work-order:save", {
            id: workOrder,
            version,
            coverage_type: "paid",
            payer: null,
          });
          return {};
        }
        const brand = requiredBrand(brandId);
        // The brand's paying company (its hakediş carisi), made from its name the first time.
        const account =
          brand.account_id ??
          brands.update(brand.id, brand.version, {
            account_id: call<{ id: string }>("party.account:save", {
              name: brand.name,
              kind: "corporate",
            }).id,
          }).account_id;
        call("workorder.work-order:save", {
          id: workOrder,
          version,
          coverage_type: "warranty",
          payer: account,
        });
        return {};
      },
    }),
    "warranty.brandClaim.list": operation({
      input: z.object({ period, brand: id.optional() }),
      run: ({ period: month, brand }) => {
        const rows = ofMonth(month, brand);
        return {
          rows,
          total: rows.reduce((sum, row) => sum + row.amount, 0),
          brands: [
            ...new Map(rows.map((row) => [row.brand.id, row.brand])).values(),
          ],
        };
      },
    }),
    "warranty.brandClaim.reported": operation({
      input: z.object({ ids: z.array(id).min(1) }),
      undo: "Markaya bildirildi",
      run: ({ ids }) => ({
        marked: mark(ids, ["ready"], {
          status: "reported",
          reported_at: world.moment(),
        }),
      }),
    }),
    "warranty.brandClaim.paid": operation({
      input: z.object({ ids: z.array(id).min(1) }),
      undo: "Hakediş ödendi",
      run: ({ ids }) => ({
        marked: mark(ids, ["reported"], { status: "paid" }),
      }),
    }),
    "warranty.brandClaim.rejected": operation({
      input: z.object({
        ids: z.array(id).min(1),
        note: z.string().trim().min(1).max(500),
      }),
      undo: "Hakediş reddedildi",
      run: ({ ids, note }) => ({
        marked: mark(ids, ["ready", "reported"], { status: "rejected", note }),
      }),
    }),
  });
};

export type { ClaimRow };
export { warrantyOperations };
