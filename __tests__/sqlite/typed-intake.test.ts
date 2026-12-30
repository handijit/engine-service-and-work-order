import { SERVICE_MODULE_CODES } from "@handijitcom/engine-service-and-work-order";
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

let world: TestWorld;
let type: string;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
  type = save(world, "workorder.type", { code: "B", name: "Bakım" }).id;
});
afterEach(() => world.close());

const count = (table: string): number =>
  (
    world.read<{ n: number }>(
      `SELECT COUNT(*) AS n FROM ${table} WHERE deleted_at IS NULL`
    )[0] as { n: number }
  ).n;
const finish = (input: Record<string, unknown>) =>
  world.call("intake.finish", { type, ...input });
const car = (plate: string, owner: Record<string, unknown>) => ({
  card: { code: plate, isVehicle: true, make: "Fiat", model: "Egea", owner },
});
const jobOf = (answer: unknown) =>
  rowOf(
    world.call(
      "workorder.work-order:get",
      valueOf<{ workOrder: { id: string } }>(answer).workOrder.id
    )
  );

// One press writes the customer, the vehicle and the job, or none of them.
describe("a vehicle or a device typed at the counter", () => {
  it(
    "is registered with its owner and its job in one write",
    () => {
      const job = jobOf(
        finish(
          car("34 ABC 123", { name: "Ayşe Kaya", phone: "0532 111 22 33" })
        )
      );
      expect(rowOf(world.call("party.account:get", job.account))).toMatchObject(
        {
          name: "Ayşe Kaya",
          phone: "+905321112233",
        }
      );
      // A refused job leaves neither the vehicle nor its owner behind.
      const before = [count("party_account"), count("asset_object")];
      expect(
        refusalOf(
          world.call("intake.finish", {
            type: "yok",
            ...car("34 ABC 124", { name: "Kimse" }),
          })
        ).code
      ).not.toBe("FAULT");
      expect(refusalOf(finish(car("34 ABC 125", {})))).toMatchObject({
        reason: "ownerRequired",
        fields: ["owner"],
      });
      expect(refusalOf(finish({})).code).toBe("NOT_FOUND");
      expect([count("party_account"), count("asset_object")]).toEqual(before);
      // The one on record is taken by its id, whatever was typed to find it.
      expect(
        valueOf<{ objects: { object: { id: string } }[] }>(
          world.call("intake.start", { code: "x", object: job.object })
        ).objects.map((each) => each.object.id)
      ).toEqual([job.object]);
    },
    SLOW
  );

  it(
    "asks whether another name on a known phone is the same person",
    () => {
      const phone = "0532 111 22 33";
      const first = jobOf(
        finish(car("34 AA 001", { name: "Ayşe Kaya", phone }))
      );
      // The same name and phone, or the phone alone: the same customer, no question.
      for (const [plate, owner] of [
        ["34 AA 002", { name: "ayşe kaya", phone }],
        ["34 AA 003", { phone }],
      ] as const)
        expect(jobOf(finish(car(plate, owner))).account).toBe(first.account);
      const other = car("34 AA 004", { name: "Veli Kaya", phone });
      const asked = questionOf(finish(other));
      expect(asked.accept).toBe("same_customer");
      expect(asked.message).toContain("Ayşe Kaya");
      expect(
        jobOf(finish({ ...other, accept: ["same_customer"] })).account
      ).toBe(first.account);
      const own = jobOf(
        finish({
          ...car("34 AA 005", { name: "Veli Kaya", phone }),
          accept: ["new_customer"],
        })
      );
      expect(own.account).not.toBe(first.account);
      expect(rowOf(world.call("party.account:get", own.account)).name).toBe(
        "Veli Kaya"
      );
      // One chosen from the list is never asked about.
      expect(
        jobOf(
          finish(
            car("34 AA 006", { account: first.account, name: "Ayşe Kaya" })
          )
        ).account
      ).toBe(first.account);
      expect(
        refusalOf(finish(car("34 AA 007", { name: "Can", phone: "12" })))
      ).toMatchObject({ reason: "phoneUnreadable", fields: ["phone"] });
    },
    SLOW
  );

  it(
    "gives a known name's card the phone it lacked, once it is the same person",
    () => {
      const known = save(world, "party.account", {
        name: "Kemal Aktaş",
        kind: "individual",
      });
      const typed = car("34 KA 001", {
        name: "Kemal Aktaş",
        phone: "0533 444 55 66",
      });
      expect(questionOf(finish(typed)).accept).toBe("same_customer");
      expect(
        jobOf(finish({ ...typed, accept: ["same_customer"] })).account
      ).toBe(known.id);
      expect(rowOf(world.call("party.account:get", known.id)).phone).toBe(
        "+905334445566"
      );
      // Now a phone each: another Kemal with another phone is somebody else.
      expect(
        jobOf(
          finish(
            car("34 KA 002", { name: "Kemal Aktaş", phone: "0533 444 55 67" })
          )
        ).account
      ).not.toBe(known.id);
    },
    SLOW
  );

  it(
    "takes devices without a number apart, and says what the owner owes",
    () => {
      // A device program's: a vehicle is never taken in without its plate.
      world.close();
      world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
        modules: SERVICE_MODULE_CODES.filter((code) => code !== "vehicle"),
      });
      type = save(world, "workorder.type", { code: "B", name: "Bakım" }).id;
      const kind = save(world, "asset.type", {
        code: "tv",
        name: "Televizyon",
      });
      const device = (name: string, extra = {}) =>
        jobOf(
          finish({
            card: {
              code: "",
              isVehicle: false,
              type: kind.id,
              name,
              owner: { name: "Elif Arslan", phone: "0533 000 00 01" },
              ...extra,
            },
          })
        );
      const first = device("Samsung");
      const second = device("");
      expect(second.object).not.toBe(first.object);
      expect(second.account).toBe(first.account);
      expect(
        valueOf<{ objects: { debt: number; ownerName: string }[] }>(
          world.call("intake.start", { code: "-", object: first.object })
        ).objects
      ).toMatchObject([{ debt: 0, ownerName: "Elif Arslan" }]);
    },
    SLOW
  );

  it(
    "puts a new vehicle's tyres on the shelf in one write",
    () => {
      const taken = valueOf<{ id: string }>(
        world.call("safekeeping.item.receive", {
          type: "tire_set",
          tire: { size: "195/65 r15" },
          ...car("34 LS 001", { name: "Lale Su", phone: "0535 000 00 01" }),
        })
      );
      expect(taken.id).toBeTruthy();
      expect([count("party_account"), count("asset_object")]).toEqual([1, 1]);
    },
    SLOW
  );
});

