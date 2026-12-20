import { readCompany } from "@handijitcom/data/sqlite";
import {
  eArchivePortalSheet,
  eInvoiceIssues,
  eInvoiceXml,
  mergeCommercialDocumentTexts,
} from "@handijitcom/domain-commercial-document";
import type {
  CommercialDocument,
  EInvoiceBuyer,
  EInvoiceOptions,
  EInvoiceSupplier,
} from "@handijitcom/domain-commercial-document";
import { z } from "zod";

import { SALES_INVOICE } from "../debt";
import { requiredDocument } from "../documents";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

// The e-invoice of an issued invoice (ORTAK §13): domain-commercial-document's UBL-TR file of
// GİB (an e-Fatura to a customer marked as a registered e-Fatura user, an e-Arşiv invoice to
// anyone else), which the user saves (main's `outputs:e-invoice`) and uploads to his own
// integrator, and the e-document issued for it, recorded on the invoice so the two are matched.
// The program connects to neither GİB nor an integrator.

const id = z.string().min(1);

/** The time zone of a file with no company yet (ORTAK §5). */
const DEFAULT_TIME_ZONE = "Europe/Istanbul";

/**
 * The series a registered e-Fatura user's invoices are numbered from, made once: GİB has e-Arşiv
 * invoices numbered under other prefixes (birim kodu) than e-Fatura ones (e-Arşiv Kılavuzu v1.20
 * §6). Every other invoice series of the program numbers e-Arşiv invoices.
 */
const E_FATURA_SERIES = {
  prefix: "EFT",
  name: "e-Fatura",
  eDocumentType: "efatura",
} as const;

/** The package's sentences, worded for the program's screens: what to fix, and where. */
const E_INVOICE_TEXTS = mergeCommercialDocumentTexts({
  eInvoice: {
    SUPPLIER_TAX_NUMBER:
      "Ayarlar > Firma'da vergi numarasını (10 haneli VKN ya da 11 haneli T.C. kimlik no) yazın.",
    SUPPLIER_NAME: "Ayarlar > Firma'da firma adını ya da unvanını yazın.",
    SUPPLIER_TAX_OFFICE: "Ayarlar > Firma'da vergi dairesini yazın.",
    SUPPLIER_ADDRESS: "Ayarlar > Firma'da adresin ilçesini ve ilini yazın.",
    SUPPLIER_PERSON:
      "Ayarlar > Firma'da firma sahibinin adını ve soyadını yazın (T.C. kimlik numarasıyla fatura kesen firma).",
    BUYER_NAME: "Müşteri kartında müşterinin adını yazın.",
    BUYER_TAX_NUMBER:
      "Müşteri kartında vergi numarasını (10 haneli VKN ya da 11 haneli T.C. kimlik no) düzeltin; e-Fatura mükellefinde zorunludur.",
    BUYER_PERSON:
      "Müşteri kartında müşterinin adını ve soyadını birlikte yazın (T.C. kimlik numaralı müşteri).",
    BUYER_ADDRESS: "Müşteri kartında adresin ilçesini ve ilini yazın.",
  },
});

/** A card's text, or null when it is empty. */
const orNull = (value: string | null | undefined): string | null =>
  value === null || value === undefined || value.trim() === "" ? null : value;

/**
 * A person's first and last name: the card's own when it has them, else its name split before
 * its last word ("Ayşe Nur Yılmaz": "Ayşe Nur", "Yılmaz"), a note in brackets at its end left out
 * ("Emine Kılıç (örnek)": "Emine", "Kılıç"); a one-word name gives none, which the file names as a
 * missing name.
 */
const personNameOf = (contact: {
  readonly name: string;
  readonly firstName: string;
  readonly lastName: string;
}): { firstName: string; lastName: string } => {
  if (contact.firstName.trim() !== "" && contact.lastName.trim() !== "")
    return { firstName: contact.firstName, lastName: contact.lastName };
  const words = contact.name
    .replace(/\s*\([^()]*\)\s*$/u, "")
    .trim()
    .split(/\s+/);
  return words.length < 2
    ? { firstName: "", lastName: "" }
    : {
        firstName: words.slice(0, -1).join(" "),
        lastName: words.at(-1) as string,
      };
};

