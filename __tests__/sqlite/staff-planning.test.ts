import { RESOURCE } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

type Page = { rows: Row[]; total: number };

const MISSING = "01a26e49-0000-7000-8000-000000000000";
const USER = "01a26e49-0000-7000-8000-0000000000aa";

describe("staff and planning: people, resources, the day plan and the board", () => {
  let world: TestWorld;
  let account: Row;
  let type: Row;
  const list = (channel: string, input: object = {}): Page =>
    world.call<{ ok: true } & Page>(`${channel}:list`, input);
  const order = (): Row =>
    save(world, "workorder.work-order", { type: type.id, account: account.id });

  beforeAll(() => {
    world = createTestWorld({
      now: () => Date.parse("2026-11-12T07:00:00.000Z"),
    });
    account = save(world, "party.account", {
      name: "Ayşe Yılmaz",
      kind: "individual",
    });
    type = save(world, "workorder.type", {
      code: "ONR",
      name: "Onarım",
      stage_set: "standart",
    });
  });
  afterAll(() => world.close());

  it(
    "keeps the skills and the staff cards over their contacts",
    () => {
      const brakes = save(world, "staff.skill", { code: "fren", name: "Fren" });
      const electric = save(world, "staff.skill", {
        code: "elk",
        name: "Elektrik",
      });
      expect(
        list("staff.skill", { search: "fre" }).rows.map((row) => row.code)
      ).toEqual(["fren"]);
      expect(list("staff.skill").total).toBe(2);
      expect(
        save(world, "staff.skill", {
          id: electric.id,
          version: electric.version,
          name: "Oto elektrik",
        })
      ).toMatchObject({ name: "Oto elektrik" });
      expect(world.call("staff.skill:get", MISSING)).toMatchObject({
        ok: false,
      });
      const spare = save(world, "staff.skill", {
        code: "yedek",
        name: "Yedek",
      });
      valueOf(
        world.call("staff.skill:remove", {
          id: spare.id,
          version: spare.version,
        })
      );
      // A card that has left from the start keeps the day it was written.
      expect(
        save(world, "staff.employee", { name: "Eski Usta", active: false })
      ).toMatchObject({ active: false });

      const hasan = save(world, "staff.employee", {
        name: "Hasan Usta",
        title: "Usta",
        phone: "0532 000 00 01",
        skills: [brakes.id],
        user: USER,
      });
      expect(hasan).toMatchObject({
        name: "Hasan Usta",
        phone: "+905320000001",
        skills: [brakes.id],
        user: USER,
        active: true,
      });
      const ali = save(world, "staff.employee", { name: "Ali" });
      expect(ali).toMatchObject({
        title: null,
        phone: null,
        skills: [],
        user: null,
      });
      expect(list("staff.employee", { search: "hasan" }).rows).toHaveLength(1);
      expect(
        list("staff.employee", { filters: { skills: [brakes.id] } }).rows.map(
          (row) => row.id
        )
      ).toEqual([hasan.id]);
      // A change of the name renames the contact; a change of the role alone leaves it.
      const renamed = save(world, "staff.employee", {
        id: hasan.id,
        version: hasan.version,
        name: "Hasan Kaya",
        phone: "0532 000 00 02",
        user: "",
      });
      expect(renamed).toMatchObject({ name: "Hasan Kaya", user: null });
      const relinked = save(world, "staff.employee", {
        id: renamed.id,
        version: renamed.version,
        user: "01a26e49-0000-7000-8000-0000000000bb",
      });
      expect(relinked.user).toBe("01a26e49-0000-7000-8000-0000000000bb");
      const left = save(world, "staff.employee", {
        id: ali.id,
        version: ali.version,
        title: "Çırak",
        active: false,
      });
      expect(left).toMatchObject({ title: "Çırak", active: false });
      expect(
        refusalOf(
          world.call("staff.employee:save", { name: "X", skills: [MISSING] })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "skillNotFound" });
      expect(world.call("staff.employee:get", MISSING)).toMatchObject({
        ok: false,
      });
      valueOf(
        world.call("staff.employee:remove", {
          id: left.id,
          version: left.version,
        })
      );
      expect(
        rowOf(
          world.call("staff.employee:restore", {
            id: left.id,
            version: left.version + 1,
          })
        )
      ).toMatchObject({ id: ali.id });
    },
    SLOW
  );

  it(
    "keeps resources and appointments, checked on each resource they take",
    () => {
      const skill = save(world, "staff.skill", {
        code: "motor",
        name: "Motor",
      });
      const staff = save(world, "staff.employee", { name: "Mehmet Usta" });
      const technician = save(world, "planning.resource", {
        name: "Mehmet",
        employee: staff.id,
        skills: [skill.id],
        phone: "0532 000 00 03",
        daily_capacity_min: 480,
      });
      expect(technician).toMatchObject({
        employee: staff.id,
        skills: [skill.id],
        phone: "+905320000003",
        status: "in_service",
      });
      expect(
        refusalOf(
          world.call("planning.resource:save", {
            name: "X",
            employee: staff.id,
            skills: [MISSING],
          })
        ).reason
      ).toBe("skillNotFound");
      // Guard (7.0): an usta in the plan is a staff member's; there is no lift, team or vehicle.
      expect(
        refusalOf(world.call("planning.resource:save", { name: "Lift A" }))
          .fields
      ).toEqual(["employee"]);
      expect(RESOURCE.fields).not.toHaveProperty("kind");
      const other = save(world, "staff.employee", { name: "Kerem Usta" });
      const kerem = save(world, "planning.resource", {
        name: "Kerem",
        employee: other.id,
      });
      expect(
        list("planning.resource", { search: "kerem" }).rows.map((row) => row.id)
      ).toEqual([kerem.id]);
      const broken = save(world, "planning.resource", {
        id: kerem.id,
        version: kerem.version,
        status: "broken",
      });
      expect(broken.status).toBe("broken");
      expect(
        list("planning.resource", {
          filters: { status: ["in_service"] },
        }).rows.map((row) => row.id)
      ).toEqual([technician.id]);
      expect(world.call("planning.resource:get", MISSING)).toMatchObject({
        ok: false,
      });
      const spare = save(world, "planning.resource", {
        name: "Yedek",
        employee: other.id,
      });
      valueOf(
        world.call("planning.resource:remove", {
          id: spare.id,
          version: spare.version,
        })
      );

      const target = order();
      expect(
        refusalOf(
          world.call("planning.appointment:save", {
            starts_at: "2026-11-16T15:00",
            ends_at: "2026-11-16T16:00",
          })
        ).code
      ).toBe("INVALID");
      const car = save(world, "vehicle.profile", {
        plate: "35 KLM 35",
        owner: account.id,
      });
      expect(
        save(world, "planning.appointment", {
          starts_at: "2026-11-17T09:00",
          ends_at: "2026-11-17T10:00",
          resources: [technician.id],
          object: car.object,
        }).object
      ).toBe(car.object);
      const first = save(world, "planning.appointment", {
        starts_at: "2026-11-16T10:00",
        ends_at: "2026-11-16T11:00",
        resources: [technician.id],
        account: account.id,
        work_order: target.id,
        title: "34 ABC 123",
        note: "Fren",
      });
      expect(first).toMatchObject({ work_order: target.id, status: "booked" });
      const clash = {
        starts_at: "2026-11-16T10:30",
        ends_at: "2026-11-16T11:30",
        resources: [technician.id],
      };
      expect(
        refusalOf(world.call("planning.appointment:save", clash)).code
      ).toBe("CONFLICT");
      const forced = save(world, "planning.appointment", {
        ...clash,
        override_reason: "Müşteri bekliyor",
      });
      expect(forced.override_reason).toBe("Müşteri bekliyor");
      const moved = save(world, "planning.appointment", {
        id: first.id,
        version: first.version,
        starts_at: "2026-11-16T08:00",
        ends_at: "2026-11-16T09:00",
      });
      expect(moved.starts_at).toBe("2026-11-16T08:00");
      expect(
        list("planning.appointment", {
          search: "34 abc",
          filters: { resource: [technician.id], status: ["booked"] },
        }).rows.map((row) => row.id)
      ).toEqual([first.id]);
      expect(list("planning.appointment").total).toBe(3);
      // Another window's save in between is told as it is, not as a field to correct.
      expect(
        refusalOf(
          world.call("planning.appointment:save", {
            id: first.id,
            version: first.version,
            title: "Eski sürüm",
          })
        ).code
      ).not.toBe("INVALID");
      // The coming one on top, then the past from the last (today is the 12th).
      for (const date of ["2026-11-02", "2026-11-05"])
        save(world, "planning.appointment", {
          starts_at: `${date}T09:00`,
          ends_at: `${date}T10:00`,
          resources: [technician.id],
        });
      expect(
        list("planning.appointment").rows.map((row) => row.starts_at)
      ).toEqual([
        "2026-11-16T08:00",
        "2026-11-16T10:30",
        "2026-11-17T09:00",
        "2026-11-05T09:00",
        "2026-11-02T09:00",
      ]);
      expect(list("planning.appointment", { limit: 1 })).toMatchObject({
        rows: [{ id: first.id }],
        total: 5,
      });
      expect(
        world.call("planning.appointment:save", {
          starts_at: "2026-11-20T09:00",
          ends_at: "2026-11-30T09:00",
          resources: [technician.id],
        })
      ).toMatchObject({
        fields: [{ field: "ends_at", message: "Süre en çok 7 gün olabilir." }],
      });
      expect(world.call("planning.appointment:get", MISSING)).toMatchObject({
        ok: false,
      });
      valueOf(
        world.call("planning.appointment.cancel", {
          id: forced.id,
          reason: "Gelmedi",
        })
      );
      valueOf(
        world.call("planning.appointment:remove", {
          id: first.id,
          version: moved.version,
        })
      );
      expect(
        list("planning.appointment", { filters: { status: ["cancelled"] } })
          .total
      ).toBe(2);
    },
    SLOW
  );

  it(
    "plans work orders, shows the board, moves cards and suggests the free ones",
    () => {
      const skill = save(world, "staff.skill", {
        code: "klima",
        name: "Klima",
      });
      const ahmet = save(world, "staff.employee", { name: "Ahmet Usta" });
      const veli = save(world, "staff.employee", { name: "Veli Usta" });
      const person = (staff: Row, name: string) =>
        save(world, "planning.resource", {
          name,
          employee: staff.id,
          skills: [skill.id],
        }).id;
      const ahmetResource = person(ahmet, "Ahmet");
      const veliResource = person(veli, "Veli");
      const bay = person(
        save(world, "staff.employee", { name: "Kemal Usta" }),
        "Kemal"
      );
      const first = order();
      const second = order();
      const pooled = order();
      const assign = (
        workOrder: string,
        resource: string,
        startsAt: string,
        extra = {}
      ) =>
        valueOf<{ plan: string }>(
          world.call("planning.assign", {
            workOrder,
            resources: [resource],
            startsAt,
            durationMin: 60,
            ...extra,
          })
        );
      assign(first.id, ahmetResource, "2026-11-12T10:00");
      expect(
        rowOf(world.call("workorder.work-order:get", first.id))
      ).toMatchObject({
        status: "planned",
        planned_start: "2026-11-12T10:00",
        planned_end: "2026-11-12T11:00",
      });
      // Again: the same entry moves, the order stays planned.
      const again = assign(first.id, ahmetResource, "2026-11-12T11:00");
      expect(assign(first.id, ahmetResource, "2026-11-12T11:00").plan).toBe(
        again.plan
      );
      assign(second.id, ahmetResource, "2026-11-12T11:30", {
        override: "Acil",
      });
      assign(second.id, bay, "2026-11-12T11:30");

      save(world, "planning.appointment", {
        starts_at: "2026-11-12T15:00",
        ends_at: "2026-11-12T16:00",
        resources: [veliResource],
        title: "Randevu",
      });
      const board = valueOf<{
        items: unknown[];
        pool: { id: string }[];
        resources: unknown[];
      }>(
        world.call("planning.board", { from: "2026-11-12", to: "2026-11-12" })
      );
      expect(board.items.length).toBeGreaterThanOrEqual(2);
      expect(board.pool.map((card) => card.id)).toContain(pooled.id);
      expect(
        valueOf<{ resources: Row[] }>(
          world.call("planning.board", {
            from: "2026-11-12",
            to: "2026-11-12",
            resources: [bay],
          })
        ).resources.map((row) => row.id)
      ).toEqual([bay]);

      const byStatus = valueOf<{
        columns: { key: string }[];
        cards: { id: string; column: string; minutes: number }[];
      }>(world.call("planning.workshopBoard", {}));
      // The columns are the sector's stages (the test sector's `standart`), not the
      // engine's states; a planned job, whose state has no stage, waits in the intake's.
      expect(byStatus.columns).toEqual([
        { key: "kabul", label: "Kabul" },
        { key: "onarim", label: "Onarım" },
        { key: "hazir", label: "Hazır" },
      ]);
      expect(byStatus.cards.find((card) => card.id === first.id)).toMatchObject(
        {
          column: "kabul",
        }
      );
      const byResource = valueOf<{
        columns: { key: string }[];
        cards: { id: string; column: string }[];
      }>(world.call("planning.workshopBoard", { by: "resource" }));
      expect(
        byResource.cards.find((card) => card.id === pooled.id)?.column
      ).toBe("");
      expect(
        byResource.cards.find((card) => card.id === second.id)?.column
      ).toBe(bay);

      const version = (id: string) =>
        rowOf(world.call("workorder.work-order:get", id)).version;
      valueOf(
        world.call("planning.moveCard", {
          workOrder: first.id,
          version: version(first.id),
          resource: veliResource,
        })
      );
      expect(
        valueOf<{ version: number }>(
          world.call("planning.moveCard", {
            workOrder: first.id,
            version: version(first.id),
            stage: "onarim",
          })
        ).version
      ).toBeGreaterThan(1);
      expect(
        refusalOf(
          world.call("planning.moveCard", {
            workOrder: pooled.id,
            version: version(pooled.id),
            resource: bay,
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "notPlanned" });
      expect(
        refusalOf(
          world.call("planning.moveCard", { workOrder: pooled.id, version: 1 })
        ).code
      ).toBe("INVALID");
      expect(
        refusalOf(
          world.call("planning.assign", {
            workOrder: MISSING,
            resources: [bay],
            startsAt: "2026-11-12T10:00",
            durationMin: 30,
          })
        ).reason
      ).toBe("workOrderNotFound");

      const suggested = valueOf<Record<string, unknown>>(
        world.call("planning.suggestResource", {
          workOrder: pooled.id,
          skills: [skill.id],
        })
      );
      // Guard (7.0): the suggestion is the ustas only, no lift.
      expect(Object.keys(suggested)).toEqual(["technicians"]);
      const technicians = suggested.technicians as {
        resource: { id: string };
        openJobs: number;
      }[];
      expect(technicians.map((row) => row.resource.id)).toContain(veliResource);
      expect(technicians[0]?.openJobs).toBe(0);
      expect(
        valueOf<{ technicians: unknown[] }>(
          world.call("planning.suggestResource", {
            workOrder: pooled.id,
            at: "2026-11-12T11:30",
            durationMin: 30,
          })
        ).technicians
      ).toBeDefined();

      // Veli could not come: Ahmet, free then and with this customer's work before, is offered.
      const absent = valueOf<{ affected: { id: string }[] }>(
        world.call("staff.availability.markAbsent", {
          employee: veli.id,
          from: "2026-11-12",
          to: "2026-11-12",
          reason: "Hasta",
        })
      );
      expect(absent.affected.map((row) => row.id)).toContain(first.id);
      save(world, "planning.appointment", {
        starts_at: "2026-11-13T09:00",
        ends_at: "2026-11-13T10:00",
        resources: [veliResource],
      });
      expect(
        valueOf<{ affected: { type: string }[] }>(
          world.call("staff.availability.markAbsent", {
            employee: veli.id,
            from: "2026-11-13",
            to: "2026-11-13",
          })
        ).affected.map((row) => row.type)
      ).toEqual(["scheduling.appointment"]);
      const [suggestion] = valueOf<
        {
          workOrder: { id: string };
          candidates: {
            resource: { id: string };
            fits: boolean;
            visited: boolean;
          }[];
        }[]
      >(
        world.call("planning.reschedule.suggest", {
          employee: veli.id,
          day: "2026-11-12",
        })
      );
      expect(suggestion?.workOrder.id).toBe(first.id);
      expect(
        suggestion?.candidates.map((row) => row.resource.id)
      ).not.toContain(veliResource);
      const nobody = save(world, "staff.employee", { name: "Kaynaksız" });
      expect(
        valueOf(
          world.call("planning.reschedule.suggest", {
            employee: nobody.id,
            day: "2026-11-12",
          })
        )
      ).toEqual([]);
      expect(
        refusalOf(
          world.call("staff.availability.markAbsent", {
            employee: nobody.id,
            from: "2026-11-12",
            to: "2026-11-12",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "noResource" });
      expect(
        refusalOf(
          world.call("staff.availability.markAbsent", {
            employee: MISSING,
            from: "2026-11-12",
            to: "2026-11-12",
          })
        ).reason
      ).toBe("staffNotFound");
    },
    SLOW
  );
  it("keeps today's plan to the work still in the workshop", () => {
    const lift = save(world, "planning.resource", {
      name: "Usta Bugün",
      employee: save(world, "staff.employee", { name: "Usta Bugün" }).id,
    }).id;
    const done = order();
    const going = order();
    for (const [each, at] of [
      [done, "2026-11-12T13:00"],
      [going, "2026-11-12T14:00"],
    ] as const)
      valueOf(
        world.call("planning.assign", {
          workOrder: each.id,
          resources: [lift],
          startsAt: at,
          durationMin: 30,
        })
      );
    const today = () =>
      valueOf<{
        today: {
          id: string;
          result: { rows: { values: Record<string, unknown> }[] };
        }[];
      }>(world.call("dashboard.tiles"))
        .today.find((card) => card.id === "planning.today")
        ?.result.rows.map((row) => [row.values.code, row.values.status]);
    expect(today()).toEqual(
      expect.arrayContaining([
        [done.code, "Planlandı"],
        [going.code, "Planlandı"],
      ])
    );
    valueOf(
      world.call("workorder.transition", {
        id: done.id,
        version: rowOf(world.call("workorder.work-order:get", done.id)).version,
        transition: "cancel",
        reason: "Müşteri vazgeçti",
      })
    );
    const left = today() ?? [];
    expect(left.map(([code]) => code)).not.toContain(done.code);
    expect(left).toContainEqual([going.code, "Planlandı"]);
  });
});
