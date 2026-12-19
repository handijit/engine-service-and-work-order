import { readFileSync } from "node:fs";

import { SERVICE_OUTPUTS } from "@handijitcom/engine-service-and-work-order";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { SLOW, valueOf } from "../support/world";

type Page<T> = { rows: T[]; total: number };

/** A screen's source (lib/react is measured in a built program; its shape is guarded here). */
const screen = (name: string): string =>
  readFileSync(new URL(`../../lib/react/${name}`, import.meta.url), "utf8");

// TASARIM §6 "Her başvuru bağlantıdır", 7.1: a customer, a plate, a document number and a
// staff name shown on a screen open that record's page. The reads hand each the id it opens.
describe("every reference is a link", () => {
  it(
    "hands the screens the id of each record they name",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        // The sample makes no prim rule (ux/oto-servis.md 1.6): the shop's own, made first.
        valueOf(
          world.call("commission.rule:save", {
            name: "Usta primi",
            method: "percent",
            rate: 1000,
          })
        );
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
    // Lists: the work orders' vehicle and customer; a deferred line's work order (İş emirleri ›
    // Ertelenen and an object's Ertelenen işler share its columns).
    expect(screen("pages/work-orders.tsx")).toMatch(
      /open\("object", row\.objectId\)[\s\S]*open\("customer", row\.customerId\)[\s\S]*useDeferredColumns\(\)/u
    );
    expect(screen("pages/deferred-work.tsx")).toMatch(
      /open\("work-order", row\.workOrderId\)/u
    );
    // The work order: its customer's side card (8.0, UX.md item 8: the customer and the
    // vehicle), and the vehicle in Özet.
    const order = screen("pages/work-order.tsx");
    expect(order).toMatch(
      /<CustomerSideCard[\s\S]*view: "customer",\s*id: head\.customer\.id[\s\S]*view: "object"/u
    );
    expect(order).toMatch(/open\("object", head\.object\?\.id\)/u);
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
    // Bugün's rows (app-kit 4.3.1's `references`): the vehicle and the customer.
    expect(screen("pages/today.tsx")).toMatch(
      /references: \[[\s\S]*view: "object"[\s\S]*view: "customer"/u
    );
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
    // Atölye's and Gün planı's calendar alike (plan-calendar.tsx).
    expect(screen("pages/plan-calendar.tsx")).toMatch(
      /calendarDays\(view, date, todayIso\(\)\)[\s\S]*"planning\.board", \{\s*from,\s*to,/u
    );
    expect(screen("pages/workshop.tsx")).toMatch(/usePlanCalendar\(/u);
    expect(screen("pages/personnel.tsx")).toMatch(
      /if \(!isTypeChosen\) setType\(chosen === "staff" \? "job" : "meal"\)/u
    );
  });
});

// 7.2: a record's crumb opens the list it names (app-kit 4.2, TASARIM §2): a record opens from
// anywhere now (TASARIM §6), so "back" would land on the screen before. A balance is never a bare
// "Bakiye" (app-kit 4.3's formatBalance: borçlu, alacaklı or "—").
describe("the crumbs and the balance (7.2)", () => {
  it("opens the named list, never the screen before, and words the balance", () => {
    const pages = [
      "billing",
      "customers",
      "personnel",
      "reports",
      "work-order",
    ].map((name) => screen(`pages/${name}.tsx`));
    for (const page of pages) expect(page).not.toMatch(/navigation\.back\(\)/u);
    // The intake wizard's Vazgeç alone returns to where it was opened from.
    expect(
      screen("pages/intake.tsx").match(/navigation\.back\(\)/gu)
    ).toHaveLength(1);
    const customers = screen("pages/customers.tsx");
    expect(customers).not.toMatch(/"Bakiye"|`Bakiye /u);
    // The list's Borç, Borçlular' Borç (twice: overdue in its badge) and the card's Borç.
    expect(customers.match(/formatBalance\(/gu)).toHaveLength(4);
    // 7.3: no amount is shown signed, and a column that may hold words is no money column.
    const personnel = screen("pages/personnel.tsx");
    expect(personnel).toMatch(/Math\.abs\(row\.signed\)/u);
    expect(personnel).not.toMatch(/formatMoney\(row\.signed\)|Hesap özeti/u);
    expect(SERVICE_OUTPUTS["staff-statement"]?.name).toBe("Hesap dökümü");
    expect(customers).toMatch(
      /label: "Borç",\s*\/\/[^\n]*\n\s*isNumeric: true/u
    );
  });
});
