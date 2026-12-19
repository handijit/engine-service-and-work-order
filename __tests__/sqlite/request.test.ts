import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type QueueRow = {
  id: string;
  version: number;
  code: string;
  receivedAt: string;
  callerName: string;
  phone: string;
  account: { id: string; name: string } | null;
  address: string;
  device: string;
  object: { id: string; code: string } | null;
  description: string;
  window: string;
  status: string;
  grade: string;
  score: number;
  isOverridden: boolean;
  waitingHours: number;
  callbackDueAt: string | null;
  lostReason: string;
  workOrder: { id: string; code: string } | null;
};
type Queue = {
  rows: QueueRow[];
  total: number;
  counts: Record<string, number>;
};

let now = Date.parse("2026-12-18T09:00:00.000Z");
let world: TestWorld;
beforeEach(() => {
  now = Date.parse("2026-12-18T09:00:00.000Z");
  world = createTestWorld({ now: () => now });
});
afterEach(() => {
  world.close();
});

const create = (input: Record<string, unknown>): { id: string; code: string } =>
  valueOf(
    world.call("request.create", {
      name: "Ayşe Yılmaz",
      description: "Buzdolabı soğutmuyor",
      ...input,
    })
  );
const queue = (tab = "open", search = ""): Queue =>
  valueOf<Queue>(world.call("request.queue", { tab, search }));
const one = (id: string): QueueRow =>
  valueOf<QueueRow>(world.call("request.get", { id }));
const hours = (count: number): void => {
  now += count * 60 * 60 * 1000;
};

