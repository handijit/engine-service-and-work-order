import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { step } from "../support/parts";
import {
  deliver,
  refusalOf,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";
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
  });
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account: owner.id,
    object: car.object,
  });
  const line = valueOf<string>(
    world.call("workorder.line.add", {
      workOrder: order.id,
      kind: "service",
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
          payable: 10_000,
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
      setLabour(world, empty.id, {
        unitPrice: 500_000,
        workDone: "Arıza tespiti",
      });
      const [bare] = proformaOf(empty.id);
      expect(
        valueOf<{ html: string }>(
          world.call("outputs.render", { output: "proforma", record: bare })
        ).html
      ).toContain("İşçilik");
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
      deliver(world, order.id, { vatIncluded: false });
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

  it(
    "comes to the job's total and its debt to the kuruş, its printed lines to its subtotal",
    () => {
      const { order } = openOrder();
      // Prices with their VAT in them that no kuruş divides evenly.
      for (const [quantity, unitPrice] of [
        [15_000, 7_115_713],
        [10_000, 7_936_129],
        [25_000, 1_454_657],
      ])
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "part",
            description: "Parça",
            quantity,
            unitPrice,
          })
        );
      const [id] = proformaOf(order.id);
      const { total } = rowOf(world.call("workorder.work-order:get", order.id));
      expect(listOf(order.id)[0]?.payable).toBe(total);
      expect(
        world.read(
          `SELECT SUM(amount) AS debt FROM party_movement WHERE source_id = ? AND side = 'debit'
             AND reversed_by IS NULL AND reversal_of IS NULL`,
          order.id
        )
      ).toEqual([{ debt: total }]);
      const { html } = valueOf<{ html: string }>(
        world.call("outputs.render", { output: "proforma", record: id })
      );
      const kurus = (pattern: RegExp): number[] =>
        [...html.matchAll(pattern)].map((found) =>
          Number((found[1] as string).replace(/\D/g, ""))
        );
      const [subtotal, vat, gross] = kurus(
        /<tr><td>(?:Ara toplam|KDV|Genel toplam[^<]*)<\/td><td class="num">([^<]*)</g
      ) as [number, number, number];
      const lines = kurus(
        /<tr><td>\d+<\/td>.*?<td class="num">([^<]*)<\/td><\/tr>/g
      );
      expect(lines).toHaveLength(4);
      expect(lines.reduce((sum, amount) => sum + amount, 0)).toBe(subtotal);
      expect(subtotal + vat).toBe(gross);
      expect(gross).toBe(total);
    },
    SLOW
  );
});
