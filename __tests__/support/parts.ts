import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";

import { rowOf, save, valueOf } from "./world";
import type { Row } from "./world";

/** A stocked part card (Price4 prices) and how it is tracked. */
const partCard = (
  world: TestWorld,
  code: string,
  { purchase = 4_000_000, tracking = "none" } = {}
): Row =>
  save(world, "catalog.product", {
    code,
    name: `Parça ${code}`,
    kind: "stock",
    unit: "adet",
    sale_price: 6_000_000,
    purchase_price: purchase,
    vat_rate: 2000,
    tracking,
  });

/** A work order type and an account to open orders on. */
const orderSetup = (world: TestWorld): { type: Row; account: Row } => ({
  type: save(world, "workorder.type", {
    code: "ONR",
    name: "Onarım",
    stage_set: "standart",
  }),
  account: save(world, "party.account", {
    name: "Ayşe Yılmaz",
    kind: "individual",
  }),
});

/** The flow's step on an order at its version now; the answer's value. */
const step = <T = { warnings: { reason: string }[] }>(
  world: TestWorld,
  order: string,
  transition: string,
  reason?: string
): T =>
  valueOf<T>(
    world.call("workorder.transition", {
      id: order,
      version: rowOf(world.call("workorder.work-order:get", order)).version,
      transition,
      ...(reason === undefined ? {} : { reason }),
    })
  );

/** A part line of a card on an order; its id. */
const partLine = (
  world: TestWorld,
  order: string,
  product: string,
  quantity: number
): string =>
  valueOf<string>(
    world.call("workorder.line.add", {
      workOrder: order,
      kind: "part",
      product,
      quantity,
    })
  );

type LineView = {
  id: string;
  version: number;
  stock: { reserved: number; issued: number; toOrder: boolean } | null;
};

/** A line as the editor reads it, with its stock. */
const lineOf = (world: TestWorld, order: string, line: string): LineView =>
  valueOf<{ lines: LineView[] }>(
    world.call("workorder.line.list", { workOrder: order })
  ).lines.find((row) => row.id === line) as LineView;

/** A purchase order drafted, issued and received whole; the receipt's answer. */
const orderAndReceive = (
  world: TestWorld,
  items: object[],
  serials?: string[]
): { reserved: number; arrived: string[]; resumed: string[] } => {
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
  const lines = world.read<{ id: string; quantity: number }>(
    "SELECT id, quantity FROM commercialdocument_line WHERE document_id = ? ORDER BY position",
    draft.id
  );
  return valueOf(
    world.call("parts.receive", {
      order: draft.id,
      lines: lines.map((line) => ({
        line: line.id,
        quantity: line.quantity,
        ...(serials === undefined ? {} : { serials }),
      })),
    })
  );
};

export type { LineView };
export { lineOf, orderAndReceive, orderSetup, partCard, partLine, step };
