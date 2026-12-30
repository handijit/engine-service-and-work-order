import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deliver,
  refusalOf,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "../support/world";

type Due = {
  plan: string;
  object: string;
  plate: string;
  customer: string;
  phone: string | null;
  dueOn: string;
  nextOn: string | null;
  nextKm: number | null;
  dailyKm: number | null;
  isOverdue: boolean;
  calledAt: string | null;
  isBooked: boolean;
};

const DAY = 86_400_000;
let clock = Date.parse("2026-12-18T09:00:00.000Z");
let world: TestWorld;
beforeEach(() => {
  clock = Date.parse("2026-12-18T09:00:00.000Z");
  world = createTestWorld({
    now: () => clock,
    // The oto servis sector's (ux/oto-servis.md 1.8): 12 ay / 10.000 km, its BAKIM jobs complete
    // the plan.
    sector: {
      terms: {},
      settings: {
        "asset.planDefaults": [
          {
            name: "Periyodik bakım",
            interval_unit: "month",
            interval_every: 12,
            meter_every: 10_000,
          },
        ],
        "maintenance.workTypes": ["BAKIM"],
      },
    },
  });
});
afterEach(() => {
  world.close();
});

const due = (search?: string): Due[] =>
  valueOf<{ rows: Due[] }>(
    world.call("maintenance.due", search === undefined ? {} : { search })
  ).rows;

/** A vehicle with its owner and a reading some days ago; its object id. */
const vehicle = (plate: string, phone: string): string => {
  const owner = save(world, "party.account", {
    name: `${plate} sahibi`,
    kind: "individual",
    phone,
  });
  return save(world, "vehicle.profile", { plate, owner: owner.id })
    .object as string;
};

