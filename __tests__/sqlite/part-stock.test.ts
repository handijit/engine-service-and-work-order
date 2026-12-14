import { createDataContext } from "@handijitcom/data/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  orderAndReceive,
  orderSetup,
  partCard,
  partLine,
} from "../support/parts";
import { save, SLOW, valueOf, writer } from "../support/world";

type Options = {
  tracking: string;
  serials: { serialNo: string }[];
  sources: {
    lot: string | null;
    expiresOn: string | null;
    location: string | null;
  }[];
};

// A part line's stock as the work order reads it (`parts.line.stockOptions`): the serials free
// in its warehouse (one fitted elsewhere is not offered) and where a lot-tracked quantity comes
// from; the head of an order on a vehicle with its last meter reading.
describe("a part line's stock and a vehicle's work order head", () => {
  it(
    "offers the free serials, the lot a quantity comes from, and reads the vehicle and its kilometre",
    () => {
      const world = createTestWorld();
      try {
        const { type, account } = orderSetup(world);
        const supplier = save(world, "party.account", {
          name: "Yedek Parça A",
          kind: "corporate",
        });
        const serialCard = partCard(world, "ALT", { tracking: "serial" });
        const lotCard = partCard(world, "YAG", { tracking: "lot" });
        const plainCard = partCard(world, "BUJ");
        orderAndReceive(
          world,
          [{ supplier: supplier.id, product: serialCard.id, quantity: 20_000 }],
          ["S1", "S2"]
        );

        const db = writer(world);
        const stock = createStockService(createDataContext(db));
        const main = stock.warehouses.list().find((row) => row.code === "ANA");
        // A second warehouse: a line in the main one sees what the other holds apart.
        stock.warehouses.save({ id: null, code: "YAN", name: "Yan depo" });
        const plain = (
          db
            .prepare("SELECT id FROM product_variant WHERE product_id = ?")
            .get(String(plainCard.id)) as { id: string }
        ).id as never;
        const variant = (
          db
            .prepare("SELECT id FROM product_variant WHERE product_id = ?")
            .get(String(lotCard.id)) as { id: string }
        ).id as never;
        stock.post({ type: "test.seed", id: "1" } as never, [
          {
            variantId: variant,
            warehouseId: main?.id as never,
            locationId: stock.locations.save({
              id: null,
              warehouseId: main?.id as never,
              code: "A-01",
            }),
            lotId: stock.lots.getOrCreate({
              productId: lotCard.id as never,
              lotNo: "L-26",
              expiresOn: "2027-06-30",
            }),
            direction: 1,
            quantity: 20_000 as never,
            unitCost: 4_000_000 as never,
            kind: "receipt",
          },
          {
            variantId: plain,
            warehouseId: main?.id as never,
            direction: 1,
            quantity: 10_000 as never,
            unitCost: 4_000_000 as never,
            kind: "receipt",
          },
        ]);
        db.close();

        const car = save(world, "vehicle.profile", {
          plate: "34 abc 123",
          make: "Fiat",
          model: "Egea",
          owner: account.id,
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
          object: car.object,
        });
        valueOf(
          world.call("asset.meter.post", { object: car.object, value: 48_250 })
        );
        const head = valueOf<{
          vehicle: { make: string } | null;
          meter: { value: number } | null;
          object: { code: string };
        }>(world.call("workorder.head", { id: order.id }));
        expect(head.vehicle?.make).toBe("Fiat");
        expect(head.meter?.value).toBe(48_250);

        const other = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        const otherLine = partLine(
          world,
          String(other.id),
          String(serialCard.id),
          10_000
        );
        valueOf(
          world.call("parts.serial.assign", {
            line: otherLine,
            version: 1,
            serialNo: "S2",
          })
        );
        const serialLine = partLine(
          world,
          String(order.id),
          String(serialCard.id),
          10_000
        );
        const serials = valueOf<Options>(
          world.call("parts.line.stockOptions", { line: serialLine })
        );
        expect(serials.serials.map((row) => row.serialNo)).toEqual(["S1"]);

        const lotLine = partLine(
          world,
          String(order.id),
          String(lotCard.id),
          10_000
        );
        const lots = valueOf<Options>(
          world.call("parts.line.stockOptions", { line: lotLine })
        );
        expect(lots.sources[0]).toMatchObject({
          lot: "L-26",
          expiresOn: "2027-06-30",
          location: "A-01",
        });
        const plainLine = partLine(
          world,
          String(order.id),
          String(plainCard.id),
          10_000
        );
        const plainStock = valueOf<
          Options & { warehouses: { code: string; available: number }[] }
        >(world.call("parts.line.stockOptions", { line: plainLine }));
        expect(plainStock.sources[0]).toMatchObject({
          lot: null,
          location: null,
        });
        expect(
          plainStock.warehouses.find((row) => row.code === "YAN")?.available
        ).toBe(0);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
