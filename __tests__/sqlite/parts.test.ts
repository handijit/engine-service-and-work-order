import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  lineOf,
  orderAndReceive,
  orderSetup,
  partCard,
  partLine,
} from "../support/parts";
import { refusalOf, rowOf, save, SLOW, valueOf } from "../support/world";
import type { Row } from "../support/world";

type Page = { rows: Row[]; total: number };
const MISSING = "01a26e49-0000-7000-8000-000000000000";

let world: TestWorld;
let supplier: Row;
let order: Row;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
  const { type, account } = orderSetup(world);
  supplier = save(world, "party.account", {
    name: "Yedek Parça A",
    kind: "corporate",
  });
  order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
  });
});
afterEach(() => {
  world.close();
});

/** A purchase order drafted and issued; its row and its lines. */
const issuedOrder = (items: object[]) => {
  const [orderId] = valueOf<string[]>(
    world.call("parts.purchaseOrder.draft", { items })
  );
  const draft = rowOf(
    world.call("parts.purchase-order:get", orderId as string)
  );
  valueOf(
    world.call("parts.purchaseOrder.issue", {
      id: draft.id,
      version: draft.version,
    })
  );
  return {
    id: draft.id,
    lines: world.read<{ id: string }>(
      "SELECT id FROM commercialdocument_line WHERE document_id = ? ORDER BY position",
      draft.id
    ),
  };
};

describe("parts: the purchase order list's order", () => {
  it(
    "orders by every column it offers, both ways",
    () => {
      const card = partCard(world, "P1");
      const suppliers = ["Şen Yedek", "Ali Oto", "Çınar Parça"].map(
        (name) => save(world, "party.account", { name, kind: "corporate" }).id
      );
      const orders = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: suppliers.map((id) => ({
            supplier: id,
            product: card.id,
            quantity: 10_000,
          })),
        })
      ).map((id) => rowOf(world.call("parts.purchase-order:get", id)));
      const named = (name: string): Row =>
        orders.find((row) => row.party_name === name) as Row;
      const issued = named("Çınar Parça");
      valueOf(
        world.call("parts.purchaseOrder.issue", {
          id: issued.id,
          version: issued.version,
        })
      );
      const moved = named("Ali Oto");
      rowOf(
        world.call("parts.purchase-order:save", {
          id: moved.id,
          version: moved.version,
          date: "2020-01-01",
        })
      );
      const first = (field: string, direction: "asc" | "desc"): unknown =>
        world.call<{ rows: Row[] }>("parts.purchase-order:list", {
          sort: { field, direction },
        }).rows[0]?.party_name;
      expect(first("party_name", "asc")).toBe("Ali Oto");
      expect(first("party_name", "desc")).toBe("Şen Yedek");
      expect(first("date", "asc")).toBe("Ali Oto");
      expect(first("date", "desc")).not.toBe("Ali Oto");
      expect(first("status", "desc")).toBe("Çınar Parça");
      expect(first("status", "asc")).not.toBe("Çınar Parça");
      expect(first("number", "asc")).toBe("Çınar Parça");
    },
    SLOW
  );
});