/** The e-Fatura series, made once (a preset Settings may rename). */
const ensureEFaturaSeries = (world: ServiceWorld): void => {
  const { documents } = world.services;
  const series = documents.series.list({ documentType: SALES_INVOICE });
  if (
    series.some((each) => each.eDocumentType === E_FATURA_SERIES.eDocumentType)
  )
    return;
  // A prefix a user already took for another series leaves it to Settings.
  if (
    documents.series
      .list({})
      .some((each) => each.prefix === E_FATURA_SERIES.prefix)
  )
    return;
  documents.series.create({
    prefix: E_FATURA_SERIES.prefix,
    name: E_FATURA_SERIES.name,
    documentType: SALES_INVOICE,
    eDocumentType: E_FATURA_SERIES.eDocumentType,
    isDefault: false,
  });
};

/** The account's card the invoice is issued to: the engine issues to an account only. */
const contactOf = (world: ServiceWorld, invoice: CommercialDocument) => {
  const { party } = world.services;
  const account = party.accounts.get(invoice.accountId as never) as {
    readonly contactId: string;
  };
  return party.contacts.get(account.contactId as never) as NonNullable<
    ReturnType<typeof party.contacts.get>
  >;
};

/** Whether the invoice's customer is marked as a registered e-Fatura user. */
const isEFatura = (world: ServiceWorld, invoice: CommercialDocument): boolean =>
  contactOf(world, invoice).eInvoiceStatus === "einvoice";

/**
 * A draft invoice numbered the way its customer is: from the e-Fatura series (`TEMELFATURA`)
 * when the customer is a registered e-Fatura user and the series is there, otherwise from the
 * default series as an e-Arşiv invoice (`EARSIVFATURA`). Answers the draft's version after any
 * change, for `finalize`.
 */
const numberLikeItsCustomer = (
  world: ServiceWorld,
  draft: { readonly id: string; readonly version: number }
): number => {
  const { documents } = world.services;
  const invoice = documents.get(draft.id) as CommercialDocument;
  const eFatura = isEFatura(world, invoice);
  const candidates = documents.series
    .list({ documentType: SALES_INVOICE })
    .filter(
      (each) =>
        each.isActive &&
        (each.eDocumentType === E_FATURA_SERIES.eDocumentType) === eFatura
    );
  const series =
    candidates.find((each) => each.isDefault) ?? candidates[0] ?? null;
  const seriesId = series?.id ?? invoice.seriesId;
  const scenario = eFatura ? "TEMELFATURA" : "EARSIVFATURA";
  if (seriesId === invoice.seriesId && scenario === invoice.scenario)
    return draft.version;
  return documents.updateDraft(draft.id, draft.version, { seriesId, scenario })
    .version;
};

/**
 * The company (`data_company`) as the e-invoice's supplier, and its time zone. A file without a
 * company gives an empty one, which the file names as missing.
 */
const supplierOf = (
  world: ServiceWorld
): { supplier: EInvoiceSupplier; timeZone: string } => {
  const company = readCompany(world.engine.context.data);
  return company === null
    ? {
        supplier: {
          name: "",
          taxNumber: null,
          taxOffice: null,
          address: null,
          district: null,
          city: null,
        },
        timeZone: DEFAULT_TIME_ZONE,
      }
    : {
        supplier: {
          name: company.name,
          legalName: company.legal_name,
          taxNumber: company.tax_number,
          taxOffice: company.tax_office,
          firstName: company.first_name,
          lastName: company.last_name,
          address: company.address,
          district: company.district,
          city: company.city,
          postalCode: company.postal_code,
          phone: company.phone,
          email: company.email,
        },
        timeZone: company.time_zone,
      };
};

/**
 * The invoice's customer as the e-invoice's buyer, from the card as it is now (a fix on the card
 * reaches the file): its tax number and office, address, e-Fatura mark and a person's names.
 */
