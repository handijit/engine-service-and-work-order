import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { step } from "../support/parts";
import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

const MISSING = "01a26e49-0000-7000-8000-000000000000";

let world: TestWorld;
let now = Date.parse("2026-11-12T09:00:00.000Z");
beforeEach(() => {
  now = Date.parse("2026-11-12T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
});
afterEach(() => {
  world.close();
});

type Proforma = {
  id: string;
  number: string | null;
  date: string;
  validUntil: string | null;
  party: string;
  payable: number;
};

/** An open work order of a customer's car with one labour line. */
const openOrder = (): { owner: Row; order: Row; line: string } => {
  const owner = save(world, "party.account", {
    name: "Ahmet Demir",
    kind: "individual",
  });
  const car = save(world, "vehicle.profile", {
    plate: "34 ABC 123",
    owner: owner.id,
  });
  const type = save(world, "workorder.type", {
    code: "BAKIM",
    name: "Bakım",
    stage_set: "standart",
  });
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account: owner.id,
    object: car.object,
  });
  const line = valueOf<string>(
    world.call("workorder.line.add", {
      workOrder: order.id,
      kind: "labour",
      description: "Periyodik bakım",
      quantity: 10_000,
      unitPrice: 1_000_000,
      vatRate: 2000,
    })
  );
  return { owner, order, line };
};

const proformaOf = (order: string): string[] =>
  valueOf<string[]>(
    world.call("billing.proforma.fromWorkOrder", { workOrder: order })
  );
const listOf = (order: string): Proforma[] =>
  valueOf<Proforma[]>(
    world.call("billing.proforma.list", { workOrder: order })
  );

describe("billing: the proforma (ux/oto-servis.md 1.2)", () => {
  it(
    "offers an open work order's lines, posts no debt and prints the same one again",
    () => {
      const { owner, order, line } = openOrder();
      const owed = (): number =>
        valueOf<{ balance: number }>(
          world.call("billing.account.state", { account: owner.id })
        ).balance;
      const before = owed();
      const [first] = proformaOf(order.id);
      expect(owed()).toBe(before);
      expect(listOf(order.id)).toEqual([
        {
          id: first,
          number: expect.stringMatching(/^PRF/),
          date: "2026-11-12",
          validUntil: "2026-11-27",
          party: "Ahmet Demir",
          payable: 12_000,
        },
      ]);
      // The same lines, still valid: the same proforma.
      expect(proformaOf(order.id)).toEqual([first]);
      const html = valueOf<{ html: string }>(
        world.call("outputs.render", { output: "proforma", record: first })
      ).html;
      expect(html).toContain("Bu belge fatura değildir.");
      expect(html).toContain("Periyodik bakım");
      expect(html).toContain("34 ABC 123");
      expect(html).toContain("İş emri no");
      // A changed line: a new one.
      valueOf(
        world.call("workorder.line.update", {
          id: line,
          version: (
            valueOf<{ lines: { id: string; version: number }[] }>(
              world.call("workorder.line.list", { workOrder: order.id })
            ).lines[0] as { version: number }
          ).version,
          quantity: 20_000,
        })
      );
      const [second] = proformaOf(order.id);
      expect(second).not.toBe(first);
      // Past its day: a new one too.
      now = Date.parse("2026-12-20T09:00:00.000Z");
      const [third] = proformaOf(order.id);
      expect(third).not.toBe(second);
      expect(listOf(order.id)).toHaveLength(3);
      expect(owed()).toBe(before * 2);
    },
    SLOW
  );

  it(
    "refuses an order with nothing to offer, a closed one and what is no proforma",
    () => {
      const owner = save(world, "party.account", {
        name: "Boş İş",
        kind: "individual",
      });
      const type = save(world, "workorder.type", {
        code: "ONR",
        name: "Onarım",
        stage_set: "standart",
      });
      const empty = save(world, "workorder.work-order", {
        type: type.id,
        account: owner.id,
      });
      expect(
        refusalOf(
          world.call("billing.proforma.fromWorkOrder", { workOrder: empty.id })
        )
      ).toMatchObject({ code: "INVALID", reason: "proformaNoLines" });
      // An order without a vehicle: its proforma names none.
      valueOf(
        world.call("workorder.line.add", {
          workOrder: empty.id,
          kind: "labour",
          description: "Arıza tespiti",
          quantity: 10_000,
          unitPrice: 500_000,
          vatRate: 2000,
        })
      );
      const [bare] = proformaOf(empty.id);
      expect(
        valueOf<{ html: string }>(
          world.call("outputs.render", { output: "proforma", record: bare })
        ).html
      ).toContain("Arıza tespiti");
      step(world, empty.id, "cancel", "Müşteri vazgeçti");
      expect(
        refusalOf(
          world.call("billing.proforma.fromWorkOrder", { workOrder: empty.id })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "proformaClosed" });
      expect(
        refusalOf(
          world.call("billing.proforma.fromWorkOrder", { workOrder: MISSING })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
      expect(
        refusalOf(world.call("billing.proforma.list", { workOrder: MISSING }))
      ).toMatchObject({ code: "NOT_FOUND" });
      // An invoice is not a proforma.
      const { order } = openOrder();
      step(world, order.id, "start");
      step(world, order.id, "complete");
      const [invoice] = valueOf<string[]>(
        world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
      );
      expect(rowOf(world.call("billing.invoice:get", invoice))).toMatchObject({
        status: "draft",
      });
      expect(
        refusalOf(
          world.call("outputs.render", { output: "proforma", record: invoice })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "notProforma" });
    },
    SLOW
  );
});
