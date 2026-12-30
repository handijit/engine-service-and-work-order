import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderAndReceive, partCard } from "../support/parts";
import { questionOf, refusalOf, rowOf, save, valueOf } from "../support/world";

type Supplier = {
  id: string;
  name: string;
  owed: number;
  paid: number;
  lastGoods: string | null;
  isUnused: number;
};
type Line = {
  document: string;
  documentId: string;
  type: string;
  no: string;
  description: string;
  debit: number;
  credit: number;
  balance: number;
};
const PIECE = 10_000;

let world: TestWorld;
let supplier: string;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-29T09:00:00.000Z"),
  });
  supplier = open("Şen Yedek Parça");
});
afterEach(() => world.close());

const open = (name: string): string =>
  valueOf<{ id: string }>(world.call("parts.supplier.open", { name })).id;
const view = (account = supplier): Supplier =>
  valueOf<Supplier>(world.call("parts.supplier.view", { account }));
const list = (
  search?: string
): { rows: Supplier[]; total: number; owed: number } =>
  valueOf(
    world.call(
      "parts.supplier.list",
      search === undefined ? undefined : { search }
    )
  );
const statement = (): Line[] =>
  valueOf<{ rows: Line[] }>(
    world.call("billing.statement", { account: supplier })
  ).rows;
const pay = (amount: number, accept?: string[], method = "wire_transfer") =>
  world.call("parts.supplier.pay", {
    account: supplier,
    amount,
    method,
    ...(accept === undefined ? {} : { accept }),
  });
/** 2 × 400 TL + 20 % VAT = 960 TL. */
const receiveTwo = (): string => {
  const card = partCard(world, "BALATA");
  orderAndReceive(world, [{ supplier, product: card.id, quantity: 2 * PIECE }]);
  return card.id;
};

