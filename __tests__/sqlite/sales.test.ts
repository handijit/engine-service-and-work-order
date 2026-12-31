import { createDataContext, initCompany } from "@handijitcom/data/sqlite";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { orderSetup, partCard } from "../support/parts";
import {
  refusalOf,
  rowOf,
  save,
  SLOW,
  valueOf,
  writer,
} from "../support/world";

type QuoteLine = {
  id: string;
  option: string | null;
  kind: string;
  product: { id: string; code: string } | null;
  description: string;
  quantity: number;
  unitPrice: number;
  vatRate: number;
  amount: number;
};
type Quote = {
  id: string;
  version: number;
  number: string | null;
  revision: number;
  date: string;
  validUntil: string | null;
  subject: string;
  state: string;
  decisionReason: string | null;
  customer: { id: string; name: string };
  options: {
    key: string;
    name: string;
    discussed: boolean;
    totals: { subtotal: number; vatTotal: number; grandTotal: number };
    lines: QuoteLine[];
  }[];
  grandTotal: number;
  workOrder: { id: string; code: string } | null;
  request: { id: string; code: string } | null;
  revisions: { id: string; revision: number; state: string }[];
  latest: string;
};
type Row = {
  id: string;
  state: string;
  isOpen: boolean;
  number: string | null;
};

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-18T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

const quote = (id: string): Quote =>
  valueOf<Quote>(world.call("sales.quote.get", { id }));
const line = (
  id: string,
  fields: Record<string, unknown>
): { version: number } =>
  valueOf(
    world.call("sales.quote.line.save", {
      id,
      version: quote(id).version,
      option: "s1",
      kind: "labour",
      quantity: 10_000,
      ...fields,
    })
  );

