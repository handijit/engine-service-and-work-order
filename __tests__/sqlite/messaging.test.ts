import { createDataContext } from "@handijitcom/data/sqlite";
import { createFakeSender } from "@handijitcom/domain-communication/testing";
import { createSqliteReminderStore } from "@handijitcom/domain-reminder/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, describe, expect, it } from "vitest";

import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";
import type { Row } from "../support/world";

type Page = { rows: Row[]; total: number };

let world: TestWorld;
afterEach(() => {
  world.close();
});

const template = (fields: object = {}): Row =>
  save(world, "messaging.template", {
    code: "hazir",
    name: "Aracınız hazır",
    channel: "sms",
    body: "Sayın {{recipient.name}}, {{workOrder.code}} numaralı işiniz hazır. {{not}}",
    ...fields,
  });

describe("messaging: templates as ready texts", () => {
  it(
    "keeps templates, lists them by channel and fills one for an account or a typed person",
    () => {
      world = createTestWorld();
      const sms = template();
      const mail = template({
        code: "fatura",
        name: "Faturanız",
        channel: "email",
        subject: "Fatura",
        body: "Faturanız ektedir.",
        commercial: true,
      });
      expect(mail).toMatchObject({ commercial: true, subject: "Fatura" });
      const renamed = save(world, "messaging.template", {
        id: sms.id,
        version: sms.version,
        name: "Araç hazır",
      });
      expect(renamed).toMatchObject({ name: "Araç hazır", commercial: false });
      expect(
        world
          .call<Page>("messaging.template:list", {
            filters: { channel: ["email"] },
          })
          .rows.map((row) => row.id)
      ).toEqual([mail.id]);
      expect(
        world.call<Page>("messaging.template:list", { search: "araç" }).total
      ).toBe(1);
      const account = save(world, "party.account", {
        name: "Elif Su",
        kind: "corporate",
        phone: "0532 000 11 22",
      });
      const type = save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
        stage_set: "standart",
      });
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      expect(
        valueOf<{ text: string }>(
          world.call("messaging.compose", {
            template: sms.id,
            to: { account: account.id },
            about: { type: "workorder.work_order", id: order.id },
            data: { not: "Teşekkürler." },
          })
        ).text
      ).toBe("Sayın Elif Su, IE000001 numaralı işiniz hazır. Teşekkürler.");
      expect(
        valueOf<{ text: string; missing: string[] }>(
          world.call("messaging.compose", {
            template: sms.id,
            to: { name: "Can" },
            about: { type: "sales.quote", id: order.id },
          })
        ).missing
      ).toEqual(["workOrder.code", "not"]);
      expect(
        valueOf<{ text: string }>(
          world.call("messaging.compose", {
            template: mail.id,
            to: {},
          })
        ).text
      ).toBe("Faturanız ektedir.");
      expect(
        refusalOf(
          world.call("messaging.compose", {
            template: "01a26e49-0000-7000-8000-000000000000",
            to: {},
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "templateNotFound" });
      expect(
        refusalOf(
          world.call("messaging.compose", {
            template: sms.id,
            to: { account: "01a26e49-0000-7000-8000-000000000000" },
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "accountNotFound" });
      rowOf(
        world.call("messaging.template:remove", {
          id: mail.id,
          version: mail.version,
        })
      );
      expect(
        refusalOf(world.call("messaging.template:get", mail.id)).code
      ).toBe("NOT_FOUND");
      // Without the message add-on nothing is sent (section 5: NOT_ENTITLED).
      for (const [channel, input] of [
        ["messaging.send", { template: "hazir", to: {}, key: "k" }],
        ["messaging.outbox.list", {}],
        [
          "messaging.outbox.cancel",
          { id: "01a26e49-0000-7000-8000-000000000000", version: 1 },
        ],
      ] as const)
        expect(refusalOf(world.call(channel, input))).toMatchObject({
          code: "NOT_ENTITLED",
          reason: "addonOff",
        });
    },
    SLOW
  );

  it(
    "sends through the message add-on's sender and cancels a queued message",
    () => {
      world = createTestWorld({
        addons: { messageSender: createFakeSender() },
      });
      template();
      const account = save(world, "party.account", {
        name: "Elif Su",
        kind: "individual",
        phone: "0532 000 11 22",
      });
      const [sent] = valueOf<{ id: string; status: string }[]>(
        world.call("messaging.send", {
          template: "hazir",
          to: { account: account.id, phone: "0532 000 11 23" },
          about: { type: "party.account", id: account.id },
          data: { workOrder: { code: "IE000009" }, not: "" },
          channels: ["sms"],
          key: "ready-1",
        })
      );
      expect(sent?.status).toBe("queued");
      const [skipped] = valueOf<{ status: string; reason: string }[]>(
        world.call("messaging.send", {
          template: "hazir",
          to: { name: "Adressiz" },
          key: "ready-2",
        })
      );
      expect(skipped).toMatchObject({
        status: "skipped",
        reason: "no-address",
      });
      const outbox = valueOf<{ rows: { id: string; version: number }[] }>(
        world.call("messaging.outbox.list", { limit: 10 })
      );
      const queued = outbox.rows[0] as { id: string; version: number };
      expect(valueOf(world.call("messaging.outbox.cancel", queued))).toEqual(
        {}
      );
    },
    SLOW
  );
});

describe("messaging: tasks", () => {
  it(
    "opens, changes, completes and removes tasks; a complaint's task closes only with a note",
    () => {
      world = createTestWorld();
      const about = {
        type: "party.account",
        id: "01a26e49-e395-7122-8200-46968eb6c0e1",
      };
      const call = valueOf<string>(
        world.call("messaging.task.create", {
          about,
          kind: "feedback.complaint",
          assignee: "ayse",
          due: "2026-11-20",
        })
      );
      const followUp = valueOf<string>(
        world.call("messaging.task.create", {
          about,
          kind: "follow_up",
          assignee: "ali",
          due: "2026-11-18",
          title: "Parça gelince ara",
        })
      );
      const byRecord = save(world, "messaging.task", {
        title: "Yenileme",
        kind: "contract.renewal",
        subject_type: about.type,
        subject_id: about.id,
        assignee: "ali",
        due_on: "2026-12-01",
      });
      expect(rowOf(world.call("messaging.task:get", call))).toMatchObject({
        title: "Şikâyet",
        status: "open",
        result_note: null,
      });
      expect(
        world
          .call<Page>("messaging.task:list", {
            filters: { kind: ["follow_up"], status: ["open"] },
            search: "parça",
          })
          .rows.map((row) => row.id)
      ).toEqual([followUp]);
      const moved = save(world, "messaging.task", {
        id: followUp,
        version: 1,
        due_on: "2026-11-25",
      });
      expect(moved.due_on).toBe("2026-11-25");
      expect(
        refusalOf(
          world.call("messaging.task.complete", { id: call, version: 1 })
        )
      ).toMatchObject({ code: "INVALID", reason: "resultNoteRequired" });
      valueOf(
        world.call("messaging.task.complete", {
          id: call,
          version: 1,
          note: "Özür dilendi, iade yapıldı.",
        })
      );
      valueOf(
        world.call("messaging.task.complete", {
          id: followUp,
          version: moved.version,
        })
      );
      expect(rowOf(world.call("messaging.task:get", call))).toMatchObject({
        status: "done",
        result_note: "Özür dilendi, iade yapıldı.",
      });
      expect(
        refusalOf(
          world.call("messaging.task.complete", { id: call, version: 2 })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "taskClosed" });
      expect(
        refusalOf(
          world.call("messaging.task:save", {
            id: call,
            version: 2,
            title: "Değişmez",
          })
        ).reason
      ).toBe("taskClosed");
      expect(
        refusalOf(
          world.call("messaging.task.complete", {
            id: "01a26e49-0000-7000-8000-000000000000",
            version: 1,
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "taskNotFound" });
      rowOf(
        world.call("messaging.task:remove", {
          id: byRecord.id,
          version: byRecord.version,
        })
      );
      expect(world.call<Page>("messaging.task:list", {}).total).toBe(2);
      expect(
        refusalOf(
          world.call(
            "messaging.task:get",
            "01a26e49-0000-7000-8000-000000000000"
          )
        ).code
      ).toBe("NOT_FOUND");
      // A task about no record (domain-reminder's own panel opens such).
      const db = writer(world);
      createSqliteReminderStore({ context: createDataContext(db) }).apply({
        tasks: [
          {
            op: "insert",
            id: "01a26e49-2222-7000-8000-000000000000" as never,
            values: {
              title: "Genel",
              description: "",
              kind: null,
              target: null,
              assigneeUserId: null,
              dueDate: null,
              status: "open",
              resultNote: "",
              closedAt: null,
              createdBy: null,
            },
          },
        ],
      });
      db.close();
      expect(
        rowOf(
          world.call(
            "messaging.task:get",
            "01a26e49-2222-7000-8000-000000000000"
          )
        )
      ).toMatchObject({ subject_type: null, subject_id: null });
    },
    SLOW
  );
});
