import { mergePermissions } from "@handijitcom/access";
import { builtinRoleId, createAccessStore } from "@handijitcom/access/sqlite";
import { createDataContext } from "@handijitcom/data/sqlite";
import { WORK_ORDER_PERMISSIONS } from "@handijitcom/domain-work-order";
import { SERVICE_PERMISSIONS } from "@handijitcom/engine-service-and-work-order";
import {
  createFakeMessageAddon,
  createTestWorld,
} from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { WORKFLOW_PERMISSIONS } from "@handijitcom/workflow";
import { describe, expect, it } from "vitest";

import { partCard } from "../support/parts";
import {
  refusalOf,
  reportPage,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";
import type { Row } from "../support/world";

type Page = { rows: Row[]; total: number };
type Task = { kind: string; title: string; due_on: string; status: string };

const NOW = Date.parse("2026-11-12T09:00:00.000Z");

/** A customer with a vehicle, a work order type, and a way to open and move orders. */
const setup = (world: TestWorld) => {
  const account = save(world, "party.account", {
    name: "Deniz Kara",
    kind: "individual",
    phone: "0533 222 33 44",
    preferred_channel: "sms",
  });
  const car = save(world, "vehicle.profile", {
    plate: "35 TAK 01",
    owner: account.id,
  });
  const type = save(world, "workorder.type", {
    code: "MEK",
    name: "Mekanik",
    stage_set: "standart",
  });
  const open = (): Row =>
    save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
      object: car.object,
    });
  const move = (orderId: string, ...transitions: string[]): void => {
    for (const transition of transitions)
      valueOf(
        world.call("workorder.transition", {
          id: orderId,
          version: rowOf(world.call("workorder.work-order:get", orderId))
            .version,
          transition,
        })
      );
  };
  return { account, car, type, open, move };
};

const tasks = (world: TestWorld): Task[] =>
  world.call<Page>("messaging.task:list", { limit: 100 })
    .rows as unknown as Task[];

