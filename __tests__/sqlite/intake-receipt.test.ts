import { createDataContext } from "@handijitcom/data/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

const textOf = (html: string): string =>
  html
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();

// O2 (owner, 18 Dec 2026): the intake slip prints the work type, the complaint's category (its
// label from the sector's list) and the complaint; a job's own forms (a check list, measurements)
// still print on its service report.
describe("the intake slip and the service report", () => {
  it(
    "prints the complaint's category by its label, refuses a wrong type, prints a job's form answers",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-12-18T09:00:00.000Z"),
        sector: {
          terms: {},
          settings: {
            "intake.complaintCategories": [{ code: "brake", label: "Fren" }],
          },
        },
      });
      try {
        const owner = save(world, "party.account", {
          name: "Ahmet Demir",
          kind: "individual",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 ABC 123",
          owner: owner.id,
        }).object as string;
        const type = save(world, "workorder.type", {
          code: "BAKIM",
          name: "Periyodik bakım",
          stage_set: "standart",
        });
        const finish = (input: object) =>
          world.call("intake.finish", { object: car, type: type.id, ...input });
        expect(
          refusalOf(finish({ type: "01a26e49-0000-7000-8000-000000000000" }))
            .code
        ).toBe("INVALID");
        const order = valueOf<{ workOrder: { id: string } }>(
          finish({ complaint: "Fren sesi", complaintCategory: "brake" })
        ).workOrder.id;
        const other = valueOf<{ workOrder: { id: string } }>(
          finish({ complaintCategory: "bilinmeyen" })
        ).workOrder.id;
        const render = (output: string, record: string): string =>
          textOf(
            valueOf<{ html: string }>(
              world.call("outputs.render", { output, record })
            ).html
          );
        expect(render("intake-receipt", order)).toContain(
          "Şikâyet kategorisi Fren"
        );
        expect(render("intake-receipt", other)).toContain(
          "Şikâyet kategorisi bilinmeyen"
        );
        expect(render("intake-receipt", other)).toContain(
          "İş türü Periyodik bakım"
        );

        // A job's own form (not an intake form): its answers on the service report.
        const db = writer(world);
        const template = createDynamicFormService(
          createDataContext(db)
        ).templates.save({
          id: null,
          code: "OLCUM",
          name: "Ölçümler",
          kind: "service",
          fields: [
            {
              kind: "yes_no",
              code: "spare",
              label: "Stepne var",
              normal: true,
            },
            { kind: "yes_no", code: "jack", label: "Kriko var", normal: true },
            { kind: "text", code: "note", label: "Not" },
            { kind: "yes_no", code: "keys", label: "Yedek anahtar" },
            { kind: "scale", code: "clean", label: "Temizlik", min: 1, max: 5 },
            {
              kind: "choice",
              code: "lights",
              label: "Lambalar",
              multiple: true,
              options: [
                { code: "front", label: "Ön", normal: true },
                { code: "rear", label: "Arka", normal: true },
              ],
            },
            {
              kind: "choice",
              code: "side",
              label: "Taraf",
              options: [
                { code: "left", label: "Sol" },
                { code: "right", label: "Sağ" },
              ],
            },
            {
              kind: "measurement",
              code: "tread",
              label: "Diş",
              unit: "",
              decimals: 1,
              lower: 30_000,
            },
            { kind: "number", code: "km", label: "Km", unit: "km" },
            { kind: "photo", code: "photo", label: "Fotoğraf" },
          ],
        } as never);
        db.close();
        valueOf(
          world.call("forms.template.publish", {
            id: template.id,
            version: rowOf(world.call("forms.template:get", template.id))
              .version,
            effectiveFrom: "2026-12-01",
          })
        );
        const response = valueOf<string>(
          world.call("forms.response.start", {
            template: template.id,
            owner: { type: "workorder.work_order", id: order },
          })
        );
        valueOf(
          world.call("forms.response.answer", {
            id: response,
            version: (
              world.read<{ version: number }>(
                "SELECT version FROM dynamicform_response WHERE id = ?",
                response
              )[0] as { version: number }
            ).version,
            values: {
              spare: false,
              jack: true,
              note: "Çizik var",
              clean: 4,
              lights: ["front", "rear"],
              side: "left",
              tread: 25_000,
              km: 120_000_000,
            },
          })
        );
        const report = render("service-report", order);
        for (const text of [
          "Stepne var Hayır",
          "Kriko var Evet",
          "Not Çizik var",
          "Yedek anahtar –",
          "Temizlik 4",
          "Lambalar Ön, Arka",
          "Taraf Sol",
          "Diş 2,5",
          "Km 12000 km",
        ])
          expect(report).toContain(text);
        expect(report).not.toContain("Fotoğraf");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