describe("what was typed beside a vehicle or a device on record", () => {
  const card = (id: string, channel = "vehicle.profile") =>
    rowOf(world.call(`${channel}:get`, id));
  const typed = (code: string, more: Record<string, unknown> = {}) => ({
    card: {
      code,
      isVehicle: true,
      owner: { name: "", phone: "" },
      ...more,
    },
  });

  it(
    "is written on its card, make and model each on its own",
    () => {
      const { id, object } = save(world, "vehicle.profile", {
        plate: "34 ABC 123",
        make: "Fiat",
        model: "Egea",
      });
      // Nobody owned it: who brings it does from now on.
      const first = jobOf(
        finish({
          object,
          ...typed("34 ABC 123", {
            make: "Tofaş",
            model: "Egea",
            owner: { name: "", phone: "0532 111 22 33" },
          }),
        })
      );
      expect(card(id)).toMatchObject({ make: "Tofaş", model: "Egea" });
      expect(rowOf(world.call("party.account:get", first.account)).name).toBe(
        "0532 111 22 33"
      );
      // Their phone alone is the owner said again, and nothing said is the owner too.
      for (const owner of [
        { name: "", phone: "0532 111 22 33" },
        { name: "", phone: "" },
      ])
        expect(
          jobOf(
            finish({
              object,
              ...typed("34 ABC 123", { model: "Doblo", owner }),
              accept: ["open_job", "second_job"],
            })
          ).account
        ).toBe(first.account);
      expect(card(id)).toMatchObject({ make: "Tofaş", model: "Doblo" });
    },
    SLOW
  );

  it(
    "is a device's name, kept when none was typed",
    () => {
      const owner = save(world, "party.account", {
        name: "Ayşe Kaya",
        kind: "individual",
      });
      const device = save(world, "asset.object", {
        type: save(world, "asset.type", { code: "TEL", name: "Telefon" }).id,
        code: "SN-1",
        name: "iPhone",
        owner: owner.id,
      });
      for (const [name, kept] of [
        ["iPhone 13", "iPhone 13"],
        ["", "iPhone 13"],
      ] as const) {
        valueOf(
          finish({
            object: device.id,
            ...typed("SN-1", { isVehicle: false, name }),
            accept: ["open_job", "second_job"],
          })
        );
        expect(card(device.id, "asset.object").name).toBe(kept);
      }
      expect(refusalOf(finish({ object: "yok", ...typed("SN-1") })).code).toBe(
        "NOT_FOUND"
      );
    },
    SLOW
  );

  it("owes nothing when nobody owns it", () => {
    save(world, "vehicle.profile", { plate: "34 SAH 001" });
    expect(
      valueOf<{ objects: { debt: number }[] }>(
        world.call("intake.start", { code: "34 SAH 001" })
      ).objects
    ).toMatchObject([{ debt: 0 }]);
  });
});

