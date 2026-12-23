import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import { rowOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

type Page = { rows: Row[]; total: number };

it(
  "finds what a long list leaves out: an object by its id, an old unpaid invoice, a movement",
  () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-11-12T09:00:00.000Z"),
    });
    const { type, account } = orderSetup(world);
    const unpaid = (input: object = {}): Page =>
      valueOf<Page>(world.call("billing.invoice.unpaid", input));
    expect(unpaid()).toEqual({ rows: [], total: 0 });
    const invoiceOf = (): Row => {
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      valueOf(
        world.call("workorder.line.add", {
          workOrder: order.id,
          kind: "labour",
          description: "Onarım",
          quantity: 10_000,
          unitPrice: 1_000_000,
          vatRate: 2000,
        })
      );
      step(world, order.id, "start");
      step(world, order.id, "complete");
      const [draft] = valueOf<string[]>(
        world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
      );
      const { version } = rowOf(
        world.call("billing.invoice:get", draft as string)
      );
      valueOf(
        world.call("billing.invoice.issue", {
          invoices: [{ id: draft, version }],
        })
      );
      return rowOf(world.call("billing.invoice:get", draft as string));
    };
    const [old, next] = [invoiceOf(), invoiceOf()] as [Row, Row];
    // The oldest debt is closed first: the first invoice is paid, the second stays.
    expect(unpaid().total).toBe(2);
    valueOf(
      world.call("billing.payment.collect", {
        account: account.id,
        amount: old.open_amount,
        method: "cash",
      })
    );
    expect(unpaid()).toMatchObject({ rows: [{ id: next.id }], total: 1 });
    expect(unpaid({ search: "yok böyle biri" }).total).toBe(0);
    expect(unpaid({ offset: 1 })).toEqual({ rows: [], total: 1 });

    const movements = (search: string): number =>
      valueOf<Page>(world.call("billing.movements", { search })).total;
    const name = String(account.name);
    expect(movements(name.toLocaleUpperCase("tr-TR"))).toBe(1);
    expect(movements("yok böyle biri")).toBe(0);

    const objectType = save(world, "asset.type", { code: "tv", name: "TV" });
    const [first] = ["TV 1", "TV 2"].map((code) =>
      save(world, "asset.object", {
        type: objectType.id,
        code,
        name: code,
        status: "active",
        owner: account.id,
      })
    ) as [Row];
    expect(
      valueOf<Page>(world.call("workorder.view.objects", { id: first.id }))
    ).toMatchObject({ rows: [{ id: first.id, code: "TV 1" }], total: 1 });
    world.close();
  },
  SLOW
);
