import { findsText } from "@handijitcom/engine-service-and-work-order";
import type { ProductDetail, ProductVat } from "@handijitcom/domain-product";
import { systemUnitId } from "@handijitcom/domain-product/sqlite";
import { createStore } from "@handijitcom/data/sqlite";
import {
  MODEL_CODE_KIND,
  modelFits,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { lineFigures } from "../finished-jobs";
import { operation } from "../operation";
import type { OperationSpec } from "../operation";
import { SERVICE_TABLE } from "../schema";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** A service of Hizmetler as its list and its page read it. */
type ServiceView = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly name: string;
  /** The work type's code (an oto servis `BAKIM`); null for none. */
  readonly workType: string | null;
  /** The work type's name; null for none. */
  readonly workTypeName: string | null;
  /** The price with VAT (`Price4`). */
  readonly price: number;
  /** The card's own rate (`Pct2`); null takes the company's. */
  readonly vatRate: number | null;
  /** Why its own rate is 0 % (GİB's code). */
  readonly exemption: string | null;
  /** The rate it sells with and where that comes from. */
  readonly vat: ProductVat;
  /** "Yapılan işler": what a job says of the work done once it is picked; empty for nothing. */
  readonly description: string;
  readonly workHours: number | null;
  /** The device model it is priced for (Model fiyatları, a product code); null for any model. */
  readonly model: string | null;
  /** The quality class of the repair's part (`catalog.qualityClasses`); null for none. */
  readonly qualityClass: string | null;
  /** Its own support period in days, over its class's; null for the class's. */
  readonly supportDays: number | null;
  /**
   * A montaj paketi (kombi servis): its price includes its parts up to their quantities; picked
   * on a work order, they come at no price and what is used beyond them is charged.
   */
  readonly isPackage: boolean;
  readonly parts: readonly {
    readonly product: string;
    readonly code: string;
    readonly name: string;
    readonly quantity: number;
    /** Deleted or made passive since: skipped when the service is picked. */
    readonly isGone: boolean;
  }[];
};

const id = z.string().min(1);
const version = z.number().int().min(1);

/**
 * Hizmetler (ux/oto-servis.md 1.11): the shop's services on domain-product's service card (kind
 * `service`, its price with VAT, its kind of work, hours and parts, domain-product 2.3), listed,
 * read, saved and removed; its code is the program's (`H-000001`). Picked on a job,
 * a service is a line by its name and price, with one part line per part
 * (`workorder.line.addService`).
 */
