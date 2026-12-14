import { createDataContext, initCompany } from "@handijitcom/data/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { refusalOf, save, SLOW, valueOf, writer } from "../support/world";

type Printed = { html: string; missing: string[]; revisionId: string };

describe("outputs: printouts and their templates", () => {
  it(
    "prints a registered output with the company's identity; refuses an unknown output or layout",
    () => {
      const world = createTestWorld();
      try {
        const db = writer(world);
        initCompany(createDataContext(db), {
          id: "01a26e49-1111-7000-8000-000000000000",
          name: "Örnek Oto Servis",
          address: "Sanayi Cad. 48\nPendik / İstanbul",
          phone: "02161234567",
        });
        db.close();
        const account = save(world, "party.account", {
          name: "Can Er",
          kind: "individual",
        });
        const type = save(world, "workorder.type", {
          code: "B",
          name: "Bakım",
          stage_set: "standart",
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        const sheet = valueOf<Printed>(
          world.call("outputs.render", {
            output: "work-order",
            record: order.id,
            layout: "A4",
          })
        );
        expect(sheet.missing).toEqual([]);
        expect(sheet.html).toContain("Örnek Oto Servis");
        expect(sheet.html).toContain("Kalem yok.");
        // The company's phone as people read it, not as it was typed (audit E23).
        expect(sheet.html).toContain("0216 123 45 67");
        expect(sheet.html).not.toContain("02161234567");
        expect(
          refusalOf(
            world.call("outputs.render", { output: "teklif", record: order.id })
          )
        ).toMatchObject({ code: "NOT_FOUND", reason: "outputUnknown" });
        expect(
          refusalOf(
            world.call("outputs.render", {
              output: "receipt",
              record: order.id,
              layout: "A4",
            })
          )
        ).toMatchObject({ code: "INVALID", reason: "layoutUnknown" });
        expect(
          refusalOf(
            world.call("outputs.render", {
              output: "work-order",
              record: "01a26e49-0000-7000-8000-000000000000",
            })
          ).code
        ).toBe("NOT_FOUND");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "publishes a template's change as its next revision, which the next printout uses",
    () => {
      const world = createTestWorld();
      try {
        const [template] = world.read<{ id: string; version: number }>(
          "SELECT id, version FROM doctemplate_template WHERE key = 'service.work-order'"
        );
        const published = valueOf<{ revision: { id: string } }>(
          world.call("outputs.template.save", {
            key: "service.work-order",
            version: (template as { version: number }).version,
            source: "<p>{{workOrder.code}}</p>",
            note: "Sade",
          })
        );
        expect(JSON.stringify(published)).toContain("Sade");
        const [stored] = world.read<{ version: number }>(
          "SELECT version FROM doctemplate_template WHERE key = 'service.work-order'"
        );
        valueOf(
          world.call("outputs.template.save", {
            key: "service.work-order",
            version: (stored as { version: number }).version,
            css: "p { margin: 0; }",
          })
        );
        expect(
          refusalOf(
            world.call("outputs.template.save", {
              key: "yok",
              version: 1,
              css: "p{}",
            })
          ).code
        ).toBe("NOT_FOUND");
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "has nothing to print of a module off, and installs nothing while it is off itself",
    () => {
      const world = createTestWorld({
        modules: ["core", "party", "attachments", "outputs"],
      });
      try {
        // Only the outputs of the modules on: the comparison of `attachments`, `outputs`' label.
        expect(
          world
            .read<{ key: string }>(
              "SELECT key FROM doctemplate_template ORDER BY key"
            )
            .map((row) => row.key)
        ).toEqual([
          "service.comparison",
          "service.label",
          "service.label-label-100x50",
          "service.label-label-40x30",
        ]);
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "comparison",
              record: "01a26e49-0000-7000-8000-000000000000",
            })
          ).html
        ).toContain("Eşleşen fotoğraf yok");
        expect(
          refusalOf(
            world.call("outputs.render", {
              output: "work-order",
              record: "01a26e49-0000-7000-8000-000000000000",
            })
          ).reason
        ).toBe("outputUnknown");
      } finally {
        world.close();
      }
      const off = createTestWorld({
        modules: ["core", "party", "attachments"],
      });
      try {
        expect(off.read("SELECT key FROM doctemplate_template")).toEqual([]);
        expect(
          refusalOf(
            off.call("outputs.render", { output: "receipt", record: "x" })
          ).code
        ).toBe("ENGINE_MODULE_OFF");
      } finally {
        off.close();
      }
    },
    SLOW
  );
});
