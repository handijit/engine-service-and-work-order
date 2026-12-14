import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { rowOf, save, SLOW, valueOf } from "../support/world";

type Printed = { html: string; missing: string[] };

/** The printout's visible text: its tags left out, its runs of space made one. */
const textOf = (html: string): string =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");

describe("an object as people read it (audit E22, E30)", () => {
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
          expect(text).toContain("Marka / model Fiat Egea");
          expect(text).toContain("Kilometre 48.250 km");
        }
        expect(textOf(render("work-order", order).html)).toContain(
          "02 · NESNE"
        );
        // The delivery names who takes it once, under the customer's signature.
        const delivery = textOf(render("delivery-receipt", order).html);
        expect(delivery.match(/Teslim alan/g)).toHaveLength(1);
        expect(delivery).toContain("Teslim eden Servis yetkilisi, imza");
        const intake = textOf(render("intake-receipt", order).html);
        expect(intake).toContain("Teslim alan Servis yetkilisi, imza");
        expect(intake).toContain("Teslim eden Müşteri, ad soyad, imza");
        // The labels and the board's card name the plate spaced too.
        for (const [kind, record] of [
          ["workOrder", order],
          ["object", object],
        ] as const)
          expect(textOf(render("label", record, { kind }).html)).toContain(
            "34 ORN 100"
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
        expect(text).toContain("Ad –");
        expect(text).toContain("Sayaç –");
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
        ).not.toContain("NESNE");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
