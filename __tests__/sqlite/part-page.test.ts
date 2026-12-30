import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  orderAndReceive,
  orderSetup,
  partCard,
  partLine,
} from "../support/parts";
import {
  deliver,
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";
import type { Row } from "../support/world";

const MISSING = "01a26e49-0000-7000-8000-000000000000";
const PIECE = 10_000;

type View = {
  code: string;
  name: string;
  brand: string | null;
  unit: string;
  tracksStock: boolean;
  barcode: string | null;
  oem: string[];
  equivalent: string[];
  shelf: { id: string; code: string } | null;
  shelfParts: number;
  critical: number | null;
  supplier: { id: string; name: string } | null;
  stock: {
    onHand: number;
    reserved: number;
    onOrder: number;
    available: number;
  };
  belowCritical: boolean;
  locations: { warehouse: string; shelf: string; onHand: number }[];
};
type Movement = {
  kind: string;
  direction: number;
  quantity: number;
  shelf: string | null;
  note: string | null;
  document: { view: string; id: string; label: string; tab?: string } | null;
};
type Label = { title: string; html: string; widthMm: number; heightMm: number };

let world: TestWorld;
let supplier: Row;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
  supplier = save(world, "party.account", {
    name: "Yedek Parça A",
    kind: "corporate",
  });
});
afterEach(() => {
  world.close();
});

const view = (product: string): View =>
  valueOf<View>(world.call("parts.part.view", { product }));
const movements = (product: string): Movement[] =>
  valueOf<{ rows: Movement[] }>(world.call("parts.part.movements", { product }))
    .rows;
const settings = (product: string, patch: object = {}) =>
  world.call("parts.part.settings", {
    product,
    shelf: "A-01",
    critical: 3 * PIECE,
    supplier: supplier.id,
    ...patch,
  });