// Section 5.2 sales (S09, S19): quotes, options, revisions, the decision and the acceptance.
describe("the sales module", () => {
  it(
    "keeps a draft quote's options and lines, gives it numbered, and prints it",
    () => {
      const db = writer(world);
      initCompany(createDataContext(db), {
        id: "01a26e49-1111-7000-8000-000000000000",
        name: "Örnek Klima Servis",
      });
      db.close();
      const { account } = orderSetup(world);
      const pipe = partCard(world, "BORU");
      const { id } = valueOf<{ id: string }>(
        world.call("sales.quote.create", {
          account: account.id,
          subject: "Klima montajı, 2 iç ünite",
        })
      );
      const draft = quote(id);
      expect(draft).toMatchObject({
        number: null,
        revision: 1,
        date: "2026-12-18",
        validUntil: "2027-01-02",
        subject: "Klima montajı, 2 iç ünite",
        state: "draft",
        customer: { id: account.id, name: "Ayşe Yılmaz" },
        options: [{ key: "s1", name: "Seçenek 1", lines: [] }],
        workOrder: null,
        request: null,
      });
      // A free labour line, a part from the list at its sale price, a line changed.
      line(id, {
        description: "Montaj işçiliği",
        unitPrice: 20_000_000,
        vatRate: 2000,
      });
      line(id, { kind: "part", product: pipe.id, quantity: 30_000 });
      const [labour, part] = quote(id).options[0]?.lines as [
        QuoteLine,
        QuoteLine,
      ];
      expect(labour).toMatchObject({
        kind: "labour",
        product: null,
        amount: 200_000,
      });
      expect(part).toMatchObject({
        kind: "part",
        product: { id: pipe.id, code: "BORU" },
        description: "Parça BORU",
        unitPrice: 6_000_000,
        amount: 180_000,
      });
      line(id, {
        line: labour.id,
        description: "Montaj işçiliği (2 ünite)",
        unitPrice: 25_000_000,
        vatRate: 2000,
      });
      expect(quote(id).options[0]?.totals).toEqual({
        subtotal: 358_333,
        vatTotal: 71_667,
        grandTotal: 430_000,
      });
      // A second option starts as a copy of the first; renamed; a third removed again.
      const second = valueOf<{ option: string }>(
        world.call("sales.quote.option.add", {
          id,
          version: quote(id).version,
          name: "Seçenek 2",
          copyOf: "s1",
        })
      ).option;
      expect(second).toBe("s2");
      valueOf(
        world.call("sales.quote.option.rename", {
          id,
          version: quote(id).version,
          option: "s2",
          name: "Bakır boru dahil",
        })
      );
      valueOf(
        world.call("sales.quote.option.add", {
          id,
          version: quote(id).version,
          name: "Seçenek 3",
        })
      );
      valueOf(
        world.call("sales.quote.option.remove", {
          id,
          version: quote(id).version,
          option: "s3",
        })
      );
      expect(
        quote(id).options.map((option) => [option.name, option.lines.length])
      ).toEqual([
        ["Seçenek 1", 2],
        ["Bakır boru dahil", 2],
      ]);
      // The second option's own line is removed; the subject and the day change.
      const copied = quote(id).options[1]?.lines[1] as QuoteLine;
      valueOf(
        world.call("sales.quote.line.remove", {
          id,
          version: quote(id).version,
          line: copied.id,
        })
      );
      valueOf(
        world.call("sales.quote.save", {
          id,
          version: quote(id).version,
          subject: "Klima montajı",
        })
      );
      valueOf(
        world.call("sales.quote.save", {
          id,
          version: quote(id).version,
          validUntil: "2027-01-15",
        })
      );
      expect(quote(id)).toMatchObject({
        subject: "Klima montajı",
        validUntil: "2027-01-15",
      });
      valueOf(world.call("sales.quote.option.discussed", { id, option: "s2" }));
      expect(quote(id).options[1]?.discussed).toBe(true);

      // A draft is not printed; given, it is numbered and its lines stay.
      expect(
        refusalOf(world.call("outputs.render", { output: "quote", record: id }))
          .reason
      ).toBe("quoteDraftPrint");
      valueOf(
        world.call("sales.quote.give", { id, version: quote(id).version })
      );
      const given = quote(id);
      expect(given).toMatchObject({
        number: "TKL2026000000001",
        state: "sent",
      });
      const sheet = valueOf<{ html: string }>(
        world.call("outputs.render", { output: "quote", record: id })
      );
      expect(sheet.html).toContain("TKL2026000000001");
      expect(sheet.html).toContain("BAKIR BORU DAHİL");
      expect(sheet.html).toContain("Bu belge tekliftir");
      expect(
        refusalOf(
          world.call("sales.quote.line.save", {
            id,
            version: given.version,
            option: "s1",
            kind: "labour",
            quantity: 10_000,
            description: "Ek iş",
            unitPrice: 1_000_000,
          })
        )
      ).toMatchObject({
        code: "WRONG_STATUS",
        reason: "quoteGiven",
      });
      expect(
        valueOf<{ rows: Row[]; total: number }>(
          world.call("sales.quote.list", { search: "Ayşe" })
        )
      ).toMatchObject({
        total: 1,
        rows: [{ id, state: "sent", isOpen: true }],
      });
      expect(valueOf(world.call("sales.quote.counts", {}))).toEqual({
        all: 1,
        open: 1,
      });
      expect(valueOf(world.call("sales.quote.reasons", {}))).toEqual([
        "Fiyat yüksek",
        "Yenisini alacak",
        "Başka servis",
        "Vazgeçti",
      ]);
    },
    SLOW
  );

  it("refuses what a quote does not take", () => {
    const { account } = orderSetup(world);
    const other = save(world, "catalog.product", {
      code: "X",
      name: "Fiyatsız parça",
      kind: "stock",
    });
    const { id } = valueOf<{ id: string }>(
      world.call("sales.quote.create", { account: account.id })
    );
    const refused = (channel: string, input: Record<string, unknown>) =>
      refusalOf(
        world.call(channel, { id, version: quote(id).version, ...input })
      );
    expect(
      refusalOf(world.call("sales.quote.create", { account: "yok" }))
    ).toMatchObject({ code: "NOT_FOUND" });
    expect(
      refusalOf(world.call("sales.quote.get", { id: "yok" }))
    ).toMatchObject({ code: "NOT_FOUND", reason: "quoteNotFound" });
    // An empty quote is not given; a line needs its words and its price.
    expect(refused("sales.quote.give", {}).reason).toBe("quoteNoLines");
    expect(
      refused("sales.quote.line.save", {
        option: "s1",
        kind: "labour",
        quantity: 10_000,
        unitPrice: 1,
      }).reason
    ).toBe("quoteLineDescription");
    expect(
      refused("sales.quote.line.save", {
        option: "s1",
        kind: "part",
        quantity: 10_000,
        product: other.id,
      }).reason
    ).toBe("quoteLinePrice");
    expect(
      refused("sales.quote.line.save", {
        option: "s9",
        kind: "labour",
        quantity: 10_000,
        description: "İş",
        unitPrice: 1,
      }).reason
    ).toBe("quoteOptionNotFound");
    expect(
      refused("sales.quote.line.save", {
        option: "s1",
        kind: "part",
        quantity: 10_000,
        product: "yok",
      }).reason
    ).toBe("productNotFound");
    expect(
      refused("sales.quote.line.save", {
        line: "yok",
        option: "s1",
        kind: "labour",
        quantity: 10_000,
        description: "İş",
        unitPrice: 1,
      }).reason
    ).toBe("quoteLineNotFound");
    expect(refused("sales.quote.line.remove", { line: "yok" }).reason).toBe(
      "quoteLineNotFound"
    );
    expect(
      refused("sales.quote.save", { validUntil: "2026-01-01" }).reason
    ).toBe("quoteValidUntil");
    expect(refused("sales.quote.option.remove", { option: "s1" }).reason).toBe(
      "quoteLastOption"
    );
    expect(refused("sales.quote.option.remove", { option: "s7" }).reason).toBe(
      "quoteOptionNotFound"
    );
    expect(
      refused("sales.quote.option.rename", { option: "s7", name: "A" }).reason
    ).toBe("quoteOptionNotFound");
    for (const name of ["İki", "Üç", "Dört"])
      valueOf(
        world.call("sales.quote.option.add", {
          id,
          version: quote(id).version,
          name,
        })
      );
    expect(refused("sales.quote.option.add", { name: "Beş" })).toMatchObject({
      code: "BLOCKED",
      reason: "quoteOptionLimit",
    });
    // The version the user saw; the decision of a draft; a first revision's comparison.
    expect(
      refusalOf(
        world.call("sales.quote.save", { id, version: 1, subject: "Eski" })
      )
    ).toMatchObject({ code: "CONFLICT", reason: "quoteChanged" });
    expect(
      refusalOf(
        world.call("sales.quote.decide", { id, decision: "considering" })
      ).reason
    ).toBe("quoteDecided");
    expect(refusalOf(world.call("sales.quote.compare", { id })).reason).toBe(
      "quoteFirstRevision"
    );
  });

  it(
    "records the customer's decision, revises a given quote and compares the revisions",
    () => {
      const { account } = orderSetup(world);
      const make = (): string => {
        const { id } = valueOf<{ id: string }>(
          world.call("sales.quote.create", {
            account: account.id,
            subject: "Kombi değişimi",
          })
        );
        // A free line with no rate: %20.
        line(id, {
          description: "Kombi ve montajı",
          unitPrice: 300_000_000,
        });
        valueOf(
          world.call("sales.quote.give", { id, version: quote(id).version })
        );
        return id;
      };
      const first = make();
      valueOf(
        world.call("sales.quote.decide", {
          id: first,
          decision: "considering",
        })
      );
      expect(quote(first).state).toBe("considering");
      expect(
        refusalOf(
          world.call("sales.quote.decide", { id: first, decision: "lost" })
        ).reason
      ).toBe("quoteReason");
      // A new revision with a lower price: the old one is replaced once the new is given.
      const second = valueOf<{ id: string }>(
        world.call("sales.quote.revise", { id: first })
      ).id;
      expect(
        refusalOf(world.call("sales.quote.revise", { id: first })).reason
      ).toBe("quoteRevised");
      const revised = quote(second);
      expect(revised).toMatchObject({ revision: 2, state: "draft" });
      expect(
        valueOf<{ rows: Row[] }>(world.call("sales.quote.list", {})).rows.map(
          (row) => row.id
        )
      ).toEqual([second]);
      line(second, {
        line: revised.options[0]?.lines[0]?.id,
        description: "Kombi ve montajı",
        unitPrice: 280_000_000,
        vatRate: 2000,
      });
      valueOf(
        world.call("sales.quote.give", {
          id: second,
          version: quote(second).version,
        })
      );
      expect(quote(first).state).toBe("superseded");
      expect(quote(second)).toMatchObject({
        latest: second,
        revisions: [
          { id: first, revision: 1, state: "superseded" },
          { id: second, revision: 2, state: "sent" },
        ],
      });
      const compared = valueOf<{
        lines: { change: string; description: string }[];
        grandTotalDifference: number;
      }>(world.call("sales.quote.compare", { id: second }));
      expect(compared.lines).toMatchObject([
        { change: "changed", description: "Kombi ve montajı" },
      ]);
      expect(compared.grandTotalDifference).toBe(-200_000);
      // Lost for its price; a decided quote takes nothing more.
      valueOf(
        world.call("sales.quote.decide", {
          id: second,
          decision: "lost",
          reason: "Fiyat yüksek",
        })
      );
      expect(quote(second)).toMatchObject({
        state: "lost",
        decisionReason: "Fiyat yüksek",
      });
      expect(
        refusalOf(world.call("sales.quote.revise", { id: second })).reason
      ).toBe("quoteDecided");
      expect(
        refusalOf(
          world.call("sales.quote.option.discussed", {
            id: second,
            option: "s1",
          })
        ).reason
      ).toBe("quoteDecided");
      const rejected = make();
      // One option prints as the quote's lines; open quotes list first.
      expect(
        valueOf<{ html: string }>(
          world.call("outputs.render", { output: "quote", record: rejected })
        ).html
      ).toContain("02 · KALEMLER");
      expect(
        valueOf<{ rows: Row[] }>(
          world.call("sales.quote.list", { account: account.id })
        ).rows.map((row) => row.id)
      ).toEqual([rejected, second]);
      valueOf(
        world.call("sales.quote.decide", {
          id: rejected,
          decision: "rejected",
          reason: "Başka servis",
        })
      );
      expect(quote(rejected).state).toBe("rejected");
      expect(valueOf(world.call("sales.quote.counts", {}))).toEqual({
        all: 2,
        open: 0,
      });
    },
    SLOW
  );

  it(
    "accepts an option: its work order with the option's lines and the deposit on it",
    () => {
      const { type, account } = orderSetup(world);
      const pipe = partCard(world, "BORU");
      const service = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Klima montajı",
          price: 24_000_000,
          vatRate: 2000,
          parts: [{ product: pipe.id, quantity: 30_000 }],
        })
      );
      const { id } = valueOf<{ id: string }>(
        world.call("sales.quote.create", {
          account: account.id,
          subject: "Klima montajı",
        })
      );
      line(id, { description: "Keşif", unitPrice: 5_000_000, vatRate: 2000 });
      valueOf(
        world.call("sales.quote.option.add", {
          id,
          version: quote(id).version,
          name: "İki ünite",
        })
      );
      // A ready work for two units (its card price), and a part from the list.
      line(id, { option: "s2", product: service, quantity: 20_000 });
      line(id, { option: "s2", kind: "part", product: pipe.id });
      expect(quote(id).options[1]?.lines[0]).toMatchObject({
        unitPrice: 24_000_000,
      });
      // The accepted draft is given first; the option's lines become the work order's.
      const accepted = valueOf<{
        workOrder: { id: string; code: string };
        number: string;
        deposit: { id: string } | null;
      }>(
        world.call("sales.quote.accept", {
          id,
          version: quote(id).version,
          option: "s2",
          type: type.id,
          deposit: { amount: 100_000, method: "cash" },
        })
      );
      expect(accepted.number).toBe("TKL2026000000001");
      expect(accepted.deposit).not.toBeNull();
      expect(quote(id)).toMatchObject({
        state: "accepted",
        workOrder: accepted.workOrder,
      });
      const order = rowOf(
        world.call("workorder.work-order:get", accepted.workOrder.id)
      );
      expect(order).toMatchObject({
        account: account.id,
        complaint: "Klima montajı (Teklif TKL2026000000001)",
      });
      const lines = valueOf<{
        lines: { kind: string; description: string; quantity: number }[];
      }>(
        world.call("workorder.line.list", { workOrder: accepted.workOrder.id })
      ).lines;
      expect(
        lines.map((each) => [each.kind, each.description, each.quantity])
      ).toEqual([
        ["service", "Klima montajı", 20_000],
        ["part", "Parça BORU", 60_000],
        ["part", "Parça BORU", 10_000],
      ]);
      expect(
        world.read(
          "SELECT id FROM treasury_movement WHERE kind = 'down_payment' AND source_id = ?",
          accepted.workOrder.id
        )
      ).toHaveLength(1);
      // An accepted quote is decided.
      expect(
        refusalOf(
          world.call("sales.quote.accept", {
            id,
            version: quote(id).version,
            type: type.id,
          })
        ).reason
      ).toBe("quoteDecided");

      // Another document is no quote.
      const proforma = valueOf<string[]>(
        world.call("billing.proforma.fromWorkOrder", {
          workOrder: accepted.workOrder.id,
        })
      )[0] as string;
      expect(
        refusalOf(world.call("sales.quote.get", { id: proforma })).reason
      ).toBe("quoteNotFound");

      // A given quote accepted later, with no option named (its first), no deposit.
      const { id: plain } = valueOf<{ id: string }>(
        world.call("sales.quote.create", { account: account.id })
      );
      line(plain, {
        description: "Bakım",
        unitPrice: 1_500_000,
        quantity: 15_000,
        vatRate: 2000,
      });
      // Half a service brings no parts.
      line(plain, { product: service, kind: "part", quantity: 5_000 });
      valueOf(
        world.call("sales.quote.give", {
          id: plain,
          version: quote(plain).version,
        })
      );
      expect(
        refusalOf(
          world.call("sales.quote.accept", {
            id: plain,
            version: 1,
            type: type.id,
          })
        ).reason
      ).toBe("quoteChanged");
      expect(
        refusalOf(
          world.call("sales.quote.accept", {
            id: plain,
            version: quote(plain).version,
            option: "s5",
            type: type.id,
          })
        ).reason
      ).toBe("quoteOptionNotFound");
      // The work order's refusal is the acceptance's (nothing of it stays).
      expect(
        refusalOf(
          world.call("sales.quote.accept", {
            id: plain,
            version: quote(plain).version,
            type: "yok",
          })
        ).code
      ).toBe("INVALID");
      expect(quote(plain).state).toBe("sent");
      const device = save(world, "asset.object", {
        type: save(world, "asset.type", { code: "KLM", name: "Klima" }).id,
        code: "SN-1",
        name: "Daikin klima",
        owner: account.id,
      });
      const later = valueOf<{
        workOrder: { id: string };
        deposit: null;
      }>(
        world.call("sales.quote.accept", {
          id: plain,
          version: quote(plain).version,
          type: type.id,
          object: device.id,
        })
      );
      expect(later.deposit).toBeNull();
      expect(
        rowOf(world.call("workorder.work-order:get", later.workOrder.id))
      ).toMatchObject({
        complaint: "Teklif TKL2026000000002",
        object: device.id,
      });
      expect(
        valueOf<{ lines: object[] }>(
          world.call("workorder.line.list", { workOrder: later.workOrder.id })
        ).lines
        // The half service is a line of its own; what is written is the one labour: 1,5 × 150,00.
      ).toMatchObject([
        { kind: "service", quantity: 5_000, description: "Klima montajı" },
        { kind: "labour", quantity: 10_000, unitPrice: 2_250_000 },
      ]);
    },
    SLOW
  );

  it("makes a call's quote: the call's customer and words, the call converted", () => {
    const call = valueOf<{ id: string; version: number }>(
      world.call("request.get", {
        id: valueOf<{ id: string }>(
          world.call("request.create", {
            phone: "0532 111 22 33",
            name: "Kaan Şen",
            device: "Klima",
            description: "İki odaya klima montajı fiyatı istiyor",
          })
        ).id,
      })
    );
    const made = valueOf<{ quote: string }>(
      world.call("request.quote", { id: call.id, version: call.version })
    );
    expect(quote(made.quote)).toMatchObject({
      subject: "Klima · İki odaya klima montajı fiyatı istiyor",
      customer: { name: "Kaan Şen" },
      request: { id: call.id },
    });
    expect(
      valueOf<{ status: string; quote: { id: string } }>(
        world.call("request.get", { id: call.id })
      )
    ).toMatchObject({
      status: "converted",
      quote: { id: made.quote, number: null },
    });
  });
});
