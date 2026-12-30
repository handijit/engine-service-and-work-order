import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type Line = { type: string; label: string; no: string; description: string };

let now: number;
let world: TestWorld;
beforeEach(() => {
  now = Date.parse("2026-11-12T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
});
afterEach(() => world.close());

const statement = (account: string): Line[] =>
  valueOf<{ rows: Line[] }>(world.call("billing.statement", { account })).rows;
const nextDay = (): void => {
  now += 86_400_000;
};

describe("a statement's line", () => {
  it("names what was owed before the program", () => {
    const { id } = save(world, "party.account", {
      name: "Ayşe Yılmaz",
      kind: "individual",
      opening_balance: 50_000,
    });
    expect(statement(id)).toMatchObject([{ type: "Devir" }]);
  });

  it(
    "names a contract's fee taken back on a later day",
    () => {
      const { account } = orderSetup(world);
      valueOf(
        world.call("core.settings.save", {
          key: "maintenance.workTypes",
          value: ["ONR"],
        })
      );
      const car = save(world, "vehicle.profile", {
        plate: "34 SZ 100",
        owner: account.id,
      }).object as string;
      const { id } = valueOf<{ id: string }>(
        world.call("contract.save", {
          account: account.id,
          kind: "maintenance",
          startsOn: "2026-11-01",
          endsOn: "2027-10-31",
          amount: 100_000,
          paymentTerms: "monthly",
          objects: [car],
          frequency: "monthly",
        })
      );
      const contract = () =>
        valueOf<{ version: number; accruals: { id: string }[] }>(
          world.call("contract.get", { id })
        );
      valueOf(
        world.call("contract.activate", { id, version: contract().version })
      );
      valueOf(world.call("contract.accrual.run", { period: "2026-11" }));
      nextDay();
      valueOf(
        world.call("contract.accrual.remove", {
          id: contract().accruals[0]?.id,
        })
      );
      const [fee, back] = statement(account.id) as [Line, Line];
      expect(back.type).toBe(`${fee.type} iptali`);
    },
    SLOW
  );

  it("names what was paid to a supplier and taken back on a later day", () => {
    const { id: supplier } = valueOf<{ id: string }>(
      world.call("parts.supplier.open", { name: "Şen Yedek Parça" })
    );
    const { id: payment } = valueOf<{ id: string }>(
      world.call("parts.supplier.pay", {
        account: supplier,
        amount: 10_000,
        method: "cash",
        accept: ["insufficient_balance", "over_debt"],
      })
    );
    nextDay();
    valueOf(world.call("parts.supplier.payment.takeBack", { payment }));
    expect(statement(supplier).map(({ type }) => type)).toEqual([
      "Ödeme",
      "Ödeme iptali",
    ]);
  });

  it("keeps a delivered job whose only line is gone", () => {
    const { type, account } = orderSetup(world);
    const { id: job } = save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
    });
    const labour = setLabour(world, job, { unitPrice: 1_000_000 });
    deliver(world, job);
    nextDay();
    step(world, job, "reopen", "Yanlış iş");
    const { version } = valueOf<{ lines: { id: string; version: number }[] }>(
      world.call("workorder.line.list", { workOrder: job })
    ).lines.find(({ id }) => id === labour) as { version: number };
    valueOf(world.call("workorder.line.remove", { id: labour, version }));
    const { code } = rowOf(world.call("workorder.work-order:get", job));
    for (const line of statement(account.id))
      expect(line).toMatchObject({ no: code, description: "" });
  });

  it("says no more than it knows of a payment without its way", () => {
    const { account } = orderSetup(world);
    valueOf(
      world.call("billing.payment.collect", {
        account: account.id,
        amount: 10_000,
        method: "cash",
        accept: ["over_debt"],
      })
    );
    // As an earlier version wrote it.
    const file = writer(world);
    file.prepare("UPDATE treasury_movement SET method = NULL").run();
    file.close();
    expect(statement(account.id)).toMatchObject([
      { type: "Tahsilat", description: "" },
    ]);
  });
});
