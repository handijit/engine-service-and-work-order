import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { save, SLOW, valueOf } from "../support/world";

describe("the first start and the intake's form (audit E07, E21)", () => {
  it(
    "offers the first start to a new file only, until it is marked done",
    () => {
      const world = createTestWorld();
      try {
        const first = () =>
          valueOf<{ due: boolean; company: unknown }>(
            world.call("shell.firstRun", {})
          );
        expect(first().due).toBe(true);
        expect(valueOf(world.call("shell.firstRun.done", {}))).toEqual({
          done: true,
        });
        expect(first().due).toBe(false);
        // Marked twice, the setting asks for its version: nothing changes.
        expect(valueOf(world.call("shell.firstRun.done", {}))).toEqual({
          done: false,
        });
      } finally {
        world.close();
      }
      // A file with its own accounts is no new file.
      const used = createTestWorld();
      try {
        save(used, "party.account", { name: "Can Er", kind: "individual" });
        expect(
          valueOf<{ due: boolean }>(used.call("shell.firstRun", {})).due
        ).toBe(false);
      } finally {
        used.close();
      }
    },
    SLOW
  );

  it(
    "finds the intake form in force for a work type, none before it is published",
    () => {
      const world = createTestWorld();
      try {
        const match = (input: object) =>
          valueOf<{ template: string; fields: { code: string }[] } | null>(
            world.call("forms.template.match", { kind: "intake", ...input })
          );
        expect(match({})).toBeNull();
        const template = valueOf<{ id: string; version: number }>(
          world.call("forms.template.fields.save", {
            code: "ARAC-KABUL",
            name: "Araç kabul formu",
            kind: "intake",
            fields: [
              { code: "fuel", label: "Yakıt seviyesi", kind: "text" },
              {
                code: "spare",
                label: "Yedek lastik yerinde",
                kind: "yes_no",
                normal: true,
              },
            ],
          })
        );
        // A draft is not in force yet.
        expect(match({ workOrderType: "BAKIM" })).toBeNull();
        valueOf(
          world.call("forms.template.publish", {
            id: template.id,
            version: template.version,
          })
        );
        // A form about objects: found without naming the object's type (the intake's ask).
        expect(match({ workOrderType: "BAKIM" })).toMatchObject({
          template: template.id,
        });
        expect(
          match({ workOrderType: "BAKIM", objectType: "vehicle" })
        ).toMatchObject({
          template: template.id,
          name: "Araç kabul formu",
          // Each field with its normal answer, the one recorded when not answered (N01).
          fields: [
            { code: "fuel", normalAnswer: null },
            { code: "spare", normalAnswer: true },
          ],
        });
        // Published from a later day, it is not in force today.
        const later = valueOf<{ id: string; version: number }>(
          world.call("forms.template.fields.save", {
            code: "SONRA",
            name: "Sonraki form",
            kind: "survey",
            fields: [{ code: "a", label: "A", kind: "text" }],
          })
        );
        valueOf(
          world.call("forms.template.publish", {
            id: later.id,
            version: later.version,
            effectiveFrom: "2099-01-01",
          })
        );
        expect(
          valueOf(world.call("forms.template.match", { kind: "survey" }))
        ).toBeNull();
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
