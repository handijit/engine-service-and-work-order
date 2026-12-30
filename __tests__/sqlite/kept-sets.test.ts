import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  questionOf,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

type Set = {
  id: string;
  version: number;
  label: string;
  status: string;
  account: string;
  accountId: string;
  objectCode: string;
  size: string | null;
  season: string | null;
  bin: string | null;
  fee: number;
};

const TIRE = { size: "205/55 R16", brand: "Lassa", season: "winter" };
let world: TestWorld;
let owner: string;
let car: string;
let bins: { id: string; code: string }[];

beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T08:00:00.000Z"),
    sector: {
      terms: {
        custody: "Lastik takımı",
        "custody.plural": "Lastik takımları",
        "custody.acc": "lastik takımını",
      },
      settings: {
        "safekeeping.kind": "tire_set",
        "recall.seasons": [{ season: "winter", startsOn: "11-15" }],
      },
    },
  });
  save(world, "asset.type", { code: "arac", name: "Araç", meter_unit: "km" });
  save(world, "workorder.type", { code: "SEZON", name: "Sezon değişimi" });
  owner = customer("Ayşe Yılmaz");
  car = carOf("34 ABC 123", owner);
  valueOf(
    world.call("safekeeping.layout.addBlock", {
      code: "A",
      shelves: 1,
      bins: 3,
    })
  );
  bins = valueOf(world.call("safekeeping.bins.free", {}));
});
afterEach(() => world.close());

const customer = (name: string): string =>
  save(world, "party.account", { name, kind: "individual" }).id;
const carOf = (plate: string, account: string): string =>
  save(world, "vehicle.profile", { plate, owner: account }).object as string;
const take = (input: object = {}): { id: string; label: string } =>
  valueOf(
    world.call("safekeeping.item.receive", {
      object: car,
      account: owner,
      type: "tire_set",
      tire: TIRE,
      bin: bins[0]?.id,
      ...input,
    })
  );
const read = (id: string): { item: Set; owed: number } =>
  valueOf(world.call("safekeeping.view.get", { id }));
const balance = (account: string): number =>
  rowOf(world.call("party.account:get", account)).balance as number;
const statement = (account: string): { description: string; type: string }[] =>
  valueOf<{ rows: { description: string; type: string }[] }>(
    world.call("billing.statement", {
      account,
      from: "2026-01-01",
      to: "2026-12-31",
    })
  ).rows;
const reminders = (): { status: string; account: string }[] => {
  valueOf(world.call("recall.scan", {}));
  return (
    world.call("recall.recall:list", {}) as {
      rows: { status: string; account: string }[];
    }
  ).rows;
};

describe("a kept set's fee", () => {
  it(
    "is its owner's debt, changed and taken back on the set",
    () => {
      const { id } = take({ fee: 60_000 });
      expect(read(id)).toMatchObject({ item: { fee: 60_000 }, owed: 60_000 });
      expect(statement(owner)).toMatchObject([
        {
          type: "Borç",
          description: "Saklama ücreti · 34 ABC 123 · 205/55 R16",
        },
      ]);
      valueOf(world.call("safekeeping.fee.set", { item: id, amount: 50_000 }));
      expect(balance(owner)).toBe(50_000);
      valueOf(world.call("safekeeping.fee.set", { item: id, amount: 0 }));
      expect(read(id)).toMatchObject({ item: { fee: 0 }, owed: 0 });
      valueOf(world.call("safekeeping.fee.set", { item: id, amount: 0 }));
      valueOf(world.call("safekeeping.fee.set", { item: id, amount: 70_000 }));
      expect(balance(owner)).toBe(70_000);
    },
    SLOW
  );

  it(
    "asks of a set going out unpaid, and takes the money there",
    () => {
      const { id } = take();
      const ask = world.call("safekeeping.handOver", {
        item: id,
        labelScan: "1",
        fee: 60_000,
      });
      expect(questionOf(ask)).toEqual({
        message:
          "Ayşe Yılmaz 600,00 TL borçlu. Takım yine de teslim edilsin mi?",
        accept: "in_debt",
      });
      // Nothing of a refused hand-over stays.
      expect(read(id)).toMatchObject({
        item: { fee: 0, status: "stored" },
        owed: 0,
      });
      valueOf(
        world.call("safekeeping.handOver", {
          item: id,
          labelScan: "e1",
          fee: 60_000,
          payment: { amount: 60_000, method: "cash" },
        })
      );
      expect(read(id)).toMatchObject({
        item: { fee: 60_000, status: "released" },
        owed: 0,
      });
      const other = take();
      valueOf(
        world.call("safekeeping.handOver", {
          item: other.id,
          handedTo: "Oğlu",
          fee: 10_000,
          accept: ["in_debt"],
        })
      );
      expect(balance(owner)).toBe(10_000);
    },
    SLOW
  );
});

