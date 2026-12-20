import { isVkn } from "@handijitcom/tr";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { refusalOf, rowOf, save, valueOf, writer } from "../support/world";
import type { Row } from "../support/world";

// ORTAK §13: an issued invoice as GİB's UBL-TR file (e-Fatura to a customer marked as a
// registered user, e-Arşiv to anyone else), numbered from its own series, and the e-document
// recorded on it.

/** The first valid VKN with these nine digits. */
const vkn = (nine: string): string =>
  [..."0123456789"].map((digit) => `${nine}${digit}`).find(isVkn) as string;

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-12-18T09:00:00.000Z"),
  });
});
afterEach(() => {
  world.close();
});

/** The company as Ayarlar > Firma writes it, with the parts an e-invoice needs. */
const company = (more: object = {}): void => {
  valueOf(
    world.call("shell.company.save", {
      name: "Usta Oto",
      legal_name: "Usta Otomotiv Servis Ticaret Limited Şirketi",
      tax_office: "Kadıköy",
      tax_number: vkn("123456789"),
      address: "Bağdat Caddesi No: 12",
      district: "Kadıköy",
      city: "İstanbul",
      postal_code: "34710",
      ...more,
    })
  );
};

/** An issued invoice of a completed work order of this customer. */
const issuedFor = (customer: object): { account: Row; invoice: Row } => {
  const account = save(world, "party.account", customer);
  const type = save(world, "workorder.type", {
    code: `T${String(Math.random()).slice(2, 8)}`,
    name: "Bakım",
    stage_set: "standart",
  });
  const order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
  });
  valueOf(
    world.call("workorder.line.add", {
      workOrder: order.id,
      kind: "labour",
      description: "Periyodik bakım işçiliği",
      quantity: 15_000,
      unitPrice: 8_000_000,
      vatRate: 2000,
    })
  );
  for (const transition of ["start", "complete"])
    valueOf(
      world.call("workorder.transition", {
        id: order.id,
        version: rowOf(world.call("workorder.work-order:get", order.id))
          .version,
        transition,
      })
    );
  const [draftId] = valueOf<string[]>(
    world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
  );
  const draft = rowOf(world.call("billing.invoice:get", draftId as string));
  valueOf(
    world.call("billing.invoice.issue", {
      invoices: [{ id: draft.id, version: draft.version }],
    })
  );
  return {
    account,
    invoice: rowOf(world.call("billing.invoice:get", draft.id)),
  };
};

const CONSUMER = {
  name: "Şükrü Öztürk",
  kind: "individual",
  address: "Atatürk Mah. 5. Sok. No: 7",
  district: "Çankaya",
  city: "Ankara",
};

const REGISTERED = {
  name: "Anadolu Lojistik AŞ",
  kind: "corporate",
  tax_number: vkn("987654321"),
  tax_office: "Ulus",
  address: "Sanayi Cad. 44",
  district: "Altındağ",
  city: "Ankara",
  e_invoice: true,
};

type Check = {
  kind: string;
  issues: { field: string; message: string }[];
  number: string;
  uuid: string;
  eDocumentNumber: string | null;
  eDocumentUuid: string | null;
};

