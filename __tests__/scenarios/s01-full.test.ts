import { createDataContext } from "@handijitcom/data/sqlite";
import { createAttachmentStore } from "@handijitcom/domain-attachment/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { lineOf, orderAndReceive, partCard, partLine } from "../support/parts";
import {
  deliver,
  refusalOf,
  reportPage,
  reportRows,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type Printed = { html: string; paper: string };
type Print = { output: string; record: string; params?: object };

const PNG = "data:image/png;base64,iVBORw0KGgo=";

/** Photos as main's attachment service records them (domain-attachment). */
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
    "takes the car in, plans the usta, hands it over with its collection and its invoice, and closes",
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

        // Intake by the plate: the car found, the km, the complaint's category and the complaint
        // (no fuel, no pre-checks: ux/oto-servis.md 1.5).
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
            complaintCategory: "brake",
            meter: 120_000,
          })
        );
        const order = intake.workOrder.id;
        // The photos, each with its tag (main stores the files).
        attach(world, order, [
          { tag: "intake", angle: "front", name: "on.jpg" },
          { tag: "intake", angle: "back", name: "arka.jpg" },
          { tag: "intake", angle: "left", name: "sol.jpg" },
          { tag: "intake", angle: "right", name: "sag.jpg" },
        ]);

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
        expect(slip.html).toContain("Şikâyet kategorisi");
        expect(slip.html).toContain("Arka");
        expect(slip.html).not.toContain("Yakıt");
        expect(
          valueOf<Printed>(world.call("outputs.render", intake.prints[1])).html
          // The plate as people read it.
        ).toContain("34 ABC 123");

        // The finding, the labour and two parts.
        const row = rowOf(world.call("workorder.work-order:get", order));
        save(world, "workorder.work-order", {
          id: order,
          version: row.version,
          finding: "Ön balata ve diskler bitmiş",
        });
        setLabour(world, order, {
          unitPrice: 10_000_000,
          workDone: "Balata ve diskler değişti",
        });
        const padLine = partLine(world, order, pads.id, 10_000);
        const discLine = partLine(world, order, disc.id, 20_000);
        expect(lineOf(world, order, discLine).stock).toMatchObject({
          reserved: 20_000,
        });

        // 1.000,00 labour + 600,00 pads + 2 × 600,00 discs, the VAT in them.
        expect(
          valueOf<{ amount: { gross: number } }>(
            world.call("workorder.line.list", { workOrder: order })
          ).amount.gross
        ).toBe(280_000);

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
        ).toBe("in_progress");

        // The prices are without their VAT: said on the job. Teslim et is then one step. The parts leave the
        // stock, the money is taken, the invoice is issued and the job is closed.
        const asked = () =>
          valueOf(world.call("workorder.delivery", { workOrder: order }));
        expect(asked()).toMatchObject({
          amount: { gross: 280_000, vat: 46_667 },
          money: { remaining: 280_000 },
        });
        valueOf(
          world.call("workorder.change", {
            workOrder: order,
            vatIncluded: false,
          })
        );
        expect(asked()).toMatchObject({
          amount: { gross: 336_000, vat: 56_000 },
          money: { remaining: 336_000 },
        });
        const delivered = deliver(world, order, {
          invoice: true,
          payment: { amount: 336_000, method: "cash" },
          handedTo: "Ahmet Demir",
        });
        expect(
          world
            .read<{ line: string }>(
              "SELECT source_line_id AS line FROM stock_movement WHERE source_id = ?",
              order
            )
            .map((row) => row.line)
            .sort()
        ).toEqual([padLine, discLine].sort());
        expect(delivered.status).toBe("closed");
        expect(delivered.prints.map((print) => print.output)).toEqual([
          "delivery-receipt",
          "receipt",
          "invoice",
        ]);
        const deliverySlip = valueOf<Printed>(
          world.call("outputs.render", delivered.prints[0])
        );
        expect(deliverySlip.html).toContain("Parça BALATA");
        expect(deliverySlip.html).toContain("Parça DISK");
        expect(
          valueOf<Printed>(world.call("outputs.render", delivered.prints[1]))
            .html
        ).toContain("TH-2026-000001");
        expect(
          rowOf(
            world.call("billing.invoice:get", delivered.invoices[0] as string)
          ).open_amount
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
            collected: 336_000,
          }),
        ]);
        expect(reportRows(world, "R05", { ...day, resource: free })).toEqual([
          expect.objectContaining({ planned_min: 90, completed: 1 }),
        ]);
        // The day end opens grouped by day and payment method.
        expect(reportRows(world, "R31", day)).toEqual([
          expect.objectContaining({
            method_label: "Nakit",
            amount: 336_000,
          }),
        ]);
        const sold = reportPage(world, "R33", { ...day });
        expect(sold.totals).toMatchObject({
          net: { value: 280_000 },
          vat: { value: 56_000 },
        });
        expect(reportRows(world, "R26")).toEqual([
          expect.objectContaining({
            gross: 336_000,
            invoiced: 336_000,
            remaining: 0,
          }),
        ]);

        // The closed order is locked.
        expect(
          refusalOf(
            world.call("workorder.line.add", {
              workOrder: order,
              product: pads.id,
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