describe("a kept set put right", () => {
  it(
    "comes back to its bin with its season call when its hand-back is undone",
    () => {
      const { id } = take();
      expect(reminders()).toMatchObject([{ status: "listed" }]);
      valueOf(world.call("safekeeping.handOver", { item: id }));
      expect(reminders()).toMatchObject([{ status: "converted" }]);
      expect(
        valueOf(world.call("safekeeping.handOver.undo", { item: id }))
      ).toEqual({ id, bin: "A-01-01" });
      expect(read(id).item.status).toBe("stored");
      expect(reminders()).toMatchObject([{ status: "listed" }]);
      expect(
        refusalOf(world.call("safekeeping.handOver.undo", { item: id })).code
      ).toBe("WRONG_STATUS");
    },
    SLOW
  );

  it(
    "goes to the car and the owner it is of, with its fee and its call",
    () => {
      const { id } = take({ fee: 60_000 });
      reminders();
      const can = customer("Can Demir");
      const his = carOf("35 K 35", can);
      valueOf(
        world.call("safekeeping.item.assign", {
          item: id,
          version: read(id).item.version,
          object: his,
          card: {
            code: "35 K 35",
            isVehicle: true,
            owner: { account: can, name: "Can Demir", phone: "" },
          },
        })
      );
      expect(read(id)).toMatchObject({
        item: { objectCode: "35 K 35", account: "Can Demir", fee: 60_000 },
        owed: 60_000,
      });
      expect(balance(owner)).toBe(0);
      expect(reminders()).toMatchObject([{ account: can }]);
    },
    SLOW
  );

  it(
    "is deleted with its fee and its call; its bin is free",
    () => {
      const { id } = take({ fee: 60_000 });
      reminders();
      valueOf(
        world.call("safekeeping.item.discard", {
          item: id,
          version: read(id).item.version,
        })
      );
      expect(balance(owner)).toBe(0);
      expect(reminders()).toEqual([]);
      expect(
        valueOf<{ total: number }>(world.call("safekeeping.view.list", {}))
          .total
      ).toBe(0);
      expect(
        valueOf<{ code: string }[]>(world.call("safekeeping.bins.free", {}))[0]
          ?.code
      ).toBe("A-01-01");
    },
    SLOW
  );

  it("asks of a second set of a car already on the shelf", () => {
    take();
    expect(
      questionOf(
        world.call("safekeeping.item.receive", {
          object: car,
          account: owner,
          type: "tire_set",
          tire: TIRE,
        })
      )
    ).toEqual({
      message:
        "Lastik takımı zaten var (E000001). Yine de yeni kayıt açılsın mı?",
      accept: "same_asset",
    });
    take({ bin: bins[1]?.id, accept: ["same_asset"] });
  });

  it("changes places with another set while the rack is full", () => {
    const one = take();
    const two = take({ bin: bins[1]?.id, accept: ["same_asset"] });
    valueOf(world.call("safekeeping.swap", { item: one.id, other: two.id }));
    expect([read(one.id).item.bin, read(two.id).item.bin]).toEqual([
      "A-01-02",
      "A-01-01",
    ]);
  });
});

describe("a kept set found and shown", () => {
  it(
    "is found by its label or its bin, handed back or not",
    () => {
      const { id } = take();
      const hits = (text: string): unknown[] =>
        valueOf<{ kind: string }[]>(
          world.call("shell.search", { text })
        ).filter(({ kind }) => kind === "kept");
      const hit = {
        kind: "kept",
        id,
        title: "E000001",
        subtitle: "34 ABC 123 · Ayşe Yılmaz · Göz A-01-01",
      };
      expect(hits("e1")).toEqual([hit]);
      expect(hits("a-01-01")).toEqual([hit]);
      valueOf(world.call("safekeeping.handOver", { item: id }));
      expect(hits("E000001")).toEqual([
        { ...hit, subtitle: "34 ABC 123 · Ayşe Yılmaz" },
      ]);
    },
    SLOW
  );

  it("says that its car was sold since", () => {
    const { id } = take();
    const seen = (): unknown =>
      valueOf<{ carOwner: unknown }>(world.call("safekeeping.view.get", { id }))
        .carOwner;
    expect(seen()).toBeNull();
    const can = customer("Can Demir");
    const { version } = rowOf(world.call("vehicle.profile:get", car));
    save(world, "vehicle.profile", {
      id: car,
      version,
      owner: can,
    });
    expect(seen()).toEqual({ id: can, name: "Can Demir" });
  });
});

