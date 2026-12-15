import { readFileSync } from "node:fs";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { SLOW, valueOf } from "../support/world";

type Page<T> = { rows: T[]; total: number };

/** A screen's source (lib/react is measured in a built program; its shape is guarded here). */
const screen = (name: string): string =>
  readFileSync(new URL(`../../lib/react/${name}`, import.meta.url), "utf8");

// The owner's R5 (TASARIM §6, 15 Dec 2026), 7.1: a customer, a plate, a document number and a
// staff name shown on a screen open that record's page. The reads hand each the id it opens.
describe("R5: every reference is a link", () => {
  it(
    "hands the screens the id of each record they name",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load"));
        const orders = valueOf<
          Page<{ id: string; customerId: string | null; objectId: string }>
        >(world.call("workorder.view.list", { limit: 5 }));
        const order = orders.rows[0] as (typeof orders.rows)[number];
        const head = valueOf<{
          customer: { id: string };
          object: { id: string } | null;
        }>(world.call("workorder.head", { id: order.id }));
        expect(head.customer.id).toBe(order.customerId);
        expect(head.object?.id).toBe(order.objectId);

        const collections = valueOf<
          Page<{ customerId: string | null; customer: string }>
        >(world.call("workorder.view.collections", { limit: 50 }));
        expect(collections.rows.length).toBeGreaterThan(0);
        for (const row of collections.rows)
          if (row.customer !== "") expect(row.customerId).not.toBeNull();

        const movements = valueOf<
          Page<{ workOrder: string | null; workOrderId: string | null }>
        >(world.call("workorder.view.stockMovements", { limit: 300 }));
        const issued = movements.rows.filter((row) => row.workOrder !== null);
        expect(issued.length).toBeGreaterThan(0);
        for (const row of issued) {
          const code = world.read<{ code: string }>(
            "SELECT code FROM workorder_work_order WHERE id = ?",
            row.workOrderId as string
          )[0]?.code;
          expect(code).toBe(row.workOrder);
        }

        const staff = world.read<{ id: string }>(
          "SELECT id FROM employee_staff WHERE deleted_at IS NULL"
        );
        const prim = staff.flatMap(({ id }) =>
          valueOf<
            {
              workOrders: {
                reference: string;
                workOrderId: string | null;
              }[];
            }[]
          >(world.call("personnel.commission", { staff: id })).flatMap(
            (period) => period.workOrders
          )
        );
        expect(prim.length).toBeGreaterThan(0);

        for (const line of prim) {
          const code = world.read<{ code: string }>(
            "SELECT code FROM workorder_work_order WHERE id = ?",
            line.workOrderId as string
          )[0]?.code;
          expect(line.reference.startsWith(`${String(code)}`)).toBe(true);
        }
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it("draws each named record as a link on the screens", () => {
    // Lists: the work orders' vehicle and customer, a deferred line's work order.
    expect(screen("pages/work-orders.tsx")).toMatch(
      /open\("object", row\.objectId\)[\s\S]*open\("customer", row\.customerId\)[\s\S]*open\("work-order", row\.workOrderId\)/u
    );
    // The work order's Özet: Müşteri and the vehicle.
    expect(screen("pages/work-order.tsx")).toMatch(
      /open\("customer", head\.customer\.id\)[\s\S]*open\("object", head\.object\?\.id\)/u
    );
    // Invoices and collections, the invoice's Özet (Müşteri, İş emri).
    const billing = screen("pages/billing.tsx");
    expect(billing.match(/open\("customer", /gu)).toHaveLength(3);
    expect(billing).toMatch(/open\("work-order", invoice\.work_order\)/u);
    // The vehicles' customer, a customer's work orders' vehicle, the vehicle's customer.
    const customers = screen("pages/customers.tsx");
    expect(customers).toMatch(/open\("customer", row\.ownerId\)/u);
    expect(customers).toMatch(/open\("object", row\.objectId\)/u);
    expect(customers).toMatch(/open\("customer", object\.ownerId\)/u);
    // Stock movements' and the to-order lines' work order, the supplier orders' supplier.
    const parts = screen("pages/parts.tsx");
    expect(parts).toMatch(/open\("work-order", row\.workOrderId\)/u);
    expect(parts).toMatch(/open\("work-order", row\.workOrder\)/u);
    expect(parts).toMatch(/open\("customer", row\.account\)/u);
    // Personel: the prim's work orders, the month's ustas.
    const personnel = screen("pages/personnel.tsx");
    expect(personnel).toMatch(/open\("person", row\.staffId\)/u);
    expect(
      personnel.match(/open\("work-order", (row|order)\.workOrderId\)/gu)
    ).toHaveLength(2);
  });
});

// 7.1: what the task tests of ux/oto-servis.md section 2 lean on.
describe("Personel's and the calendar's tasks (G9, G11)", () => {
  it("loads the calendar's whole range and lets the expense type follow its payer", () => {
    expect(screen("pages/workshop.tsx")).toMatch(
      /calendarDays\(view, date, todayIso\(\)\)[\s\S]*"planning\.board", \{ from, to \}/u
    );
    expect(screen("pages/personnel.tsx")).toMatch(
      /if \(!isTypeChosen\) setType\(chosen === "staff" \? "job" : "meal"\)/u
    );
  });
});
