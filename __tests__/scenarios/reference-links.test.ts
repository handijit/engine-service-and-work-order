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
    // Lists: a work order's number and vehicle open the job, its customer the customer.
    expect(screen("pages/job-columns.tsx")).toMatch(
      /open\("work-order", row\.id\)[\s\S]*open\("customer", row\.customerId\)/u
    );
    // The work order: its customer and its vehicle in the head.
    const order = screen("pages/work-order.tsx");
    expect(order).toMatch(/open\("customer", head\.customer\.id\)/u);
    expect(order).toMatch(/open\("object", head\.object\.id\)/u);
    // Invoices and collections; the invoice's own customer, payer and work order.
    const money = screen("pages/money-columns.tsx");
    expect(money).toMatch(/open\("customer", row\.account\)/u);
    expect(money).toMatch(/open\("customer", row\.customerId\)/u);
    const billing = screen("pages/billing.tsx");
    for (const link of ["account", "payer", "work_order"])
      expect(billing).toContain(`, invoice.${link})`);
    // The customers and the vehicles, a vehicle's customer in the list and on its page.
    const people = screen("pages/party-columns.tsx");
    for (const link of [
      '"customer", row.id',
      '"customer", row.account',
      '"object", row.id',
      '"customer", row.ownerId',
    ])
      expect(people).toContain(`open(${link})`);
    expect(screen("pages/customers.tsx")).toMatch(
      /open\("customer", object\.ownerId\)/u
    );
    // Stock movements' and the to-order lines' work order, the supplier orders' supplier.
    const parts = screen("pages/parts.tsx");
    expect(parts).toMatch(/open\("work-order", row\.workOrderId\)/u);
    expect(parts).toMatch(/open\("work-order", row\.workOrder\)/u);
    expect(parts).toMatch(/open\("supplier", row\.account\)/u);
    // Bugün's rows open the job, their customer the customer.
    expect(screen("pages/today.tsx")).toMatch(
      /references: \[[\s\S]*view: "customer"[\s\S]*view: "work-order"/u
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
    // "Bakiye" heads the running debt beside a customer's movements alone, as on Hesap.
    expect(customers).not.toMatch(/`Bakiye /u);
    expect(customers.match(/"Bakiye"/gu)).toHaveLength(1);
    expect(customers).toMatch(/key: "balance",[^}]*?label: "Bakiye"/u);
    // The list's debt in words.
    const people = screen("pages/party-columns.tsx");
    expect(people).toMatch(/formatBalance\(row\.balance/u);
    // 7.3: no amount is shown signed, and a column that may hold words is no money column.
    const personnel = screen("pages/personnel.tsx");
    expect(personnel).toMatch(/Math\.abs\(row\.signed\)/u);
    expect(personnel).not.toMatch(/formatMoney\(row\.signed\)|Hesap özeti/u);
    expect(SERVICE_OUTPUTS["staff-statement"]?.name).toBe("Hesap dökümü");
    expect(people).toMatch(
      /label: "Kalan borç",\s*\/\/[^\n]*\n\s*isNumeric: true/u
    );
  });
});