describe("Sezon değişimi", () => {
  it(
    "hands the kept set over, shelves the one taken off in its bin and delivers the job",
    () => {
      const { id } = take();
      const done = valueOf<{
        workOrder: { id: string; code: string };
        received: { id: string; label: string; bin: string };
      }>(
        world.call("safekeeping.season.change", {
          item: id,
          incoming: { tire: { ...TIRE, season: "summer" }, pieces: 4 },
          fee: 150_000,
          payment: { amount: 100_000, method: "cash" },
        })
      );
      expect(read(id).item).toMatchObject({ status: "released", bin: null });
      expect(done.received).toMatchObject({ label: "E000002", bin: "A-01-01" });
      expect(read(done.received.id).item).toMatchObject({
        season: "summer",
        objectCode: "34 ABC 123",
        account: "Ayşe Yılmaz",
      });
      expect(
        rowOf(world.call("workorder.work-order:get", done.workOrder.id)).status
      ).toBe("closed");
      expect(
        valueOf(world.call("workorder.money", { workOrder: done.workOrder.id }))
      ).toMatchObject({ total: 150_000, received: 100_000, remaining: 50_000 });
      expect(balance(owner)).toBe(50_000);
      const [row] = statement(owner);
      expect(row?.description).toContain("Sezon değişimi");
    },
    SLOW
  );

  it(
    "opens no job without a fee and frees the bin when nothing is left behind",
    () => {
      const { id } = take();
      expect(
        valueOf(
          world.call("safekeeping.season.change", {
            item: id,
            incoming: null,
            fee: 0,
          })
        )
      ).toEqual({ workOrder: null, received: null, prints: [] });
      expect(
        valueOf<{ total: number }>(world.call("workorder.view.list", {})).total
      ).toBe(0);
      expect(read(id).item.status).toBe("released");
    },
    SLOW
  );
});

describe("a kept set of no car", () => {
  const bare = (input: object = {}): { id: string } =>
    valueOf(
      world.call("safekeeping.item.receive", {
        account: owner,
        type: "tire_set",
        tire: TIRE,
        ...input,
      })
    );
  const change = (item: string, input: object = {}) =>
    world.call("safekeeping.season.change", {
      item,
      incoming: null,
      fee: 60_000,
      ...input,
    });

  it(
    "has its season changed as any other, whoever takes the old one",
    () => {
      const { id } = bare({ fee: 10_000 });
      expect(statement(owner)).toMatchObject([
        { description: "Saklama ücreti · 205/55 R16" },
      ]);
      const done = valueOf<{
        workOrder: { id: string };
        received: { bin: string | null };
      }>(
        change(id, {
          incoming: { tire: { ...TIRE, season: "summer" }, pieces: 4 },
          handedTo: "Oğlu",
          accept: ["owes"],
        })
      );
      expect(done.received.bin).toBeNull();
      const job = rowOf(
        world.call("workorder.work-order:get", done.workOrder.id)
      );
      expect(job).toMatchObject({ object: null, account: owner });
      expect(balance(owner)).toBe(70_000);
    },
    SLOW
  );

  it(
    "closes what was owed before with what is paid over the fee",
    () => {
      const { id } = bare({ fee: 10_000 });
      valueOf(change(id, { payment: { amount: 70_000, method: "cash" } }));
      expect(balance(owner)).toBe(0);
    },
    SLOW
  );

  it(
    "asks for a work type where there is none",
    () => {
      const { id } = bare();
      for (const row of (
        world.call("workorder.type:list", {}) as {
          rows: { id: string; version: number }[];
        }
      ).rows)
        world.call("workorder.type:remove", {
          id: row.id,
          version: row.version,
        });
      expect(refusalOf(change(id)).reason).toBe("seasonNoType");
    },
    SLOW
  );

  it("is given to a car nobody owns yet and stays its customer's", () => {
    const { id } = bare();
    const { object } = save(world, "vehicle.profile", { plate: "34 SAH 001" });
    valueOf(
      world.call("safekeeping.item.assign", {
        item: id,
        version: read(id).item.version,
        object,
        card: {
          code: "34 SAH 001",
          isVehicle: true,
          owner: { name: "", phone: "" },
        },
      })
    );
    expect(read(id).item).toMatchObject({
      objectCode: "34 SAH 001",
      accountId: owner,
      bin: null,
    });
    // Two without a bin have none to change.
    const other = bare({ accept: ["same_asset"] });
    valueOf(world.call("safekeeping.fee.set", { item: id, amount: 5_000 }));
    valueOf(world.call("safekeeping.fee.set", { item: id, amount: 5_000 }));
    expect(read(id).item.fee).toBe(5_000);
    valueOf(
      world.call("safekeeping.handOver", {
        item: other.id,
        accept: ["in_debt"],
      })
    );
    expect(
      valueOf(world.call("safekeeping.handOver.undo", { item: other.id }))
    ).toEqual({ id: other.id, bin: null });
  });
});

