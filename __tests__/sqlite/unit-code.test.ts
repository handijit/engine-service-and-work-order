import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { orderSetup, partLine } from "../support/parts";
import { save, SLOW, valueOf, writer } from "../support/world";

it(
  "a part sold by the metre is metres on the job, a written one pieces",
  () => {
    const world = createTestWorld();
    const { type, account } = orderSetup(world);
    const order = save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
    }).id;
    const pipe = save(world, "catalog.product", {
      code: "BORU",
      name: "Bakır boru",
      kind: "stock",
      unit: "m",
      sale_price: 1_000_000,
    }).id;
    partLine(world, order, pipe, 50_000);
    valueOf(
      world.call("workorder.line.add", {
        workOrder: order,
        description: "Dirsek",
        unitPrice: 100_000,
        quantity: 20_000,
      })
    );
    const db = writer(world);
    const units = db
      .prepare("SELECT unit_code FROM workorder_line ORDER BY description")
      .all()
      .map((row) => row.unit_code);
    db.close();
    expect(units).toEqual(["MTR", "C62"]);
    world.close();
  },
  SLOW
);
