import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { backupOf } from "../support/backup";
import { rowOf, save, SLOW, valueOf, writer } from "../support/world";

type Lines = {
  lines: { net: number; approvalStatus: string; kind: string }[];
  total: { net: number; vat: number; gross: number };
};
type Printed = { html: string; paper: string; missing: string[] };

// S01-kısa (FAZ4 section 2, M1) up to printing: a plate typed at the counter → a work order on
// the vehicle → labour from the catalog and a part with no card → complete → invoice → collect →
// print the work order and the receipt → take a backup and restore it into another folder.
describe("S01-kısa: plate → work order → invoice → collection → printouts → backup", () => {
  it(
    "runs the counter's day and keeps the invariants of the modules it crosses",
    async () => {
      const now = () => Date.parse("2026-11-12T09:00:00.000Z");
      const world = createTestWorld({ now });
      const other = createTestWorld({ now });
      try {
        // The vehicle and its owner (M1a), found again by the plate as typed.
        const owner = save(world, "party.account", {
          name: "Ahmet Demir",
          kind: "individual",
          phone: "0532 987 65 43",
        });
        const car = save(world, "vehicle.profile", {
          plate: "34 abc 123",
          owner: owner.id,
        });
        const found = valueOf<{ id: string }[]>(
          world.call("asset.object.lookup", { code: "34abc123" })
        );
        expect(found.map((row) => row.id)).toEqual([car.object]);

        // The work order on the vehicle; labour is a service card of the catalog (FAZ4 §8).
        const type = save(world, "workorder.type", {
          code: "BAKIM",
          name: "Periyodik bakım",
          stage_set: "standart",
        });
        const labour = save(world, "catalog.product", {
          code: "ISC",
          name: "İşçilik",
          kind: "service",
          unit: "adet",
          sale_price: 5_000_000,
          vat_rate: 2000,
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
          object: car.object,
          complaint: "Frenden ses geliyor",
        });
        expect(order).toMatchObject({
          code: "IE000001",
          status: "open",
          coverage_type: "paid",
          object: car.object,
          total: 0,
        });
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "labour",
            product: labour.id,
            quantity: 15_000,
          })
        );
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "part",
            description: "Fren balatası (müşterinin getirdiği değil, kartsız)",
            quantity: 10_000,
            unitPrice: 1_200_000,
            vatRate: 2000,
            unitCost: 800_000,
          })
        );
        // §3.4.1: the total is the counted lines'; a rejected line stays out of it.
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            kind: "service",
            description: "Klima gazı",
            quantity: 10_000,
            unitPrice: 900_000,
            vatRate: 2000,
            approvalStatus: "rejected",
          })
        );
        const lines = valueOf<Lines>(
          world.call("workorder.line.list", { workOrder: order.id })
        );
        expect(
          lines.lines
            .filter((line) =>
              ["not_required", "approved"].includes(line.approvalStatus)
            )
            .reduce((sum, line) => sum + line.net, 0)
        ).toBe(lines.total.net);
        expect(lines.total).toMatchObject({
          net: 87_000,
          vat: 17_400,
          gross: 104_400,
        });

        for (const transition of ["start", "complete"]) {
          const { version } = rowOf(
            world.call("workorder.work-order:get", order.id)
          );
          valueOf(
            world.call("workorder.transition", {
              id: order.id,
              version,
              transition,
            })
          );
        }
        // §3.4.2: a part with no card is a free cost line: nothing leaves the stock.
        expect(world.read("SELECT COUNT(*) AS n FROM stock_movement")).toEqual([
          { n: 0 },
        ]);

        // The invoice: one draft to the customer (paid coverage), issued, collected in cash.
        const [draft] = valueOf<string[]>(
          world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
        );
        const invoice = rowOf(
          world.call("billing.invoice:get", draft as string)
        );
        expect(invoice).toMatchObject({
          status: "draft",
          work_order: order.id,
          payable: lines.total.gross,
        });
        const [issued] = valueOf<{ number: string; payable: number }[]>(
          world.call("billing.invoice.issue", {
            invoices: [{ id: invoice.id, version: invoice.version }],
          })
        );
        expect(issued).toMatchObject({
          number: "SFT2026000000001",
          payable: 104_400,
        });
        expect(rowOf(world.call("party.account:get", owner.id)).balance).toBe(
          104_400
        );
        const receipt = valueOf<{ id: string; number: string }>(
          world.call("billing.payment.collect", {
            invoice: invoice.id,
            amount: 104_400,
            method: "cash",
          })
        );
        expect(receipt.number).toBe("TH-2026-000001");
        expect(
          rowOf(world.call("billing.invoice:get", invoice.id))
        ).toMatchObject({ open_amount: 0 });
        expect(rowOf(world.call("party.account:get", owner.id)).balance).toBe(
          0
        );

        // §3.4.3: the ledgers and their balances do not differ (the account, the till).
        expect(
          world.read(
            `SELECT (SELECT COALESCE(SUM(CASE side WHEN 'debit' THEN amount ELSE -amount END), 0)
               FROM party_movement WHERE account_id = ? AND deleted_at IS NULL)
             - (SELECT debit - credit FROM party_balance WHERE account_id = ?) AS gap`,
            owner.id,
            owner.id
          )
        ).toEqual([{ gap: 0 }]);
        expect(
          world.read(
            `SELECT (SELECT SUM(amount) FROM treasury_movement WHERE deleted_at IS NULL)
             - (SELECT SUM(balance) FROM treasury_balance) AS gap`
          )
        ).toEqual([{ gap: 0 }]);

        // The printouts: the work order on A4, the receipt on the 80 mm roll.
        const sheet = valueOf<Printed>(
          world.call("outputs.render", {
            output: "work-order",
            record: order.id,
          })
        );
        expect(sheet.paper).toBe("A4");
        expect(sheet.html).toContain("IE000001");
        expect(sheet.html).toContain("Ahmet Demir");
        expect(sheet.html).not.toContain("Klima gazı");
        const slip = valueOf<Printed>(
          world.call("outputs.render", {
            output: "receipt",
            record: receipt.id,
            layout: "receipt-80",
          })
        );
        expect(slip.paper).toBe("receipt-80");
        expect(slip.html).toContain("TH-2026-000001");

        // The backup (ORTAK section 12) and its restore into another folder: the day comes back
        // whole with its files, a safety backup of what was there is taken first, the journal's
        // chain holds.
        const photo = `${"a".repeat(64)}.png`;
        mkdirSync(world.attachments, { recursive: true });
        writeFileSync(join(world.attachments, photo), "png");
        const db = writer(world);
        db.prepare(
          `INSERT INTO attachment_file (hash, stored_name, size, mime, extension, kind, created_at)
           VALUES (?, ?, 3, 'image/png', 'png', 'image', '2026-11-12T09:00:00.000Z')`
        ).run("a".repeat(64), photo);
        db.close();
        const taken = await backupOf(world).create("manual");
        expect(taken.fileName).toMatch(/\.zip$/);
        const restoring = backupOf(other);
        await restoring.restore(taken.path);
        expect((await restoring.list()).map((entry) => entry.kind)).toContain(
          "before-restore"
        );
        expect(
          rowOf(other.call("billing.invoice:get", invoice.id))
        ).toMatchObject({ number: "SFT2026000000001", open_amount: 0 });
        expect(rowOf(other.call("party.account:get", owner.id)).balance).toBe(
          0
        );
        expect(readFileSync(join(other.attachments, photo), "utf8")).toBe(
          "png"
        );
        expect(
          valueOf<{ journal: { ok: boolean } }>(
            other.call("transfer.integrity")
          ).journal.ok
        ).toBe(true);
      } finally {
        world.close();
        other.close();
      }
    },
    SLOW
  );
});
