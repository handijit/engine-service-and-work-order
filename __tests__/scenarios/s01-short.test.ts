import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { backupOf } from "../support/backup";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type Lines = { lines: { net: number; kind: string }[]; total: number };
type Printed = { html: string; paper: string; missing: string[] };

// S01-kısa (engine document section 9) up to printing: a plate typed at the counter → a work order
// on the vehicle → its labour and a part with no card → Teslim et, collected and invoiced at once →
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

        // The work order on the vehicle; labour is a service card of the catalog.
        const type = save(world, "workorder.type", {
          code: "BAKIM",
          name: "Periyodik bakım",
        });
        const order = save(world, "workorder.work-order", {
          type: type.id,
          account: owner.id,
          object: car.object,
          complaint: "Frenden ses geliyor",
        });
        expect(order).toMatchObject({
          code: "IE000001",
          status: "in_progress",
          coverage_type: "paid",
          object: car.object,
          total: 0,
        });
        setLabour(world, order.id, {
          unitPrice: 7_500_000,
          workDone: "Balatalar değişti",
        });
        valueOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            description: "Fren balatası (kartsız)",
            quantity: 10_000,
            unitPrice: 1_200_000,
          })
        );
        const lines = valueOf<Lines>(
          world.call("workorder.line.list", { workOrder: order.id })
        );
        expect(lines.lines.reduce((sum, line) => sum + line.net, 0)).toBe(
          lines.total
        );
        expect(lines.total).toBe(87_000);

        // Teslim et with the VAT on top: the parts, the collection, the invoice and the end of the
        // job in one step; §3.4.2: a part with no card moves no stock.
        const delivered = deliver(world, order.id, {
          vatIncluded: false,
          invoice: true,
          payment: { amount: 104_400, method: "cash" },
        });
        expect(delivered).toMatchObject({ status: "closed", warnings: [] });
        expect(world.read("SELECT COUNT(*) AS n FROM stock_movement")).toEqual([
          { n: 0 },
        ]);
        const invoice = rowOf(
          world.call("billing.invoice:get", delivered.invoices[0] as string)
        );
        expect(invoice).toMatchObject({
          status: "issued",
          number: "SFT2026000000001",
          work_order: order.id,
          payable: 104_400,
          open_amount: 0,
        });
        const receipt = rowOf(
          world.call("billing.collection:get", delivered.receipt as string)
        );
        expect(receipt.number).toBe("TH-2026-000001");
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
        expect(sheet.html).toContain("Fren balatası (kartsız)");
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