describe("a season's call", () => {
  type Reminder = {
    id: string;
    version: number;
    status: string;
    object: string | null;
  };
  const calls = (): Reminder[] => {
    reminders();
    return (world.call("recall.recall:list", {}) as { rows: Reminder[] }).rows;
  };
  const press = (channel: string, input: object = {}) => {
    const [{ id, version }] = calls() as [Reminder];
    return world.call(channel, { id, version, ...input });
  };
  const book = (): string =>
    valueOf<{ id: string }>(
      world.call("planning.appointment.write", {
        startsAt: "2026-11-20T10:00",
        durationMin: 60,
        resource: null,
        object: car,
      })
    ).id;
  const cancel = (id: string): void => {
    const { version } = rowOf(world.call("planning.appointment:get", id));
    expect(
      world.call("planning.appointment:remove", { id, version })
    ).toMatchObject({ ok: true });
  };

  it(
    "pressed on the wrong row waits again, and is left for the season",
    () => {
      take();
      expect(refusalOf(press("recall.markListed")).code).toBe("WRONG_STATUS");
      valueOf(press("recall.markInvited"));
      valueOf(press("recall.markListed"));
      expect(calls()).toMatchObject([{ status: "listed" }]);
      valueOf(press("recall.dismiss"));
      expect(refusalOf(press("recall.dismiss")).code).toBe("WRONG_STATUS");
      valueOf(press("recall.markListed"));
      expect(calls()).toMatchObject([{ status: "listed" }]);
    },
    SLOW
  );

  it(
    "waits again when its appointment is deleted, as it stood",
    () => {
      const { id: set } = take();
      const first = book();
      valueOf(press("recall.markBooked", { appointment: first }));
      valueOf(
        world.call("planning.appointment.move", {
          id: first,
          startsAt: "2026-11-21T10:00",
        })
      );
      expect(calls()).toMatchObject([{ status: "booked" }]);
      // Handed over and brought back meanwhile: its appointment still stands.
      valueOf(world.call("safekeeping.handOver", { item: set }));
      valueOf(world.call("safekeeping.handOver.undo", { item: set }));
      expect(calls()).toMatchObject([{ status: "booked" }]);
      cancel(first);
      expect(calls()).toMatchObject([{ status: "listed" }]);
      valueOf(press("recall.markInvited"));
      const second = book();
      valueOf(press("recall.markBooked", { appointment: second }));
      cancel(second);
      expect(calls()).toMatchObject([{ status: "invited" }]);
      valueOf(world.call("safekeeping.handOver", { item: set }));
      valueOf(world.call("safekeeping.handOver.undo", { item: set }));
      expect(calls()).toMatchObject([{ status: "invited" }]);
      // Left for the season: a hand-back taken back does not call them.
      valueOf(press("recall.dismiss"));
      valueOf(world.call("safekeeping.handOver", { item: set }));
      valueOf(world.call("safekeeping.handOver.undo", { item: set }));
      expect(calls()).toMatchObject([{ status: "dismissed" }]);
    },
    SLOW
  );
});

describe("goods kept that are no tyres", () => {
  const goods = (input: object = {}): string =>
    valueOf<{ id: string }>(
      world.call("safekeeping.item.receive", {
        account: owner,
        type: "general",
        description: "Jant",
        ...input,
      })
    ).id;

  it(
    "are called by their words on the fee and on the slip",
    () => {
      const id = goods({ fee: 10_000 });
      expect(statement(owner)).toMatchObject([
        { description: "Saklama ücreti · Jant" },
      ]);
      const slip = valueOf<{ html: string }>(
        world.call("outputs.render", {
          output: "safekeeping-receipt",
          record: id,
          params: {},
        })
      );
      expect(slip.html).toContain("Jant");
      // A set named by its size alone says it once, in the size's own box.
      const set = take({ bin: undefined, description: TIRE.size });
      expect(
        valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "safekeeping-receipt",
            record: set.id,
            params: {},
          })
        ).html
      ).toContain(TIRE.size);
    },
    SLOW
  );

  it("are taken in for a car on record as it was typed", () => {
    const id = goods({
      account: undefined,
      object: car,
      card: {
        code: "34 ABC 123",
        isVehicle: true,
        make: "Fiat",
        owner: { name: "", phone: "" },
      },
    });
    expect(read(id).item).toMatchObject({
      objectCode: "34 ABC 123",
      accountId: owner,
    });
  });
});