it(
  "offers the customers seen last while nothing is typed, then the one whose phone is",
  () => {
    const world = createTestWorld();
    try {
      valueOf(world.call("sample.load"));
      const offered = valueOf<{ id: string }[]>(
        world.call("workorder.view.customers", {})
      );
      expect(offered.length).toBeGreaterThan(0);
      const [latest] = world.read<{ id: string }>(
        `SELECT customer_account_id AS id FROM workorder_work_order
        WHERE deleted_at IS NULL ORDER BY opened_on DESC, code_key DESC LIMIT 1`
      );
      expect(offered.map(({ id }) => id)).toContain(latest?.id);
      save(world, "party.account", {
        name: "Zehra Telefon",
        kind: "individual",
        phone: "0532 987 65 43",
      });
      expect(
        valueOf<{ name: string }[]>(
          world.call("workorder.view.customers", { search: "0532 987 65" })
        ).map(({ name }) => name)
      ).toEqual(["Zehra Telefon"]);
    } finally {
      world.close();
    }
  },
  SLOW
);

describe("half a code typed for a new object", () => {
  it(
    "is asked about, the owner's own vehicle named, and opened once it is meant",
    () => {
      jobOf(finish(car("06 TIB 99", { name: "Can Er", phone: "05320000001" })));
      const mine = jobOf(
        finish(car("34 TIB 45", { name: "Ali Kar", phone: "05320000002" }))
      );
      jobOf(finish(car("35 TIB 7", { name: "Ece Su", phone: "05320000003" })));
      const half = car("tib", { account: mine.account, name: "Ali Kar" });
      expect(questionOf(finish(half))).toEqual({
        accept: "part_of_code",
        message:
          "34 TIB 45 kayıtlı. Yazdığınız: tib. Yine de yeni cihaz olarak açılsın mı?",
      });
      expect(count("asset_object")).toBe(3);
      valueOf(finish({ ...half, accept: ["part_of_code"] }));
      expect(count("asset_object")).toBe(4);
      // A plate nothing is like is not asked about, unless it has no digit at all.
      valueOf(finish(car("34 ABC 1", { account: mine.account })));
      expect(
        questionOf(finish(car("servis", { account: mine.account }))).message
      ).toBe(
        "Yazdığınız servis içinde rakam yok. Yine de yeni cihaz olarak açılsın mı?"
      );
      // Asked about, nobody is registered: the owner typed beside it neither.
      const owners = count("party_account");
      questionOf(finish(car("tib", { name: "Yeni Kişi" })));
      expect(count("party_account")).toBe(owners);
      const none = refusalOf(finish(car("", { account: mine.account })));
      expect(none.reason).not.toBe("partOfCode");
    },
    SLOW
  );

  it(
    "is only a piece of a number on record for a device, whose number may be missing",
    () => {
      const device = (code: string) => ({
        card: {
          code,
          isVehicle: false,
          type: save(world, "asset.type", {
            code: `T${code}`,
            name: `T${code}`,
          }).id,
          name: "iPhone 13",
          owner: { name: "Ali Kar", phone: "05320000002" },
        },
      });
      valueOf(finish(device("356938035643809")));
      expect(questionOf(finish(device("5643809")))).toMatchObject({
        accept: "part_of_code",
        message: expect.stringContaining("356938035643809 kayıtlı.") as string,
      });
      for (const code of ["yok", "ABCDEF"]) valueOf(finish(device(code)));
      expect(count("asset_object")).toBe(3);
    },
    SLOW
  );
});