describe("Bakımı gelenler (ux/oto-servis.md 1.8)", () => {
  it(
    "gives every vehicle its plan, lists it by day or by its estimated km, logs calls, postpones and books",
    () => {
      const soon = vehicle("34 ABC 123", "0532 111 22 33");
      const later = vehicle("06 ABD 456", "0533 444 55 66");
      // Each vehicle gets its maintenance plan once (12 ay / 10.000 km).
      expect(
        valueOf<{ made: number }>(world.call("maintenance.plans.ensure", {}))
      ).toEqual({ made: 2 });
      expect(
        valueOf<{ made: number }>(world.call("maintenance.plans.ensure", {}))
      ).toEqual({ made: 0 });
      // Yaklaşan periyodik işler names the plan's kind, never its code.
      const periodic = valueOf<{ rows: { values: { kind: unknown } }[] }>(
        world.call("dashboard.report.page", {
          id: "service.r10",
          request: { filters: {} },
        })
      );
      expect(periodic.rows.map((row) => row.values.kind)).toEqual([
        "Periyodik bakım",
        "Periyodik bakım",
      ]);
      const interval = valueOf<{ months: number; km: number; plan: string }>(
        world.call("maintenance.interval.get", { object: soon })
      );
      expect(interval).toMatchObject({ months: 12, km: 10_000 });
      // Nothing due a year ahead.
      expect(due()).toEqual([]);
      // The visits' readings: 300 km a day, so 10.000 km comes in about a month.
      for (const [daysAgo, value] of [
        [20, 10_000],
        [10, 13_000],
        [0, 16_000],
      ] as const)
        valueOf(
          world.call("asset.meter.post", {
            object: soon,
            value,
            at: new Date(clock - daysAgo * DAY).toISOString(),
          })
        );
      // Changed on the vehicle's card: every 6 months / 10.000 km from the first reading.
      valueOf(
        world.call("maintenance.interval.save", {
          object: soon,
          months: 6,
          km: 10_000,
        })
      );
      const [row] = due();
      expect(row).toMatchObject({
        object: soon,
        plate: "34 ABC 123",
        phone: "0532 111 22 33",
        dailyKm: 300,
        calledAt: null,
        isBooked: false,
      });
      expect(due("abc")).toHaveLength(1);
      expect(due("abd")).toHaveLength(0);
      expect(due().map((each) => each.object)).not.toContain(later);
      // Aradım: logged on the row.
      valueOf(world.call("maintenance.called", { plan: row?.plan }));
      expect(due()[0]?.calledAt).not.toBeNull();
      // Ertele: hidden until the day, back after it.
      expect(
        refusalOf(
          world.call("maintenance.postpone", {
            plan: row?.plan,
            until: "2026-12-18",
          })
        ).reason
      ).toBe("postponePast");
      valueOf(
        world.call("maintenance.postpone", {
          plan: row?.plan,
          until: "2026-12-25",
        })
      );
      expect(due()).toEqual([]);
      clock += 8 * DAY;
      expect(due()).toHaveLength(1);
      // Randevu ver: booked on the row.
      valueOf(world.call("maintenance.booked", { plan: row?.plan }));
      expect(due()[0]?.isBooked).toBe(true);
    },
    SLOW
  );

  it(
    "takes the vehicle off the list when its periodic maintenance job is delivered, and prints its card",
    () => {
      const car = vehicle("34 ABC 123", "0532 111 22 33");
      const company = valueOf<{ version: number }>(
        world.call("shell.company.ensure", {
          id: "00000000-0000-7000-8000-000000000001",
          name: "Usta Oto Servis",
        })
      );
      valueOf(
        world.call("shell.company.save", {
          version: company.version,
          phone: "02124445566",
        })
      );
      valueOf(world.call("maintenance.plans.ensure", {}));
      // Overdue by the calendar: the plan started 13 months ago.
      const { plan } = valueOf<{ plan: string }>(
        world.call("maintenance.interval.get", { object: car })
      );
      const rule = rowOf(world.call("asset.plan:get", plan));
      save(world, "asset.plan", {
        id: plan,
        version: rule.version,
        start_on: "2025-11-01",
      });
      expect(due()).toMatchObject([{ object: car, isOverdue: true }]);
      const type = save(world, "workorder.type", {
        code: "BAKIM",
        name: "Periyodik bakım",
      });
      const order = valueOf<{ workOrder: { id: string; code: string } }>(
        world.call("intake.finish", {
          object: car,
          type: type.id,
          meter: 48_250,
        })
      ).workOrder;
      // Called while the car is in: the call's row goes with the job when it is handed over.
      valueOf(world.call("maintenance.called", { plan }));
      for (const description of ["Motor yağı 5W-30 (4 L)", "Yağ filtresi"])
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            description,
            quantity: 10_000,
            unitPrice: 1_000_000,
            vatRate: 2000,
          })
        );
      setLabour(world, order.id, {
        unitPrice: 1_000_000,
        workDone: "Periyodik bakım",
      });
      deliver(world, order.id, { handedTo: "Sahibi", dueOn: "2027-01-15" });
      // Delivered: the plan counts from today's job; the vehicle leaves the list.
      expect(due()).toEqual([]);
      const after = valueOf<{
        lastDoneOn: string;
        lastDoneKm: number;
        nextOn: string;
        nextKm: number;
      }>(world.call("maintenance.interval.get", { object: car }));
      expect(after).toMatchObject({
        lastDoneOn: "2026-12-18",
        lastDoneKm: 48_250,
        nextOn: "2027-12-18",
        nextKm: 58_250,
      });
      // Araç bakım kartı (ux/oto-servis.md 1.10): the approved 100×50 design with the plan's
      // values.
      const card = valueOf<{ title: string; html: string; widthMm: number }>(
        world.call("maintenance.card.render", { object: car })
      );
      expect(card).toMatchObject({ title: "Araç bakım kartı", widthMm: 100 });
      for (const text of [
        "SONRAKİ BAKIM",
        "18.12.2027",
        "ya da 58.250 km",
        "18.12.2026 · 48.250 km",
        "Motor yağı 5W-30 (4 L), Yağ filtresi",
        "Yağ: 5W-30",
        "34 ABC 123",
        "Usta Oto Servis",
        "0212 444 55 66",
      ])
        expect(card.html).toContain(text);
    },
    SLOW
  );
});

