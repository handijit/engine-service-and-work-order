import { createDataContext } from "@handijitcom/data/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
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
const PNG = "data:image/png;base64,AA==";

/** A document of a record as main's attachment service writes it. */
const attach = (
  world: TestWorld,
  entity: { type: string; id: string },
  tag: string,
  angle: string,
  digit: string
): string => {
  const db = writer(world);
  try {
    const store = createAttachmentStore(createDataContext(db));
    store.putFile({
      hash: digit.repeat(64),
      storedName: `${digit.repeat(64)}.png`,
      size: 1,
      mime: "image/png",
      extension: "png",
      kind: "image",
      width: null,
      height: null,
      thumbnail: null,
    });
    return store.createDocument({
      entity,
      file: { hash: digit.repeat(64), fileName: `${tag}.png` },
      tag,
      angle,
    }).id;
  } finally {
    db.close();
  }
};

/** A published intake form of these fields; its id. */
const form = (world: TestWorld, code: string, fields: object[]): string => {
  const db = writer(world);
  const template = createDynamicFormService(
    createDataContext(db)
  ).templates.save({
    id: null,
    code,
    name: code,
    kind: "intake",
    fields,
  } as never);
  db.close();
  valueOf(
    world.call("forms.template.publish", {
      id: template.id,
      version: rowOf(world.call("forms.template:get", template.id)).version,
      effectiveFrom: "2026-11-01",
    })
  );
  return template.id;
};

const setup = (world: TestWorld) => {
  const owner = save(world, "party.account", {
    name: "Ahmet Demir",
    kind: "individual",
  });
  const car = save(world, "vehicle.profile", {
    plate: "34 ABC 123",
    owner: owner.id,
  });
  const type = save(world, "workorder.type", {
    code: "BAKIM",
    name: "Bakım",
    stage_set: "standart",
  });
  return { owner, car, type, object: car.object as string };
};

