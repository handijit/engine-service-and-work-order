import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { expect, it } from "vitest";

import { orderSetup, step } from "../support/parts";
import { rowOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

type Page = { rows: Row[]; total: number };

// The parts of a list the screens once stopped at. A record behind each still shows.
const OBJECTS = 500;
const INVOICES = 300;
const APPOINTMENTS = 200;

it(
  "opens the object behind the 500 visited last",
  () => {
    const world = createTestWorld();
    const { account } = orderSetup(world);
    const type = save(world, "asset.type", { code: "tv", name: "TV" });
    const objects = Array.from({ length: OBJECTS + 1 }, (_, index) =>
      save(world, "asset.object", {
        type: type.id,
        code: `TV ${String(index)}`,
        name: "Televizyon",
        status: "active",
        owner: account.id,
      })
    );
    const page = valueOf<Page>(
      world.call("workorder.view.objects", { limit: OBJECTS })
    );
    expect(page.total).toBe(OBJECTS + 1);
    const shown = new Set(page.rows.map((row) => row.id));
    const hidden = objects.find((object) => !shown.has(object.id)) as Row;
    expect(
      valueOf<Page>(world.call("workorder.view.objects", { id: hidden.id }))
    ).toMatchObject({ rows: [{ id: hidden.id }], total: 1 });
    world.close();
  },
  SLOW
);

it(
  "lists and sums every unpaid invoice, not those among the last 300",
  () => {
    const world = createTestWorld();
    const { type, account } = orderSetup(world);
    const invoice = (owner: Row): Row => {
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: owner.id,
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
      ) as [string];
      const { version } = rowOf(world.call("billing.invoice:get", draft));
      valueOf(
        world.call("billing.invoice.issue", {
          invoices: [{ id: draft, version }],
        })
      );
      return rowOf(world.call("billing.invoice:get", draft));
    };
    const oldest = invoice(account);
    const other = save(world, "party.account", {
      name: "Mehmet Kaya",
      kind: "individual",
    });
    for (let index = 0; index < INVOICES; index += 1) invoice(other);
    const each = Number(oldest.open_amount);
    expect(each).toBeGreaterThan(0);

    const unpaid = valueOf<Page>(
      world.call("billing.invoice.unpaid", { limit: 1000 })
    );
    expect(unpaid.total).toBe(INVOICES + 1);
    expect(unpaid.rows.map((row) => row.id)).toContain(oldest.id);
    const total = each * (INVOICES + 1);
    expect(
      unpaid.rows.reduce((sum, row) => sum + Number(row.open_amount), 0)
    ).toBe(total);
    // Bugün's "Ödenmemiş alacaklar" and the debtors say the same money.
    expect(valueOf(world.call("billing.receivables", {}))).toMatchObject({
      count: 2,
      amount: total,
    });
    expect(
      valueOf<Page>(world.call("billing.debtors", {})).rows.reduce(
        (sum, row) => sum + Number(row.balance),
        0
      )
    ).toBe(total);
    // The account's statement has each of its invoices too.
    const statement = valueOf<{ rows: { document: string }[] }>(
      world.call("billing.statement", { account: other.id })
    );
    expect(
      statement.rows.filter((row) => row.document === "invoice")
    ).toHaveLength(INVOICES);
    world.close();
  },
  SLOW * 4
);

it(
  "shows the next appointment on top of 200 past ones",
  () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-11-12T09:00:00.000Z"),
    });
    const employee = save(world, "staff.employee", { name: "Usta" });
    const { id: resource } = save(world, "planning.resource", {
      name: "Usta",
      employee: employee.id,
    });
    const book = (date: string, hour: number): Row =>
      save(world, "planning.appointment", {
        starts_at: `${date}T${String(hour).padStart(2, "0")}:00`,
        ends_at: `${date}T${String(hour).padStart(2, "0")}:30`,
        resources: [resource],
      });
    for (let index = 0; index < APPOINTMENTS; index += 1) {
      const at = new Date(Date.UTC(2026, 9, 1 + Math.floor(index / 8)));
      book(at.toISOString().slice(0, 10), 9 + (index % 8));
    }
    const next = book("2026-11-13", 9);
    const page = world.call("planning.appointment:list", {}) as Page;
    expect(page.total).toBe(APPOINTMENTS + 1);
    expect(page.rows[0]?.id).toBe(next.id);
    world.close();
  },
  SLOW * 2
);
