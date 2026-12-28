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
