import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  deliver,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";
import type { Row } from "../support/world";

const MISSING = "01a26e49-0000-7000-8000-000000000000";

type Page = { rows: Row[]; total: number };

describe("safekeeping: the items record, the shelf, the notices and the slips", () => {
  it(
    "keeps items as a record, lists the uncollected, logs notices and prints the slips",
    () => {
      let now = Date.parse("2026-11-12T09:00:00.000Z");
      const world = createTestWorld({ now: () => now });
      try {
        const owner = save(world, "party.account", {
          name: "Zeynep Kaya",
          kind: "individual",
          phone: "0533 111 22 33",
        });
        const car = save(world, "vehicle.profile", {
          plate: "06 ABC 06",
          owner: owner.id,
        });
        const block = valueOf<string>(
          world.call("safekeeping.bin.save", { code: "A" })
        );
        const bin = valueOf<string>(
          world.call("safekeeping.bin.save", {
            code: "A-01",
            parent: block,
            zone: "A",
          })
        );

        // A tyre set through the record, with its own label; goods without a tyre size.
        const set = save(world, "safekeeping.item", {
          label: "LT-1",
          type: "tire_set",
          account: owner.id,
          object: car.object,
          size: "225/45 r17",
          brand: "Pirelli",
          season: "summer",
          week_code: "2524",
          tread_depth: 60_000,
          with_rim: true,
          load_index: "94W",
          pieces: 4,
          planned_out: "2027-04-01",
          description: "Yazlık takım",
        });
        expect(set).toMatchObject({
          label: "LT-1",
          size: "225/45 R17",
          with_rim: true,
          status: "received",
          // Taken in today, kept 0 days; not ready, so not waiting yet.
          kept_days: 0,
          waiting_days: null,
        });
        const box = save(world, "safekeeping.item", {
          type: "general",
          account: owner.id,
        });
        expect(box).toMatchObject({
          size: null,
          brand: null,
          pieces: 4,
          object: null,
        });
        const changed = save(world, "safekeeping.item", {
          id: set.id,
          version: set.version,
          brand: "Michelin",
        });
        expect(changed.brand).toBe("Michelin");
        save(world, "safekeeping.item", {
          id: box.id,
          version: box.version,
          description: "Koli",
        });
        const list = (input: object): Page =>
          world.call<{ ok: true } & Page>("safekeeping.item:list", input);
        expect(list({ search: "225" }).rows.map((row) => row.id)).toEqual([
          set.id,
        ]);
        expect(list({ filters: { status: ["received"] } }).total).toBe(2);
        expect(world.call("safekeeping.item:get", MISSING)).toMatchObject({
          ok: false,
        });

        // Placed in a bin chosen on the intake; the occupancy of one block.
        const kept = valueOf<{ id: string; label: string }>(
          world.call("safekeeping.item.receive", {
            account: owner.id,
            object: car.object,
            type: "tire_set",
            label: "LT-2",
            accept: ["same_asset"],
            description: "Kışlık",
            pieces: 2,
            tire: { size: "205/55 r16" },
            bin,
          })
        );
        expect(rowOf(world.call("safekeeping.item:get", kept.id)).bin).toBe(
          "A-01"
        );
        expect(
          valueOf<{ occupied: number }>(
            world.call("safekeeping.occupancy", { within: block, weeks: 2 })
          ).occupied
        ).toBe(1);
        expect(
          refusalOf(world.call("safekeeping.item.receive", { type: "general" }))
            .reason
        ).toBe("accountRequired");
        expect(
          refusalOf(
            world.call("safekeeping.item.receive", {
              workOrder: MISSING,
              type: "general",
            })
          ).reason
        ).toBe("workOrderNotFound");
        // Ready and waiting: the uncollected list, a call logged.
        valueOf(
          world.call("safekeeping.release", {
            item: box.id,
            override: "Etiket kayboldu",
            handedTo: "Zeynep",
          })
        );
        expect(
          refusalOf(
            world.call("safekeeping.release", {
              item: set.id,
              workOrder: MISSING,
            })
          ).code
        ).toBe("INVALID");
        expect(
          refusalOf(world.call("safekeeping.release", { workOrder: MISSING }))
            .code
        ).toBe("WRONG_STATUS");
        valueOf(world.call("safekeeping.ready", { item: set.id }));
        expect(
          refusalOf(world.call("safekeeping.ready", { item: MISSING })).reason
        ).toBe("itemNotFound");
        now += 40 * 86_400_000;
        const waiting = valueOf<
          { item: { id: string; waiting_days: number }; waitingDays: number }[]
        >(
          world.call("safekeeping.uncollected.list", { minDays: 0, limit: 10 })
        );
        expect(waiting.map((row) => row.item.id)).toEqual([set.id]);
        expect(waiting[0]?.waitingDays).toBe(40);
        // The owner's phone as people read it.
        expect((waiting[0] as unknown as { phone: string }).phone).toBe(
          "0533 111 22 33"
        );
        expect(rowOf(world.call("safekeeping.item:get", set.id))).toMatchObject(
          { waiting_days: 40, kept_days: 40 }
        );
        // A closed item counts the days it was kept, up to its hand-back.
        expect(
          rowOf(world.call("safekeeping.item:get", box.id)).kept_days
        ).toBe(0);
        // Goods without a tyre, on the car: what intake shows of them.
        valueOf(
          world.call("safekeeping.item.receive", {
            account: owner.id,
            object: car.object,
            type: "general",
            description: "Bagaj kutusu",
          })
        );
        expect(
          valueOf<{ objects: { safekeeping: { description: string }[] }[] }>(
            world.call("intake.start", { code: "06ABC06" })
          ).objects[0]?.safekeeping.map((item) => item.description)
        ).toContain("Bagaj kutusu");
        const part = save(world, "catalog.product", {
          code: "P1",
          name: "Filtre",
          kind: "stock",
          unit: "adet",
          vat_rate: 2000,
        });
        expect(
          valueOf(world.call("safekeeping.uncollected.list", {}))
        ).toBeDefined();
        expect(
          valueOf<string[]>(
            world.call("safekeeping.notice.record", {
              items: [set.id, kept.id],
              channel: "sms",
              body: "Lastikleriniz hazır.",
              recipient: "0533 111 22 33",
            })
          )
        ).toHaveLength(2);
        valueOf(
          world.call("safekeeping.notice.record", {
            items: [set.id],
            channel: "phone",
            body: "Arandı.",
          })
        );

        // The slips: intake, hand-back, pick list; a hand-back slip of goods still kept refused.
        const render = (layout: string, record: string) =>
          world.call("outputs.render", {
            output: "safekeeping-receipt",
            record,
            layout,
          });
        expect(valueOf<{ html: string }>(render("A5", set.id)).html).toContain(
          "LT-1"
        );
        expect(
          valueOf<{ html: string }>(render("receipt-80:release", box.id)).html
        ).toContain("Zeynep");
        // Another object has the same code: the slip names the vehicle as the goods do.
        save(world, "asset.object", {
          type: save(world, "asset.type", { code: "RMK", name: "Römork" }).id,
          code: "06 ABC 06",
          name: "Römork",
          owner: owner.id,
        });
        expect(
          valueOf<{ html: string }>(render("A5", set.id)).html
        ).not.toContain("Römork");
        expect(refusalOf(render("A5:release", set.id)).reason).toBe(
          "notReleased"
        );
        // The list to fetch names each set's car; its file is named as people write.
        const picked = valueOf<{
          html: string;
          fileName: { document: string };
        }>(render("A5:pick", `${set.id},${kept.id}`));
        expect(picked.html).toContain("LT-2");
        expect(picked.html).toMatch(/06 ?ABC ?06 · /u);
        expect(picked.fileName.document).toBe("Hazırlık listesi");
        const label = (kind: string, record: string) =>
          world.call("outputs.render", {
            output: "label",
            record,
            params: { kind },
          });
        expect(valueOf<{ html: string }>(label("bin", bin)).html).toContain(
          "A-01"
        );
        expect(refusalOf(label("bin", MISSING)).reason).toBe("binNotFound");
        expect(refusalOf(label("item", MISSING)).reason).toBe("itemNotFound");
        // An item's label has its vehicle's plate in large, over its owner; goods without one, their
        // own number.
        expect(valueOf<{ html: string }>(label("item", set.id)).html).toMatch(
          /label__title">06 ?ABC ?06</u
        );
        expect(
          valueOf<{ html: string }>(label("item", box.id)).html
        ).not.toContain("ABC");
        expect(refusalOf(label("nothing", set.id)).reason).toBe(
          "labelKindUnknown"
        );
        expect(
          valueOf<{ html: string }>(label("object", car.object as string)).html
        ).toContain("06ABC06");
        expect(refusalOf(label("object", MISSING)).reason).toBe(
          "objectNotFound"
        );

        expect(
          valueOf<{ html: string }>(label("part", part.id)).html
        ).toContain("Filtre");
        expect(refusalOf(label("part", MISSING)).reason).toBe(
          "productNotFound"
        );
        // Its own label hands the set back, without an override.
        expect(
          valueOf(
            world.call("safekeeping.release", {
              item: set.id,
              labelScan: "lt-1",
            })
          )
        ).toMatchObject({ status: "released" });
        // Removing an item cancels it.
        const gone = rowOf(world.call("safekeeping.item:get", kept.id));
        valueOf(
          world.call("safekeeping.item:remove", {
            id: gone.id,
            version: gone.version,
          })
        );
        expect(rowOf(world.call("safekeeping.item:get", kept.id)).status).toBe(
          "cancelled"
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "keeps the module's operations away while it is off; the close then needs nothing",
    () => {
      const world = createTestWorld({
        modules: [
          "core",
          "party",
          "attachments",
          "messaging",
          "catalog",
          "asset",
          "forms",
          "workorder",
          "billing",
        ],
      });
      try {
        expect(refusalOf(world.call("safekeeping.occupancy", {})).code).toBe(
          "ENGINE_MODULE_OFF"
        );
        const owner = save(world, "party.account", {
          name: "A",
          kind: "individual",
        });
        const type = save(world, "workorder.type", {
          code: "T",
          name: "T",
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
        });
        expect(deliver(world, order.id).status).toBe("closed");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
