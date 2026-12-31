import { createDataContext } from "@handijitcom/data/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  deliver,
  refusalOf,
  rowOf,
  save,
  setLabour,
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
  });
  return { owner, car, type, object: car.object as string };
};

describe("intake: the counter's steps, the delivery and the slips", () => {
  it(
    "finds the car, takes it in with its goods and plan, and delivers it",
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
        // An earlier job still open and a set kept from the last season.
        save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
          object,
        });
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
            safekeeping: { label: string }[];
            openWorkOrders: unknown[];
            ownerName: string | null;
          }[];
        }>(world.call("intake.start", { code: "34ABC123" }));
        const [entry] = found.objects as [(typeof found.objects)[number]];
        // Whose it is, shown before the intake goes on.
        expect(entry.ownerName).toBe("Ahmet Demir");
        expect(entry.safekeeping.map((item) => item.label)).toEqual([
          old.label,
        ]);
        expect(entry.openWorkOrders).toHaveLength(1);
        const usta = save(world, "planning.resource", {
          name: "Usta",
          employee: save(world, "staff.employee", { name: "Usta" }).id,
        }).id;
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
            safekeeping: { type: "tire_set", tire: { size: "205/55 r16" } },
            accept: ["same_asset"],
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
        ).toBe("in_progress");
        const entity = { type: "workorder.work_order", id: order };
        attach(world, entity, "intake", "front", "3");
        attach(world, entity, "delivery", "front", "4");
        const images = [
          { tag: "intake", angle: "front", title: "on", image: PNG },
          { tag: "intake", angle: "roof", title: "tavan", image: PNG },
          { tag: "intake", angle: "", title: "Hasar", image: PNG },
          { tag: "intake", angle: "rear", title: "arka", image: null },
          { tag: "delivery", angle: "front", title: "on", image: PNG },
        ];
        const render = (output: string, params: object = {}) =>
          valueOf<{ html: string }>(
            world.call("outputs.render", { output, record: order, params })
          ).html;
        const slip = render("intake-receipt", { images });
        // ux/oto-servis.md 1.5: the work type and the complaint; no category, no fuel, no checks.
        for (const text of ["İş türü", "Bakım", "Ön", "roof", "Hasar"])
          expect(slip).toContain(text);
        expect(slip).not.toContain("Şikâyet kategorisi");
        // Each photo whole in document-theme's photo block, never the ID card's box (N16).
        expect(slip).toContain('class="hd-photo__image"');
        expect(slip).not.toContain("hd-card__photo");
        expect(render("intake-receipt")).toContain("hd-signs");
        expect(render("comparison", { images })).toContain("Ön · sonrası");
        expect(render("comparison")).toContain("Eşleşen fotoğraf yok");

        setLabour(world, order, { unitPrice: 500_000, workDone: "Fren ayarı" });
        // What the window asks before the delivery: what is owed and the goods still kept.
        expect(
          valueOf(world.call("workorder.delivery", { workOrder: order }))
        ).toMatchObject({
          isVatIncluded: true,
          money: { total: 5_000, received: 0, remaining: 5_000, toReturn: 0 },
          isFree: false,
          oldInvoice: null,
          dueOn: null,
          isWaitingForParts: false,
          kept: [finished.safekeeping.label],
        });
        expect(
          refusalOf(world.call("workorder.delivery", { workOrder: MISSING }))
            .reason
        ).toBe("workOrderNotFound");
        const delivered = deliver(world, order, {
          labels: [finished.safekeeping.label],
          handedTo: "Ahmet Demir",
          payment: { amount: 5_000, method: "cash" },
        });
        expect(delivered).toMatchObject({
          status: "closed",
          kept: [],
          receipt: expect.any(String),
        });
        const receipt = render("delivery-receipt", { images });
        // Nothing was fitted: no empty table says so.
        expect(receipt).not.toMatch(/değişen parça/i);
        // The work done, the total a block of its own.
        expect(receipt).toContain("Fren ayarı");
        expect(receipt).toContain("TUTAR");
        expect(receipt).toContain("50,00 TL");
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
        const { type, object } = setup(world);
        const finished = valueOf<{ workOrder: { id: string } }>(
          world.call("intake.finish", {
            object,
            type: type.id,
            safekeeping: { type: "tire_set", tire: { size: "205/55 r16" } },
          })
        );
        const order = finished.workOrder.id;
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
        const kept = deliver(world, order, { labels: [extra.label] });
        // No job, no slip.
        expect(
          refusalOf(
            world.call("outputs.render", {
              output: "delivery-receipt",
              record: "01a26e49-0000-7000-8000-000000000000",
            })
          ).reason
        ).toBe("workOrderNotFound");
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
        // An earlier version told another fault of it than the job has: put right as the last set
        // goes back, the job handed over all along.
        const db = writer(world);
        db.prepare(
          `UPDATE service_job_finish SET faults_json = '["E01"]' WHERE work_order_id = ?`
        ).run(order);
        db.close();
        valueOf(
          world.call("safekeeping.release", {
            workOrder: order,
            labelScan: kept.kept[0],
          })
        );
        expect(
          world.read(
            `SELECT delivered_on, step, faults_json FROM service_job_finish
              WHERE work_order_id = ? AND deleted_at IS NULL`,
            order
          )
        ).toEqual([{ delivered_on: "2026-11-12", step: 1, faults_json: "[]" }]);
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
        // No kept goods without `safekeeping`: a label of goods is refused, not handed back.
        expect(
          refusalOf(
            bare.call("workorder.deliver", {
              workOrder: order,
              version: rowOf(bare.call("workorder.work-order:get", order))
                .version,
              labels: ["EMN-1"],
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "labelMismatch" });
        expect(deliver(bare, order).status).toBe("closed");
        // An order with no object: its key tag by its number.
        const loose = save(bare, "workorder.work-order", {
          type: type.id,
          account: rowOf(bare.call("asset.object:get", object)).owner,
        });
        expect(
          valueOf<{ html: string }>(
            bare.call("outputs.render", {
              output: "label",
              record: loose.id,
              params: { kind: "workOrder" },
            })
          ).html
        ).toContain(loose.code as string);
        // The approved vehicle intake label (ux/oto-servis.md 1.10, 60×40, barcode's design) with
        // its Code 128.
        const designed = valueOf<{ html: string; widthMm: number }>(
          bare.call("outputs.render", {
            output: "label",
            record: loose.id,
            params: { kind: "workOrder" },
          })
        );
        expect(designed.widthMm).toBe(60);
        expect(designed.html).toContain("hdl-intake");
        expect(designed.html).toContain(`aria-label="${loose.code as string}"`);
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
      } finally {
        bare.close();
      }
    },
    SLOW
  );
});
