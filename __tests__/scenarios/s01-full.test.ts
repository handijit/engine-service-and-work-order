import { createDataContext } from "@handijitcom/data/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { createDynamicFormService } from "@handijitcom/domain-dynamic-form/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import {
  lineOf,
  orderAndReceive,
  partCard,
  partLine,
  step,
} from "../support/parts";
import {
  refusalOf,
  reportPage,
  reportRows,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type Printed = { html: string; paper: string };
type Print = { output: string; record: string; params?: object };

const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** Photos and a signature as main's attachment service records them (domain-attachment). */
const attach = (
  world: TestWorld,
  order: string,
  files: readonly { tag: string; angle: string; name: string }[]
): string[] => {
  const db = writer(world);
  try {
    const store = createAttachmentStore(createDataContext(db));
    return files.map(({ tag, angle, name }, index) => {
      const hash = `${String(index)}${tag === "intake" ? "a" : "b"}`.padEnd(
        64,
        "f"
      );
      store.putFile({
        hash,
        storedName: `${hash}.png`,
        size: 10,
        mime: "image/png",
        extension: "png",
        kind: "image",
        width: null,
        height: null,
        thumbnail: null,
      });
      return store.createDocument({
        entity: { type: "workorder.work_order", id: order },
        file: { hash, fileName: name },
        tag,
        angle,
      }).id;
    });
  } finally {
    db.close();
  }
};

/** What main hands a printout: the record's images (`printables`). */
const imagesOf = (world: TestWorld, order: string) =>
  world
    .read<{ tag: string; angle: string; title: string; created_at: string }>(
      `SELECT tag, angle, title, created_at FROM attachment_document
        WHERE entity_id = ? AND deleted_at IS NULL ORDER BY created_at`,
      order
    )
    .map((row) => ({
      tag: row.tag,
      angle: row.angle,
      title: row.title.replace(/\.png$/, ""),
      createdAt: row.created_at,
      image: PNG,
    }));

// S01 (engine document section 9, M3): the workshop end to end, from the plate at the counter to
// the closed work order.
describe("S01: the workshop end to end", () => {
  it(
    "takes the car in, asks the customer, plans the usta, completes, delivers on the scanned label and closes",
    () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        // The workshop: the car and its owner, the intake form, the cards, two ustas.
        const owner = save(world, "party.account", {
          name: "Ahmet Demir",
          kind: "individual",
          phone: "0532 987 65 43",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 ABC 123",
          owner: owner.id,
        });
        const type = save(world, "workorder.type", {
          code: "BAKIM",
          name: "Periyodik bakım",
          stage_set: "standart",
        });
        const db = writer(world);
        const template = createDynamicFormService(
          createDataContext(db)
        ).templates.save({
          id: null,
          code: "KABUL",
          name: "Araç kabul",
          kind: "intake",
          fields: [
            {
              kind: "number",
              code: "km",
              label: "Kilometre",
              unit: "km",
              required: true,
            },
            {
              kind: "choice",
              code: "fuel",
              label: "Yakıt",
              options: ["0", "1/4", "1/2", "3/4", "4/4"].map(
                (label, index) => ({
                  code: `f${String(index)}`,
                  label,
                  normal: true,
                })
              ),
            },
            { kind: "signature", code: "signature", label: "Müşteri imzası" },
          ],
        } as never);
        db.close();
        valueOf(
          world.call("forms.template.publish", {
            id: template.id,
            version: rowOf(world.call("forms.template:get", template.id))
              .version,
            effectiveFrom: "2026-11-01",
          })
        );
        const labour = save(world, "catalog.product", {
          code: "ISC",
          name: "İşçilik",
          kind: "service",
          unit: "adet",
          sale_price: 5_000_000,
          vat_rate: 2000,
        });
        const pads = partCard(world, "BALATA");
        const disc = partCard(world, "DISK");
        const supplier = save(world, "party.account", {
          name: "Yedek Parça A",
          kind: "corporate",
        });
        orderAndReceive(world, [
          { supplier: supplier.id, product: pads.id, quantity: 20_000 },
          { supplier: supplier.id, product: disc.id, quantity: 20_000 },
        ]);
        const usta = (name: string) =>
          save(world, "planning.resource", {
            name,
            employee: save(world, "staff.employee", { name }).id,
          }).id;
        const [busy, free] = [usta("Ali Usta"), usta("Veli Usta")];

        // Ali Usta is busy until noon with another car.
        const other = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
        });
        valueOf(
          world.call("planning.assign", {
            workOrder: other.id,
            resources: [busy],
            startsAt: "2026-11-12T09:00",
            durationMin: 180,
          })
        );

        // Intake by the plate: the car found, km, fuel and the complaint written.
        const found = valueOf<{ objects: { object: { id: string } }[] }>(
          world.call("intake.start", { code: "34abc123" })
        );
        expect(found.objects.map((entry) => entry.object.id)).toEqual([
          car.object,
        ]);
        const intake = valueOf<{
          workOrder: { id: string; code: string };
          prints: Print[];
        }>(
          world.call("intake.finish", {
            object: car.object,
            type: type.id,
            complaint: "Frenden ses geliyor",
            meter: 120_000,
            form: {
              template: template.id,
              values: { km: 1_200_000_000, fuel: "f2" },
            },
          })
        );
        const order = intake.workOrder.id;
        // The four angle photos and the signature (main stores the files).
        attach(world, order, [
          { tag: "intake", angle: "front", name: "on.jpg" },
          { tag: "intake", angle: "rear", name: "arka.jpg" },
          { tag: "intake", angle: "left", name: "sol.jpg" },
          { tag: "intake", angle: "right", name: "sag.jpg" },
        ]);
        const [signature] = attach(world, order, [
          { tag: "signature", angle: "intake", name: "Ahmet Demir.png" },
        ]);
        expect(
          valueOf(
            world.call("intake.signature.capture", {
              workOrder: order,
              document: signature,
              signer: "Ahmet Demir",
            })
          )
        ).toMatchObject({ answered: true });

        // The intake slip and the key tag are printed.
        expect(intake.prints.map((print) => print.output)).toEqual([
          "intake-receipt",
          "label",
        ]);
        const slip = valueOf<Printed>(
          world.call("outputs.render", {
            ...intake.prints[0],
            params: { images: imagesOf(world, order) },
          })
        );
        expect(slip.html).toContain(intake.workOrder.code);
        expect(slip.html).toContain("Kilometre");
        expect(slip.html).toContain("1/2");
        expect(slip.html).toContain("Arka");
        expect(slip.html).toContain("Ahmet Demir");
        expect(
          valueOf<Printed>(world.call("outputs.render", intake.prints[1])).html
          // The plate as people read it (audit E22).
        ).toContain("34 ABC 123");

        // The finding, two labour and two part lines.
        const row = rowOf(world.call("workorder.work-order:get", order));
        save(world, "workorder.work-order", {
          id: order,
          version: row.version,
          finding: "Ön balata ve diskler bitmiş",
        });
        for (const description of ["Fren sökme takma", "Test sürüşü"])
          valueOf(
            world.call("workorder.line.add", {
              workOrder: order,
              kind: "labour",
              product: labour.id,
              description,
              quantity: 10_000,
            })
          );
        const padLine = partLine(world, order, pads.id, 10_000);
        const discLine = partLine(world, order, disc.id, 20_000);
        expect(lineOf(world, order, discLine).stock).toMatchObject({
          reserved: 20_000,
        });

        // Sent for approval; the customer approves the pads and rejects the discs on the phone.
        const asked = valueOf<{ request: string; code: null }>(
          world.call("approval.request", {
            workOrder: order,
            lines: [padLine, discLine],
            mode: "codeless",
            channel: "phone",
          })
        );
        expect(asked.code).toBeNull();
        expect(
          valueOf<{ rows: { workOrder: { code: string } }[] }>(
            world.call("approval.queue", {})
          ).rows.map((queued) => queued.workOrder.code)
        ).toEqual([intake.workOrder.code]);
        valueOf(
          world.call("approval.answer", {
            request: asked.request,
            responder: "Ahmet Demir",
            replyChannel: "phone",
            lines: [
              { line: padLine, outcome: "approved" },
              { line: discLine, outcome: "rejected" },
            ],
          })
        );
        // The rejected part leaves the total and lets its reservation go.
        expect(lineOf(world, order, discLine).stock).toMatchObject({
          reserved: 0,
        });
        const total = valueOf<{ total: { gross: number } }>(
          world.call("workorder.line.list", { workOrder: order })
        ).total;
        // 2 × 500,00 labour + 600,00 pads, with 20 % VAT.
        expect(total.gross).toBe(192_000);

        // The usta offered first: Veli Usta, with no open job.
        const suggested = valueOf<{
          technicians: { resource: { id: string } }[];
        }>(
          world.call("planning.suggestResource", {
            workOrder: order,
            at: "2026-11-12T10:00",
            durationMin: 90,
          })
        );
        expect(suggested.technicians[0]?.resource.id).toBe(free);
        valueOf(
          world.call("planning.assign", {
            workOrder: order,
            resources: [free],
            startsAt: "2026-11-12T10:00",
            durationMin: 90,
          })
        );
        expect(
          rowOf(world.call("workorder.work-order:get", order)).status
        ).toBe("planned");
        step(world, order, "start");
        step(world, order, "complete");
        // The approved part leaves the stock; the rejected one does not.
        expect(
          world.read(
            "SELECT source_line_id AS line FROM stock_movement WHERE source_id = ?",
            order
          )
        ).toEqual([{ line: padLine }]);

        // The invoice, then the delivery: a wrong scan writes nothing, the order's own label
        // delivers, collects and closes.
        const [draft] = valueOf<string[]>(
          world.call("billing.invoice.fromWorkOrder", { workOrder: order })
        );
        const invoice = rowOf(
          world.call("billing.invoice:get", draft as string)
        );
        valueOf(
          world.call("billing.invoice.issue", {
            invoices: [{ id: invoice.id, version: invoice.version }],
          })
        );
        // At the counter, what is owed for the order: its unpaid debt (audit N31, D40), the
        // invoice's amount while nothing is paid.
        expect(
          valueOf(
            world.call("intake.delivery.find", {
              number: intake.workOrder.code,
            })
          )
        ).toMatchObject({
          due: rowOf(world.call("billing.invoice:get", invoice.id)).payable,
          dueOn: null,
        });
        const version = rowOf(
          world.call("workorder.work-order:get", order)
        ).version;
        expect(
          valueOf(
            world.call("intake.delivery.verify", {
              workOrder: order,
              scan: "XYZ",
            })
          )
        ).toMatchObject({ match: false });
        expect(
          refusalOf(
            world.call("intake.delivery.complete", {
              workOrder: order,
              version,
              scan: "XYZ",
            })
          )
        ).toMatchObject({ code: "BLOCKED", reason: "labelMismatch" });
        const delivered = valueOf<{ status: string; prints: Print[] }>(
          world.call("intake.delivery.complete", {
            workOrder: order,
            version,
            scan: intake.workOrder.code.toLowerCase(),
            payment: { amount: 192_000, method: "cash" },
            handedTo: "Ahmet Demir",
          })
        );
        expect(delivered.status).toBe("closed");
        expect(delivered.prints.map((print) => print.output)).toEqual([
          "delivery-receipt",
          "receipt",
        ]);
        const deliverySlip = valueOf<Printed>(
          world.call("outputs.render", delivered.prints[0])
        );
        expect(deliverySlip.html).toContain("Parça BALATA");
        expect(deliverySlip.html).not.toContain("Parça DISK");
        expect(
          valueOf<Printed>(world.call("outputs.render", delivered.prints[1]))
            .html
        ).toContain("TH-2026-000001");
        expect(
          rowOf(world.call("billing.invoice:get", invoice.id)).open_amount
        ).toBe(0);

        // Section 6.5's reports over the day: the day summary, the usta's plan, the till, the
        // invoice's lines and what is left to collect.
        const day = { period: { from: "2026-11-12", to: "2026-11-12" } };
        expect(reportRows(world, "R01", day)).toEqual([
          expect.objectContaining({
            day: "2026-11-12",
            // The other car on Ali Usta's plan came in too and is still open at the day's end.
            opened: 2,
            completed: 1,
            delivered: 1,
            waiting: 1,
            collected: 192_000,
          }),
        ]);
        expect(reportRows(world, "R05", { ...day, resource: free })).toEqual([
          expect.objectContaining({ planned_min: 90, completed: 1 }),
        ]);
        // The day end opens grouped by day and payment method.
        expect(reportRows(world, "R31", day)).toEqual([
          expect.objectContaining({
            method_label: "Nakit",
            amount: 192_000,
          }),
        ]);
        const sold = reportPage(world, "R33", { ...day });
        expect(sold.totals).toMatchObject({
          net: { value: 160_000 },
          vat: { value: 32_000 },
        });
        expect(reportRows(world, "R26")).toEqual([
          expect.objectContaining({
            gross: 192_000,
            invoiced: 192_000,
            remaining: 0,
          }),
        ]);

        // The closed order is locked.
        expect(
          refusalOf(
            world.call("workorder.line.add", {
              workOrder: order,
              kind: "labour",
              product: labour.id,
              quantity: 10_000,
            })
          ).code
        ).toBe("WRONG_STATUS");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
