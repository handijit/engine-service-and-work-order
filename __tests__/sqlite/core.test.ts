import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, save, SLOW, valueOf } from "../support/world";

describe("core: settings, terms and the trial", () => {
  it("does not open with a sector's renamed word missing its forms (audit E13)", () => {
    expect(() =>
      createTestWorld({ sector: { terms: { object: "Araç" } } })
    ).toThrow(/object\.plural, object\.acc/);
  });

  it(
    "reads a setting's default, keeps a change under its version",
    () => {
      const world = createTestWorld({
        sector: {
          settings: { "sector.otoservis.bakim_ay": 12 },
          terms: {
            object: "Araç",
            "object.plural": "Araçlar",
            "object.acc": "aracı",
          },
          trialCounters: [
            {
              key: "lift",
              label: "lift",
              window: "total",
              count: { table: "asset_object" },
            },
          ],
        },
      });
      try {
        expect(
          valueOf(
            world.call("core.settings.get", {
              keys: ["sector.otoservis.bakim_ay", "yok"],
            })
          )
        ).toEqual({
          "sector.otoservis.bakim_ay": { value: 12, version: null },
          yok: { value: null, version: null },
        });
        expect(
          valueOf(
            world.call("core.settings.save", {
              key: "sector.otoservis.bakim_ay",
              value: 6,
            })
          )
        ).toBe(1);
        expect(
          refusalOf(
            world.call("core.settings.save", {
              key: "sector.otoservis.bakim_ay",
              value: 9,
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "versionRequired" });
        expect(
          valueOf(
            world.call("core.settings.save", {
              key: "sector.otoservis.bakim_ay",
              value: { ay: 9 },
              version: 1,
            })
          )
        ).toBe(2);
        expect(
          refusalOf(
            world.call("core.settings.save", {
              key: "sector.otoservis.bakim_ay",
              value: 1,
              version: 1,
            })
          ).code
        ).toBe("VERSION_CONFLICT");
        expect(
          valueOf(
            world.call("core.settings.get", {
              keys: ["sector.otoservis.bakim_ay"],
            })
          )
        ).toEqual({
          "sector.otoservis.bakim_ay": { value: { ay: 9 }, version: 2 },
        });
        expect(
          refusalOf(world.call("core.settings.get", { keys: ["Bad Key"] })).code
        ).toBe("INVALID");

        const terms = valueOf<Record<string, string>>(
          world.call("core.terms.get")
        );
        expect([terms.object, terms.account]).toEqual(["Araç", "Müşteri"]);

        const owner = save(world, "party.account", {
          name: "Sahip",
          kind: "individual",
        });
        save(world, "vehicle.profile", {
          plate: "34 ABC 123",
          owner: owner.id,
        });
        save(world, "catalog.product", { code: "P1", name: "Parça" });
        save(world, "catalog.product", {
          code: "H1",
          name: "Hizmet",
          kind: "service",
        });
        expect(valueOf(world.call("core.trial.usage", {}))).toEqual({
          is_emri: 0,
          servis_fisi: 0,
          servis_kaydi: 0,
          saklama_kaydi: 0,
          arac: 1,
          parca: 1,
          lift: 1,
        });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