describe("what is owed to a supplier", () => {
  it("is written for goods that came without an order, whose stock goes up at once", () => {
    const named = partCard(world, "FREN");
    const plain = partCard(world, "ÇAMUR");
    const { receipt } = valueOf<{ receipt: { number: string } }>(
      world.call("parts.receiveUnordered", {
        supplier,
        supplierDocument: "A-17",
        lines: [
          { product: named.id, quantity: PIECE, unitPrice: 1_000_000 },
          { product: plain.id, quantity: 2 * PIECE },
        ],
      })
    );
    // 100 TL as written and 2 × 400 TL as its card says, with 20 % VAT.
    expect(view()).toMatchObject({ owed: 108_000 });
    expect(statement()).toMatchObject([
      { type: "Mal kabul", no: receipt.number, credit: 108_000 },
    ]);
    const serial = partCard(world, "MOTOR", { tracking: "serial" });
    const lot = partCard(world, "YAĞ", { tracking: "lot" });
    valueOf(
      world.call("parts.receiveUnordered", {
        supplier,
        lines: [
          { product: serial.id, quantity: PIECE, serials: ["SN-1"] },
          { product: lot.id, quantity: PIECE, lot: "P-1" },
        ],
      })
    );
    // Refused whole: a part without its serial leaves no order behind.
    const orders = (): number =>
      world.read("SELECT id FROM commercialdocument_document").length;
    const before = orders();
    expect(
      world.call("parts.receiveUnordered", {
        supplier,
        lines: [{ product: serial.id, quantity: PIECE }],
      })
    ).toMatchObject({ ok: false });
    expect(orders()).toBe(before);
  });
  it("is written by a goods receipt, taken down by a payment and put back when the payment is deleted", () => {
    receiveTwo();
    expect(view()).toMatchObject({
      owed: 96_000,
      paid: 0,
      lastGoods: "2026-12-29",
      isUnused: 0,
    });
    const { id: payment } = valueOf<{ id: string }>(
      pay(60_000, ["insufficient_balance"])
    );
    expect(view()).toMatchObject({ owed: 36_000, paid: 60_000 });
    expect(statement()).toMatchObject([
      {
        document: "goods",
        type: "Mal kabul",
        description: "Parça BALATA",
        credit: 96_000,
      },
      {
        document: "collection",
        documentId: payment,
        type: "Ödeme",
        debit: 60_000,
        balance: -36_000,
      },
    ]);
    valueOf(world.call("parts.supplier.payment.takeBack", { payment }));
    expect(view()).toMatchObject({ owed: 96_000, paid: 0 });
    // Many parts on one paper: the first of them and how many more.
    orderAndReceive(
      world,
      ["A", "B", "C", "D", "E", "F"].map((code) => ({
        supplier,
        product: partCard(world, `ÇOK-${code}`).id,
        quantity: PIECE,
      }))
    );
    expect(
      (statement() as { description: string }[]).map(
        ({ description }) => description
      )
    ).toContainEqual(expect.stringMatching(/^Parça ÇOK-A.* \+\d/));
    // Only a payment is taken back here.
    expect(
      refusalOf(
        world.call("parts.supplier.payment.takeBack", {
          payment: valueOf<{ id: string }>(
            world.call("billing.cash.record", {
              amount: 1_000,
              direction: "in",
              method: "cash",
              description: "Bozuk para",
              date: "2026-12-29",
            })
          ).id,
        })
      ).reason
    ).toBe("notPayment");
  });

  it("is what the goods came at, not what they were ordered at; without a price nothing is owed", () => {
    const priced = partCard(world, "DISK");
    const free = partCard(world, "HEDIYE", { purchase: 0 });
    const [order] = valueOf<string[]>(
      world.call("parts.purchaseOrder.draft", {
        items: [
          { supplier, product: priced.id, quantity: PIECE },
          { supplier, product: free.id, quantity: PIECE },
        ],
      })
    );
    const draft = rowOf(
      world.call("parts.purchase-order:get", order as string)
    );
    valueOf(
      world.call("parts.purchaseOrder.issue", {
        id: draft.id,
        version: draft.version,
      })
    );
    const { lines } = valueOf<{
      lines: { id: string; unitPrice: number; vatRate: number }[];
    }>(world.call("parts.purchaseOrder.lines", { id: draft.id }));
    expect(lines).toMatchObject([
      { unitPrice: 4_000_000, vatRate: 2_000 },
      { unitPrice: 0 },
    ]);
    // The gift alone: no price, no debt.
    valueOf(
      world.call("parts.receive", {
        order: draft.id,
        lines: [{ line: lines[1]?.id, quantity: PIECE }],
      })
    );
    expect(view().owed).toBe(0);
    expect(statement()).toEqual([]);
    // 500 TL on the paper instead of 400: 600 with VAT is owed, and the part cost 500.
    valueOf(
      world.call("parts.receive", {
        order: draft.id,
        lines: [{ line: lines[0]?.id, quantity: PIECE, unitPrice: 5_000_000 }],
        supplierDocument: "IRS-77",
      })
    );
    expect(view().owed).toBe(60_000);
    expect(statement()[0]?.description).toBe("Parça DISK · IRS-77");
    expect(
      world.read(
        "SELECT unit_cost AS cost FROM stock_movement WHERE kind = 'receipt' ORDER BY created_at DESC, id DESC LIMIT 1"
      )
    ).toEqual([{ cost: 5_000_000 }]);
  });

  it("asks before more is paid than is owed, or than the till holds", () => {
    receiveTwo();
    expect(questionOf(pay(960_000)).accept).toBe("over_owed");
    expect(questionOf(pay(960_000)).message).toContain("960,00");
    expect(questionOf(pay(50_000, undefined, "cash")).accept).toBe(
      "insufficient_balance"
    );
    expect(view().owed).toBe(96_000);
    valueOf(pay(100_000, ["over_owed", "insufficient_balance"]));
    // Paid over: it is they who owe, and the sum of what is owed does not go below zero.
    expect(view().owed).toBe(-4_000);
    expect(list().owed).toBe(0);
  });

  it("is written by hand too, and taken back", () => {
    const bought = valueOf<string>(
      world.call("parts.supplier.bought", {
        account: supplier,
        amount: 25_000,
        date: "2026-12-20",
        description: "Yağ",
      })
    );
    expect(statement()).toMatchObject([
      {
        document: "bought",
        documentId: bought,
        type: "Borç",
        description: "Yağ",
      },
    ]);
    expect(view().owed).toBe(25_000);
    valueOf(world.call("parts.supplier.bought.takeBack", { bought }));
    expect(view().owed).toBe(0);
    expect(
      refusalOf(
        world.call("parts.supplier.bought", {
          account: supplier,
          amount: 25_000,
          date: "2027-01-02",
        })
      ).reason
    ).toBe("chargeAhead");
    expect(
      refusalOf(
        world.call("parts.supplier.bought.takeBack", { bought: supplier })
      ).reason
    ).toBe("chargeNotFound");
  });

  it("is less by what a part sent back had cost", () => {
    const card = partCard(world, "AKU", { tracking: "serial" });
    orderAndReceive(
      world,
      [{ supplier, product: card.id, quantity: 2 * PIECE }],
      ["S-1", "S-2"]
    );
    expect(view().owed).toBe(96_000);
    valueOf(
      world.call("parts.supplierReturn", {
        product: card.id,
        serialNo: "S-1",
        supplier,
        reason: "Arızalı geldi",
      })
    );
    expect(view().owed).toBe(48_000);
    expect(statement().at(-1)).toMatchObject({
      document: "part",
      documentId: card.id,
      type: "İade",
      debit: 48_000,
    });
  });
});