describe("parts: waits, purchase orders and goods receipts", () => {
  it(
    "writes a unit of its own on the order's Excel as it is",
    () => {
      const card = partCard(world, "P7");
      const line = valueOf<string>(
        world.call("workorder.line.add", {
          workOrder: order.id,
          kind: "part",
          product: card.id,
          quantity: 10_000,
          unitCode: "XPK",
        })
      );
      const [draft] = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: [{ supplier: supplier.id, line }],
        })
      );
      const excel = valueOf<{ tables: { rows: unknown[][] }[] }>(
        world.call("outputs.excel", {
          output: "purchase-order",
          record: draft as string,
        })
      );
      expect(excel.tables[0]?.rows[0]?.[4]).toBe("XPK");
    },
    SLOW
  );

  it(
    "keeps a line's wait as a record",
    () => {
      const card = partCard(world, "P1");
      const line = partLine(world, order.id, card.id, 10_000);
      // The short line's wait opened by itself, to order.
      const [opened] = world.read<{ id: string; status: string }>(
        "SELECT id, status FROM service_part_wait"
      );
      expect(opened?.status).toBe("to_order");
      const waitId = opened?.id as string;
      const change = (fields: object): Row =>
        save(world, "parts.wait", {
          id: waitId,
          version: rowOf(world.call("parts.wait:get", waitId)).version,
          ...fields,
        });
      change({ supplier: supplier.id, wait_reason: "Bayide yok" });
      // "Sipariş edilecek" groups by the wait's supplier.
      expect(valueOf(world.call("parts.toOrder.list", {}))).toEqual([
        {
          supplier: supplier.id,
          name: "Yedek Parça A",
          lines: [
            expect.objectContaining({
              line,
              quantity: 10_000,
              wait: { id: waitId, status: "to_order" },
            }),
          ],
        },
      ]);
      const wait = rowOf(world.call("parts.wait:get", waitId));
      expect(wait).toMatchObject({
        work_order: order.id,
        description: "Parça P1",
        status: "to_order",
        wait_reason: "Bayide yok",
      });
      const moved = save(world, "parts.wait", {
        id: waitId,
        version: wait.version,
        status: "in_transit",
        expected_on: "2026-11-20",
        wait_reason: null,
      });
      expect(moved).toMatchObject({ status: "in_transit", wait_reason: null });
      expect(change({ status: "arrived" }).arrived_at).toMatch(
        /^2026-11-12T09:00/
      );
      expect(
        refusalOf(world.call("parts.wait:save", { status: "to_order" }))
      ).toMatchObject({ code: "INVALID", reason: "waitFromLine" });
      expect(
        world.call<Page>("parts.wait:list", {
          filters: { status: ["arrived"], supplier: [supplier.id] },
        }).total
      ).toBe(1);
      expect(
        (world.call("parts.wait:get", MISSING) as { ok: boolean }).ok
      ).toBe(false);
      // An order by the line, with no delivery day; the line's wait follows it.
      change({ status: "to_order" });
      const [drafted] = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: [{ supplier: supplier.id, line }],
        })
      );
      // Drafted, the wait is still to order; issued, it is ordered.
      expect(rowOf(world.call("parts.wait:get", waitId)).status).toBe(
        "to_order"
      );
      const draftRow = rowOf(
        world.call("parts.purchase-order:get", drafted as string)
      );
      valueOf(
        world.call("parts.purchaseOrder.issue", {
          id: draftRow.id,
          version: draftRow.version,
        })
      );
      const lineRow = lineOf(world, order.id, line);
      valueOf(
        world.call("workorder.line.remove", {
          id: line,
          version: lineRow.version,
        })
      );
      expect(rowOf(world.call("parts.wait:get", waitId))).toMatchObject({
        status: "ordered",
        work_order: null,
        description: null,
      });
      const current = rowOf(world.call("parts.wait:get", waitId));
      const removed = rowOf(
        world.call("parts.wait:remove", {
          id: waitId,
          version: current.version,
        })
      );
      expect(world.call<Page>("parts.wait:list", {}).total).toBe(0);
      expect(
        rowOf(
          world.call("parts.wait:restore", {
            id: waitId,
            version: removed.version,
          })
        ).status
      ).toBe("ordered");
    },
    SLOW
  );

  it(
    "drafts purchase orders from cards and lines, keeps their header and prints them",
    () => {
      const card = partCard(world, "P2");
      const unpriced = save(world, "catalog.product", {
        code: "P2B",
        name: "Fiyatsız parça",
        kind: "stock",
        unit: "adet",
        vat_rate: 2000,
      });
      expect(
        refusalOf(
          world.call("parts.purchaseOrder.draft", {
            items: [{ supplier: supplier.id }],
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "orderItem" });
      expect(
        refusalOf(
          world.call("parts.purchaseOrder.draft", {
            items: [{ supplier: supplier.id, product: card.id }],
          })
        )
      ).toMatchObject({ code: "INVALID", reason: "required" });
      expect(
        refusalOf(
          world.call("parts.purchaseOrder.draft", {
            items: [{ supplier: supplier.id, product: MISSING, quantity: 1 }],
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "productNotFound" });
      const warehouse = world.read<{ id: string }>(
        "SELECT id FROM stock_warehouse WHERE code = 'ANA'"
      )[0] as { id: string };
      const [draftId] = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: [
            {
              supplier: supplier.id,
              product: card.id,
              quantity: 20_000,
              warehouse: warehouse.id,
              unitPrice: 3_000_000,
            },
            { supplier: supplier.id, product: unpriced.id, quantity: 10_000 },
          ],
        })
      );
      const draft = rowOf(
        world.call("parts.purchase-order:get", draftId as string)
      );
      expect(draft).toMatchObject({
        account: supplier.id,
        status: "draft",
        subtotal: 60_000,
        delivery_date: null,
      });
      const dated = save(world, "parts.purchase-order", {
        id: draft.id,
        version: draft.version,
        delivery_date: "2026-11-20",
        note: "Acil",
      });
      expect(dated).toMatchObject({
        delivery_date: "2026-11-20",
        note: "Acil",
      });
      expect(
        world.call<Page>("parts.purchase-order:list", {
          search: "yedek",
          filters: { status: ["draft"], account: [supplier.id] },
        }).total
      ).toBe(1);
      const printed = valueOf<{ html: string; paper: string }>(
        world.call("outputs.render", {
          output: "purchase-order",
          record: draft.id,
        })
      );
      expect(printed.paper).toBe("A4");
      expect(printed.html).toContain("Parça P2");
      const excel = valueOf<{
        fileName: string;
        tables: { rows: unknown[][] }[];
      }>(
        world.call("outputs.excel", {
          output: "purchase-order",
          record: draft.id,
        })
      );
      expect(excel.fileName).toMatchObject({
        document: "Sipariş",
        detail: "2026-11-12",
      });
      expect(excel.tables[0]?.rows).toEqual([
        [1, "P2", "Parça P2", 2, "adet", 300, 20, 600],
        [2, "P2B", "Fiyatsız parça", 1, "adet", 0, 20, 0],
      ]);
      // A sales invoice is no purchase order; a missing one is not found.
      expect(
        (world.call("parts.purchase-order:get", MISSING) as { ok: boolean }).ok
      ).toBe(false);
      expect(
        refusalOf(
          world.call("parts.purchaseOrder.issue", { id: MISSING, version: 1 })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "orderNotFound" });
      const removed = rowOf(
        world.call("parts.purchase-order:remove", {
          id: dated.id,
          version: dated.version,
        })
      );
      const back = rowOf(
        world.call("parts.purchase-order:restore", {
          id: dated.id,
          version: removed.version,
        })
      );
      const issued = valueOf<{ number: string }>(
        world.call("parts.purchaseOrder.issue", {
          id: back.id,
          version: back.version,
        })
      );
      expect(issued.number).toBe("SAS2026000000001");
      const excelIssued = valueOf<{ fileName: object }>(
        world.call("outputs.excel", {
          output: "purchase-order",
          record: back.id,
        })
      );
      expect(excelIssued.fileName).toMatchObject({
        detail: "SAS2026000000001",
      });
    },
    SLOW
  );

  it(
    "receives serial and lot parts, assigns a serial and returns one to its supplier",
    () => {
      const serialCard = partCard(world, "ALT", { tracking: "serial" });
      const lotCard = partCard(world, "YAG", { tracking: "lot" });
      const draftOnly = valueOf<string[]>(
        world.call("parts.purchaseOrder.draft", {
          items: [{ supplier: supplier.id, product: lotCard.id, quantity: 1 }],
        })
      )[0] as string;
      expect(
        refusalOf(
          world.call("parts.receive", {
            order: draftOnly,
            lines: [{ line: MISSING, quantity: 1 }],
          })
        )
      ).toMatchObject({ code: "WRONG_STATUS", reason: "orderNotFinal" });
      const received = issuedOrder([
        { supplier: supplier.id, product: serialCard.id, quantity: 20_000 },
        { supplier: supplier.id, product: lotCard.id, quantity: 50_000 },
      ]);
      const [serialLine, lotLine] = received.lines as [
        { id: string },
        { id: string },
      ];
      const receive = (lines: object[]) =>
        world.call("parts.receive", { order: received.id, lines });
      expect(
        refusalOf(receive([{ line: MISSING, quantity: 10_000 }]))
      ).toMatchObject({ code: "INVALID", reason: "receiveLine" });
      expect(
        refusalOf(
          receive([{ line: serialLine.id, quantity: 20_000, serials: ["S1"] }])
        )
      ).toMatchObject({ code: "INVALID", reason: "serialCount" });
      expect(
        refusalOf(receive([{ line: lotLine.id, quantity: 50_000 }]))
      ).toMatchObject({ code: "INVALID", reason: "lotRequired" });
      valueOf(
        receive([
          { line: serialLine.id, quantity: 20_000, serials: ["S1", "S2"] },
          {
            line: lotLine.id,
            quantity: 30_000,
            lot: "L-26",
            expiresOn: "2027-12-31",
          },
        ])
      );
      valueOf(receive([{ line: lotLine.id, quantity: 20_000, lot: "L-27" }]));
      expect(
        world.read(
          "SELECT kind, quantity, serial_id IS NOT NULL AS serial, lot_id IS NOT NULL AS lot FROM stock_movement ORDER BY created_at"
        )
      ).toEqual([
        { kind: "receipt", quantity: 10_000, serial: 1, lot: 0 },
        { kind: "receipt", quantity: 10_000, serial: 1, lot: 0 },
        { kind: "receipt", quantity: 30_000, serial: 0, lot: 1 },
        { kind: "receipt", quantity: 20_000, serial: 0, lot: 1 },
      ]);

      // A serial-tracked line holds one unit and the serial fitted.
      const line = partLine(world, order.id, serialCard.id, 10_000);
      const view = lineOf(world, order.id, line);
      expect(
        refusalOf(
          world.call("parts.serial.assign", {
            line,
            version: view.version,
            serialNo: "YOK",
          })
        )
      ).toMatchObject({ code: "NOT_FOUND", reason: "serialNotInStock" });
      const assigned = valueOf<number>(
        world.call("parts.serial.assign", {
          line,
          version: view.version,
          serialNo: "S1",
        })
      );
      expect(
        world.read(
          "SELECT serial_no AS no FROM workorder_line WHERE id = ?",
          line
        )
      ).toEqual([{ no: "S1" }]);
      valueOf(
        world.call("parts.serial.assign", {
          line,
          version: assigned,
          serialNo: null,
        })
      );

      // A serial back to its supplier: the reason is kept as a stock reason.
      const giveBack = (input: object) =>
        world.call("parts.supplierReturn", {
          product: serialCard.id,
          serialNo: "S2",
          supplier: supplier.id,
          reason: "Arızalı geldi",
          ...input,
        });
      expect(refusalOf(giveBack({ reason: " " }))).toMatchObject({
        code: "INVALID",
        reason: "required",
      });
      expect(refusalOf(giveBack({ product: MISSING }))).toMatchObject({
        code: "NOT_FOUND",
        reason: "productNotFound",
      });
      expect(refusalOf(giveBack({ serialNo: "YOK" }))).toMatchObject({
        code: "WRONG_STATUS",
        reason: "serialNotInStock",
      });
      expect(refusalOf(giveBack({ workOrder: MISSING }))).toMatchObject({
        code: "NOT_FOUND",
        reason: "workOrderNotFound",
      });
      valueOf(giveBack({ workOrder: order.id }));
      expect(refusalOf(giveBack({}))).toMatchObject({
        reason: "serialNotInStock",
      });
      valueOf(
        world.call("parts.supplierReturn", {
          product: serialCard.id,
          serialNo: "S1",
          supplier: supplier.id,
          reason: "Hatalı ürün",
        })
      );
    },
    SLOW
  );

  it(
    "reserves a waiting line at the receipt, keeps a service line stockless",
    () => {
      const card = partCard(world, "P3");
      const line = partLine(world, order.id, card.id, 10_000);
      orderAndReceive(world, [
        { supplier: supplier.id, product: card.id, quantity: 10_000 },
      ]);
      // The receipt reserved the waiting line already; nothing is left to try.
      expect(lineOf(world, order.id, line).stock?.toOrder).toBe(false);
      expect(valueOf(world.call("parts.toOrder.list"))).toEqual([]);
      // A service card is no part: it does not come as a line.
      const service = save(world, "catalog.product", {
        code: "HIZ",
        name: "Yıkama",
        kind: "service",
        unit: "adet",
        sale_price: 100,
        vat_rate: 2000,
      });
      expect(
        refusalOf(
          world.call("workorder.line.add", {
            workOrder: order.id,
            product: service.id,
            quantity: 10_000,
          })
        )
      ).toMatchObject({ code: "INVALID" });
    },
    SLOW
  );

  it(
    "opens a card with what is on its shelf already, once",
    () => {
      const card = save(world, "catalog.product", {
        code: "P8",
        name: "Antifriz",
        kind: "stock",
        unit: "adet",
        purchase_price: 500,
        shelf: "A1",
        opening_stock: 40_000,
      });
      const onHand = (): unknown =>
        world.read(
          "SELECT SUM(s.quantity) AS quantity FROM stock_summary s JOIN product_variant v ON v.id = s.variant_id WHERE v.product_id = ?",
          card.id
        )[0];
      expect(onHand()).toEqual({ quantity: 40_000 });
      // Saved again it is not entered again.
      save(world, "catalog.product", {
        id: card.id,
        version: card.version,
        name: "Antifriz 3 L",
        opening_stock: 40_000,
      });
      expect(onHand()).toEqual({ quantity: 40_000 });
    },
    SLOW
  );

  it(
    "orders only what the shelf is short of, and the line is held once it comes",
    () => {
      const card = partCard(world, "P7");
      orderAndReceive(world, [
        { supplier: supplier.id, product: card.id, quantity: 20_000 },
      ]);
      const line = partLine(world, order.id, card.id, 30_000);
      const later = partLine(world, order.id, card.id, 30_000);
      // Two on the shelf: the first line is one short; nothing is left for the second.
      expect(
        valueOf<{ lines: { line: string; quantity: number }[] }[]>(
          world.call("parts.toOrder.list")
        ).flatMap((group) =>
          group.lines.map((each) => [each.line, each.quantity])
        )
      ).toEqual([
        [line, 10_000],
        [later, 30_000],
      ]);
      orderAndReceive(world, [{ supplier: supplier.id, line }]);
      expect(lineOf(world, order.id, line).stock).toMatchObject({
        reserved: 30_000,
        toOrder: false,
      });
    },
    SLOW
  );

  it(
    "answers empty views with vehicle and billing off, and gives a stocked card's line no warehouse without parts",
    () => {
      const off = createTestWorld({
        modules: [
          "core",
          "party",
          "attachments",
          "catalog",
          "asset",
          "forms",
          "messaging",
          "workorder",
          "shell",
        ],
      });
      try {
        for (const view of ["objects", "collections"])
          expect(
            valueOf<unknown>(off.call(`workorder.view.${view}`, {}))
          ).toMatchObject({ rows: [], total: 0 });
        const { type, account } = orderSetup(off);
        const card = partCard(off, "P4");
        const opened = save(off, "workorder.work-order", {
          type: type.id,
          account: account.id,
        });
        // domain-work-order asks a stocked part line for its warehouse; none is given.
        expect(
          refusalOf(
            off.call("workorder.line.add", {
              workOrder: opened.id,
              kind: "part",
              product: card.id,
              quantity: 10_000,
            })
          ).fields
        ).toEqual(["warehouseId"]);
      } finally {
        off.close();
      }
    },
    SLOW
  );
});

