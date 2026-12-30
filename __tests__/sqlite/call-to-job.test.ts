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

type Call = {
  id: string;
  version: number;
  status: string;
  lostReason: string;
  account: { id: string } | null;
  object: { id: string } | null;
  phone: string;
  callerName: string;
  workOrder: { id: string } | null;
};
type Converted = { workOrder: { id: string }; plan: string | null };

// 20:30 in the workshop: after its hours.
const NOW = "2026-11-12T17:30:00.000Z";
let world: TestWorld;
let field: string;
beforeEach(() => {
  // A device program's: a vehicle is never taken in without its plate.
  world = createTestWorld({
    now: () => Date.parse(NOW),
    modules: SERVICE_MODULE_CODES.filter((code) => code !== "vehicle"),
  });
  field = save(world, "workorder.type", {
    code: "SAHA",
    name: "Saha onarımı",
    flow: "field",
  }).id;
});
afterEach(() => world.close());

const device = (code: string, name: string): string =>
  save(world, "asset.type", { code, name }).id;
const create = (input: Record<string, unknown> = {}): string =>
  valueOf<{ id: string }>(
    world.call("request.create", {
      name: "Elif Arslan",
      phone: "0533 444 55 66",
      address: "Bağdat Cad. 5",
      device: "Bosch kombi",
      description: "Su ısıtmıyor",
      ...input,
    })
  ).id;
const one = (id: string): Call =>
  valueOf<Call>(world.call("request.get", { id }));
const on = (channel: string, id: string, input: Record<string, unknown> = {}) =>
  world.call(channel, { id, version: one(id).version, ...input });
const convert = (id: string, input: Record<string, unknown> = {}): Converted =>
  valueOf<Converted>(on("request.convert", id, { type: field, ...input }));
const order = (id: string) => rowOf(world.call("workorder.work-order:get", id));
const usta = (name: string): string =>
  save(world, "planning.resource", {
    name,
    employee: save(world, "staff.employee", { name }).id,
  }).id;
const move = (id: string, transition: string, reason?: string): void => {
  valueOf(
    world.call("workorder.transition", {
      id,
      version: order(id).version,
      transition,
      ...(reason === undefined ? {} : { reason }),
    })
  );
};

describe("a call's job", () => {
  it(
    "has the address and the device that were said, without a person yet",
    () => {
      device("kombi", "Kombi");
      device("klima", "Klima ünitesi");
      const call = create();
      const job = convert(call, {
        plan: { startsAt: "2026-11-13T10:00", durationMin: 60 },
      });
      // Nobody was chosen: the day is kept and the job waits on the plan's list.
      expect(job.plan).toBeNull();
      const row = order(job.workOrder.id);
      expect(row).toMatchObject({
        planned_start: "2026-11-13T10:00",
        complaint: "Su ısıtmıyor",
      });
      expect(rowOf(world.call("asset.object:get", row.object))).toMatchObject({
        name: "Bosch kombi",
        owner: row.account,
      });
      expect(rowOf(world.call("party.account:get", row.account)).address).toBe(
        "Bağdat Cad. 5"
      );
      // The next call: the same device by its words, another by other words, none by strange ones.
      const objectOf = (said: string): unknown => {
        const next = create({ device: said, address: "Moda Cad. 1" });
        return order(convert(next).workOrder.id).object;
      };
      expect(objectOf("bosch kombi")).toBe(row.object);
      expect(objectOf("")).toBe(row.object);
      const klima = objectOf("Mitsubishi klima");
      expect(klima).not.toBe(row.object);
      expect(klima).not.toBeNull();
      expect(objectOf("Su sebili")).toBeNull();
      // An address on the card is not written over.
      expect(rowOf(world.call("party.account:get", row.account)).address).toBe(
        "Bağdat Cad. 5"
      );
    },
    SLOW
  );

  it(
    "is asked about a past day and a busy hour",
    () => {
      const cemal = usta("Cemal");
      const plan = (startsAt: string) => ({
        type: field,
        plan: { resource: cemal, startsAt, durationMin: 60 },
      });
      const first = create({ device: "" });
      expect(
        questionOf(on("request.convert", first, plan("2020-01-01T10:00")))
          .accept
      ).toBe("past_day");
      expect(convert(first, plan("2026-11-13T10:00")).plan).not.toBeNull();
      const second = create({ device: "" });
      expect(
        questionOf(on("request.convert", second, plan("2026-11-13T10:30")))
          .accept
      ).toBe("busy");
      expect(one(second).status).toBe("new");
      expect(
        convert(second, { ...plan("2026-11-13T10:30"), accept: ["busy"] }).plan
      ).not.toBeNull();
    },
    SLOW
  );

  it(
    "gives its call back when it is cancelled, and takes it again when restored",
    () => {
      const call = create({ device: "" });
      const job = convert(call).workOrder.id;
      move(job, "cancel");
      expect(one(call)).toMatchObject({ status: "new", workOrder: null });
      move(job, "restore");
      expect(one(call)).toMatchObject({
        status: "converted",
        workOrder: { id: job },
      });
      // Given up meanwhile: the restored job does not wake the call.
      move(job, "cancel");
      valueOf(on("request.markLost", call));
      move(job, "restore");
      expect(one(call).status).toBe("lost");
      // A job nobody called for has no call to follow it.
      const own = save(world, "workorder.work-order", {
        type: field,
        account: order(job).account,
      });
      move(own.id, "cancel");
    },
    SLOW
  );
});

