import { newId } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { costOf } from "../cost";
import { operation } from "../operation";
import type { OperationSpec } from "../operation";
import { SERVICE_TABLE } from "../schema";
import { CORRECTION_KIND, CORRECTION_SOURCE } from "../stock-kinds";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

const id = z.string().min(1);

type Held = {
  readonly warehouse: string;
  /** The shelf's id; `""` for the stock on no shelf. */
  readonly location: string;
  readonly quantity: number;
};

/**
 * What a correction moves on each place, so that they add up to `difference`: a place below zero is
 * filled first and the rest is the part's own place's; what is missing leaves the part's own place
 * first, then the others, none of them below zero.
 */
const spread = (
  held: readonly Held[],
  home: Pick<Held, "warehouse" | "location">,
  difference: number
): readonly Held[] => {
  const isHome = (place: Pick<Held, "warehouse" | "location">): boolean =>
    place.warehouse === home.warehouse && place.location === home.location;
  const places = [
    held.find(isHome) ?? { ...home, quantity: 0 },
    ...held.filter((place) => !isHome(place)),
  ];
  let left = difference;
  const moves = places.map((place) => {
    const room =
      difference > 0
        ? Math.min(left, Math.max(0, -place.quantity))
        : Math.max(left, Math.min(0, -place.quantity));
    left -= room;
    return { ...place, quantity: room };
  });
  return moves
    .map((move, index) =>
      index === 0 ? { ...move, quantity: move.quantity + left } : move
    )
    .filter((move) => move.quantity !== 0);
};

/**
 * Stok düzeltmesi: the quantity counted on the shelf, written over what the program shows. The
 * difference is a movement of today at the part's own cost; no till, account or purchase is
 * touched. It is taken back by a movement of the day that is done, so a past day never changes.
 */
const stockCorrectionOperations = (
  world: ServiceWorld,
  mainWarehouse: () => string
): Record<string, OperationSpec> => {
  const { product, stock, workOrders } = world.services;
  const { data, db } = world.engine.context;
  const notes = createStore<{
    readonly id: string;
    readonly version: number;
    readonly correction_id: string;
    readonly note: string;
  }>(data, SERVICE_TABLE.service_stock_correction_note);

  /** What a correction's movement is of. */
  const correctionOf = (movementId: string) => {
    const row = db
      .prepare(
        `SELECT source_id AS source, variant_id AS variant, warehouse_id AS warehouse
           FROM stock_movement WHERE id = ? AND source_type = ?`
      )
      .get(movementId, CORRECTION_SOURCE) as
      { source: string; variant: string; warehouse: string } | undefined;
    return row ?? notFound(world, "stockMovement", "correctionNotFound");
  };

  return {
    "parts.stock.count": operation({
      input: z.object({
        product: id,
        /** What is on the shelf (`Qty4`). */
        counted: z.number().int().min(0),
        /** What the screen showed: a part used since then is not written over. */
        seen: z.number().int(),
        /** One shelf of the part's (`location` null: on no shelf); left out, all it holds. */
        place: z.object({ warehouse: id, location: id.nullable() }).optional(),
      }),
      write: true,
      run: ({ product: productId, counted, seen, place }) => {
        const card =
          product.products.get(productId) ??
          notFound(world, "product", "productNotFound");
        if (!card.trackStock)
          throw serviceError("WRONG_STATUS", world.texts.partNotStocked, {
            details: { reason: "partNotStocked" },
          });
        if (card.tracking !== "none")
          throw serviceError("WRONG_STATUS", world.texts.partCountTracked, {
            details: { reason: "partTracked" },
          });
        const variant = card.variants[0] as {
          id: string;
          purchasePrice: number | null;
        };
        const held = db
          .prepare(
            `SELECT b.warehouse_id AS warehouse, b.location_key AS location, SUM(b.quantity) AS quantity
               FROM stock_balance b JOIN stock_warehouse w ON w.id = b.warehouse_id
              WHERE b.variant_id = ? AND w.kind <> 'virtual'
              GROUP BY 1, 2 ORDER BY w.sort, w.code, 2`
          )
          .all(variant.id) as Held[];
        const asked =
          place === undefined
            ? held
            : held.filter(
                (each) =>
                  each.warehouse === place.warehouse &&
                  each.location === (place.location ?? "")
              );
        const onHand = asked.reduce((sum, each) => sum + each.quantity, 0);
        if (onHand !== seen)
          throw serviceError("CONFLICT", world.texts.stockMoved, {
            details: { reason: "stockMoved" },
          });
        if (counted === onHand) return { movements: [], difference: 0 };
        const warehouse = place?.warehouse ?? mainWarehouse();
        const home = {
          warehouse,
          location:
            (place === undefined
              ? stock.policies.get(variant.id as never, warehouse as never)
                  ?.defaultLocationId
              : place.location) ?? "",
        };
        const { average } = (db
          .prepare(
            "SELECT avg_cost AS average FROM stock_item_cost WHERE variant_id = ?"
          )
          .get(variant.id) as { average: number } | undefined) ?? {
          average: 0,
        };
        const written = stock.post(
          { type: CORRECTION_SOURCE, id: newId() } as never,
          spread(asked, home, counted - onHand).map((move) => ({
            variantId: variant.id as never,
            warehouseId: move.warehouse as never,
            locationId: (move.location === "" ? null : move.location) as never,
            direction: move.quantity > 0 ? (1 as const) : (-1 as const),
            quantity: Math.abs(move.quantity) as never,
            kind: CORRECTION_KIND,
            // At the cost of what is held, which stays; a part never costed takes its card's price.
            unitCost: costOf(
              average === 0 ? variant.purchasePrice : average
            ) as never,
            isManual: true,
          })),
          { allowNegative: true }
        );
        // A line waiting for this part reserves what was found (S07).
        if (counted > onHand)
          for (const each of new Set([warehouse, mainWarehouse()]))
            workOrders.retryReservations({
              itemId: variant.id,
              warehouseId: each,
            });
        return { movements: written, difference: counted - onHand };
      },
    }),
    "parts.stock.takeBack": operation({
      input: z.object({ movement: id }),
      write: true,
      run: ({ movement }) => {
        const row = correctionOf(movement);
        const written = stock.reverse(
          { type: CORRECTION_SOURCE, id: row.source } as never,
          { allowNegative: true }
        );
        if (written.length === 0)
          throw serviceError("WRONG_STATUS", world.texts.correctionTakenBack, {
            details: { reason: "correctionTakenBack" },
          });
        workOrders.retryReservations({
          itemId: row.variant,
          warehouseId: row.warehouse,
        });
        return { movements: written };
      },
    }),
    // Not: why it was corrected, if somebody wants to say; kept beside the movements, which never change.
    "parts.stock.note": operation({
      input: z.object({ movement: id, note: z.string().trim().max(200) }),
      write: true,
      run: ({ movement, note }) => {
        const { source } = correctionOf(movement);
        const [kept] = notes.list({
          where: "correction_id = ?",
          params: [source],
        });
        if (kept === undefined) {
          if (note !== "") notes.insert({ correction_id: source, note });
        } else if (note === "") notes.remove(kept.id, kept.version);
        else notes.update(kept.id, kept.version, { note });
        return {};
      },
    }),
  };
};

export { stockCorrectionOperations };