describe("Parça ve stok › Yeni parça (ux/oto-servis.md 1.3)", () => {
  it(
    "is due again when the job that did the maintenance is cancelled",
    () => {
      const object = vehicle("34 IPT 34", "0532 111 22 33");
      valueOf(world.call("maintenance.plans.ensure", {}));
      const nextOn = () =>
        valueOf<{ nextOn: string | null }>(
          world.call("maintenance.interval.get", { object })
        ).nextOn;
      const before = nextOn();
      const account = rowOf(world.call("asset.object:get", object)).owner;
      const type = save(world, "workorder.type", {
        code: "BAKIM",
        name: "Periyodik bakım",
      }).id;
      const job = save(world, "workorder.work-order", {
        type,
        account,
        object,
      });
      clock += 40 * DAY;
      deliver(world, job.id);
      const after = nextOn();
      expect(after).not.toBe(before);
      const move = (transition: string): void => {
        valueOf(
          world.call("workorder.transition", {
            id: job.id,
            version: rowOf(world.call("workorder.work-order:get", job.id))
              .version,
            transition,
          })
        );
      };
      move("cancel");
      expect(nextOn()).toBe(before);
      move("restore");
      expect(nextOn()).toBe(after);
      // A job of no vehicle has no plan to take back.
      const bare = save(world, "workorder.work-order", { type, account });
      valueOf(
        world.call("workorder.transition", {
          id: bare.id,
          version: bare.version,
          transition: "cancel",
        })
      );
    },
    SLOW
  );

  it(
    "makes the stock code (P-000001…), never changes it, keeps the OEM no apart",
    () => {
      const first = save(world, "catalog.product", {
        name: "Yağ filtresi",
        oem_code: "0 451 103 316",
      });
      const second = save(world, "catalog.product", { name: "Hava filtresi" });
      expect([first.code, second.code]).toEqual(["P-000001", "P-000002"]);
      expect(first).toMatchObject({ kind: "stock", oem_code: "0 451 103 316" });
      const changed = save(world, "catalog.product", {
        id: first.id,
        version: first.version,
        code: "BASKA",
        name: "Yağ filtresi (Mann)",
      });
      expect(changed).toMatchObject({
        code: "P-000001",
        name: "Yağ filtresi (Mann)",
      });
      // An import may bring its own code.
      expect(
        save(world, "catalog.product", { code: "ORN-1", name: "Buji" }).code
      ).toBe("ORN-1");
    },
    SLOW
  );
});