describe("feedback: the satisfaction call, the score and the complaints", () => {
  it(
    "opens the call's task at the delivery, keeps one score, opens a complaint for a low one, closes with the resolution",
    () => {
      const world = createTestWorld({ now: () => NOW });
      try {
        const { account, open, move } = setup(world);
        const order = open();
        expect(
          refusalOf(
            world.call("feedback.score.record", {
              workOrder: order.id,
              score: 5,
              channel: "phone",
            })
          )
        ).toMatchObject({ code: "WRONG_STATUS", reason: "notDelivered" });
        move(order.id, "start", "complete", "deliver");
        expect(tasks(world)).toMatchObject([
          {
            kind: "feedback.call",
            title: "Memnuniyet araması: IE000001",
            due_on: "2026-11-15",
          },
        ]);
        const high = valueOf<{ task: string | null }>(
          world.call("feedback.score.record", {
            workOrder: order.id,
            score: 4,
            note: " ",
            channel: "phone",
          })
        );
        expect(high.task).toBeNull();
        // The call is made: its task closes with the score (audit N05).
        expect(
          tasks(world).find((task) => task.kind === "feedback.call")
        ).toMatchObject({ status: "done" });
        expect(
          refusalOf(
            world.call("feedback.score.record", {
              workOrder: order.id,
              score: 1,
              channel: "phone",
            })
          )
        ).toMatchObject({ code: "CONFLICT", reason: "alreadyRated" });
        expect(
          refusalOf(
            world.call("feedback.score.record", {
              workOrder: "yok",
              score: 1,
              channel: "phone",
            })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "workOrderNotFound" });

        // A low score: a complaint of its own with its task.
        const second = open();
        move(second.id, "start", "complete", "deliver");
        const low = valueOf<{ task: string }>(
          world.call("feedback.score.record", {
            workOrder: second.id,
            score: 2,
            note: "Araç kirli teslim edildi",
            channel: "phone",
          })
        );
        const third = open();
        move(third.id, "start", "complete", "deliver");
        valueOf(
          world.call("feedback.score.record", {
            workOrder: third.id,
            score: 1,
            channel: "sms",
          })
        );
        const complaints = world.call<Page>("feedback.complaint:list", {
          filters: { source: ["low_score"], open: true },
        });
        expect(complaints.total).toBe(2);
        expect(complaints.rows.map((row) => row.description)).toEqual(
          expect.arrayContaining([
            "Düşük memnuniyet: 2/5: Araç kirli teslim edildi",
            "Düşük memnuniyet: 1/5",
          ])
        );
        expect(tasks(world).map((task) => task.kind)).toContain(
          "feedback.complaint"
        );
        expect(low.task).toEqual(expect.any(String));

        // A complaint by hand, changed, closed only with its resolution.
        const opened = valueOf<{ id: string; task: string }>(
          world.call("feedback.complaint.open", {
            account: account.id,
            workOrder: order.id,
            source: "walk_in",
            description: "Fatura yanlış",
          })
        );
        const byRecord = save(world, "feedback.complaint", {
          account: account.id,
          source: "call",
          description: "Randevu kaçtı",
          assignee: "",
        });
        expect(byRecord).toMatchObject({ open: true, assignee: null });
        const changed = save(world, "feedback.complaint", {
          id: byRecord.id,
          version: byRecord.version,
          description: "Randevu iki kez kaçtı",
        });
        expect(changed.description).toBe("Randevu iki kez kaçtı");
        expect(
          refusalOf(
            world.call("feedback.complaint.open", {
              account: "yok",
              source: "call",
              description: "x",
            })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "accountNotFound" });
        const current = rowOf(world.call("feedback.complaint:get", opened.id));
        expect(
          refusalOf(
            world.call("feedback.complaint.close", {
              id: opened.id,
              version: current.version,
              resolution: "  ",
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "resolutionRequired" });
        valueOf(
          world.call("feedback.complaint.close", {
            id: opened.id,
            version: current.version,
            resolution: "Fatura düzeltildi",
          })
        );
        const closed = rowOf(world.call("feedback.complaint:get", opened.id));
        expect(closed).toMatchObject({
          open: false,
          resolution: "Fatura düzeltildi",
        });
        expect(
          world.read<{ status: string; result_note: string }>(
            "SELECT status, result_note FROM reminder_task WHERE id = ?",
            opened.task
          )
        ).toEqual([{ status: "done", result_note: "Fatura düzeltildi" }]);
        expect(
          refusalOf(
            world.call("feedback.complaint.close", {
              id: opened.id,
              version: closed.version,
              resolution: "Tekrar",
            })
          )
        ).toMatchObject({ code: "WRONG_STATUS", reason: "complaintClosed" });
        expect(
          refusalOf(
            world.call("feedback.complaint:save", {
              id: opened.id,
              version: closed.version,
              description: "Değişmez",
            })
          )
        ).toMatchObject({ code: "WRONG_STATUS", reason: "complaintClosed" });
        expect(
          refusalOf(
            world.call("feedback.complaint.close", {
              id: "yok",
              version: 1,
              resolution: "x",
            })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "complaintNotFound" });
        expect(
          world.call<Page>("feedback.complaint:list", {
            search: "deniz",
            filters: { open: false },
          }).total
        ).toBe(1);
        expect(world.call<Page>("feedback.complaint:list", {}).total).toBe(4);
        // Its task done first (with its note): the close leaves the task as it is.
        const [{ task_id: taskId }] = world.read<{ task_id: string }>(
          "SELECT task_id FROM service_complaint WHERE id = ?",
          changed.id
        ) as [{ task_id: string }];
        const taskRow = rowOf(world.call("messaging.task:get", taskId));
        valueOf(
          world.call("messaging.task.complete", {
            id: taskRow.id,
            version: taskRow.version,
            note: "Arandı",
          })
        );
        valueOf(
          world.call("feedback.complaint.close", {
            id: changed.id,
            version: changed.version,
            resolution: "Randevu verildi",
          })
        );
        rowOf(
          world.call("feedback.complaint:remove", {
            id: changed.id,
            version: rowOf(world.call("feedback.complaint:get", changed.id))
              .version,
          })
        );
        expect(
          refusalOf(world.call("feedback.complaint:get", changed.id)).code
        ).toBe("NOT_FOUND");

        // R18: the three scores (two at or below the low mark) and the complaints left, those
        // closed on the same morning in 0 hours.
        const scores = reportPage(world, "R18", { kind: "score" });
        expect(scores.rows.map((row) => row.values.score).sort()).toEqual([
          1, 2, 4,
        ]);
        expect(scores.totals).toMatchObject({ low_score: { value: 2 } });
        const filed = reportPage(world, "R18", { kind: "complaint" });
        expect(filed.total).toBe(
          world.call<Page>("feedback.complaint:list", {}).total
        );
        expect(filed.totals).toMatchObject({
          open: {
            value: world.call<Page>("feedback.complaint:list", {
              filters: { open: true },
            }).total,
          },
        });
        for (const row of filed.rows)
          expect(row.values.closing_hours).toBe(
            row.values.open === 1 ? null : 0
          );
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "asks for the score by message when the add-on is on",
    () => {
      const addon = createFakeMessageAddon();
      const world = createTestWorld({ now: () => NOW, addons: addon.on });
      try {
        const { open, move } = setup(world);
        save(world, "messaging.template", {
          code: "feedback_score",
          name: "Puan isteği",
          channel: "sms",
          body: "Hizmetimizi 1-5 arası puanlar mısınız? {{workOrder.code}}",
          commercial: false,
        });
        const order = open();
        move(order.id, "start", "complete", "deliver");
        expect(
          world.read<{ to_address: string }>(
            "SELECT to_address FROM communication_send"
          )
        ).toHaveLength(1);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("messaging: the triggers (E14)", () => {
  it(
    "opens a task to tell the customer without the add-on, sends through it with the add-on",
    () => {
      const addon = createFakeMessageAddon();
      const world = createTestWorld({ now: () => NOW });
      try {
        const { open, move } = setup(world);
        const ready = save(world, "messaging.trigger", {
          name: "İş hazır",
          event: "workorder.work_order.transitioned",
          status: "completed",
          template: "ready",
          channel: "sms",
        });
        expect(ready).toMatchObject({
          stage: null,
          active: true,
          channel: "sms",
        });
        const staged = save(world, "messaging.trigger", {
          name: "Onarıma alındı",
          event: "workorder.work_order.transitioned",
          stage: "onarim",
          template: "repair",
          channel: "sms",
        });
        const off = save(world, "messaging.trigger", {
          name: "Kapalı",
          event: "workorder.work_order.transitioned",
          template: "off",
          channel: "email",
          active: false,
        });
        save(world, "messaging.trigger", {
          name: "Parça geldi",
          event: "parts.wait.changed",
          status: "arrived",
          template: "part",
          channel: "sms",
        });
        expect(
          world.call<Page>("messaging.trigger:list", {
            search: "parça",
            filters: { event: ["parts.wait.changed"] },
          }).total
        ).toBe(1);
        const changed = save(world, "messaging.trigger", {
          id: staged.id,
          version: staged.version,
          name: "Onarımda",
        });
        expect(changed).toMatchObject({ name: "Onarımda", stage: "onarim" });
        rowOf(
          world.call("messaging.trigger:remove", {
            id: off.id,
            version: off.version,
          })
        );
        expect(
          refusalOf(world.call("messaging.trigger:get", off.id)).code
        ).toBe("NOT_FOUND");

        const order = open();
        move(order.id, "start", "complete");
        expect(
          tasks(world)
            .filter((task) => task.kind === "messaging.inform")
            .map((task) => task.title)
        ).toEqual(
          expect.arrayContaining([
            "Müşteriye bilgi ver: IE000001 (repair)",
            "Müşteriye bilgi ver: IE000001 (ready)",
          ])
        );

        // A part's wait: arrived.
        const card = partCard(world, "P-1");
        const line = valueOf<string>(
          world.call("workorder.line.add", {
            workOrder: open().id,
            kind: "part",
            product: card.id,
            quantity: 10_000,
          })
        );
        // The short line's wait opened by itself (E04); its reason is written.
        const [opened] = world.read<{ id: string }>(
          "SELECT id FROM service_part_wait"
        );
        const wait = valueOf<string>(
          world.call("parts.wait.update", {
            line,
            version: rowOf(world.call("parts.wait:get", opened?.id)).version,
            reason: "Yolda",
          })
        );
        valueOf(
          world.call("parts.wait.update", {
            line,
            version: rowOf(world.call("parts.wait:get", wait)).version,
            status: "arrived",
          })
        );
        expect(
          tasks(world).filter((task) => task.kind === "messaging.inform")
        ).toHaveLength(3);

        // With the add-on the triggers send (once per occurrence).
        world.restart({ addons: addon.on });
        save(world, "messaging.template", {
          code: "ready",
          name: "Hazır",
          channel: "sms",
          body: "Aracınız hazır: {{workOrder.code}}",
          commercial: false,
        });
        const next = open();
        move(next.id, "start", "complete");
        expect(
          world.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM communication_send WHERE template_code = 'ready'"
          )
        ).toEqual([{ n: 1 }]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("dashboard: the four figures, today's plan, the attention list", () => {
  it(
    "reads each module's tiles with the user's keys",
    () => {
      const world = createTestWorld({ now: () => NOW });
      try {
        const { open, move } = setup(world);
        const order = open();
        move(order.id, "start");
        valueOf(
          world.call("messaging.task.create", {
            about: { type: "workorder.work_order", id: order.id },
            kind: "follow_up",
            assignee: "system",
            due: "2026-11-01",
          })
        );
        valueOf(
          world.call("feedback.complaint.open", {
            account: rowOf(world.call("workorder.work-order:get", order.id))
              .account,
            source: "call",
            description: "Gecikme",
          })
        );
        type Card = {
          id: string;
          result: {
            status: string;
            rows: { values: Record<string, unknown> }[];
          };
        };
        type Tiles = { figures: Card[]; today: Card[]; attention: Card[] };
        const tiles = valueOf<Tiles>(world.call("dashboard.tiles"));
        expect(tiles.figures.map((card) => card.id)).toEqual([
          "workorder.open",
          "billing.collected",
          "approval.waiting",
          "parts.waiting",
        ]);
        expect(tiles.figures[0]?.result.rows[0]?.values).toEqual({ count: 1 });
        expect(tiles.today.map((card) => card.id)).toEqual(["planning.today"]);
        expect(tiles.attention.map((card) => card.id)).toEqual([
          "messaging.overdue",
          "feedback.open",
        ]);
        expect(tiles.attention.map((card) => card.result.rows.length)).toEqual([
          1, 1,
        ]);

        // With users on, a role without keys sees no tile; nobody signed in sees all.
        const db = writer(world);
        const access = createAccessStore(createDataContext(db), {
          permissions: mergePermissions(
            SERVICE_PERMISSIONS,
            WORKFLOW_PERMISSIONS,
            WORK_ORDER_PERMISSIONS
          ),
        });
        access.roles.ensureBuiltins();
        access.users.save({
          name: "Yönetici",
          code: "ADM",
          roleId: builtinRoleId("admin"),
          secretKind: "password",
          secret: "Servis-Parola-2026",
        });
        const clerk = access.users.save({
          name: "Kasa",
          code: "KAS",
          roleId: access.roles.save({
            name: "Kasa",
            permissions: ["service.dashboard.read", "service.billing.read"],
          }).id,
          secretKind: "pin",
          secret: "4826",
        }).id;
        db.close();
        const assigned = save(world, "feedback.complaint", {
          account: rowOf(world.call("workorder.work-order:get", order.id))
            .account,
          source: "walk_in",
          description: "Bekleme uzun",
          assignee: clerk,
        });
        expect(assigned.assignee).toBe(clerk);
        const seen = valueOf<Tiles>(world.call("dashboard.tiles", {}, clerk));
        expect(seen.figures.map((card) => card.id)).toEqual([
          "billing.collected",
        ]);
        expect([...seen.today, ...seen.attention]).toEqual([]);
        expect(
          valueOf<Tiles>(world.call("dashboard.tiles", {}, null)).figures
        ).toHaveLength(4);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("recall: the list's record, the steps and the deferred lines", () => {
  it(
    "lists a deferred line near its day, dismisses, invites, books and refuses what does not fit",
    () => {
      const world = createTestWorld({ now: () => NOW });
      try {
        const { open, account, type } = setup(world);
        // A plan of an object nobody owns any more: no one to call.
        const sold = save(world, "vehicle.profile", {
          plate: "35 SAT 02",
          owner: account.id,
        });
        save(world, "asset.plan", {
          object: sold.object,
          name: "Bakım",
          interval_unit: "month",
          interval_every: 12,
          start_on: "2025-11-20",
          reminder_days: 15,
        });
        const object = rowOf(world.call("asset.object:get", sold.object));
        save(world, "asset.object", {
          id: object.id,
          version: object.version,
          owner: null,
        });
        // A deferred line of a work order without an object.
        const bare = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        valueOf(
          world.call("workorder.line.add", {
            workOrder: bare.id,
            kind: "service",
            description: "Klima bakımı",
            quantity: 10_000,
            unitPrice: 1_000_000,
            vatRate: 2000,
            approvalStatus: "deferred",
            deferUrgency: "watch",
            deferUntil: "2026-11-25",
          })
        );
        const order = open();
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "part",
            description: "Ön balata",
            quantity: 10_000,
            unitPrice: 1_000_000,
            vatRate: 2000,
            approvalStatus: "deferred",
            deferUrgency: "soon",
            deferUntil: "2026-11-20",
          })
        );
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "part",
            description: "Arka balata",
            quantity: 10_000,
            unitPrice: 1_000_000,
            vatRate: 2000,
            approvalStatus: "deferred",
            deferUrgency: "watch",
            deferUntil: "2027-03-01",
          })
        );
        expect(valueOf(world.call("recall.scan"))).toEqual({
          added: 2,
          changed: 0,
        });
        expect(
          world
            .call<Page>("recall.recall:list", {
              filters: { reason: ["deferred"] },
            })
            .rows.map((item) => item.object)
        ).toEqual([expect.any(String), null]);
        expect(
          valueOf(
            world.call("recall.conversion", {
              from: "2030-01-01",
              to: "2030-01-31",
            })
          )
        ).toEqual({ listed: 0, invited: 0, booked: 0, workOrders: 0 });
        const [row] = world.call<Page>("recall.recall:list", {
          search: "deniz",
          filters: { consent: true },
        }).rows as [Row];
        expect(row).toMatchObject({
          reason: "deferred",
          title: "Ertelenen iş: Ön balata",
          due_on: "2026-11-20",
          status: "listed",
        });
        expect(
          refusalOf(world.call("recall.recall:save", { status: "listed" }))
        ).toMatchObject({ code: "INVALID", reason: "recallFromScan" });
        expect(
          refusalOf(
            world.call("recall.recall:save", {
              id: row.id,
              version: row.version,
              status: "invited",
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "recallStatus" });
        const dismissed = save(world, "recall.recall", {
          id: row.id,
          version: row.version,
          status: "dismissed",
        });
        expect(
          refusalOf(
            world.call("recall.markInvited", {
              id: row.id,
              version: dismissed.version,
            })
          )
        ).toMatchObject({ code: "WRONG_STATUS", reason: "recallWrongStatus" });
        expect(
          refusalOf(
            world.call("recall.markBooked", {
              id: row.id,
              version: dismissed.version,
            })
          )
        ).toMatchObject({ code: "WRONG_STATUS", reason: "recallWrongStatus" });
        const listed = save(world, "recall.recall", {
          id: row.id,
          version: dismissed.version,
          status: "listed",
        });
        const invited = valueOf<number>(
          world.call("recall.markInvited", {
            id: row.id,
            version: listed.version,
          })
        );
        valueOf(
          world.call("recall.markBooked", {
            id: row.id,
            version: invited,
            appointment: "randevu-1",
          })
        );
        expect(rowOf(world.call("recall.recall:get", row.id))).toMatchObject({
          status: "booked",
          appointment: "randevu-1",
          invited_at: expect.stringMatching(/^2026-11-12T09:00/),
        });
        expect(
          refusalOf(world.call("recall.markInvited", { id: "yok", version: 1 }))
        ).toMatchObject({ code: "NOT_FOUND", reason: "recallNotFound" });

        // A customer without consent: never invited, still booked by phone.
        const addon = createFakeMessageAddon();
        world.restart({ addons: addon.off });
        valueOf(world.call("recall.scan", { on: "2027-02-20" }));
        const excluded = world
          .call<Page>("recall.recall:list", {
            filters: { status: ["excluded_no_consent"] },
          })
          .rows.find((item) => item.due_on === "2027-03-01") as Row;
        expect(excluded).toMatchObject({
          consent: false,
          due_on: "2027-03-01",
        });
        expect(
          refusalOf(
            world.call("recall.markInvited", {
              id: excluded.id,
              version: excluded.version,
            })
          )
        ).toMatchObject({ code: "BLOCKED", reason: "recallNoConsent" });
        // The consent given since: the next scan lists the row again.
        addon.consent.granted.add("+905332223344");
        expect(
          valueOf(world.call("recall.scan", { on: "2027-02-21" }))
        ).toEqual({ added: 0, changed: 2 });
        const relisted = rowOf(world.call("recall.recall:get", excluded.id));
        expect(relisted.status).toBe("listed");
        world.restart({ addons: addon.on });
        save(world, "messaging.template", {
          code: "invite",
          name: "Davet",
          channel: "sms",
          body: "Sayın {{recipient.name}}, {{recall.title}}",
          commercial: false,
        });
        expect(
          valueOf<{ recipients: number }>(
            world.call("recall.campaign.wizard", {
              ids: [excluded.id],
              template: "invite",
              dailyCap: 10,
              channels: ["sms"],
            })
          ).recipients
        ).toBe(1);
        rowOf(
          world.call("recall.recall:remove", {
            id: excluded.id,
            version: rowOf(world.call("recall.recall:get", excluded.id))
              .version,
          })
        );
        expect(
          refusalOf(world.call("recall.recall:get", excluded.id)).code
        ).toBe("NOT_FOUND");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("commission: the rule record", () => {
  it(
    "saves, lists by name and method, scopes by service, removes",
    () => {
      const world = createTestWorld({ now: () => NOW });
      try {
        const labour = save(world, "catalog.product", {
          code: "ISC",
          name: "İşçilik",
          kind: "labor",
          unit: "adet",
          sale_price: 1_000_000,
          vat_rate: 2000,
        });
        expect(labour.kind).toBe("labor");
        const technician = save(world, "staff.employee", { name: "Usta" });
        const rule = save(world, "commission.rule", {
          name: "Saatlik",
          method: "hourly",
          amount: 5_000,
          services: [labour.id],
          employee: technician.id,
          active: false,
        });
        expect(rule).toMatchObject({
          services: [labour.id],
          repair_types: [],
          employee: technician.id,
          active: false,
          return_window_days: null,
        });
        const changed = save(world, "commission.rule", {
          id: rule.id,
          version: rule.version,
          name: "Saatlik işçilik",
          employee: "",
          active: true,
        });
        expect(changed.employee).toBeNull();
        save(world, "commission.rule", {
          name: "Yüzde",
          method: "percent",
          rate: 1000,
        });
        expect(
          world.call<Page>("commission.rule:list", { search: "saatlik" }).total
        ).toBe(1);
        expect(
          world.call<Page>("commission.rule:list", {
            filters: { method: ["percent"] },
          }).total
        ).toBe(1);
        // A labour line of the card: its service is a scope key of the fact.
        const { open, move } = setup(world);
        const order = open();
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "labour",
            product: labour.id,
            quantity: 20_000,
            employee: technician.id,
          })
        );
        move(order.id, "start", "complete");
        const computed = valueOf<{
          period: { id: string; version: number; totalAmount: number };
        }>(
          world.call("commission.period.compute", {
            startsOn: "2026-11-01",
            endsOn: "2026-11-30",
          })
        );
        // Two hours at 50,00 (the service's own rule, more specific than the 10 %).
        expect(computed.period.totalAmount).toBe(10_000);
        const approved = valueOf<{ version: number }>(
          world.call("commission.period.approve", {
            id: computed.period.id,
            version: computed.period.version,
          })
        );
        expect(
          valueOf<{ paidOn: string; paymentRef: string | null }>(
            world.call("commission.period.markPaid", {
              id: computed.period.id,
              version: approved.version,
              paidOn: "2026-12-05",
            })
          )
        ).toMatchObject({ paidOn: "2026-12-05", paymentRef: null });
        rowOf(
          world.call("commission.rule:remove", {
            id: changed.id,
            version: changed.version,
          })
        );
        expect(refusalOf(world.call("commission.rule:get", rule.id)).code).toBe(
          "NOT_FOUND"
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("staff: the working hours", () => {
  it(
    "keeps a technician's weekly hours on its resource, replaced whole",
    () => {
      const world = createTestWorld({ now: () => NOW });
      try {
        const technician = save(world, "staff.employee", { name: "Usta" });
        save(world, "planning.resource", {
          name: "Usta",
          kind: "technician",
          employee: technician.id,
        });
        const week = [1, 2, 3, 4, 5].map((weekday) => ({
          weekday,
          start: "08:30",
          end: "18:00",
        }));
        expect(
          valueOf(
            world.call("staff.availability.save", {
              employee: technician.id,
              hours: week,
            })
          )
        ).toEqual({ hours: 5 });
        valueOf(
          world.call("staff.availability.save", {
            employee: technician.id,
            hours: [{ weekday: 6, start: "09:00", end: "13:00" }],
          })
        );
        expect(
          valueOf(
            world.call("staff.availability.hours", { employee: technician.id })
          )
        ).toEqual([{ weekday: 6, start: "09:00", end: "13:00" }]);
        expect(
          refusalOf(
            world.call("staff.availability.save", {
              employee: technician.id,
              hours: [{ weekday: 8, start: "25:00", end: "18:00" }],
            })
          ).code
        ).toBe("INVALID");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