describe("the part page (ux/oto-servis.md 1.3)", () => {
  it(
    "reads a card's codes, settings and stock; the goods come in onto its shelf",
    () => {
      const card = save(world, "catalog.product", {
        code: "FLT-1",
        name: "Yağ filtresi",
        kind: "stock",
        unit: "adet",
        brand: "Bosch",
        sale_price: 6_000_000,
        purchase_price: 4_000_000,
        vat_rate: 2000,
        barcode: "8690000000017",
        oem_code: "04E115561H",
        equivalent_code: "W712/95",
      });
      expect(card).toMatchObject({
        barcode: "8690000000017",
        oem_code: "04E115561H",
        equivalent_code: "W712/95",
      });
      // A card without settings: no shelf, no critical level, nothing held.
      expect(view(card.id)).toMatchObject({
        code: "FLT-1",
        brand: "Bosch",
        unit: "adet",
        tracksStock: true,
        barcode: "8690000000017",
        oem: ["04E115561H"],
        equivalent: ["W712/95"],
        shelf: null,
        shelfParts: 0,
        critical: null,
        supplier: null,
        belowCritical: false,
        stock: { onHand: 0, reserved: 0, onOrder: 0, available: 0 },
        // Its place is there with nothing on it, for a counted quantity.
        locations: [{ warehouse: "Ana depo", shelf: "", onHand: 0 }],
      });
      valueOf(settings(card.id));
      orderAndReceive(world, [
        { supplier: supplier.id, product: card.id, quantity: 2 * PIECE },
      ]);
      // An order still on its way: on order, not on hand.
      const [open] = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: [
            { supplier: supplier.id, product: card.id, quantity: 5 * PIECE },
          ],
        })
      );
      valueOf(
        world.call("parts.purchaseOrder.issue", {
          id: open,
          version: rowOf(world.call("parts.purchase-order:get", open as string))
            .version,
        })
      );
      const { type, account } = orderSetup(world);
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      partLine(world, order.id, card.id, PIECE);
      const seen = view(card.id);
      expect(seen).toMatchObject({
        shelf: { code: "A-01" },
        shelfParts: 1,
        critical: 3 * PIECE,
        supplier: { id: supplier.id, name: "Yedek Parça A" },
        stock: {
          onHand: 2 * PIECE,
          reserved: PIECE,
          onOrder: 5 * PIECE,
          available: PIECE,
        },
        belowCritical: true,
        locations: [
          { warehouse: "Ana depo", shelf: "A-01", onHand: 2 * PIECE },
        ],
      });
      // The line's card on the work order: its name opens the part page.
      const lines = valueOf<{
        lines: { kind: string; productId: string | null }[];
      }>(world.call("workorder.line.list", { workOrder: order.id }));
      expect(lines.lines.map((line) => line.productId)).toEqual([card.id]);
      // The order's lines name their card; its receipts are listed.
      const received = valueOf<{
        lines: { product: string }[];
        receipts: unknown[];
      }>(world.call("parts.purchaseOrder.lines", { id: open }));
      expect(received.lines[0]?.product).toBe(card.id);
      expect(received.receipts).toEqual([]);
    },
    SLOW
  );

  it(
    "changes the codes on the card, keeping the same ones as they are",
    () => {
      const card = save(world, "catalog.product", {
        code: "FLT-2",
        name: "Hava filtresi",
        kind: "stock",
        unit: "adet",
        vat_rate: 2000,
        barcode: "1111",
        oem_code: "OEM-1",
      });
      const again = save(world, "catalog.product", {
        id: card.id,
        version: card.version,
        name: "Hava filtresi",
      });
      expect(again).toMatchObject({ barcode: "1111", oem_code: "OEM-1" });
      const changed = save(world, "catalog.product", {
        id: card.id,
        version: again.version,
        barcode: "2222",
        oem_code: "",
        equivalent_code: "EQ-1",
      });
      expect(changed).toMatchObject({
        barcode: "2222",
        oem_code: null,
        equivalent_code: "EQ-1",
      });
      const cleared = save(world, "catalog.product", {
        id: card.id,
        version: changed.version,
        barcode: "",
      });
      expect(cleared).toMatchObject({ barcode: null, equivalent_code: "EQ-1" });
    },
    SLOW
  );

  it(
    "enters stock onto a shelf, keeps settings and refuses what keeps no stock",
    () => {
      const card = partCard(world, "P1");
      // A new shelf named at the entry becomes the part's shelf.
      valueOf(
        world.call("parts.stock.enter", {
          product: card.id,
          quantity: 4 * PIECE,
          shelf: "B-02",
          note: "Sayımda bulundu",
        })
      );
      expect(view(card.id)).toMatchObject({
        shelf: { code: "B-02" },
        stock: { onHand: 4 * PIECE },
      });
      // A later entry without a shelf goes onto it; the policy is not written again.
      valueOf(
        world.call("parts.stock.enter", { product: card.id, quantity: PIECE })
      );
      expect(view(card.id).locations).toMatchObject([
        { warehouse: "Ana depo", shelf: "B-02", onHand: 5 * PIECE },
      ]);
      expect(movements(card.id)).toMatchObject([
        {
          id: expect.any(String),
          date: "2026-11-12",
          kind: "opening",
          direction: 1,
          quantity: PIECE,
          warehouse: "Ana depo",
          shelf: "B-02",
          note: null,
          document: null,
        },
        expect.objectContaining({
          quantity: 4 * PIECE,
          note: "Sayımda bulundu",
        }),
      ]);
      // Every day there was, until the user narrows them.
      const within = (days: { from?: string; to?: string }): number =>
        valueOf<{ total: number }>(
          world.call("parts.part.movements", { product: card.id, ...days })
        ).total;
      expect(within({ from: "2026-11-12", to: "2026-11-12" })).toBe(2);
      expect(within({ to: "2026-11-11" })).toBe(0);
      expect(within({ from: "2026-11-13" })).toBe(0);
      // The settings: an existing shelf is reused; a cleared shelf and level leave none.
      valueOf(settings(card.id, { shelf: "B-02", critical: null }));
      expect(view(card.id)).toMatchObject({
        shelf: { code: "B-02" },
        critical: null,
      });
      valueOf(settings(card.id, { shelf: null, supplier: null }));
      expect(view(card.id)).toMatchObject({ shelf: null, supplier: null });
      // An entry without a shelf onto a part with none.
      const other = save(world, "catalog.product", {
        code: "P2",
        name: "Fiyatsız parça",
        kind: "stock",
        unit: "adet",
        vat_rate: 2000,
      });
      valueOf(
        world.call("parts.stock.enter", { product: other.id, quantity: PIECE })
      );
      expect(view(other.id).locations).toMatchObject([
        { warehouse: "Ana depo", shelf: "", onHand: PIECE },
      ]);
      expect(refusalOf(settings(card.id, { supplier: MISSING }))).toMatchObject(
        { code: "NOT_FOUND", fields: ["supplier"] }
      );
      const labour = save(world, "catalog.product", {
        code: "ISC",
        name: "İşçilik",
        kind: "labor",
        unit: "adet",
        vat_rate: 2000,
      });
      expect(refusalOf(settings(labour.id))).toMatchObject({
        code: "WRONG_STATUS",
        reason: "partNotStocked",
      });
      const serial = partCard(world, "P3", { tracking: "serial" });
      expect(
        refusalOf(
          world.call("parts.stock.enter", {
            product: serial.id,
            quantity: PIECE,
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "partTracked" });
      expect(
        refusalOf(world.call("parts.part.view", { product: MISSING }))
      ).toMatchObject({ code: "NOT_FOUND", reason: "productNotFound" });
    },
    SLOW
  );

  it(
    "lists the movements with their documents: work order, receipt, supplier return",
    () => {
      const card = partCard(world, "P4");
      valueOf(settings(card.id));
      orderAndReceive(world, [
        { supplier: supplier.id, product: card.id, quantity: 3 * PIECE },
      ]);
      const { type, account } = orderSetup(world);
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      partLine(world, order.id, card.id, PIECE);
      deliver(world, order.id, { vatIncluded: false });
      // A serial back to its supplier: the movement names the supplier.
      const serialCard = partCard(world, "P5", { tracking: "serial" });
      orderAndReceive(
        world,
        [{ supplier: supplier.id, product: serialCard.id, quantity: PIECE }],
        ["S1"]
      );
      valueOf(
        world.call("parts.supplierReturn", {
          product: serialCard.id,
          serialNo: "S1",
          supplier: supplier.id,
          reason: "Arızalı geldi",
        })
      );
      expect(
        movements(serialCard.id).map((row) => row.document)
      ).toContainEqual({
        view: "customer",
        id: supplier.id,
        label: "Yedek Parça A",
      });
      const rows = movements(card.id);
      const documents = rows.map((row) => row.document);
      expect(documents).toContainEqual({
        view: "work-order",
        id: order.id,
        label: expect.stringMatching(/^IE/),
      });
      expect(documents).toContainEqual({
        view: "purchase-order",
        id: expect.any(String),
        tab: "receipts",
        label: expect.stringMatching(/^Mal kabul MKB/),
      });
      const orderId = (
        documents.find((each) => each?.view === "purchase-order") as {
          id: string;
        }
      ).id;
      expect(
        valueOf<{ receipts: { number: string; quantity: number }[] }>(
          world.call("parts.purchaseOrder.lines", { id: orderId })
        ).receipts
      ).toEqual([
        {
          id: expect.any(String),
          number: expect.stringMatching(/^MKB/),
          date: "2026-11-12",
          supplierDocument: null,
          quantity: 3 * PIECE,
        },
      ]);
    },
    SLOW
  );

  it(
    "renders the approved part label (50×30) and shelf label (100×50) designs",
    () => {
      const first = save(world, "catalog.product", {
        code: "AMR-1",
        name: "Amortisör ön",
        kind: "stock",
        unit: "adet",
        vat_rate: 2000,
        barcode: "8690000000024",
        brand: "Sachs",
        oem_code: "313 584",
      });
      const second = partCard(world, "AMR-2");
      const part = valueOf<Label>(
        world.call("parts.label.render", {
          label: "part",
          product: first.id,
          count: 2,
        })
      );
      expect(part).toMatchObject({
        title: "Parça etiketi",
        widthMm: 50,
        heightMm: 30,
      });
      expect(part.html.match(/<section class="hdl-label/g)).toHaveLength(2);
      expect(part.html).not.toContain(">Raf ");
      // The brand and the OEM no under the name; the bars carry the stock code (ux/oto-servis.md
      // 1.3, 1.10).
      expect(part.html).toContain("Sachs · 313 584");
      expect(part.html).toContain('aria-label="AMR-1"');
      // No shelf yet: no shelf label.
      expect(
        refusalOf(
          world.call("parts.label.render", {
            label: "shelf",
            product: first.id,
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "shelfMissing" });
      valueOf(settings(first.id, { shelf: "C-03" }));
      valueOf(settings(second.id, { shelf: "C-03" }));
      expect(
        valueOf<Label>(
          world.call("parts.label.render", {
            label: "part",
            product: first.id,
          })
        ).html
      ).toContain("Raf C-03");
      const one = valueOf<Label>(
        world.call("parts.label.render", { label: "shelf", product: first.id })
      );
      expect(one).toMatchObject({
        title: "Raf etiketi",
        widthMm: 100,
        heightMm: 50,
      });
      // One label for the shelf: its code, where it is, its part count, its Code 128.
      expect(one.html.match(/<section class="hdl-label/g)).toHaveLength(1);
      expect(one.html).toContain("2 parça");
      expect(one.html).toContain('aria-label="C-03"');
      expect(view(first.id).shelfParts).toBe(2);
      // A part no the bars cannot carry is said in the user's words.
      const turkish = save(world, "catalog.product", {
        code: "ÇAMURLUK",
        name: "Çamurluk",
        kind: "stock",
        unit: "adet",
        vat_rate: 2000,
      });
      expect(
        refusalOf(
          world.call("parts.label.render", {
            label: "part",
            product: turkish.id,
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "labelCode" });
    },
    SLOW
  );
});