const buyerOf = (
  world: ServiceWorld,
  invoice: CommercialDocument
): EInvoiceBuyer => {
  const contact = contactOf(world, invoice);
  return {
    eInvoice: contact.eInvoiceStatus === "einvoice",
    party: {
      name: contact.name,
      taxNumber: orNull(contact.taxNumber),
      taxOffice: orNull(contact.taxOffice),
      address: orNull(contact.address),
      district: orNull(contact.district),
      city: orNull(contact.city),
      country: orNull(contact.country),
      postalCode: orNull(contact.postalCode),
      email: orNull(contact.email),
      phone: orNull(contact.phone),
    },
    ...personNameOf(contact),
  };
};

/**
 * The e-invoice operations of the billing module: the invoice page's e-Belge part
 * (`billing.invoice.eInvoice.check`: e-Fatura or e-Arşiv, what is missing, the file's number and
 * ETTN, the recorded e-document), the file main saves (`billing.invoice.eInvoice`), GİB's e-Arşiv
 * portal form filled from the invoice (`billing.invoice.eArchive.portal`) and the e-document
 * recorded (`billing.invoice.eDocument`).
 */
const eInvoiceOperations = (world: ServiceWorld): ModuleOps => {
  const { documents } = world.services;
  const invoiceOf = (invoiceId: string): CommercialDocument =>
    requiredDocument(world, invoiceId, SALES_INVOICE, {
      message: world.texts.notInvoice,
      reason: "notInvoice",
      missing: ["invoice", "invoiceNotFound"],
    });
  const optionsOf = (invoice: CommercialDocument): EInvoiceOptions => {
    const { supplier, timeZone } = supplierOf(world);
    return {
      supplier,
      buyer: buyerOf(world, invoice),
      timeZone,
      texts: E_INVOICE_TEXTS,
    };
  };
  return operationTable(world, "billing", {
    "billing.invoice.eInvoice.check": operation({
      input: z.object({ invoice: id }),
      run: ({ invoice: invoiceId }) => {
        const invoice = invoiceOf(invoiceId);
        const options = optionsOf(invoice);
        return {
          kind: options.buyer.eInvoice ? "efatura" : "earsiv",
          issues: eInvoiceIssues(invoice, options).map(
            ({ field, message }) => ({
              field,
              message,
            })
          ),
          number: invoice.number,
          uuid: invoice.id.toUpperCase(),
          eDocumentNumber: invoice.eDocumentNumber,
          eDocumentUuid: invoice.eDocumentUuid,
        };
      },
    }),
    "billing.invoice.eInvoice": operation({
      input: z.object({ invoice: id }),
      run: ({ invoice: invoiceId }) => {
        const invoice = invoiceOf(invoiceId);
        const file = eInvoiceXml(invoice, optionsOf(invoice));
        return { fileName: file.fileName, xml: file.xml };
      },
    }),
    // GİB's free e-Arşiv portal takes no file: the invoice laid out as its form, field by field
    // in its order, each value as it is typed there (the invoice page's "e-Arşiv portalına aktar").
    "billing.invoice.eArchive.portal": operation({
      input: z.object({ invoice: id }),
      run: ({ invoice: invoiceId }) => {
        const invoice = invoiceOf(invoiceId);
        const sheet = eArchivePortalSheet(invoice, {
          buyer: buyerOf(world, invoice),
          texts: E_INVOICE_TEXTS,
        });
        return {
          ...sheet,
          issues: sheet.issues.map(({ field, message }) => ({
            field,
            message,
          })),
        };
      },
    }),
    "billing.invoice.eDocument": operation({
      input: z.object({
        invoice: id,
        number: z.string().max(40).nullable(),
        uuid: z.string().max(60).nullable(),
      }),
      write: true,
      run: ({ invoice: invoiceId, number, uuid }) => {
        invoiceOf(invoiceId);
        const recorded = documents.recordEDocument(invoiceId, { number, uuid });
        return {
          eDocumentNumber: recorded.eDocumentNumber,
          eDocumentUuid: recorded.eDocumentUuid,
        };
      },
    }),
  });
};

export { eInvoiceOperations, ensureEFaturaSeries, numberLikeItsCustomer };
