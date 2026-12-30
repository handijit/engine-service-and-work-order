import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  deliver,
  questionOf,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

type Shown = {
  id: string;
  version: number;
  starts_at: string;
  ends_at: string;
  resources: string[];
  account: string | null;
  object: string | null;
  title: string | null;
  customer: string;
  phone: string;
  plate: string;
  resourceNames: string;
};
type Board = {
  resources: { id: string }[];
  items: {
    ownerId: string;
    workOrder: string | null;
    resourceId: string | null;
    startsAt: string;
    isDone: boolean;
    customer: string;
    plate: string;
    address: string;
  }[];
};

let world: TestWorld;
beforeEach(() => {
  // 12:00 in the workshop.
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
});
afterEach(() => world.close());

const book = (input: Record<string, unknown>): string =>
  valueOf<{ id: string }>(
    world.call("planning.appointment.write", {
      durationMin: 60,
      resource: null,
      ...input,
    })
  ).id;
const listed = (input: Record<string, unknown> = {}): Shown[] =>
  valueOf<{ rows: Shown[] }>(world.call("planning.appointments", input)).rows;
const one = (id: string): Shown => listed({ id })[0] as Shown;
const board = (day: string): Board =>
  valueOf<Board>(world.call("planning.board", { from: day, to: day }));
const person = (name: string): string =>
  save(world, "planning.resource", {
    name,
    employee: save(world, "staff.employee", { name }).id,
  }).id;

