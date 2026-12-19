import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, describe, expect, it } from "vitest";

import { rowOf, save, valueOf } from "../support/world";

type Page = { rows: { values: Record<string, unknown> }[] };

let now = Date.parse("2026-11-12T09:00:00.000Z");
let world: TestWorld;
afterEach(() => {
  world.close();
});

const page = (id: string, filters: Record<string, unknown> = {}): Page =>
  valueOf<Page>(
    world.call("dashboard.report.page", { id, request: { filters } })
  );

// Section 6.5: R12, R13 and R25, the contract module's reports.
describe("the contract reports", () => {
  it("lists the renewals and the lost, the visits kept, and the accruals by their age", () => {
    now = Date.parse("2026-11-12T09:00:00.000Z");
    world = createTestWorld({ now: () => now });
    save(world, "workorder.type", {
      code: "BAKIM",
      name: "Periyodik bakım",
      flow: "field",
      stage_set: "standart",
    });
    valueOf(
      world.call("core.settings.save", {
        key: "maintenance.workTypes",
        value: ["BAKIM"],
      })
    );
    const customer = save(world, "party.account", {
      name: "Acar Apartmanı Yönetimi",
      kind: "corporate",
    });
    const object = save(world, "vehicle.profile", {
      plate: "34 SZ 100",
      owner: customer.id,
    }).object as string;
    const contract = (input: Record<string, unknown>): string => {
      const { id } = valueOf<{ id: string }>(
        world.call("contract.save", {
          account: customer.id,
          kind: "maintenance",
          startsOn: "2026-11-01",
          endsOn: "2027-10-31",
          amount: 100_000,
          paymentTerms: "monthly",
          objects: [object],
          frequency: "monthly",
          ...input,
        })
      );
      const { version } = valueOf<{ version: number }>(
        world.call("contract.get", { id })
      );
      valueOf(world.call("contract.activate", { id, version }));
      return id;
    };
    const kept = contract({});
    const lost = contract({ objects: [] });
    valueOf(
      world.call("contract.markLost", {
        id: lost,
        version: valueOf<{ version: number }>(
          world.call("contract.get", { id: lost })
        ).version,
        reason: "Fiyat yüksek bulundu",
        lostTo: "Başka servis",
      })
    );
    // R12: the year's ends, the lost one's reason and the firm it went to.
    expect(
      page("service.r12", {
        period: { from: "2027-10-01", to: "2027-10-31" },
        as_of: "2026-11-12",
      }).rows.map((row) => row.values)
    ).toEqual([
      expect.objectContaining({
        code: "SZ-000001",
        kind_label: "Bakım sözleşmesi",
        days_left: 353,
        status_label: "Yürürlükte",
        reason: "",
      }),
      expect.objectContaining({
        code: "SZ-000002",
        status_label: "Yenilenmedi",
        reason: "Fiyat yüksek bulundu",
        lost_to: "Başka servis",
      }),
    ]);

    // R13: the first visit done on its work order, three days after its day.
    const visit = valueOf<{
      visits: { dueOn: string; workOrder: { id: string } }[];
    }>(world.call("contract.get", { id: kept })).visits[0] as {
      dueOn: string;
      workOrder: { id: string };
    };
    now = Date.parse(`${visit.dueOn}T09:00:00.000Z`) + 3 * 86_400_000;
    for (const transition of ["start", "complete"]) {
      const { version } = rowOf(
        world.call("workorder.work-order:get", visit.workOrder.id)
      );
      valueOf(
        world.call("workorder.transition", {
          id: visit.workOrder.id,
          version,
          transition,
        })
      );
    }
    const visits = page("service.r13", {
      period: { from: visit.dueOn, to: visit.dueOn },
    }).rows.map((row) => row.values);
    expect(visits).toEqual([
      expect.objectContaining({
        code: "SZ-000001",
        object: "34 SZ 100",
        status_label: "Yapıldı",
        late_days: 3,
        done: 1,
      }),
    ]);
    expect(
      page("service.r13", { status: "planned" }).rows.every(
        (row) => row.values.late_days === null
      )
    ).toBe(true);

    // R25: November's fee open eleven days past its day, then paid.
    valueOf(world.call("contract.accrual.run", { period: "2026-11" }));
    const aged = (asOf: string) =>
      page("service.r25", { as_of: asOf }).rows.map((row) => row.values);
    expect(aged("2026-11-12")).toEqual([
      expect.objectContaining({
        code: "SZ-000001",
        period: "2026-11",
        amount: 100_000,
        paid: 0,
        open: 100_000,
        late_days: 11,
        aging_label: "1–30 gün",
      }),
    ]);
    expect(aged("2026-10-30")[0]).toMatchObject({
      late_days: 0,
      aging_label: "Vadesi gelmedi",
    });
    expect(aged("2026-12-15")[0]?.aging_label).toBe("31–60 gün");
    expect(aged("2027-01-15")[0]?.aging_label).toBe("61–90 gün");
    expect(aged("2027-03-15")[0]?.aging_label).toBe("90 günden fazla");
    valueOf(
      world.call("billing.payment.collect", {
        account: customer.id,
        amount: 100_000,
        method: "cash",
      })
    );
    expect(aged("2026-12-15")[0]).toMatchObject({
      paid: 100_000,
      open: 0,
      late_days: 0,
      aging_label: "Ödendi",
    });
  });

  it("lists a sector's own report with the engine's, under its module", () => {
    world = createTestWorld({
      now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      sector: {
        reports: [
          {
            module: "workorder",
            no: "R90",
            title: "Sektörün raporu",
            description: "Bir sektörün kendi sorgusu.",
            keywords: "sektör",
            source: () => ({ sql: "SELECT 'a' AS id, 1 AS count", params: [] }),
            rowKey: "id",
            columns: [{ key: "count", label: "Adet", kind: "integer" }],
          },
        ],
      } as never,
    });
    const listed = valueOf<
      { module: string; reports: { id: string; code: string }[] }[]
    >(world.call("dashboard.report.list", {}));
    expect(
      listed
        .find((group) => group.module === "workorder")
        ?.reports.find((each) => each.id === "service.r90")
    ).toMatchObject({ code: "R90" });
    expect(page("service.r90").rows).toEqual([
      { key: "a", values: { count: 1 } },
    ]);
  });
});