// Section 5.2 request (ux/service-and-work-order.md "Çağrılar"): a call, its priority, its queue.
describe("the request module", () => {
  it(
    "numbers a call, finds the caller by the phone and orders the queue by the priority",
    () => {
      const customer = save(world, "party.account", {
        name: "Mehmet Kaya",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      const first = create({
        phone: "0532 111 22 33",
        name: "Mehmet Kaya",
        address: "Atatürk Cad. 12, Kadıköy",
        device: "Arçelik buzdolabı",
        triage: { urgency: "normal" },
        window: "morning",
      });
      expect(first.code).toBe("TL-000001");
      expect(one(first.id)).toMatchObject({
        account: { id: customer.id, name: "Mehmet Kaya" },
        phone: "+905321112233",
        address: "Atatürk Cad. 12, Kadıköy",
        device: "Arçelik buzdolabı",
        window: "morning",
        status: "new",
        grade: "low",
        score: 0,
        isOverridden: false,
      });
      // An unknown caller stays a caller until the call becomes a service slip.
      hours(2);
      const urgent = create({
        phone: "0533 000 00 01",
        name: "Zeynep Çelik",
        triage: { urgency: "urgent" },
      });
      const today = create({ name: "Ali Şahin", triage: { urgency: "today" } });
      expect(one(urgent.id)).toMatchObject({
        account: null,
        grade: "urgent",
        score: 80,
      });
      // Urgent first, then high, then the low call that has waited two hours.
      expect(queue().rows.map((row) => row.code)).toEqual([
        urgent.code,
        today.code,
        first.code,
      ]);
      expect(queue().counts).toEqual({
        new: 3,
        callback: 0,
        awaiting_appointment: 0,
        open: 3,
        all: 3,
      });
      // The search reads the caller, the address and the device.
      expect(queue("all", "arçelik").rows.map((row) => row.id)).toEqual([
        first.id,
      ]);
      // A stored score older than an hour is scored again: the waiting points.
      hours(30);
      expect(valueOf(world.call("request.refresh"))).toEqual({ scored: 3 });
      expect(valueOf(world.call("request.refresh"))).toEqual({ scored: 0 });
      // Whole hours since each call came in, one point each.
      const waited = (row: QueueRow): number =>
        Math.floor((now - Date.parse(row.receivedAt)) / 3_600_000);
      expect(one(first.id)).toMatchObject({
        score: waited(one(first.id)),
        waitingHours: waited(one(first.id)),
      });
      // Explained rule by rule, with the waiting points.
      expect(
        valueOf(world.call("request.priority.explain", { id: urgent.id }))
      ).toEqual({
        score: 80 + waited(one(urgent.id)),
        grade: "urgent",
        computedGrade: "urgent",
        isOverridden: false,
        overrideReason: "",
        rules: [{ description: "Acil", points: 80 }],
        waitingHours: waited(one(urgent.id)),
        waitingPoints: waited(one(urgent.id)),
      });
      expect(valueOf(world.call("request.triage"))).toEqual([
        expect.objectContaining({ key: "urgency", kind: "choice" }),
      ]);
    },
    SLOW
  );

  it(
    "sets a grade with its reason, calls back, waits for an appointment and loses a call",
    () => {
      const call = create({ triage: { urgency: "normal" } });
      // A grade by hand needs its reason (domain-sla's check).
      expect(
        refusalOf(
          world.call("request.priority.override", {
            id: call.id,
            version: one(call.id).version,
            grade: "high",
            reason: " ",
          })
        ).code
      ).toBe("INVALID");
      valueOf(
        world.call("request.priority.override", {
          id: call.id,
          version: one(call.id).version,
          grade: "high",
          reason: "Yaşlı müşteri",
        })
      );
      expect(one(call.id)).toMatchObject({ grade: "high", isOverridden: true });
      valueOf(
        world.call("request.priority.override", {
          id: call.id,
          version: one(call.id).version,
          grade: null,
        })
      );
      expect(one(call.id)).toMatchObject({ grade: "low", isOverridden: false });

      valueOf(
        world.call("request.callback.add", {
          id: call.id,
          version: one(call.id).version,
          dueAt: "2026-12-18T14:00:00.000+03:00",
        })
      );
      expect(one(call.id)).toMatchObject({
        status: "callback",
        callbackDueAt: "2026-12-18T11:00:00.000Z",
      });
      expect(queue("callback").total).toBe(1);
      valueOf(
        world.call("request.awaitAppointment", {
          id: call.id,
          version: one(call.id).version,
        })
      );
      expect(one(call.id)).toMatchObject({
        status: "awaiting_appointment",
        callbackDueAt: null,
      });
      // A stale version is refused.
      expect(
        refusalOf(
          world.call("request.markLost", {
            id: call.id,
            version: 1,
            reason: "Başka servis",
          })
        ).code
      ).toBe("CONFLICT");
      expect(
        refusalOf(
          world.call("request.markLost", {
            id: call.id,
            version: one(call.id).version,
            reason: "",
          })
        ).code
      ).toBe("INVALID");
      valueOf(
        world.call("request.markLost", {
          id: call.id,
          version: one(call.id).version,
          reason: "Başka servis",
        })
      );
      expect(one(call.id)).toMatchObject({
        status: "lost",
        lostReason: "Başka servis",
      });
      // A lost call changes no more; it is still listed under Tümü, after the open ones.
      expect(
        refusalOf(
          world.call("request.awaitAppointment", {
            id: call.id,
            version: one(call.id).version,
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "requestClosed" });
      const later = create({ triage: { urgency: "normal" } });
      expect(queue("all").rows.map((row) => row.id)).toEqual([
        later.id,
        call.id,
      ]);
      expect(queue("open").total).toBe(1);
      expect(refusalOf(world.call("request.get", { id: "yok" }))).toMatchObject(
        { code: "NOT_FOUND", reason: "requestNotFound" }
      );
    },
    SLOW
  );

  it(
    "turns a call into a service slip of its customer, planned for a technician",
    () => {
      const field = save(world, "workorder.type", {
        code: "SAHA",
        name: "Saha onarımı",
        flow: "field",
        stage_set: "standart",
      });
      const staff = save(world, "staff.employee", { name: "Cemal Usta" });
      const technician = save(world, "planning.resource", {
        name: "Cemal",
        employee: staff.id,
      });
      const call = create({
        phone: "0533 444 55 66",
        name: "Elif Arslan",
        address: "Bağdat Cad. 5",
        device: "Vestel çamaşır makinesi",
        description: "Su boşaltmıyor",
      });
      const converted = valueOf<{
        workOrder: { id: string; code: string };
        plan: string | null;
      }>(
        world.call("request.convert", {
          id: call.id,
          version: one(call.id).version,
          type: field.id,
          plan: {
            resource: technician.id,
            startsAt: "2026-12-19T10:00",
            durationMin: 60,
          },
        })
      );
      expect(converted.plan).not.toBeNull();
      const order = rowOf(
        world.call("workorder.work-order:get", converted.workOrder.id)
      );
      expect(order).toMatchObject({
        type: field.id,
        complaint: "Vestel çamaşır makinesi · Su boşaltmıyor",
        status: "planned",
      });
      // The caller became a customer with the phone; the call names its service slip.
      expect(
        rowOf(world.call("party.account:get", order.account))
      ).toMatchObject({ name: "Elif Arslan", phone: "+905334445566" });
      expect(one(call.id)).toMatchObject({
        status: "converted",
        account: { id: order.account, name: "Elif Arslan" },
        workOrder: converted.workOrder,
      });
      expect(
        world.read<{ origin_type: string; origin_id: string }>(
          "SELECT origin_type, origin_id FROM workorder_work_order WHERE id = ?",
          converted.workOrder.id
        )
      ).toEqual([{ origin_type: "service.request", origin_id: call.id }]);

      // A known customer's call keeps its customer and its device; no plan for a workshop job.
      const workshop = save(world, "workorder.type", {
        code: "ATOLYE",
        name: "Atölye onarımı",
        stage_set: "standart",
      });
      const device = save(world, "asset.object", {
        type: save(world, "asset.type", { code: "TV", name: "Televizyon" }).id,
        code: "SN-1",
        owner: order.account,
      });
      const again = create({
        account: order.account,
        object: device.id,
        description: "Görüntü yok",
      });
      const second = valueOf<{ workOrder: { id: string }; plan: null }>(
        world.call("request.convert", {
          id: again.id,
          version: one(again.id).version,
          type: workshop.id,
        })
      );
      expect(second.plan).toBeNull();
      // A caller without a phone becomes a customer by the name alone; a refusal of the service
      // slip (an unknown work type) leaves the call open.
      const nameOnly = create({ name: "Kemal Aktaş", description: "Ses yok" });
      expect(
        refusalOf(
          world.call("request.convert", {
            id: nameOnly.id,
            version: one(nameOnly.id).version,
            type: "yok",
          })
        ).code
      ).not.toBe("FAULT");
      expect(one(nameOnly.id).status).toBe("new");
      const third = valueOf<{ workOrder: { id: string } }>(
        world.call("request.convert", {
          id: nameOnly.id,
          version: one(nameOnly.id).version,
          type: workshop.id,
        })
      );
      expect(
        rowOf(
          world.call(
            "party.account:get",
            rowOf(world.call("workorder.work-order:get", third.workOrder.id))
              .account
          )
        )
      ).toMatchObject({ name: "Kemal Aktaş", phone: null });
      expect(
        rowOf(world.call("workorder.work-order:get", second.workOrder.id))
      ).toMatchObject({
        account: order.account,
        object: device.id,
        complaint: "Görüntü yok",
      });
    },
    SLOW
  );

  it(
    "serves the call as a record: read, changed while open, removed and restored",
    () => {
      const call = create({
        phone: "0532 000 00 07",
        description: "Fırın ısıtmıyor",
      });
      const row = rowOf(world.call("request.request:get", call.id));
      expect(row).toMatchObject({
        code: call.code,
        caller_name: "Ayşe Yılmaz",
        phone: "+905320000007",
        status: "new",
        requested_window: null,
      });
      expect(
        rowOf(
          world.call("request.request:save", {
            id: call.id,
            version: row.version,
            address: "Moda Cad. 3",
            requested_window: "evening",
            phone: "",
          })
        )
      ).toMatchObject({
        address: "Moda Cad. 3",
        requested_window: "evening",
        phone: null,
      });
      expect(one(call.id).window).toBe("evening");
      // Every field may be emptied; a device of the customer's may be named.
      const type = save(world, "asset.type", { code: "FRN", name: "Fırın" });
      const oven = save(world, "asset.object", { type: type.id, code: "SN-9" });
      expect(
        rowOf(
          world.call("request.request:save", {
            id: call.id,
            version: rowOf(world.call("request.request:get", call.id)).version,
            phone: null,
            address: null,
            device: null,
            requested_window: null,
            object: oven.id,
          })
        )
      ).toMatchObject({
        phone: null,
        address: "",
        device: "",
        requested_window: null,
        object: oven.id,
      });
      expect(
        rowOf(
          world.call("request.request:save", {
            id: call.id,
            version: rowOf(world.call("request.request:get", call.id)).version,
            phone: "0532 000 00 08",
          })
        )
      ).toMatchObject({ phone: "+905320000008", object: oven.id });
      expect(
        world.call(
          "request.request:get",
          "00000000-0000-7000-8000-000000000999"
        )
      ).toMatchObject({
        ok: false,
      });
      // A call whose score is not kept yet (a file before its first refresh) reads as normal.
      writer(world)
        .prepare("DELETE FROM service_request_priority WHERE request_id = ?")
        .run(call.id);
      expect(one(call.id)).toMatchObject({
        grade: "normal",
        score: 0,
        waitingHours: 0,
      });
      const list = world.call<{ rows: { id: string }[]; total: number }>(
        "request.request:list",
        { filters: { status: ["new"] } }
      );
      expect(list.rows.map((each) => each.id)).toEqual([call.id]);
      // A call is made only by the call dialog's operation.
      expect(
        refusalOf(
          world.call("request.request:save", {
            caller_name: "X",
            description: "Y",
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "requestFromCall" });
      expect(
        refusalOf(
          world.call("request.create", {
            phone: "12",
            name: "X",
            description: "Y",
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "phoneUnreadable" });
      const current = rowOf(world.call("request.request:get", call.id));
      rowOf(
        world.call("request.request:remove", {
          id: call.id,
          version: current.version,
        })
      );
      expect(queue("all").total).toBe(0);
      const removed = writer(world)
        .prepare("SELECT version FROM service_request WHERE id = ?")
        .get(call.id) as { version: number };
      expect(
        rowOf(
          world.call("request.request:restore", {
            id: call.id,
            version: removed.version,
          })
        ).id
      ).toBe(call.id);
      expect(queue("all").total).toBe(1);
    },
    SLOW
  );
});