describe("Bakımı gelenler: the edges", () => {
  it(
    "orders by day then plate, searches the phone, hides a job in the workshop, refuses what it cannot do",
    () => {
      const plain = createTestWorld({ now: () => clock });
      try {
        // No sector preset: the engine's 12 months / 10.000 km.
        const owner = save(plain, "party.account", {
          name: "Telefonsuz",
          kind: "individual",
        });
        const a = save(plain, "vehicle.profile", {
          plate: "34 BBB 222",
          owner: owner.id,
        }).object as string;
        const b = save(plain, "vehicle.profile", {
          plate: "34 AAA 111",
          owner: owner.id,
        }).object as string;
        const ownerless = save(plain, "vehicle.profile", {
          plate: "06 ABC 123",
        }).object as string;
        const read = (object: string) =>
          valueOf<{ plan: string | null; months: number; km: number }>(
            plain.call("maintenance.interval.get", { object })
          );
        // Before its plan: the default interval, nothing to print.
        expect(read(a)).toMatchObject({ plan: null, months: 12, km: 10_000 });
        expect(
          refusalOf(plain.call("maintenance.card.render", { object: a })).reason
        ).toBe("planMissing");
        // Saving the interval makes the plan.
        valueOf(
          plain.call("maintenance.interval.save", {
            object: a,
            months: 12,
            km: 10_000,
          })
        );
        expect(read(a).plan).not.toBeNull();
        valueOf(plain.call("maintenance.plans.ensure", {}));
        // All three due a year ago: overdue; the ownerless one is not listed.
        for (const object of [a, b, ownerless]) {
          const { plan } = read(object);
          const rule = rowOf(plain.call("asset.plan:get", plan));
          save(plain, "asset.plan", {
            id: plan,
            version: rule.version,
            start_on: "2025-11-01",
          });
        }
        const list = () =>
          valueOf<{ rows: Due[] }>(plain.call("maintenance.due", {})).rows;
        expect(list().map((row) => row.plate)).toEqual([
          "34 AAA 111",
          "34 BBB 222",
        ]);
        expect(list()[0]).toMatchObject({ phone: null });
        expect(
          valueOf<{ rows: Due[] }>(
            plain.call("maintenance.due", { search: "0532" })
          ).rows
        ).toEqual([]);
        // No owner to call; a plan id that is not one.
        expect(
          refusalOf(
            plain.call("maintenance.called", { plan: read(ownerless).plan })
          ).reason
        ).toBe("vehicleWithoutOwner");
        expect(
          refusalOf(plain.call("maintenance.called", { plan: "0".repeat(36) }))
            .reason
        ).toBe("planNotDue");
        // Booked (with its appointment), called after: still booked.
        const plan = read(a).plan as string;
        valueOf(
          plain.call("maintenance.booked", { plan, appointment: "randevu-1" })
        );
        valueOf(plain.call("maintenance.called", { plan }));
        expect(list().find((row) => row.plate === "34 BBB 222")).toMatchObject({
          isBooked: true,
          // That appointment is gone.
          bookedFor: null,
        });
        // The booked car comes in: its work order converts the row; it leaves the list.
        const type = save(plain, "workorder.type", {
          code: "ONR",
          name: "Onarım",
        });
        save(plain, "workorder.work-order", {
          type: type.id,
          account: owner.id,
          object: a,
        });
        expect(list().map((row) => row.plate)).toEqual(["34 AAA 111"]);
        // A job of another type, or without a vehicle, completes nothing.
        const loose = save(plain, "workorder.work-order", {
          type: type.id,
          account: owner.id,
        });
        deliver(plain, loose.id);
        expect(list().map((row) => row.plate)).toEqual(["34 AAA 111"]);
        // A meter-only plan without readings has no day: not listed, no card.
        const meterOnly = read(b).plan as string;
        const rule = rowOf(plain.call("asset.plan:get", meterOnly));
        save(plain, "asset.plan", {
          id: meterOnly,
          version: rule.version,
          interval_unit: null,
          interval_every: null,
        });
        expect(list()).toEqual([]);
        expect(read(b)).toMatchObject({ months: 12, km: 10_000 });
        expect(
          refusalOf(plain.call("maintenance.card.render", { object: b })).reason
        ).toBe("planMissing");
        // A calendar-only plan: the default km shows.
        const calendar = rowOf(plain.call("asset.plan:get", meterOnly));
        save(plain, "asset.plan", {
          id: meterOnly,
          version: calendar.version,
          interval_unit: "month",
          interval_every: 6,
          meter_every: null,
        });
        expect(read(b)).toMatchObject({ months: 6, km: 10_000 });
        // No company yet: the card says where to write it.
        expect(
          refusalOf(plain.call("maintenance.card.render", { object: b })).reason
        ).toBe("companyMissing");
        valueOf(
          plain.call("shell.company.ensure", {
            id: "00000000-0000-7000-8000-000000000002",
            name: "Usta",
          })
        );
        // Never maintained: no last maintenance, no work, no oil.
        const card = valueOf<{ html: string }>(
          plain.call("maintenance.card.render", { object: b })
        ).html;
        expect(card).toContain(
          'Son bakım</span><span class="hdl-one">–</span>'
        );
        expect(card).not.toContain("Yapılan");
      } finally {
        plain.close();
      }
    },
    SLOW
  );

  it(
    "completes the plan from a job without a reading, prints its work and an oil without a grade",
    () => {
      const car = vehicle("34 ABC 123", "0532 111 22 33");
      valueOf(
        world.call("shell.company.ensure", {
          id: "00000000-0000-7000-8000-000000000003",
          name: "Usta",
        })
      );
      // A BAKIM job on a vehicle with no plan yet completes nothing.
      const type = save(world, "workorder.type", {
        code: "BAKIM",
        name: "Periyodik bakım",
      });
      const owner = rowOf(world.call("asset.object:get", car)).owner as string;
      const job = (parts: string[], workDone = "") => {
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner,
          object: car,
        });
        for (const description of parts)
          valueOf(
            world.call("workorder.line.add", {
              workOrder: order.id,
              description,
              quantity: 10_000,
              unitPrice: 1_000_000,
              vatRate: 2000,
            })
          );
        if (workDone !== "")
          setLabour(world, order.id, { unitPrice: 1_000_000, workDone });
        deliver(world, order.id);
        return order.id;
      };
      job([]);
      valueOf(world.call("maintenance.plans.ensure", {}));
      // The plan came after that job: the card still names it as the last maintenance.
      expect(
        valueOf<{ html: string }>(
          world.call("maintenance.card.render", { object: car })
        ).html
      ).toContain('Son bakım</span><span class="hdl-one">18.12.2026</span>');
      // Its oil without a grade printed as its name.
      job(["Motor yağı"], "Periyodik bakım");
      const card = valueOf<{ html: string }>(
        world.call("maintenance.card.render", { object: car })
      ).html;
      expect(card).toContain("Yağ: Motor yağı");
      // The job's completion moved the plan on: nothing due.
      expect(due()).toEqual([]);
      // A job of no lines: nothing printed as done.
      const last = job([]);
      expect(
        valueOf<{ html: string }>(
          world.call("maintenance.card.render", { object: car })
        ).html
      ).not.toContain("Yapılan");
      // Cancelled, only its own completion is taken back.
      const standing = (): number =>
        world.read(
          `SELECT id FROM asset_plan_completion WHERE target_id IS NULL AND voided_by IS NULL`
        ).length;
      const before = standing();
      valueOf(
        world.call("workorder.transition", {
          id: last,
          version: rowOf(world.call("workorder.work-order:get", last)).version,
          transition: "cancel",
        })
      );
      expect(standing()).toBe(before - 1);
    },
    SLOW
  );

  it(
    "reminds a vehicle's inspection and insurance, puts one off and takes one off the list",
    () => {
      const object = vehicle("34 MUA 034", "0532 111 22 33");
      const card = world.read<{ id: string }>(
        "SELECT id FROM vehicle_profile WHERE deleted_at IS NULL"
      )[0] as { id: string };
      const write = (days: Record<string, string>): void => {
        const { version } = rowOf(
          world.call("vehicle.profile:get", card.id)
        ) as { version: number };
        save(world, "vehicle.profile", { id: card.id, version, ...days });
      };
      write({
        inspection_due_on: "2027-01-05",
        traffic_insurance_ends_on: "2026-12-10",
        // One that ended long ago was renewed and never written.
        casco_ends_on: "2026-05-01",
      });
      type Paper = { work: string; dueOn: string; isOverdue: boolean };
      const works = () =>
        (due() as unknown as Paper[]).map(({ work, dueOn, isOverdue }) => [
          work,
          dueOn,
          isOverdue,
        ]);
      const inspection = ["Muayene bitiyor", "2027-01-05", false];
      expect(works()).toEqual([
        ["Trafik sigortası bitiyor", "2026-12-10", true],
        inspection,
      ]);
      const of = (paper: string) => ({ object, paper });
      valueOf(
        world.call("maintenance.dismiss", of("traffic_insurance_ends_on"))
      );
      expect(works()).toEqual([inspection]);
      valueOf(world.call("maintenance.called", of("inspection_due_on")));
      expect(due()[0]?.calledAt).not.toBeNull();
      valueOf(
        world.call("maintenance.postpone", {
          ...of("inspection_due_on"),
          until: "2026-12-25",
        })
      );
      expect(works()).toEqual([]);
      clock += 8 * DAY;
      expect(works()).toEqual([inspection]);
      // Its reminder is named by the paper and the plate.
      expect(
        world
          .call<{ rows: { title: string }[] }>("recall.recall:list", {})
          .rows.map(({ title }) => title)
      ).toContain("Muayene (34 MUA 034)");
      // Renewed: the new day is a year ahead.
      write({ inspection_due_on: "2028-01-05" });
      expect(works()).toEqual([]);
    },
    SLOW
  );
});