describe("e-invoice: the series, the file and the recorded e-document", () => {
  it("numbers a consumer's invoice as e-Arşiv and a registered user's as e-Fatura, each from its own series", () => {
    company();
    const consumer = issuedFor(CONSUMER);
    const registered = issuedFor(REGISTERED);
    expect(String(consumer.invoice.number)).toMatch(/^SFT2026\d{9}$/);
    expect(String(registered.invoice.number)).toMatch(/^EFT2026\d{9}$/);
    expect(
      world.read(
        "SELECT number, scenario FROM commercialdocument_document WHERE number IS NOT NULL ORDER BY number"
      )
    ).toEqual([
      { number: registered.invoice.number, scenario: "TEMELFATURA" },
      { number: consumer.invoice.number, scenario: "EARSIVFATURA" },
    ]);
    // The e-Fatura series is made once, beside the presets, and never the default.
    expect(
      world.read(
        "SELECT prefix, edocument_type AS kind, is_default AS isDefault FROM commercialdocument_series WHERE document_type = 'sales_invoice' ORDER BY prefix"
      )
    ).toEqual([
      { prefix: "EFT", kind: "efatura", isDefault: 0 },
      { prefix: "SFT", kind: null, isDefault: 1 },
    ]);
  });

  it("writes the file from the company and the customer's card as they are now", () => {
    company();
    const { invoice } = issuedFor(CONSUMER);
    const check = valueOf<Check>(
      world.call("billing.invoice.eInvoice.check", { invoice: invoice.id })
    );
    expect(check).toEqual({
      kind: "earsiv",
      issues: [],
      number: invoice.number,
      uuid: String(invoice.id).toUpperCase(),
      eDocumentNumber: null,
      eDocumentUuid: null,
    });
    const file = valueOf<{ fileName: string; xml: string }>(
      world.call("billing.invoice.eInvoice", { invoice: invoice.id })
    );
    expect(file.fileName).toBe(`${String(invoice.number)}.xml`);
    expect(file.xml).toContain("<cbc:ProfileID>EARSIVFATURA</cbc:ProfileID>");
    // A consumer without a TCKN, named by the card's name split before its last word.
    expect(file.xml).toContain('<cbc:ID schemeID="TCKN">11111111111</cbc:ID>');
    expect(file.xml).toContain("<cbc:FirstName>Şükrü</cbc:FirstName>");
    expect(file.xml).toContain("<cbc:FamilyName>Öztürk</cbc:FamilyName>");
    expect(file.xml).toContain(
      "<cbc:CitySubdivisionName>Çankaya</cbc:CitySubdivisionName>"
    );
    expect(file.xml).toContain(
      "<cbc:Name>Usta Otomotiv Servis Ticaret Limited Şirketi</cbc:Name>"
    );
    // Labour is counted in hours (GİB's HUR).
    expect(file.xml).toContain(
      '<cbc:InvoicedQuantity unitCode="HUR">1.5</cbc:InvoicedQuantity>'
    );
  });

  it("names what to fix on the card or in Ayarlar > Firma, and refuses the file until then", () => {
    company({ district: "", tax_office: "" });
    const { invoice } = issuedFor({
      name: "Mert",
      kind: "individual",
      city: "Ankara",
    });
    const check = valueOf<Check>(
      world.call("billing.invoice.eInvoice.check", { invoice: invoice.id })
    );
    expect(check.issues.map((issue) => issue.message)).toEqual([
      "Ayarlar > Firma'da vergi dairesini yazın.",
      "Ayarlar > Firma'da adresin ilçesini ve ilini yazın.",
      "Müşteri kartında müşterinin adını ve soyadını birlikte yazın (T.C. kimlik numaralı müşteri).",
      "Müşteri kartında adresin ilçesini ve ilini yazın.",
    ]);
    expect(
      refusalOf(world.call("billing.invoice.eInvoice", { invoice: invoice.id }))
    ).toMatchObject({ code: "INVALID" });
  });

  it("a file with no company yet names the company's details", () => {
    const { invoice } = issuedFor(CONSUMER);
    const check = valueOf<Check>(
      world.call("billing.invoice.eInvoice.check", { invoice: invoice.id })
    );
    expect(check.issues.map((issue) => issue.field)).toEqual(
      expect.arrayContaining(["supplier.taxNumber", "supplier.taxOffice"])
    );
  });

  it("records the e-document on the invoice: its list row and the customer's statement name it", () => {
    company();
    const { account, invoice } = issuedFor(REGISTERED);
    expect(
      valueOf<Check>(
        world.call("billing.invoice.eInvoice.check", { invoice: invoice.id })
      ).kind
    ).toBe("efatura");
    expect(
      valueOf(
        world.call("billing.invoice.eDocument", {
          invoice: invoice.id,
          number: "gib2026000000042",
          uuid: String(invoice.id),
        })
      )
    ).toEqual({
      eDocumentNumber: "GIB2026000000042",
      eDocumentUuid: String(invoice.id).toUpperCase(),
    });
    expect(rowOf(world.call("billing.invoice:get", invoice.id))).toMatchObject({
      e_document_number: "GIB2026000000042",
      e_document_uuid: String(invoice.id).toUpperCase(),
    });
    const statement = valueOf<{ rows: { document: string; label: string }[] }>(
      world.call("billing.statement", { account: account.id })
    );
    expect(
      statement.rows.find((row) => row.document === "invoice")?.label
    ).toBe(`Fatura ${String(invoice.number)} · e-Belge GIB2026000000042`);
    expect(
      refusalOf(
        world.call("billing.invoice.eDocument", {
          invoice: invoice.id,
          number: "GIB-1",
          uuid: null,
        })
      )
    ).toMatchObject({ code: "INVALID" });
  });

  it("keeps the customer's e-Fatura mark, tax office and address on the card", () => {
    const account = save(world, "party.account", REGISTERED);
    expect(rowOf(world.call("party.account:get", account.id))).toMatchObject({
      tax_office: "Ulus",
      address: "Sanayi Cad. 44",
      district: "Altındağ",
      city: "Ankara",
      e_invoice: true,
    });
    const changed = rowOf(
      world.call("party.account:save", {
        id: account.id,
        version: account.version,
        e_invoice: false,
      })
    );
    expect(changed).toMatchObject({ e_invoice: false, tax_office: "Ulus" });
  });

  it("names a person by the card's own first and last name when it has them", () => {
    company();
    const { account, invoice } = issuedFor({
      ...CONSUMER,
      name: "Ayşe Nur Yılmaz Demir",
    });
    // The card's names as domain-party keeps them for a person (no screen of the engine writes
    // them; a split of the name would give "Demir").
    const db = writer(world);
    db.prepare(
      "UPDATE party_contact SET first_name = 'Ayşe Nur', last_name = 'Yılmaz Demir' WHERE id = (SELECT contact_id FROM party_account WHERE id = ?)"
    ).run(account.id as string);
    db.close();
    const file = valueOf<{ xml: string }>(
      world.call("billing.invoice.eInvoice", { invoice: invoice.id })
    );
    expect(file.xml).toContain("<cbc:FirstName>Ayşe Nur</cbc:FirstName>");
    expect(file.xml).toContain("<cbc:FamilyName>Yılmaz Demir</cbc:FamilyName>");
  });

  it("issues a draft already numbered like its customer as it is", () => {
    company();
    const account = save(world, "party.account", CONSUMER);
    const type = save(world, "workorder.type", {
      code: "BKM",
      name: "Bakım",
      stage_set: "standart",
    });
    const order = save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
    });
    valueOf(
      world.call("workorder.line.add", {
        workOrder: order.id,
        kind: "labour",
        description: "Bakım",
        quantity: 10_000,
        unitPrice: 1_000_000,
        vatRate: 2000,
      })
    );
    for (const transition of ["start", "complete"])
      valueOf(
        world.call("workorder.transition", {
          id: order.id,
          version: rowOf(world.call("workorder.work-order:get", order.id))
            .version,
          transition,
        })
      );
    const [draftId] = valueOf<string[]>(
      world.call("billing.invoice.fromWorkOrder", { workOrder: order.id })
    );
    const db = writer(world);
    db.prepare(
      "UPDATE commercialdocument_document SET scenario = 'EARSIVFATURA', series_id = (SELECT id FROM commercialdocument_series WHERE prefix = 'SFT') WHERE id = ?"
    ).run(draftId as string);
    db.close();
    const draft = rowOf(world.call("billing.invoice:get", draftId as string));
    const [issued] = valueOf<{ number: string }[]>(
      world.call("billing.invoice.issue", {
        invoices: [{ id: draft.id, version: draft.version }],
      })
    );
    expect(issued?.number).toMatch(/^SFT2026\d{9}$/);
  });

  it("makes the e-Fatura series once, and leaves a prefix a user took to Settings", () => {
    const efatura = (): unknown[] =>
      world.read(
        "SELECT prefix FROM commercialdocument_series WHERE edocument_type = 'efatura'"
      );
    // A start finds the series the first start made.
    world.restart();
    expect(efatura()).toEqual([{ prefix: "EFT" }]);
    // A file whose EFT prefix belongs to another series gets no second one.
    const db = writer(world);
    db.prepare(
      "UPDATE commercialdocument_series SET edocument_type = NULL WHERE prefix = 'EFT'"
    ).run();
    db.close();
    world.restart();
    expect(efatura()).toEqual([]);
    company();
    expect(String(issuedFor(REGISTERED).invoice.number)).toMatch(/^SFT/);
  });

  it("lays an e-Arşiv invoice out as GİB's portal form, and names an e-Fatura buyer's as not the portal's", () => {
    company();
    const consumer = issuedFor(CONSUMER);
    type Field = { key: string; label: string; value: string };
    const sheet = valueOf<{
      issues: { field: string; message: string }[];
      invoice: Field[];
      buyer: Field[];
      lines: { position: number; fields: Field[] }[];
      totals: Field[];
      note: string | null;
    }>(
      world.call("billing.invoice.eArchive.portal", {
        invoice: consumer.invoice.id,
      })
    );
    expect(sheet.issues).toEqual([]);
    expect(sheet.invoice.map((field) => field.value)).toEqual([
      "18.12.2026",
      "Türk Lirası",
      "SATIŞ",
    ]);
    // The card's names split before the last word; no TCKN given: GİB's 11111111111.
    expect(
      sheet.buyer.map((field) => `${field.label}: ${field.value}`)
    ).toEqual([
      "VKN/TCKN: 11111111111",
      "Adı: Şükrü",
      "Soyadı: Öztürk",
      "Ülke: Türkiye",
      "Adres: Atatürk Mah. 5. Sok. No: 7 Çankaya/Ankara",
    ]);
    // 1,5 hours of 800,00: 1.200,00 at %20.
    expect(sheet.lines[0]?.fields.map((field) => field.value)).toEqual([
      "Periyodik bakım işçiliği",
      "1,5",
      expect.any(String),
      "800,00",
      "1.200,00",
      "20",
      "240,00",
    ]);
    expect(sheet.totals.at(-1)).toEqual({
      key: "payable",
      label: "Ödenecek tutar",
      value: "1.440,00",
    });
    const registered = issuedFor(REGISTERED);
    expect(
      valueOf<{ issues: { field: string; message: string }[] }>(
        world.call("billing.invoice.eArchive.portal", {
          invoice: registered.invoice.id,
        })
      ).issues
    ).toEqual([
      {
        field: "buyer.eInvoice",
        message:
          "Müşteri e-Fatura mükellefi: faturası e-Arşiv portalından değil, e-Fatura olarak kesilir.",
      },
    ]);
  });

  it("leaves a note in brackets out of a person's names (the sample's \"(örnek)\")", () => {
    company();
    const { invoice } = issuedFor({ ...CONSUMER, name: "Emine Kılıç (örnek)" });
    type Field = { key: string; value: string };
    const sheet = valueOf<{ buyer: Field[] }>(
      world.call("billing.invoice.eArchive.portal", { invoice: invoice.id })
    );
    expect(
      sheet.buyer
        .filter(
          (field) =>
            field.key.startsWith("buyer.") && field.key.endsWith("Name")
        )
        .map((field) => field.value)
    ).toEqual(["Emine", "Kılıç"]);
  });
});
