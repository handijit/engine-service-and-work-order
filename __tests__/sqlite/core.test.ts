import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, SLOW, valueOf } from "../support/world";

describe("core: settings and terms", () => {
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
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