const serviceOperations = (
  world: ServiceWorld
): Record<string, OperationSpec> => {
  const { product } = world.services;
  const db = world.engine.context.db;
  const packages = createStore<{
    id: string;
    version: number;
    product_id: string;
  }>(world.engine.context.data, SERVICE_TABLE.service_package);

  const typeName = (code: string | null): string | null =>
    code === null
      ? null
      : ((
          db
            .prepare(
              "SELECT name FROM workorder_type WHERE code = ? AND deleted_at IS NULL"
            )
            .get(code) as { name: string } | undefined
        )?.name ?? code);

  const isPackage = (serviceId: string): boolean =>
    db
      .prepare(
        "SELECT 1 FROM service_package WHERE product_id = ? AND deleted_at IS NULL"
      )
      .get(serviceId) !== undefined;

  const viewOf = (card: ProductDetail): ServiceView => ({
    id: card.id,
    version: card.version,
    code: card.code,
    name: card.name,
    workType: card.workType,
    workTypeName: typeName(card.workType),
    // A service's one variant always carries its price (`catalog.service.save`).
    price: (card.variants[0] as { salePrice: number }).salePrice,
    vatRate: card.vatRate,
    exemption: card.exemptionCode,
    vat: card.vat.sale,
    description: card.description,
    workHours: card.workHours,
    model:
      card.codes.find((code) => code.kind === MODEL_CODE_KIND)?.code ?? null,
    qualityClass: card.qualityClass,
    supportDays: card.supportDays,
    isPackage: isPackage(card.id),
    parts: card.components.map((component) => {
      const part = db
        .prepare(
          `SELECT p.code AS code, p.name AS name, p.status AS status, p.deleted_at AS deleted_at,
             u.symbol AS unit
           FROM product_product p JOIN product_unit u ON u.id = p.base_unit_id WHERE p.id = ?`
        )
        .get(component.productId) as {
        code: string;
        name: string;
        status: string;
        deleted_at: string | null;
        unit: string;
      };
      return {
        product: component.productId,
        code: part.code,
        name: part.name,
        quantity: component.quantity,
        unit: part.unit,
        isGone: part.deleted_at !== null || part.status !== "active",
      };
    }),
  });

  const serviceOf = (serviceId: string): ProductDetail => {
    const card = product.products.get(serviceId as never);
    if (card === null || card.kind !== "service")
      notFound(world, "service", "serviceNotFound");
    return card as ProductDetail;
  };

  /**
   * The next free code of a service (`H-000001`) or a package (`MP-000001`) after the highest
   * number of its prefix in the file.
   */
  const nextCode = (prefix: "H" | "MP"): string => {
    const row = db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(code, ?) AS INTEGER)) AS last FROM product_product
          WHERE code GLOB ?`
      )
      .get(prefix.length + 2, `${prefix}-[0-9]*`) as { last: number | null };
    return `${prefix}-${String((row.last ?? 0) + 1).padStart(6, "0")}`;
  };

  return {
    "catalog.service.list": operation({
      input: z
        .object({
          search: z.string().optional(),
          // A work order's device name: the prices of its model come first, marked `fits`.
          device: z.string().optional(),
          /** Only the montaj paketleri (true), only the other services (false); left out, both. */
          packages: z.boolean().optional(),
        })
        .optional(),
      run: (input) => {
        const search = input?.search ?? "";
        const device = input?.device ?? "";
        const rows = (
          db
            .prepare(
              `SELECT id FROM product_product WHERE kind = 'service' AND deleted_at IS NULL
                 AND status = 'active' ORDER BY name_sort, id`
            )
            .all() as { id: string }[]
        )
          .map(({ id: serviceId }) => viewOf(serviceOf(serviceId)))
          .filter(
            (row) =>
              input?.packages === undefined || row.isPackage === input.packages
          )
          .filter((row) =>
            findsText([row.name, row.code, row.workTypeName, row.model], search)
          )
          .map((row) => ({
            ...row,
            fits: row.model !== null && modelFits(device, row.model),
          }));
        // The device's own model first, in the list's order otherwise (a stable sort).
        rows.sort((a, b) => Number(b.fits) - Number(a.fits));
        return { rows, total: rows.length };
      },
    }),
    // How often each was done this month, what it came to and when it was done last: read once for
    // the page, apart from the list a job's service is looked up in.
    "catalog.service.figures": operation({
      input: z.object({}).optional(),
      run: () => {
        const month = world.today().slice(0, 7);
        return [
          ...lineFigures(world, "service", [
            `${month}-01`,
            `${month}-31`,
          ]).values(),
        ];
      },
    }),
    "catalog.service.get": operation({
      input: z.object({ id }),
      run: ({ id: serviceId }) => viewOf(serviceOf(serviceId)),
    }),
    "catalog.service.save": operation({
      // A saved service keeps what is not given: a table's cell writes its own value alone.
      input: z.object({
        id: id.optional(),
        version: version.optional(),
        name: z.string().trim().min(1, "Hizmetin adını yazın.").optional(),
        workType: z.string().nullable().optional(),
        price: z.number().int().min(0).optional(),
        vatRate: z.number().int().min(0).max(10_000).nullable().optional(),
        exemption: z.string().nullable().optional(),
        description: z.string().optional(),
        workHours: z.number().int().min(1).max(999).nullable().optional(),
        parts: z
          .array(
            z.object({
              product: id,
              quantity: z.number().int().positive(),
            })
          )
          .max(100)
          .optional(),
        model: z.string().trim().max(80).nullable().optional(),
        qualityClass: z.string().min(1).nullable().optional(),
        supportDays: z.number().int().min(0).max(36_500).nullable().optional(),
        /** Its price includes its parts: a montaj paketi (its code `MP-`), a model price with its part. */
        isPackage: z.boolean().optional(),
      }),
      undo: "Hizmet kaydedildi",
      run: (input) => {
        const before = input.id === undefined ? null : serviceOf(input.id);
        const { name, vatRate, exemption, price } = {
          name: before?.name,
          vatRate: before?.vatRate ?? null,
          exemption: before?.exemptionCode ?? null,
          price: before?.variants[0]?.salePrice,
          ...input,
        };
        if (name === undefined || price === undefined)
          throw serviceError("INVALID", world.texts.serviceIncomplete, {
            details: { reason: "serviceIncomplete" },
          });
        // The device model is the card's one model code; the others of its codes stay.
        const model =
          input.model === undefined
            ? (before?.codes.find((code) => code.kind === MODEL_CODE_KIND)
                ?.code ?? "")
            : (input.model ?? "");
        const codes = [
          ...(model === ""
            ? []
            : [
                {
                  kind: MODEL_CODE_KIND,
                  code: model,
                  note: "",
                  accountId: null,
                },
              ]),
          ...(before?.codes ?? []).filter(
            (code) => code.kind !== MODEL_CODE_KIND
          ),
        ];
        const common = {
          codes: codes as never,
          qualityClass: (input.qualityClass === undefined
            ? (before?.qualityClass ?? null)
            : input.qualityClass) as never,
          supportDays:
            input.supportDays === undefined
              ? (before?.supportDays ?? null)
              : input.supportDays,
          name,
          kind: "service" as const,
          vatRate: vatRate as never,
          exemptionCode: vatRate === 0 ? exemption : null,
          priceIncludesVat: true,
          workType:
            input.workType === undefined
              ? (before?.workType ?? null)
              : input.workType,
          workHours:
            input.workHours === undefined
              ? (before?.workHours ?? null)
              : input.workHours,
          description: input.description ?? before?.description ?? "",
          components:
            input.parts === undefined
              ? (before?.components ?? [])
              : input.parts.map((part) => ({
                  productId: part.product as never,
                  quantity: part.quantity,
                })),
        };
        if (before === null) {
          const code = nextCode(
            input.isPackage === true && model === "" ? "MP" : "H"
          );
          const made = product.products.save({
            id: null,
            code,
            baseUnitId: systemUnitId("adet"),
            ...common,
            variants: [
              {
                id: null,
                key: "default",
                sku: code,
                salePrice: price as never,
              },
            ],
          });
          if (input.isPackage === true) packages.insert({ product_id: made });
          return made;
        }
        // A price that takes its part along from now on ("Stoktan düşecek parça").
        if (input.isPackage === true && !isPackage(before.id))
          packages.insert({ product_id: before.id });
        return product.products.save({
          ...before,
          version: input.version ?? before.version,
          ...common,
          variants: before.variants.map((variant) => ({
            ...variant,
            salePrice: price as never,
          })),
        } as never);
      },
    }),
    "catalog.service.remove": operation({
      input: z.object({ id, version }),
      undo: "Hizmet silindi",
      run: ({ id: serviceId, version: seen }) => {
        if (serviceOf(serviceId).version !== seen)
          throw serviceError("CONFLICT", world.texts.staleVersion, {
            details: { reason: "versionConflict" },
          });
        const [refused] = product.products.remove([serviceId as never]).skipped;
        if (refused !== undefined)
          throw serviceError("CONFLICT", refused.reason, {
            details: { reason: "productInUse" },
          });
        return {};
      },
    }),
  };
};

export type { ServiceView };
export { serviceOperations };