describe("a call written down", () => {
  it(
    "keeps its caller while the name and phone stay, and finds the new one's",
    () => {
      const known = save(world, "party.account", {
        name: "Mehmet Kaya",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      const id = create();
      const edit = (input: Record<string, unknown>) =>
        on("request.edit", id, {
          name: "Elif Arslan",
          phone: "0533 444 55 66",
          address: "Bağdat Cad. 5",
          device: "Bosch kombi",
          description: "Hiç yanmıyor",
          ...input,
        });
      valueOf(edit({}));
      expect(one(id)).toMatchObject({
        account: null,
        description: "Hiç yanmıyor",
      });
      const other = { name: "Mehmet Kaya", phone: "0532 111 22 33" };
      valueOf(edit(other));
      expect(one(id)).toMatchObject({
        account: { id: known.id },
        callerName: "Mehmet Kaya",
      });
      expect(questionOf(edit({ ...other, name: "Can Su" })).accept).toBe(
        "same_customer"
      );
      valueOf(edit({ ...other, name: "Can Su", accept: ["new_customer"] }));
      expect(one(id).account?.id).not.toBe(known.id);
      valueOf(edit({ account: known.id, phone: "" }));
      expect(one(id)).toMatchObject({ account: { id: known.id }, phone: "" });
    },
    SLOW
  );

  it(
    "given up without a reason says so, and is opened again",
    () => {
      const id = create();
      valueOf(on("request.markLost", id));
      expect(one(id)).toMatchObject({
        status: "lost",
        lostReason: "Neden yazılmadı",
      });
      valueOf(on("request.reopen", id));
      expect(one(id)).toMatchObject({ status: "new", lostReason: "" });
      // Given up, it still becomes a job when the customer calls back.
      valueOf(on("request.markLost", id, { reason: "Pahalı" }));
      expect(convert(id).workOrder.id).toBeTruthy();
      expect(refusalOf(on("request.reopen", id))).toMatchObject({
        code: "WRONG_STATUS",
      });
    },
    SLOW
  );
});

describe("the hours offered", () => {
  const suggest = (input: Record<string, unknown> = {}) =>
    valueOf<{
      technicians: { resource: { id: string }; freeAt: string }[];
      startsAt: string;
      current: Record<string, unknown> | null;
    }>(world.call("planning.suggestResource", { durationMin: 60, ...input }));

  it(
    "are the next working morning's, and now's for an urgent call",
    () => {
      const cemal = usta("Cemal");
      expect(suggest()).toMatchObject({
        startsAt: "2026-11-13T09:00",
        current: null,
      });
      expect(suggest({ isUrgent: true })).toMatchObject({
        startsAt: "2026-11-12T21:00",
      });
      expect(suggest({ at: "2026-11-13T07:15" }).startsAt).toBe(
        "2026-11-13T07:15"
      );
      // Taken until 10:30: the first whole hour after it.
      const job = convert(create({ device: "" }), {
        plan: {
          resource: cemal,
          startsAt: "2026-11-13T09:00",
          durationMin: 90,
        },
      }).workOrder.id;
      expect(suggest().technicians).toMatchObject([
        { resource: { id: cemal }, freeAt: "2026-11-13T11:00" },
      ]);
      // The job itself keeps what it has.
      expect(suggest({ workOrder: job }).current).toEqual({
        resource: cemal,
        startsAt: "2026-11-13T09:00",
        minutes: 90,
      });
    },
    SLOW
  );

  it(
    "are freed by a cancelled job, held again by a restored one",
    () => {
      const cemal = usta("Cemal");
      const planned = () =>
        valueOf<{ items: { startsAt: string; endsAt: string }[] }>(
          world.call("planning.board", { from: "2026-11-12", to: "2026-11-13" })
        ).items.map(({ startsAt, endsAt }) => [startsAt, endsAt]);
      const job = convert(create({ device: "" }), {
        plan: {
          resource: cemal,
          startsAt: "2026-11-13T09:00",
          durationMin: 60,
        },
      }).workOrder.id;
      move(job, "cancel");
      expect(planned()).toEqual([]);
      move(job, "restore");
      expect(planned()).toEqual([["2026-11-13T09:00", "2026-11-13T10:00"]]);
      // Without a plan there is nothing to free or to take again.
      const loose = convert(create({ device: "" })).workOrder.id;
      move(loose, "cancel");
      move(loose, "restore");
      expect(planned()).toHaveLength(1);
    },
    SLOW
  );
});

describe("the device a caller names", () => {
  it(
    "is of the only type there is, whatever it is called",
    () => {
      device("kombi", "Kombi");
      const job = convert(create({ device: "Isıtıcı" }));
      expect(
        rowOf(world.call("asset.object:get", order(job.workOrder.id).object))
      ).toMatchObject({ name: "Isıtıcı" });
      // Written into another call, it is the one on record.
      const next = create({ device: "" });
      valueOf(
        on("request.edit", next, {
          name: "Elif Arslan",
          phone: "0533 444 55 66",
          device: "ısıtıcı",
          description: "Yine yanmıyor",
        })
      );
      expect(one(next).object?.id).toBe(order(job.workOrder.id).object);
      expect(order(convert(next).workOrder.id).object).toBe(
        order(job.workOrder.id).object
      );
    },
    SLOW
  );
});

it(
  "takes the device two calls named alike from the first one's job",
  () => {
    device("kombi", "Kombi");
    const [first, second] = [create(), create()];
    const { object } = order(convert(first).workOrder.id);
    expect(object).not.toBeNull();
    expect(order(convert(second).workOrder.id).object).toBe(object);
  },
  SLOW
);
