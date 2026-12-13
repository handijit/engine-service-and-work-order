import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, SLOW, valueOf } from "../support/world";

/** A 1 × 1 PNG. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

// D30: the company's logo heads every printout; Settings keeps it (data's company logo).
describe("the company's logo", () => {
  it(
    "keeps a logo, prints it on the letterhead and takes it away",
    () => {
      const world = createTestWorld();
      try {
        valueOf(
          world.call("shell.company.ensure", {
            id: "01a26e49-0000-7000-8000-00000000c0de",
            name: "Usta Oto",
          })
        );
        expect(valueOf(world.call("shell.company.logo.get"))).toBeNull();
        expect(
          refusalOf(
            world.call("shell.company.logo.save", {
              base64: Buffer.from("metin").toString("base64"),
            })
          ).code
        ).toBe("INVALID");
        const url = valueOf<string>(
          world.call("shell.company.logo.save", { base64: PNG })
        );
        expect(url).toBe(`data:image/png;base64,${PNG}`);
        const account = valueOf<string>(
          world.call("billing.payment.collect", {
            account: (
              world.call("party.account:save", {
                name: "Ayşe",
                kind: "individual",
              }) as { row: { id: string } }
            ).row.id,
            amount: 1_000,
            method: "cash",
          })
        ) as unknown as { id: string };
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "receipt",
              record: account.id,
            })
          ).html
        ).toContain(url);
        expect(
          valueOf(world.call("shell.company.logo.save", { base64: null }))
        ).toBeNull();
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
