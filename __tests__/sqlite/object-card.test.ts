import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW, valueOf, writer } from "../support/world";

type Printed = { html: string; missing: string[] };

/** The printout's visible text: its tags left out, its runs of space made one. */
const textOf = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("an object as people read it", () => {
  it(
    "shows a vehicle's plate spaced, under its own name, with the order's kilometre, everywhere",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        const account = save(world, "party.account", {
          name: "Can Er",
          kind: "individual",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 orn 100",
          make: "Fiat",
          model: "Egea",
          owner: account.id,
        });
        const object = String(car.object);
        // The stored code is the key; the row a screen reads shows it spaced.
        expect(
          world.read<{ code: string }>(
            "SELECT code FROM asset_object WHERE id = ?",
            object
          )[0]?.code
        ).toBe("34ORN100");
        expect(rowOf(world.call("asset.object:get", object)).code).toBe(
          "34 ORN 100"
        );
        expect(
          (
            valueOf<{ code: string }[]>(
              world.call("asset.object.lookup", { code: "34orn100" })
            )[0] as { code: string }
          ).code
        ).toBe("34 ORN 100");
        // Saved back as shown, it stays the key.
        save(world, "asset.object", {
          id: object,
          version: rowOf(world.call("asset.object:get", object)).version,
          note: "Arka koltukta çocuk koltuğu",
        });
        expect(
          world.read<{ code: string }>(
            "SELECT code FROM asset_object WHERE id = ?",
            object
          )[0]?.code
        ).toBe("34ORN100");

        const type = save(world, "workorder.type", {
          code: "B",
          name: "Bakım",
          stage_set: "standart",
        });
        const finished = valueOf<{ workOrder: { id: string } }>(
          world.call("intake.finish", {
            object,
            type: type.id,
            complaint: "Bakım",
            meter: 48_250,
          })
        );
        const order = finished.workOrder.id;
        // A later reading is not this order's.
        valueOf(world.call("asset.meter.post", { object, value: 49_000 }));
        const render = (output: string, record: string, params = {}) =>
          valueOf<Printed>(
            world.call("outputs.render", { output, record, params })
          );
        for (const output of [
          "work-order",
          "intake-receipt",
          "delivery-receipt",
        ]) {
          const sheet = render(output, order);
          const text = textOf(sheet.html);
          // A file without its company prints no letterhead; nothing else is missing.
          expect(sheet.missing).toEqual(["company.name"]);
          expect(text).toContain("Plaka 34 ORN 100");
          expect(text).not.toContain("34ORN100");
          expect(text).not.toContain("Kimlik");
          expect(text).toContain("Marka ve model Fiat Egea");
          expect(text).toContain("Kilometre 48.250 km");
        }
        expect(textOf(render("work-order", order).html)).toContain(
          "02 · CİHAZ"
        );
        // The delivery names who takes it once; no slip has a signature (ux/oto-servis.md 1.5).
        const delivery = textOf(render("delivery-receipt", order).html);
        expect(delivery.match(/Teslim alan/g)).toHaveLength(1);
        expect(delivery).not.toContain("imza");
        const intake = textOf(render("intake-receipt", order).html);
        expect(intake).not.toContain("imza");
        expect(textOf(render("work-order", order).html)).not.toContain("imza");
        // The approval list (its record is the request) names the plate spaced too.
        const line = valueOf<string>(
          world.call("workorder.line.add", {
            workOrder: order,
            kind: "service",
            description: "Balata",
            quantity: 10_000,
            unitPrice: 1_000_000,
            vatRate: 2000,
          })
        );
        const asked = valueOf<{ request: string }>(
          world.call("approval.request", {
            workOrder: order,
            lines: [line],
            mode: "codeless",
            channel: "phone",
          })
        );
        expect(textOf(render("approval-list", asked.request).html)).toContain(
          "Plaka 34 ORN 100"
        );
        // The board's card too, and an order without an object has none there.
        const bare = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        const board = valueOf<{
          cards: { id: string; object: string | null }[];
        }>(world.call("planning.workshopBoard", {}));
        expect(board.cards.find((card) => card.id === order)?.object).toBe(
          "34 ORN 100"
        );
        expect(board.cards.find((card) => card.id === bare.id)?.object).toBe(
          null
        );
        // The labels name the plate spaced too.
        for (const [kind, record] of [
          ["workOrder", order],
          ["object", object],
        ] as const)
          expect(textOf(render("label", record, { kind }).html)).toContain(
            "34 ORN 100"
          );
        // An object removed since: the documents keep what the order gave, the label its number.
        const db = writer(world);
        db.prepare(
          "UPDATE asset_object SET deleted_at = '2026-12-14T10:00:00.000Z' WHERE id = ?"
        ).run(object);
        db.close();
        expect(textOf(render("work-order", order).html)).not.toContain("CİHAZ");
        expect(
          textOf(render("label", order, { kind: "workOrder" }).html)
        ).toContain(
          String(rowOf(world.call("workorder.work-order:get", order)).code)
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "keeps any other object's code as kept, and a document without an object has none",
    () => {
      const world = createTestWorld();
      try {
        const account = save(world, "party.account", {
          name: "Can Er",
          kind: "individual",
        });
        const deviceType = save(world, "asset.type", {
          code: "cihaz",
          name: "Cihaz",
          identity_label: "Seri no",
        });
        const device = save(world, "asset.object", {
          type: deviceType.id,
          code: "SN-4411",
          status: "active",
          owner: account.id,
        });
        expect(rowOf(world.call("asset.object:get", device.id)).code).toBe(
          "SN-4411"
        );
        const type = save(world, "workorder.type", {
          code: "B",
          name: "Bakım",
          stage_set: "standart",
        });
        const withDevice = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
          object: device.id,
        });
        const text = textOf(
          valueOf<Printed>(
            world.call("outputs.render", {
              output: "work-order",
              record: withDevice.id,
            })
          ).html
        );
        expect(text).toContain("Seri no SN-4411");
        expect(text).toContain("Marka ve model –");
        // A type without a meter (a device) prints none, not an empty "Sayaç".
        expect(text).not.toContain("Sayaç");
        // Two objects of one code (of two types): the request's list keeps the code as given.
        const otherType = save(world, "asset.type", {
          code: "yedek",
          name: "Yedek cihaz",
          identity_label: "Seri no",
        });
        save(world, "asset.object", {
          type: otherType.id,
          code: "SN-4411",
          status: "active",
        });
        const line = valueOf<string>(
          world.call("workorder.line.add", {
            workOrder: withDevice.id,
            kind: "service",
            description: "Bakım",
            quantity: 10_000,
            unitPrice: 1_000_000,
            vatRate: 2000,
          })
        );
        const asked = valueOf<{ request: string }>(
          world.call("approval.request", {
            workOrder: withDevice.id,
            lines: [line],
            mode: "codeless",
            channel: "phone",
          })
        );
        expect(
          textOf(
            valueOf<Printed>(
              world.call("outputs.render", {
                output: "approval-list",
                record: asked.request,
              })
            ).html
          )
        ).toContain("Kimlik no SN-4411");
        const bare = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        expect(
          textOf(
            valueOf<Printed>(
              world.call("outputs.render", {
                output: "work-order",
                record: bare.id,
              })
            ).html
          )
        ).not.toContain("CİHAZ");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
