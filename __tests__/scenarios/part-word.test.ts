import {
  serviceTexts,
  termOf,
} from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { orderSetup, partCard, partLine } from "../support/parts";
import { reportRows, save, SLOW, valueOf } from "../support/world";

/** A tyre hotel's word for what it sells and puts on. */
const PRODUCT_TERMS = {
  part: "Ürün",
  "part.plural": "Ürünler",
  "part.acc": "ürünü",
  "part.gen": "ürünün",
  "part.dat": "ürüne",
  "part.loc": "üründe",
  "part.abl": "üründen",
  "part.plural.acc": "ürünleri",
  "workOrder.inProgress": "Montajda",
};
const ENGINE_WORD = /parça/iu;

describe("the part in the program's own word", () => {
  it("makes every name of it from the one word", () => {
    const term = termOf(PRODUCT_TERMS);
    expect(term("partWait.plural")).toBe("Ürün bekleyenler");
    expect(term("part.waiting")).toBe("Ürün bekliyor");
    expect(term("part.low")).toBe("Azalan ürün");
    expect(term("part.maker")).toBe("OEM / üretici ürün no");
    const texts = serviceTexts({}, term);
    expect(texts.shelfMissing).toMatch(/^Ürünün raf yeri yok/u);
    expect(
      Object.values(texts).filter((text) => ENGINE_WORD.test(text))
    ).toEqual([]);
    expect(termOf()("part.maker")).toBe("OEM / üretici parça no");
  });

  it(
    "says it on the reports, the papers and the import",
    () => {
      const world = createTestWorld({ sector: { terms: PRODUCT_TERMS } });
      try {
        const { type, account } = orderSetup(world);
        const open = (): string =>
          save(world, "workorder.work-order", {
            type: type.id,
            account: account.id,
          }).id;
        const waiting = open();
        valueOf(
          world.call("workorder.partsWaiting.set", {
            workOrder: waiting,
            waiting: true,
          })
        );
        const worked = open();
        const card = partCard(world, "LST", {});
        partLine(world, worked, card.id, 10_000);

        expect(reportRows(world, "R04").map((row) => row.part)).toContain(
          "Ürün yazılmamış"
        );
        expect(
          new Set(reportRows(world, "R02").map((row) => row.status_label))
        ).toEqual(new Set(["Ürün bekliyor", "Montajda"]));

        const groups = valueOf<{ reports: { id: string }[] }[]>(
          world.call("dashboard.report.list")
        );
        const definitions = groups
          .flatMap((group) => group.reports)
          .map(({ id }) =>
            valueOf<{ definition: { keywords?: string } }>(
              world.call("dashboard.report.get", { id })
            )
          )
          .map(({ definition }) => ({ ...definition, keywords: "" }));
        const said = JSON.stringify([
          groups.map((group) => ({ ...group, reports: [] })),
          definitions,
          valueOf(world.call("transfer.import.kinds")),
          valueOf(world.call("dashboard.tiles")),
        ]);
        expect(said).toContain("Ürün ve stok");
        expect(
          said.match(/"[^"]*"/gu)?.filter((text) => ENGINE_WORD.test(text))
        ).toEqual([
          // The headers an older file is read by, shown nowhere.
          '"Parça kalite sınıfı"',
          '"OEM / üretici parça no"',
        ]);

        for (const output of ["delivery-receipt", "service-report"]) {
          const { html } = valueOf<{ html: string }>(
            world.call("outputs.render", { output, record: worked })
          );
          // The card's own name is what the shop wrote.
          const paper = html.replaceAll("Parça LST", "");
          expect(paper).toMatch(/ÜRÜN/u);
          expect(paper).not.toMatch(ENGINE_WORD);
        }

        // A file exported while the kind was always "Parça", and one with the program's word.
        for (const kind of ["Parça", "Ürün"])
          expect(
            world.call("catalog.product:import-preview", {
              fileName: "urunler.xlsx",
              rows: [[`N-${kind}`, "Bijon", kind]],
              mapping: { code: 0, name: 1, kind: 2 },
            })
          ).toMatchObject({ createCount: 1, errorCount: 0 });
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
