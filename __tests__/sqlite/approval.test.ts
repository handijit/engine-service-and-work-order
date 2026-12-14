import { createDataContext, initCompany } from "@handijitcom/data/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

const MISSING = "01a26e49-0000-7000-8000-000000000000";

type Requested = {
  request: string | null;
  code: string | null;
  autoApproved: boolean;
};

describe("approval: requests, answers, the engine's rules and the list", () => {
  it(
    "asks, answers line by line, reminds once, withdraws, reissues and keeps evidence",
    () => {
      let now = Date.parse("2026-11-12T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const owner = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
          phone: "0532 123 45 67",
        });
        const type = save(world, "workorder.type", {
          code: "GEN",
          name: "Genel",
          stage_set: "standart",
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
        });
        const line = (description: string, unitPrice = 1_000_000): string =>
          valueOf<string>(
            world.call("workorder.line.add", {
              workOrder: order.id,
              kind: "service",
              description,
              quantity: 10_000,
              unitPrice,
              vatRate: 2000,
            })
          );
        const [pads, disc, fluid, wipers] = [
          line("Balata"),
          line("Disk"),
          line("Hidrolik"),
          line("Silecek", 10_000),
        ] as [string, string, string, string];
        const statuses = () =>
          valueOf<{
            lines: { approvalStatus: string; deferUntil: string | null }[];
          }>(world.call("workorder.line.list", { workOrder: order.id })).lines;

        expect(
          refusalOf(
            world.call("approval.request", {
              workOrder: order.id,
              lines: [MISSING],
              mode: "codeless",
              channel: "phone",
            })
          ).reason
        ).toBe("lineNotFound");
        expect(
          refusalOf(
            world.call("approval.request", {
              workOrder: MISSING,
              lines: [pads],
              mode: "codeless",
              channel: "phone",
            })
          ).reason
        ).toBe("workOrderNotFound");

        // A codeless request answered by phone: one approved, one deferred with its day (K-3).
        const asked = valueOf<Requested>(
          world.call("approval.request", {
            workOrder: order.id,
            lines: [pads, disc],
            mode: "codeless",
            channel: "phone",
            note: "Telefonla soruldu",
          })
        );
        expect(asked).toMatchObject({ code: null, autoApproved: false });
        expect(
          refusalOf(
            world.call("approval.answer", {
              request: asked.request,
              responder: "Ayşe",
              replyChannel: "phone",
              lines: [{ line: disc, outcome: "deferred" }],
            })
          ).code
        ).toBe("INVALID");
        expect(
          refusalOf(
            world.call("approval.answer", {
              request: MISSING,
              replyChannel: "phone",
              lines: [{ line: pads, outcome: "approved" }],
            })
          ).reason
        ).toBe("requestNotFound");
        // Evidence before an answer is refused.
        expect(
          refusalOf(
            world.call("approval.evidence.attach", {
              request: asked.request,
              text: "Tamam",
            })
          ).reason
        ).toBe("notAnswered");
        valueOf(
          world.call("approval.answer", {
            request: asked.request,
            responder: "Ayşe Yılmaz",
            replyChannel: "phone",
            note: "Diski kışın",
            lines: [
              { line: pads, outcome: "approved", note: "Hemen" },
              {
                line: disc,
                outcome: "deferred",
                urgency: "soon",
                until: "2027-01-15",
              },
            ],
          })
        );
        expect(statuses().slice(0, 2)).toMatchObject([
          { approvalStatus: "approved" },
          { approvalStatus: "deferred", deferUntil: "2027-01-15" },
        ]);
        valueOf(
          world.call("approval.evidence.attach", {
            request: asked.request,
            text: "Tamam",
          })
        );
        const db = writer(world);
        const store = createAttachmentStore(createDataContext(db));
        store.putFile({
          hash: "c".repeat(64),
          storedName: `${"c".repeat(64)}.jpg`,
          size: 10,
          mime: "image/jpeg",
          extension: "jpg",
          kind: "image",
          width: null,
          height: null,
          thumbnail: null,
        });
        const photo = store.createDocument({
          entity: { type: "workorder.work_order", id: order.id },
          file: { hash: "c".repeat(64), fileName: "balata.jpg" },
          tag: "approval",
        }).id;
        db.close();
        valueOf(
          world.call("approval.evidence.attach", {
            request: asked.request,
            document: photo,
          })
        );
        expect(
          refusalOf(
            world.call("approval.evidence.attach", {
              request: asked.request,
              document: MISSING,
            })
          ).reason
        ).toBe("documentNotFound");
        expect(
          refusalOf(
            world.call("approval.evidence.attach", { request: asked.request })
          ).code
        ).toBe("INVALID");

        // A coded request, unanswered for a day: one task, once (K-4); its code printed.
        const coded = valueOf<Requested>(
          world.call("approval.request", {
            workOrder: order.id,
            lines: [fluid],
            mode: "code",
            channel: "sms",
            recipient: "0532 123 45 67",
          })
        );
        // Without its code a coded answer is refused; without a name a codeless one is.
        expect(
          refusalOf(
            world.call("approval.answer", {
              request: coded.request,
              replyChannel: "sms",
              lines: [{ line: fluid, outcome: "approved" }],
            })
          ).code
        ).toBe("INVALID");
        // A company's letterhead carries the list's title and its name.
        const company = writer(world);
        initCompany(createDataContext(company), {
          id: "01a26e49-1111-7000-8000-000000000000",
          name: "Örnek Oto Servis",
        });
        company.close();
        const list = valueOf<{ html: string }>(
          world.call("outputs.render", {
            output: "approval-list",
            record: coded.request,
            params: {
              code: coded.code,
              images: [
                {
                  tag: "approval",
                  angle: "",
                  title: "Balata",
                  image: "data:image/png;base64,AA==",
                },
                {
                  tag: "intake",
                  angle: "front",
                  title: "Ön",
                  image: "data:image/png;base64,AA==",
                },
              ],
            },
          })
        );
        expect(list.html).toContain(coded.code);
        expect(list.html).toContain("Hidrolik");
        // The request named as people name it, never a piece of its id (audit N11).
        expect(list.html).toMatch(/IE\d+ · \d+\. istek · \d{2}\.\d{2}\.\d{4}/);
        expect(list.html).not.toContain(String(coded.request).slice(-6));
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "approval-list",
              record: coded.request,
              layout: "A5",
            })
          ).html
        ).not.toContain("Onay kodu");
        expect(
          valueOf<{ opened: number }>(world.call("approval.remind"))
        ).toEqual({ opened: 0 });
        now += 25 * 3_600_000;
        expect(
          valueOf<{ opened: number }>(world.call("approval.remind", {}))
        ).toEqual({
          opened: 1,
        });
        expect(
          valueOf<{ opened: number }>(world.call("approval.remind", {}))
        ).toEqual({
          opened: 0,
        });
        expect(
          valueOf<{
            rows: { waitingHours: number; workOrder: { code: string } }[];
            total: number;
          }>(
            world.call("approval.queue", {
              workOrder: order.id,
              offset: 0,
              limit: 10,
            })
          )
        ).toMatchObject({ total: 1, rows: [{ waitingHours: 24 }] });
        expect(
          valueOf<{ total: number }>(
            world.call("approval.queue", { status: "answered" })
          ).total
        ).toBe(1);

        // Asked again without a code, answered; another request taken back.
        const again = valueOf<Requested>(
          world.call("approval.reissue", {
            id: coded.request,
            mode: "codeless",
            channel: "phone",
          })
        );
        expect(again).toMatchObject({ code: null });
        valueOf(
          world.call("approval.answer", {
            request: again.request,
            responder: "Ayşe",
            replyChannel: "phone",
            lines: [{ line: fluid, outcome: "rejected" }],
          })
        );
        expect(statuses()[2]?.approvalStatus).toBe("rejected");
        const bulb = line("Ampul");
        const dropped = valueOf<Requested>(
          world.call("approval.request", {
            workOrder: order.id,
            lines: [bulb],
            mode: "codeless",
            channel: "in_person",
          })
        );
        expect(
          refusalOf(
            world.call("approval.answer", {
              request: dropped.request,
              replyChannel: "in_person",
              lines: [{ line: bulb, outcome: "approved" }],
            })
          ).code
        ).toBe("INVALID");
        valueOf(
          world.call("approval.withdraw", {
            id: dropped.request,
            reason: "Yanlış tutar",
          })
        );
        expect(
          valueOf<{ status: string }>(
            world.call("approval.get", { id: dropped.request })
          ).status
        ).toBe("withdrawn");
        expect(
          refusalOf(world.call("approval.get", { id: MISSING })).reason
        ).toBe("requestNotFound");

        // K-2: under the threshold the line is approved at once, the reason in the journal.
        valueOf(
          world.call("core.settings.save", {
            key: "approval.autoThreshold",
            value: 50_000,
          })
        );
        expect(
          valueOf<Requested>(
            world.call("approval.request", {
              workOrder: order.id,
              lines: [wipers],
              mode: "code",
              channel: "sms",
            })
          )
        ).toMatchObject({ request: null, autoApproved: true });
        expect(statuses()[3]?.approvalStatus).toBe("approved");
        expect(
          world.read(
            "SELECT COUNT(*) AS n FROM data_journal WHERE op = 'event' AND reason = 'Eşik altı otomatik onay'"
          )
        ).toEqual([{ n: 1 }]);
        expect(
          rowOf(world.call("workorder.work-order:get", order.id)).status
        ).toBe("open");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "sends a code to the customer's own phone without the add-on and moves the order with its approval (E37, E16)",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const owner = save(world, "party.account", {
          name: "Ayşe Yılmaz",
          kind: "individual",
          phone: "0532 123 45 67",
        });
        const silent = save(world, "party.account", {
          name: "Telefonsuz",
          kind: "individual",
        });
        const type = save(world, "workorder.type", {
          code: "GEN",
          name: "Genel",
          stage_set: "standart",
        });
        const orderOf = (account: string) =>
          save(world, "workorder.work-order", { type: type.id, account });
        const order = orderOf(owner.id);
        const add = (orderId: string) =>
          valueOf<string>(
            world.call("workorder.line.add", {
              workOrder: orderId,
              kind: "service",
              description: "Balata",
              quantity: 10_000,
              unitPrice: 1_000_000,
              vatRate: 2000,
            })
          );
        const line = add(order.id);
        const move = (transition: string) =>
          valueOf(
            world.call("workorder.transition", {
              id: order.id,
              version: rowOf(world.call("workorder.work-order:get", order.id))
                .version,
              transition,
            })
          );
        const status = () =>
          rowOf(world.call("workorder.work-order:get", order.id)).status;
        move("start");
        // No recipient written: the code goes to the customer's phone (shown, never sent).
        const asked = valueOf<Requested & { recipient: string }>(
          world.call("approval.request", {
            workOrder: order.id,
            lines: [line],
            mode: "code",
            channel: "sms",
          })
        );
        expect(asked.code).toMatch(/^\d{6}$/);
        expect(asked.recipient).toBe("+905321234567");
        // The order at work waits for the customer, then goes back to work.
        expect(status()).toBe("awaiting_approval");
        valueOf(
          world.call("approval.answer", {
            request: asked.request,
            code: asked.code,
            replyChannel: "sms",
            lines: [{ line, outcome: "approved" }],
          })
        );
        expect(status()).toBe("in_progress");
        // No e-mail on the card: the package asks where the code goes.
        expect(
          refusalOf(
            world.call("approval.request", {
              workOrder: order.id,
              lines: [add(order.id)],
              mode: "code",
              channel: "email",
            })
          ).code
        ).toBe("INVALID");
        // A customer without a phone: the package asks for the recipient.
        const other = orderOf(silent.id);
        expect(
          refusalOf(
            world.call("approval.request", {
              workOrder: other.id,
              lines: [add(other.id)],
              mode: "code",
              channel: "sms",
            })
          ).code
        ).toBe("INVALID");
        // An order not at work yet stays as it is.
        expect(
          rowOf(world.call("workorder.work-order:get", other.id)).status
        ).toBe("open");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
