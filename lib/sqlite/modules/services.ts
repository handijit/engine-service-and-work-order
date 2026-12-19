import type { ProductDetail } from "@handijitcom/domain-product";
import { systemUnitId } from "@handijitcom/domain-product/sqlite";
import {
  MODEL_CODE_KIND,
  modelFits,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation } from "../operation";
import type { OperationSpec } from "../operation";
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
  readonly vatRate: number;
  /** "Yapılan işler": the labour line's description by default. */
  readonly description: string;
  readonly workHours: number | null;
  /** The device model it is priced for (Model fiyatları, a product code); null for any model. */
  readonly model: string | null;
  /** The quality class of the repair's part (`catalog.qualityClasses`); null for none. */
  readonly qualityClass: string | null;
  /** Its own support period in days, over its class's; null for the class's. */
  readonly supportDays: number | null;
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

/** A price with VAT as the line's net price (`Price4`): the line adds its VAT. */
const netOf = (gross: number, vatRate: number): number =>
  Math.round((gross * 10_000) / (10_000 + vatRate));

/**
 * Hizmetler (ux/oto-servis.md 1.11): the shop's services on domain-product's service card (kind
 * `service`, its price with VAT, its kind of work, hours and parts, domain-product 2.3), listed,
 * read, saved and removed; its code is the program's (`H-000001`). Picked in Kalem ekle's
 * İşçilik, a service fills the labour line and adds one part line per part
 * (`workorder.line.addService`).
 */
const serviceOperations = (
  world: ServiceWorld
): Record<string, OperationSpec> => {
  const { product } = world.services;
  const db = world.engine.context.db;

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
    description: card.description,
    workHours: card.workHours,
    model:
      card.codes.find((code) => code.kind === MODEL_CODE_KIND)?.code ?? null,
    qualityClass: card.qualityClass,
    supportDays: card.supportDays,
    parts: card.components.map((component) => {
      const part = db
        .prepare(
          "SELECT code, name, status, deleted_at FROM product_product WHERE id = ?"
        )
        .get(component.productId) as {
        code: string;
        name: string;
        status: string;
        deleted_at: string | null;
      };
      return {
        product: component.productId,
        code: part.code,
        name: part.name,
        quantity: component.quantity,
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

  /** The next free service code: H-000001 after the highest H- number in the file. */
  const nextCode = (): string => {
    const row = db
      .prepare(
        `SELECT MAX(CAST(SUBSTR(code, 3) AS INTEGER)) AS last FROM product_product
          WHERE code GLOB 'H-[0-9]*'`
      )
      .get() as { last: number | null };
    return `H-${String((row.last ?? 0) + 1).padStart(6, "0")}`;
  };

  return {
    "catalog.service.list": operation({
      input: z
        .object({
          search: z.string().optional(),
          // A work order's device name: the prices of its model come first, marked `fits`.
          device: z.string().optional(),
        })
        .optional(),
      run: (input) => {
        const query = (input?.search ?? "").trim().toLocaleLowerCase("tr-TR");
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
              query === "" ||
              [
                row.name,
                row.code,
                row.workTypeName ?? "",
                row.model ?? "",
              ].some((text) => text.toLocaleLowerCase("tr-TR").includes(query))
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
    "catalog.service.get": operation({
      input: z.object({ id }),
      run: ({ id: serviceId }) => viewOf(serviceOf(serviceId)),
    }),
    "catalog.service.save": operation({
      input: z.object({
        id: id.optional(),
        version: version.optional(),
        name: z.string().trim().min(1, "Hizmetin adını yazın."),
        workType: z.string().nullable().optional(),
        price: z.number().int().min(0),
        vatRate: z.number().int().min(0).max(10_000),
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
      }),
      undo: "Hizmet kaydedildi",
      run: (input) => {
        const before = input.id === undefined ? null : serviceOf(input.id);
        // The device model is the card's one model code; the others of its codes stay.
        const model = input.model ?? "";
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
          qualityClass: (input.qualityClass ?? null) as never,
          supportDays: input.supportDays ?? null,
          name: input.name,
          kind: "service" as const,
          vatRate: input.vatRate as never,
          priceIncludesVat: true,
          workType: input.workType ?? null,
          workHours: input.workHours ?? null,
          description: input.description ?? "",
          components: (input.parts ?? []).map((part) => ({
            productId: part.product as never,
            quantity: part.quantity,
          })),
        };
        if (before === null)
          return product.products.save({
            id: null,
            code: nextCode(),
            baseUnitId: systemUnitId("adet"),
            ...common,
            variants: [
              {
                id: null,
                key: "default",
                sku: nextCode(),
                salePrice: input.price as never,
              },
            ],
          });
        return product.products.save({
          ...before,
          version: input.version ?? before.version,
          ...common,
          variants: before.variants.map((variant) => ({
            ...variant,
            salePrice: input.price as never,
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
        product.products.remove([serviceId as never]);
        return {};
      },
    }),
  };
};

export type { ServiceView };
export { netOf, serviceOperations };