describe("a vehicle nobody owns", () => {
  it(
    "is not reminded of its papers, and no call can be written on it",
    () => {
      const { object } = save(world, "vehicle.profile", {
        plate: "34 SAH 001",
        inspection_due_on: "2026-12-20",
      });
      expect(due().map(({ plate }) => plate)).toEqual([]);
      expect(
        refusalOf(
          world.call("maintenance.called", {
            object,
            paper: "inspection_due_on",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "recallNotFound" });
    },
    SLOW
  );
});

describe("a maintenance call's appointment", () => {
  it(
    "deleted, the vehicle is on the list again",
    () => {
      const object = vehicle("34 ABC 123", "0532 111 22 33");
      valueOf(world.call("maintenance.plans.ensure", {}));
      const owner = rowOf(
        world.call(
          "vehicle.profile:get",
          world.read<{ id: string }>("SELECT id FROM vehicle_profile")[0]?.id
        )
      ).owner;
      const appointment = save(world, "planning.appointment", {
        starts_at: "2026-12-20T10:00",
        ends_at: "2026-12-20T11:00",
        account: owner,
        object,
        resources: [],
      });
      save(world, "vehicle.profile", {
        ...world.read<{ id: string; version: number }>(
          "SELECT id, version FROM vehicle_profile"
        )[0],
        inspection_due_on: "2026-12-22",
      });
      valueOf(
        world.call("maintenance.booked", {
          object,
          paper: "inspection_due_on",
          appointment: appointment.id,
        })
      );
      const status = (): unknown =>
        world.read("SELECT status, appointment_id FROM service_recall");
      expect(status()).toEqual([
        { status: "booked", appointment_id: appointment.id },
      ]);
      expect(
        world.call("planning.appointment:remove", {
          id: appointment.id,
          version: rowOf(world.call("planning.appointment:get", appointment.id))
            .version,
        })
      ).toMatchObject({ ok: true });
      expect(status()).toEqual([{ status: "listed", appointment_id: null }]);
    },
    SLOW
  );
});
