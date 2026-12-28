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

// The head of an order on a vehicle, with its last meter reading; a serial given to a line.
describe("a vehicle's work order head and a line's serial", () => {
  it(
    "reads the vehicle and its kilometre and gives a line its serial",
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
          world.call("workorder.change", {
            workOrder: order.id,
            meter: 48_250,
          })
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
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
