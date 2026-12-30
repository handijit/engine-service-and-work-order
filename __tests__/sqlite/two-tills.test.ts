import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { orderSetup } from "../support/parts";
import { save, SLOW, valueOf, writer } from "../support/world";
import type { Row } from "../support/world";

type Summary = {
  session: { id: string };
  account: { id: string };
  expected: number;
};

it(
  "opens and closes the day of two lira tills and of two dollar tills",
  () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-11-12T09:00:00.000Z"),
    });
    const { account } = orderSetup(world);
    const collect = (amount: number, till?: string): unknown =>
      valueOf(
        world.call("billing.payment.collect", {
          account: account.id,
          amount,
          method: "cash",
          ...(till === undefined ? {} : { till }),
          accept: ["over_debt"],
        })
      );
    collect(10_000);
    const first = valueOf<Summary>(
      world.call("billing.cashSession.current", {})
    );
    const second = save(world, "billing.till", { name: "Ana kasa" });
    collect(3_000, second.id);
    // The wizard names no till: it stays with the one the day runs in.
    const unnamed = valueOf<Summary>(
      world.call("billing.cashSession.current", {})
    );
    expect(unnamed.session.id).toBe(first.session.id);
    // No screen opens a dollar till; the file may hold them all the same.
    const file = writer(world);
    const model = file
      .prepare("SELECT * FROM treasury_account WHERE id = ?")
      .get(second.id) as Record<string, string | number | null>;
    const dollars = ["Dolar 1", "Dolar 2"].map((name, index) => {
      const row = {
        ...model,
        id: `01a26e49-0000-7000-8000-00000000000${String(index)}`,
        name,
        code: null,
        currency: "USD",
      };
      const columns = Object.keys(row);
      file
        .prepare(
          `INSERT INTO treasury_account (${columns.join(", ")})
           VALUES (${columns.map(() => "?").join(", ")})`
        )
        .run(...Object.values(row));
      return row.id;
    });
    file.close();
    const tills = [first.account.id, second.id];
    for (const till of [...tills, ...dollars]) {
      if (valueOf(world.call("billing.cashSession.current", { till })) === null)
        valueOf(world.call("billing.cashSession.open", { till }));
      const open = valueOf<Summary>(
        world.call("billing.cashSession.current", { till })
      );
      expect(
        valueOf(
          world.call("billing.cashSession.close", {
            session: open.session.id,
            counted: open.expected,
          })
        )
      ).toMatchObject({ status: "closed", difference: 0 });
    }
    expect(
      valueOf<Row[]>(world.call("billing.cashSession.closed", {}))
    ).toHaveLength(4);
    // A day closed by mistake is open again.
    const [last] = valueOf<Row[]>(
      world.call("billing.cashSession.closed", {})
    ) as [Row];
    valueOf(world.call("billing.cashSession.reopen", { session: last.id }));
    expect(
      valueOf<Row[]>(world.call("billing.cashSession.closed", {}))
    ).toHaveLength(3);
    world.close();
  },
  SLOW
);

it("says what the tills and the banks hold, and leaves out a kind the program has none of", () => {
  const world = createTestWorld();
  const { account } = orderSetup(world);
  valueOf(
    world.call("billing.payment.collect", {
      account: account.id,
      amount: 10_000,
      method: "cash",
      accept: ["over_debt"],
    })
  );
  const { id } = save(world, "billing.till", { name: "Şirket kartı" });
  const file = writer(world);
  file
    .prepare("UPDATE treasury_account SET kind = 'credit_card' WHERE id = ?")
    .run(id);
  file.close();
  expect(valueOf(world.call("billing.cash.balances", {}))).toEqual({
    cash: 10_000,
    bank: 0,
    pos: 0,
  });
  world.close();
});