describe("an appointment", () => {
  it(
    "is given to nobody yet, by a plate, a customer or typed words",
    () => {
      const owner = save(world, "party.account", {
        name: "Ahmet Demir",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      const car = save(world, "vehicle.profile", {
        plate: "34 ABC 123",
        owner: owner.id,
      }).object as string;
      // The plate alone says whose it is.
      const byPlate = book({
        startsAt: "2026-11-13T10:00",
        object: car,
        title: "Yağ değişimi",
      });
      expect(one(byPlate)).toMatchObject({
        account: owner.id,
        customer: "Ahmet Demir",
        phone: "+905321112233",
        plate: "34 ABC 123",
        resourceNames: "",
        ends_at: "2026-11-13T11:00",
      });
      // A new customer is opened with the phone; a plate nobody knows stays in the words.
      const typed = book({
        startsAt: "2026-11-13T12:00",
        customer: { name: "Elif Arslan", phone: "0533 444 55 66" },
      });
      expect(one(typed)).toMatchObject({
        customer: "Elif Arslan",
        phone: "+905334445566",
        plate: "",
      });
      const words = book({
        startsAt: "2026-11-13T13:00",
        title: "06 YENI 1",
      });
      expect(one(words)).toMatchObject({ account: null, customer: "" });
      // An object without an owner has no customer either.
      const ownerless = save(world, "vehicle.profile", { plate: "34 SAH 001" });
      expect(
        one(book({ startsAt: "2026-11-13T14:00", object: ownerless.object }))
      ).toMatchObject({ account: null, plate: "34 SAH 001" });
      // Found by the customer, the plate, the phone and the words.
      for (const [search, id] of [
        ["ahmet", byPlate],
        ["34ABC123", byPlate],
        ["elif", typed],
        ["yeni", words],
      ] as const)
        expect(
          listed({ search }).map((row) => row.id),
          search
        ).toEqual([id]);
      expect(listed({ today: true })).toEqual([]);
      const now = book({ startsAt: "2026-11-12T15:00", title: "Bugünkü" });
      expect(listed({ today: true }).map((row) => row.id)).toEqual([now]);
      // Nobody was chosen: they stand in a column of their own on the calendar.
      const day = board("2026-11-13");
      expect(day.items.map((item) => item.resourceId)).toEqual([
        null,
        null,
        null,
        null,
      ]);
      expect(day.items.find((item) => item.ownerId === byPlate)).toMatchObject({
        customer: "Ahmet Demir",
        plate: "34 ABC 123",
        isDone: false,
        workOrder: null,
      });
    },
    SLOW
  );

  it(
    "asks before a day already gone and an hour already taken",
    () => {
      const usta = person("Cemal");
      const past = { startsAt: "2020-01-01T10:00", title: "Eski" };
      const asked = questionOf(
        world.call("planning.appointment.write", {
          ...past,
          durationMin: 60,
          resource: null,
        })
      );
      expect(asked.accept).toBe("past_day");
      expect(asked.message).toContain("01.01.2020");
      const old = book({ ...past, accept: ["past_day"] });
      // Put right on the same day it is not asked again.
      expect(book({ id: old, ...past, title: "Eski iş" })).toBe(old);
      expect(one(old).title).toBe("Eski iş");

      const first = book({ startsAt: "2026-11-13T10:00", resource: usta });
      const clash = {
        startsAt: "2026-11-13T10:30",
        durationMin: 60,
        resource: usta,
      };
      const busy = questionOf(world.call("planning.appointment.write", clash));
      expect(busy.accept).toBe("busy");
      const both = book({ ...clash, accept: ["busy"] });
      expect(both).not.toBe(first);
      expect(
        refusalOf(
          world.call("planning.appointment.write", { ...clash, id: "yok" })
        )
      ).toMatchObject({ code: "NOT_FOUND" });
    },
    SLOW
  );

  it(
    "is moved with its length, given to somebody and deleted",
    () => {
      const cemal = person("Cemal");
      const veli = person("Veli");
      const id = book({ startsAt: "2026-11-13T10:00", durationMin: 90 });
      const move = (input: Record<string, unknown>) =>
        world.call("planning.appointment.move", { id, ...input });
      valueOf(move({ startsAt: "2026-11-14T09:00" }));
      expect(one(id)).toMatchObject({
        starts_at: "2026-11-14T09:00",
        ends_at: "2026-11-14T10:30",
        resources: [],
      });
      // From nobody's column to Cemal's, then to Veli's, stretched on the way.
      valueOf(
        move({ startsAt: "2026-11-14T09:00", resource: cemal, from: null })
      );
      valueOf(
        move({
          startsAt: "2026-11-14T09:00",
          endsAt: "2026-11-14T11:00",
          resource: veli,
          from: cemal,
        })
      );
      expect(one(id)).toMatchObject({
        resources: [veli],
        resourceNames: "Veli",
        ends_at: "2026-11-14T11:00",
      });
      // Another given beside the first stays while the first is not changed.
      const both = save(world, "planning.appointment", {
        starts_at: "2026-11-15T09:00",
        ends_at: "2026-11-15T10:00",
        resources: [veli, cemal],
      });
      book({ id: both.id, startsAt: "2026-11-15T09:00", resource: veli });
      expect(one(both.id).resources).toEqual([veli, cemal]);
      book({ id: both.id, startsAt: "2026-11-15T09:00", resource: cemal });
      expect(one(both.id).resources).toEqual([cemal]);
      expect(questionOf(move({ startsAt: "2026-01-01T09:00" })).accept).toBe(
        "past_day"
      );
      expect(
        refusalOf(
          world.call("planning.appointment.move", {
            id: "yok",
            startsAt: "2026-11-14T09:00",
          })
        ).code
      ).toBe("NOT_FOUND");
      const { version } = one(id);
      rowOf({
        ...(world.call("planning.appointment:remove", {
          id,
          version,
        }) as object),
        row: {},
      });
      expect(listed().map((row) => row.id)).toEqual([both.id]);
      expect(board("2026-11-14").items).toEqual([]);
    },
    SLOW
  );
});

describe("the calendar", () => {
  it(
    "names a job's customer, plate and address and says when it is done",
    () => {
      const usta = person("Cemal");
      const owner = save(world, "party.account", {
        name: "Ahmet Demir",
        kind: "individual",
        address: "Bağdat Cad. 5",
        district: "Kadıköy",
        city: "İstanbul",
      });
      const order = save(world, "workorder.work-order", {
        type: save(world, "workorder.type", { code: "B", name: "Bakım" }).id,
        account: owner.id,
        object: save(world, "vehicle.profile", {
          plate: "34 ABC 123",
          owner: owner.id,
        }).object,
      });
      valueOf(
        world.call("planning.assign", {
          workOrder: order.id,
          resources: [usta],
          startsAt: "2026-11-12T11:00",
          durationMin: 120,
        })
      );
      const shown = () => board("2026-11-12").items[0];
      expect(shown()).toMatchObject({
        workOrder: order.id,
        customer: "Ahmet Demir",
        plate: "34 ABC 123",
        address: "Bağdat Cad. 5, Kadıköy/İstanbul",
        isDone: false,
      });
      // The customer's own address stands at the job's head too.
      expect(
        valueOf<{ address: string }>(
          world.call("workorder.head", { id: order.id })
        ).address
      ).toBe("Bağdat Cad. 5, Kadıköy/İstanbul");
    },
    SLOW
  );
});

describe("the plan's odd hours", () => {
  it(
    "names a refused field as the form does, and one it does not know as it is",
    () => {
      const refused = (input: Record<string, unknown>) =>
        refusalOf(
          world.call("planning.appointment:save", {
            starts_at: "2026-11-13T10:00",
            ends_at: "2026-11-13T11:00",
            resources: [],
            title: "İş",
            ...input,
          })
        ).fields;
      expect(refused({ ends_at: "2026-11-13T09:00" })).toEqual(["ends_at"]);
      expect(refused({ note: "x".repeat(20_000) }).length).toBeGreaterThan(0);
    },
    SLOW
  );

  it(
    "is written over a busy hour once that is answered, when it is moved there",
    () => {
      const usta = person("Cemal");
      book({ startsAt: "2026-11-13T10:00", resource: usta });
      const id = book({ startsAt: "2026-11-13T14:00", resource: usta });
      const move = (accept?: string[]) =>
        world.call("planning.appointment.move", {
          id,
          startsAt: "2026-11-13T10:00",
          ...(accept === undefined ? {} : { accept }),
        });
      expect(questionOf(move()).accept).toBe("busy");
      valueOf(move(["busy"]));
      expect(one(id).starts_at).toBe("2026-11-13T10:00");
    },
    SLOW
  );

  it("refuses a customer of no name and no phone", () => {
    expect(
      refusalOf(
        world.call("planning.appointment.write", {
          startsAt: "2026-11-13T10:00",
          durationMin: 60,
          resource: null,
          customer: { name: "", phone: "" },
        })
      ).code
    ).toBe("INVALID");
    // A phone alone is a customer: it is their name until it is known.
    const id = book({
      startsAt: "2026-11-13T10:00",
      customer: { name: "", phone: "0533 444 55 66" },
    });
    expect(one(id)).toMatchObject({
      customer: "0533 444 55 66",
      phone: "+905334445566",
    });
  });
});

describe("a job on the plan", () => {
  const jobOf = (): string =>
    save(world, "workorder.work-order", {
      type: save(world, "workorder.type", { code: "ONR", name: "Onarım" }).id,
      account: save(world, "party.account", {
        name: "Ahmet Demir",
        kind: "individual",
      }).id,
    }).id;
  type Suggested = {
    startsAt: string;
    current: { resource: string | null } | null;
  };

  it(
    "is offered the working day's first hour in the early morning",
    () => {
      person("Cemal");
      const early = createTestWorld({
        now: () => Date.parse("2026-11-12T03:20:00.000Z"),
      });
      try {
        expect(
          valueOf<Suggested>(early.call("planning.suggestResource", {}))
            .startsAt
        ).toBe("2026-11-12T09:00");
      } finally {
        early.close();
      }
    },
    SLOW
  );

  it(
    "ends now when it is done before its hour",
    () => {
      const order = jobOf();
      valueOf(
        world.call("planning.assign", {
          workOrder: order,
          resources: [person("Cemal")],
          startsAt: "2026-11-12T10:00",
          durationMin: 300,
        })
      );
      deliver(world, order);
      expect(
        world.read(
          `SELECT starts_at, ends_at FROM scheduling_plan WHERE owner_id = '${order}'`
        )
      ).toEqual([
        { starts_at: "2026-11-12T10:00", ends_at: "2026-11-12T12:00" },
      ]);
    },
    SLOW
  );
});