it("orders a line already on a draft for all it still waits for", () => {
  const card = partCard(world, "İKİNCİ");
  const line = partLine(world, order.id, card.id, 20_000);
  const draft = (): string =>
    valueOf<string[]>(
      world.call("parts.purchaseOrder.draft", {
        items: [{ supplier: supplier.id, line }],
      })
    )[0] as string;
  const quantityOf = (id: string): unknown =>
    world.read(
      "SELECT quantity FROM commercialdocument_line WHERE document_id = ?",
      id
    );
  expect(quantityOf(draft())).toEqual([{ quantity: 20_000 }]);
  expect(quantityOf(draft())).toEqual([{ quantity: 20_000 }]);
});

it("orders a line whose part is on the shelf, and says when the line is not there", () => {
  const card = partCard(world, "RAFTA");
  orderAndReceive(world, [
    { supplier: supplier.id, product: card.id, quantity: 50_000 },
  ]);
  const line = partLine(world, order.id, card.id, 20_000);
  const waits = () =>
    world.read(
      "SELECT status, supplier_account_id AS supplier FROM service_part_wait WHERE work_order_line_id = ?",
      line
    );
  // It waits for nothing until it is ordered all the same.
  expect(waits()).toEqual([]);
  const draft = (asked: string) =>
    world.call("parts.purchaseOrder.draft", {
      items: [{ supplier: supplier.id, line: asked }],
    });
  valueOf(draft(line));
  expect(waits()).toEqual([{ status: "to_order", supplier: supplier.id }]);
  expect(refusalOf(draft(MISSING)).code).toBe("NOT_FOUND");
});
