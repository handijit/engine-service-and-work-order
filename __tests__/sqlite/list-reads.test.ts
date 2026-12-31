import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { deliver, save, SLOW, valueOf, writer } from "../support/world";

let now: number;
let world: TestWorld;
beforeEach(() => {
  now = Date.parse("2026-12-18T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
});
afterEach(() => {
  world.close();
});

type Listed = { rows: { id: string }[] };

describe("the open jobs of a program that goes to its customers", () => {
  it(
    "come by the day they are gone to, page by page, the ones without a day last",
    () => {
      const type = save(world, "workorder.type", { code: "B", name: "Bakım" });
      const account = save(world, "party.account", {
        name: "Ali Can",
        kind: "individual",
      });
      const job = (planned?: string): string =>
        save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
          ...(planned === undefined ? {} : { planned_start: planned }),
        }).id;
      const today = job("2026-12-18T15:00");
      const spring = job("2027-03-22T09:00");
      const late = job("2026-12-10T09:00");
      const none = job();
      const morning = job("2026-12-18T09:00");
      const page = (more: object): string[] =>
        valueOf<Listed>(world.call("workorder.view.list", more)).rows.map(
          ({ id }) => id
        );
      const all = [late, morning, today, spring, none];
      expect(page({ byDay: true })).toEqual(all);
      expect(page({ byDay: true, limit: 2 })).toEqual(all.slice(0, 2));
      expect(page({ byDay: true, limit: 2, offset: 2 })).toEqual(
        all.slice(2, 4)
      );
      // Any other list has the last opened first.
      expect(page({})).toEqual([morning, none, late, spring, today]);
    },
    SLOW
  );
});

describe("a device without a number", () => {
  it(
    "is known by its name on the calendar, among the appointments and at the till",
    () => {
      const { id: account } = save(world, "party.account", {
        name: "Ali Can",
        kind: "individual",
      });
      const { id: object } = save(world, "asset.object", {
        type: save(world, "asset.type", { code: "kombi", name: "Kombi" }).id,
        code: "GECICI",
        name: "Vestel buzdolabı",
        owner: account,
      });
      const file = writer(world);
      file
        .prepare("UPDATE asset_object SET code = '' WHERE id = ?")
        .run(object);
      file.close();
      const job = save(world, "workorder.work-order", {
        type: save(world, "workorder.type", { code: "B", name: "Bakım" }).id,
        account,
        object,
      });
      valueOf(
        world.call("workorder.labour.save", {
          workOrder: job.id,
          unitPrice: 6_000_000,
        })
      );
      valueOf(
        world.call("planning.appointment.write", {
          object,
          startsAt: "2026-12-18T15:00",
          durationMin: 60,
          resource: null,
          title: "Bakım",
        })
      );
      const name = "Vestel buzdolabı";
      const board = valueOf<{
        items: { plate: string }[];
        pool: { objectName: string }[];
      }>(
        world.call("planning.board", { from: "2026-12-18", to: "2026-12-18" })
      );
      expect(board.items.map(({ plate }) => plate)).toEqual([name]);
      expect(board.pool.map(({ objectName }) => objectName)).toEqual([name]);
      expect(
        valueOf<{ rows: { plate: string }[] }>(
          world.call("planning.appointments", {})
        ).rows.map(({ plate }) => plate)
      ).toEqual([name]);
      deliver(world, job.id);
      expect(
        valueOf<{ rows: { object: string }[] }>(
          world.call("billing.unpaid", {})
        ).rows.map((row) => row.object)
      ).toEqual([name]);
    },
    SLOW
  );
});

describe("a call's waiting time", () => {
  it("is told as it is now, not as it was last scored", () => {
    const { id } = valueOf<{ id: string }>(
      world.call("request.create", {
        name: "Ayşe Yılmaz",
        description: "Kombi çalışmıyor",
      })
    );
    now += 6 * 60 * 60 * 1000 + 60_000;
    const listed = valueOf<{ rows: { waitingHours: number }[] }>(
      world.call("request.queue", { tab: "open", search: "" })
    );
    expect(listed.rows.map((row) => row.waitingHours)).toEqual([6]);
    expect(
      valueOf<{ waitingHours: number }>(world.call("request.get", { id }))
        .waitingHours
    ).toBe(6);
  });
});

describe("the list of reports", () => {
  it("says each in two short lines, the rest on its page, and never of services", () => {
    const groups = valueOf<
      { reports: { id: string; title: string; description: string }[] }[]
    >(world.call("dashboard.report.list"));
    const reports = groups.flatMap((group) => group.reports);
    expect(reports.length).toBeGreaterThan(10);
    for (const { id, title, description } of reports) {
      expect(description.length, title).toBeLessThanOrEqual(52);
      const { definition } = valueOf<{ definition: { description: string } }>(
        world.call("dashboard.report.get", { id })
      );
      expect(definition.description.length).toBeGreaterThanOrEqual(
        description.length
      );
      expect(JSON.stringify(definition)).not.toMatch(/hizmet/iu);
    }
    expect(reports.map(({ title }) => title)).toContain(
      "İşçilik ve parça cirosu"
    );
  });
});