describe("intake: the counter's steps, the signature, the delivery and the slips", () => {
  it(
    "finds the car, takes it in with its deferred work, goods and plan, and delivers it",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const { owner, type, object } = setup(world);
        expect(
          valueOf<{ objects: unknown[] }>(
            world.call("intake.start", { code: "99 ZZ 99" })
          ).objects
        ).toEqual([]);
        // Deferred work from an earlier order and a set kept from the last season.
        const earlier = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
          object,
        });
        const deferred = valueOf<string>(
          world.call("workorder.line.add", {
            workOrder: earlier.id,
            kind: "service",
            description: "Silecek",
            quantity: 10_000,
            unitPrice: 10_000,
            vatRate: 2000,
            approvalStatus: "deferred",
            deferUrgency: "soon",
            deferUntil: "2026-12-01",
          })
        );
        valueOf(world.call("safekeeping.bin.save", { code: "B-01" }));
        const old = valueOf<{ label: string }>(
          world.call("safekeeping.item.receive", {
            account: owner.id,
            object,
            type: "tire_set",
            tire: { size: "195/65 r15" },
          })
        );
        const found = valueOf<{
          objects: {
            deferred: { id: string; version: number }[];
            safekeeping: { label: string }[];
            openWorkOrders: unknown[];
            ownerName: string | null;
          }[];
        }>(world.call("intake.start", { code: "34ABC123" }));
        const [entry] = found.objects as [(typeof found.objects)[number]];
        // Whose it is, shown before the intake goes on (audit N28).
        expect(entry.ownerName).toBe("Ahmet Demir");
        expect(entry.safekeeping.map((item) => item.label)).toEqual([
          old.label,
        ]);
        expect(entry.openWorkOrders).toHaveLength(1);
        const usta = save(world, "planning.resource", {
          name: "Usta",
          employee: save(world, "staff.employee", { name: "Usta" }).id,
        }).id;
        // An intake form found by its kind, with a signature field.
        form(world, "KABUL", [
          { kind: "yes_no", code: "spare", label: "Stepne var", normal: true },
          { kind: "yes_no", code: "jack", label: "Kriko var", normal: true },
          { kind: "text", code: "note", label: "Not" },
          { kind: "yes_no", code: "keys", label: "Yedek anahtar" },
          { kind: "scale", code: "clean", label: "Temizlik", min: 1, max: 5 },
          {
            kind: "choice",
            code: "lights",
            label: "Lambalar",
            multiple: true,
            options: [
              { code: "front", label: "Ön", normal: true },
              { code: "rear", label: "Arka", normal: true },
            ],
          },
          {
            kind: "measurement",
            code: "tread",
            label: "Diş",
            unit: "",
            decimals: 1,
            lower: 30_000,
          },
          { kind: "photo", code: "photo", label: "Fotoğraf" },
          { kind: "signature", code: "sign", label: "İmza" },
        ]);
        const finished = valueOf<{
          workOrder: { id: string; code: string };
          safekeeping: { id: string; label: string };
          plan: string;
          prints: { output: string }[];
        }>(
          world.call("intake.finish", {
            object,
            account: owner.id,
            type: type.id,
            complaint: "Bakım",
            complaintCategory: "periyodik",
            form: {
              values: {
                spare: false,
                jack: true,
                note: "Çizik var",
                clean: 4,
                lights: ["front", "rear"],
                tread: 25_000,
              },
            },
            deferred: [{ id: deferred, version: entry.deferred[0]?.version }],
            safekeeping: { type: "tire_set", tire: { size: "205/55 r16" } },
            plan: {
              resources: [usta],
              startsAt: "2026-11-12T13:00",
              durationMin: 60,
            },
          })
        );
        const order = finished.workOrder.id;
        expect(finished.prints.map((print) => print.output)).toEqual([
          "intake-receipt",
          "label",
          "safekeeping-receipt",
          "label",
        ]);
        expect(
          rowOf(world.call("workorder.work-order:get", order)).status
        ).toBe("planned");
        expect(
          valueOf<{ lines: { description: string }[] }>(
            world.call("workorder.line.list", { workOrder: order })
          ).lines.map((line) => line.description)
        ).toEqual(["Silecek"]);
        const entity = { type: "workorder.work_order", id: order };
        expect(
          refusalOf(
            world.call("intake.signature.capture", {
              workOrder: order,
              document: MISSING,
              signer: "Ahmet",
            })
          ).reason
        ).toBe("documentNotFound");
        const foreign = attach(
          world,
          { type: "party.account", id: owner.id },
          "doc",
          "",
          "1"
        );
        expect(
          refusalOf(
            world.call("intake.signature.capture", {
              workOrder: order,
              document: foreign,
              signer: "Ahmet",
            })
          ).reason
        ).toBe("documentNotFound");
        const signature = attach(world, entity, "signature", "intake", "2");
        expect(
          valueOf(
            world.call("intake.signature.capture", {
              workOrder: order,
              document: signature,
              signer: "Ahmet Demir",
              signedAt: "2026-11-12T09:05:00.000Z",
            })
          )
        ).toMatchObject({ answered: true });
        attach(world, entity, "intake", "front", "3");
        attach(world, entity, "delivery", "front", "4");
        expect(
          valueOf<{ angle: string }[]>(
            world.call("intake.compare", { workOrder: order })
          )
        ).toMatchObject([{ angle: "front", label: "Ön" }]);
        expect(
          refusalOf(world.call("intake.compare", { workOrder: MISSING })).reason
        ).toBe("workOrderNotFound");
        const images = [
          { tag: "intake", angle: "front", title: "on", image: PNG },
          { tag: "intake", angle: "roof", title: "tavan", image: PNG },
          { tag: "intake", angle: "", title: "Hasar", image: PNG },
          { tag: "intake", angle: "rear", title: "arka", image: null },
          { tag: "delivery", angle: "front", title: "on", image: PNG },
          {
            tag: "signature",
            angle: "intake",
            title: "Ahmet Demir",
            image: PNG,
            createdAt: "2026-11-12T09:05:00.000Z",
          },
          {
            tag: "signature",
            angle: "delivery",
            title: "Ahmet Demir",
            image: PNG,
          },
        ];
        const render = (output: string, params: object = {}) =>
          valueOf<{ html: string }>(
            world.call("outputs.render", { output, record: order, params })
          ).html;
        const slip = render("intake-receipt", { images });
        for (const text of [
          "Hayır",
          "Evet",
          "Çizik var",
          "Ön, Arka",
          "2,5",
          "Ön",
          "roof",
          "Hasar",
        ])
          expect(slip).toContain(text);
        // Each photo whole in document-theme's photo block, never the ID card's box (N16).
        expect(slip).toContain('class="hd-photo__image"');
        expect(slip).not.toContain("hd-card__photo");
        // A question left unanswered, with no normal answer, prints "–" (audit N01).
        expect(slip).toMatch(
          /Yedek anahtar<\/div><div class="hd-field__value">–</
        );
        expect(render("intake-receipt")).toContain("Müşteri, ad soyad, imza");
        expect(render("comparison", { images })).toContain("Ön · sonrası");
        expect(render("comparison")).toContain("Eşleşen fotoğraf yok");
        expect(render("service-report")).toContain("Çizik var");

        // The moved line waits for the customer again; approved, the work goes on.
        const moved = valueOf<{ lines: { id: string; version: number }[] }>(
          world.call("workorder.line.list", { workOrder: order })
        ).lines;
        valueOf(
          world.call("workorder.line.setApproval", {
            lines: moved,
            status: "approved",
          })
        );
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order,
            kind: "labour",
            description: "Fren ayarı",
            quantity: 10_000,
            unitPrice: 500_000,
            vatRate: 2000,
          })
        );
        // The delivery: by the object's code, the goods handed back by their labels.
        valueOf(
          world.call("workorder.transition", {
            id: order,
            version: rowOf(world.call("workorder.work-order:get", order))
              .version,
            transition: "start",
          })
        );
        valueOf(
          world.call("workorder.transition", {
            id: order,
            version: rowOf(world.call("workorder.work-order:get", order))
              .version,
            transition: "complete",
          })
        );
        // The delivery's order by its number, whose it is and what is owed (audit N31).
        const code = rowOf(world.call("workorder.work-order:get", order))
          .code as string;
        expect(
          valueOf(
            world.call("intake.delivery.find", { number: code.toLowerCase() })
          )
        ).toMatchObject({
          workOrder: { id: order, code, status: "completed" },
          customer: "Ahmet Demir",
          object: { code: "34 ABC 123" },
          total: expect.any(Number),
          // D40: the work's lines are owed before any invoice.
          due: expect.any(Number),
          dueOn: null,
        });
        expect(
          valueOf(world.call("intake.delivery.find", { number: "IE999999" }))
        ).toBeNull();
        const bare = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
        });
        expect(
          valueOf(
            world.call("intake.delivery.find", { number: bare.code as string })
          )
        ).toMatchObject({ object: null });
        const verify = (scan: string) =>
          valueOf<{ kind: string | null }>(
            world.call("intake.delivery.verify", { workOrder: order, scan })
          ).kind;
        expect(verify("34 abc 123")).toBe("object");
        expect(verify(finished.safekeeping.label)).toBe("item");
        expect(verify("XX")).toBeNull();
        const version = rowOf(
          world.call("workorder.work-order:get", order)
        ).version;
        const delivered = valueOf<{
          status: string;
          kept: string[];
          receipt: string;
        }>(
          world.call("intake.delivery.complete", {
            workOrder: order,
            version,
            scan: finished.safekeeping.label,
            handedTo: "Ahmet Demir",
            payment: { amount: 12_000, method: "cash" },
          })
        );
        expect(delivered).toMatchObject({ status: "closed", kept: [] });
        const receipt = render("delivery-receipt", { images });
        expect(receipt).toContain("Değişen parça yok");
        // The work done is its labour, the total a block of its own (audit N17).
        expect(receipt).toContain("<td>Fren ayarı</td>");
        expect(receipt).toContain("TUTAR");
        expect(receipt).toContain("Genel toplam (işçilik ve parça, KDV dahil)");
        expect(render("delivery-receipt")).toContain("–");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "leaves a delivered order open while goods stay; works without safekeeping",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const { owner, type, object } = setup(world);
        valueOf(world.call("asset.labels.assign", { objects: [object] }));
        const label = rowOf(world.call("asset.object:get", object))
          .label_code as string;
        const finished = valueOf<{ workOrder: { id: string }; response: null }>(
          world.call("intake.finish", {
            object,
            type: type.id,
            safekeeping: { type: "tire_set", tire: { size: "205/55 r16" } },
          })
        );
        expect(finished.response).toBeNull();
        const order = finished.workOrder.id;
        expect(
          refusalOf(
            world.call("intake.finish", {
              object,
              type: type.id,
              form: { values: {} },
            })
          ).reason
        ).toBe("noTemplate");
        expect(
          valueOf(
            world.call("intake.delivery.verify", {
              workOrder: order,
              scan: label,
            })
          )
        ).toMatchObject({ kind: "object" });
        for (const transition of ["start", "complete"])
          valueOf(
            world.call("workorder.transition", {
              id: order,
              version: rowOf(world.call("workorder.work-order:get", order))
                .version,
              transition,
            })
          );
        // Before the delivery its slip names no one yet.
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "delivery-receipt",
              record: order,
            })
          ).html
        ).toContain("Teslim alan");
        // A second item of the order goes back with it, by its label; the first stays.
        const extra = valueOf<{ label: string }>(
          world.call("safekeeping.item.receive", {
            workOrder: order,
            type: "general",
            description: "Jant kapakları",
          })
        );
        const kept = valueOf<{ status: string; kept: string[] }>(
          world.call("intake.delivery.complete", {
            workOrder: order,
            version: rowOf(world.call("workorder.work-order:get", order))
              .version,
            scan: label,
            labels: [extra.label],
          })
        );
        expect(kept.status).toBe("delivered");
        expect(kept.kept).toHaveLength(1);
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "delivery-receipt",
              record: order,
            })
          ).html
        ).toContain("Ahmet");
        expect(
          refusalOf(
            world.call("intake.delivery.verify", {
              workOrder: MISSING,
              scan: "X",
            })
          ).reason
        ).toBe("workOrderNotFound");
        void owner;
      } finally {
        world.close();
      }

      const bare = createTestWorld({
        modules: [
          "core",
          "party",
          "attachments",
          "messaging",
          "catalog",
          "staff",
          "asset",
          "vehicle",
          "forms",
          "workorder",
          "parts",
          "billing",
          "planning",
          "outputs",
          "intake",
        ],
      });
      try {
        const { type, object } = setup(bare);
        expect(
          valueOf<{ objects: { safekeeping: unknown[] }[] }>(
            bare.call("intake.start", { code: "34ABC123" })
          ).objects[0]?.safekeeping
        ).toEqual([]);
        const done = valueOf<{
          workOrder: { id: string; code: string };
          safekeeping: null;
        }>(
          bare.call("intake.finish", {
            object,
            type: type.id,
            safekeeping: { type: "tire_set" },
          })
        );
        expect(done.safekeeping).toBeNull();
        const order = done.workOrder.id;
        for (const transition of ["start", "complete"])
          valueOf(
            bare.call("workorder.transition", {
              id: order,
              version: rowOf(bare.call("workorder.work-order:get", order))
                .version,
              transition,
            })
          );
        // No kept goods without `safekeeping`: a label of goods is refused, not handed back.
        expect(
          refusalOf(
            bare.call("intake.delivery.complete", {
              workOrder: order,
              version: rowOf(bare.call("workorder.work-order:get", order))
                .version,
              scan: done.workOrder.code,
              labels: ["EMN-1"],
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "labelMismatch" });
        expect(
          valueOf<{ status: string }>(
            bare.call("intake.delivery.complete", {
              workOrder: order,
              version: rowOf(bare.call("workorder.work-order:get", order))
                .version,
              scan: done.workOrder.code,
            })
          ).status
        ).toBe("closed");
        expect(
          valueOf(
            bare.call("intake.delivery.verify", {
              workOrder: order,
              scan: "nothing",
            })
          )
        ).toMatchObject({ match: false });
        // An order with no object: no object's label to match, its key tag by its number.
        const loose = save(bare, "workorder.work-order", {
          type: type.id,
          account: rowOf(bare.call("asset.object:get", object)).owner,
        });
        expect(
          valueOf(
            bare.call("intake.delivery.verify", {
              workOrder: loose.id,
              scan: "X",
            })
          )
        ).toMatchObject({ match: false });
        expect(
          valueOf<{ html: string }>(
            bare.call("outputs.render", {
              output: "label",
              record: loose.id,
              params: { kind: "workOrder" },
            })
          ).html
        ).toContain(loose.code as string);
        // The label's day as people read it (`14.12.2026`), not as it is kept.
        expect(
          valueOf<{ html: string }>(
            bare.call("outputs.render", {
              output: "label",
              record: loose.id,
              params: { kind: "workOrder" },
            })
          ).html
        ).toContain((loose.opened_on as string).split("-").reverse().join("."));
        // A form without a signature field keeps the image as the order's attachment only.
        form(bare, "KM", [
          { kind: "number", code: "km", label: "Km", unit: "km" },
        ]);
        const signed = valueOf<{ workOrder: { id: string } }>(
          bare.call("intake.finish", {
            object,
            type: type.id,
            form: { values: { km: 10_000 } },
          })
        ).workOrder.id;
        const image = attach(
          bare,
          { type: "workorder.work_order", id: signed },
          "signature",
          "intake",
          "5"
        );
        expect(
          valueOf(
            bare.call("intake.signature.capture", {
              workOrder: signed,
              document: image,
              signer: "Ahmet",
            })
          )
        ).toMatchObject({ answered: false });
      } finally {
        bare.close();
      }
    },
    SLOW
  );
});