describe("the suppliers", () => {
  it("are opened by the name typed, once, and stand on their own list", () => {
    expect(open("şen yedek parça")).toBe(supplier);
    const other = open("Ali Oto");
    expect(list()).toMatchObject({ total: 2, owed: 0 });
    expect(list("ali").rows).toMatchObject([{ id: other, isUnused: 1 }]);
    // A customer is not offered to buy from, a supplier is not among the customers.
    const customer = save(world, "party.account", {
      name: "Ayşe Yılmaz",
      kind: "individual",
    }).id;
    expect(list().total).toBe(2);
    expect(
      valueOf<{ rows: { id: string }[] }>(
        world.call("party.accounts.view", {})
      ).rows.map(({ id }) => id)
    ).toEqual([customer]);
    // One a part names is, whatever its card says (a file of an earlier version).
    partCard(world, "FILTRE");
    const [part] = world.read<{ id: string; version: number }>(
      "SELECT id, version FROM product_product"
    );
    save(world, "catalog.product", { ...part, supplier: customer });
    expect(list().rows.map(({ id }) => id)).toContain(customer);
    expect(
      refusalOf(world.call("parts.supplier.view", { account: other + "x" }))
        .reason
    ).toBe("accountNotFound");
  });

  it("the statement on paper and in Excel says what we owe and never asks for money", () => {
    receiveTwo();
    valueOf(pay(60_000, ["insufficient_balance"]));
    const { html, fileName } = valueOf<{
      html: string;
      fileName: { of: string };
    }>(
      world.call("outputs.render", {
        output: "supplier-statement",
        record: supplier,
      })
    );
    const text = html
      .replace(/<style[\s\S]*?<\/style>/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/&nbsp;|\s+/g, " ");
    expect(fileName.of).toBe("Şen Yedek Parça");
    expect(text).toMatch(/Mal kabul .*Parça BALATA 960,00/);
    expect(text).toMatch(/Ödeme .*-600,00/);
    expect(text).toMatch(/Kalan borcumuz 360,00/);
    expect(text).not.toMatch(/ÖDEME İÇİN|borçlu/);
    const sheet = (params: object): unknown[][] =>
      valueOf<{ tables: { rows: unknown[][] }[] }>(
        world.call("outputs.excel", {
          output: "supplier-statement",
          record: supplier,
          params,
        })
      ).tables[0]?.rows as unknown[][];
    expect(sheet({}).map((row) => row.slice(4))).toEqual([
      [960, null, 960],
      [null, -600, 360],
    ]);
    expect(sheet({ from: "2026-12-30" })[0]?.at(-1)).toBe(360);
  });
});

it("is opened with a phone, or without one", () => {
  const phoneOf = (phone: string): unknown => {
    const { id } = valueOf<{ id: string }>(
      world.call("parts.supplier.open", { name: `Firma ${phone}`, phone })
    );
    return rowOf(world.call("party.account:get", id)).phone;
  };
  expect(phoneOf("0532 111 22 33")).toBe("+905321112233");
  expect(phoneOf("")).toBeNull();
});

it("is owed nothing back for goods that cost nothing", () => {
  const card = partCard(world, "HEDİYE", { tracking: "serial" });
  valueOf(
    world.call("parts.receiveUnordered", {
      supplier,
      lines: [
        {
          product: card.id,
          quantity: PIECE,
          unitPrice: 0,
          serials: ["SN-0"],
        },
      ],
    })
  );
  valueOf(
    world.call("parts.supplierReturn", {
      product: card.id,
      serialNo: "SN-0",
      supplier,
      reason: "Bozuk",
    })
  );
  expect(view().owed).toBe(0);
});
