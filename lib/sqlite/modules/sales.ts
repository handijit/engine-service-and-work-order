import { addDays } from "@handijitcom/date";
import type {
  CommercialDocument,
  DocumentLine,
  LineInput,
  QuoteOptionInput,
} from "@handijitcom/domain-commercial-document";
import {
  QUOTE_OPTION_LIMIT,
  QUOTE_TEMPLATE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import type {
  QuoteState,
  ServiceRefusalCode,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { ensureSeries } from "../documents";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";
import { netOf } from "../labour";

/** domain-commercial-document's quote type: the engine keeps no quote table of its own. */
const QUOTE = "quote";

/** A quote as an origin (a work order made of it). */
const QUOTE_RECORD = "commercialdocument.document";

/** A catalog card a line was picked from (a part or a Hizmet). */
const PRODUCT = "product.product";

/** GİB's unit codes: labour in hours, everything else a piece (section 3.4). */
const HOURS = "HUR";
const PIECE = "C62";

/** One unit (`Qty4`). */
const ONE = 10_000;

/** A price without VAT with it (`Price4`). */
const withVat = (net: number, vatRate: number): number =>
  Math.round((net * (ONE + vatRate)) / ONE);

const id = z.string().min(1);
const version = z.number().int().nonnegative();

/** A line as the quote page shows it and its dialog changes it. */
type QuoteLine = {
  readonly id: string;
  readonly option: string | null;
  readonly kind: "labour" | "part";
  readonly product: { readonly id: string; readonly code: string } | null;
  readonly description: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly vatRate: number;
  /** Net of VAT (the line's tax base). */
  readonly amount: number;
};

/** A quote's state from domain-commercial-document's document and decision. */
const stateOf = (
  quote: Pick<CommercialDocument, "finalizedAt" | "outcome" | "decision">
): QuoteState => {
  if (quote.finalizedAt === null) return "draft";
  if (quote.outcome === "superseded") return "superseded";
  if (quote.outcome === "accepted" || quote.outcome === "converted")
    return "accepted";
  if (quote.outcome === "rejected") return "rejected";
  if (quote.outcome === "lost") return "lost";
  return quote.decision === "considering" ? "considering" : "sent";
};

const lineOf = (line: DocumentLine): QuoteLine => ({
  id: line.id,
  option: line.option,
  kind: line.unitCode === HOURS ? "labour" : "part",
  product:
    line.item?.type === PRODUCT
      ? // A card's line keeps its code (`sales.quote.line.save`).
        { id: line.item.id, code: line.itemCode as string }
      : null,
  description: line.description,
  quantity: line.quantity,
  unitPrice: line.unitPrice,
  vatRate: line.vatRate,
  amount: line.baseAmount,
});

/** A stored line as a draft takes it back (its id kept, so it stays the same line). */
const inputOf = (line: DocumentLine): LineInput => ({
  id: line.id,
  item: line.item,
  itemCode: line.itemCode,
  description: line.description,
  quantity: line.quantity,
  unitCode: line.unitCode,
  unitPrice: line.unitPrice,
  discountRates: line.discountRates,
  vatRate: line.vatRate,
  option: line.option,
  inclusion: line.inclusion,
  note: line.note,
});

/** The options of a quote as a draft takes them back. */
const optionsOf = (quote: CommercialDocument): QuoteOptionInput[] =>
  quote.options.map((option) => ({
    key: option.key,
    name: option.name,
    discussed: option.discussed,
  }));

/**
 * The sales module (`sales`, section 5.2; S09, S19): the quote is domain-commercial-document's
 * `quote` (the engine opens no quote table, section 4.2 item 12). A quote has one to four
 * options, each with its own lines and totals (the user's "Seçenek 1" … "Seçenek 4", renamed as
 * the shop likes); it is a draft until it is given to the customer (Teklifi yazdır: numbered
 * `TKL`, its printout), then the customer's decision: thinking it over, rejected or lost (with
 * the reason of the sector's list `sales.lostReasons`), or accepted with one option: the
 * acceptance makes the work order of that option's lines (a Hizmet card through
 * `workorder.line.addService`, so its parts come along) and takes the deposit on it
 * (`billing.deposit.take`, which the invoice settles). A given quote changes only by a new
 * revision (`documents.revise`), compared line by line with the one before. A call becomes a
 * quote too (`request.quote`, the call's page).
 */
const salesOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const { documents, party, product, workOrders } = world.services;
  const db = world.engine.context.db;
  if (world.isModuleOn("sales"))
    ensureSeries(world, { prefix: "TKL", name: "Teklif", type: QUOTE });

  /** Another module's operation: its row or value, its refusal thrown. */
  const call = <T>(channel: string, input?: unknown): T => {
    const answer = (
      ops[channel] as (input?: unknown) => Record<string, unknown>
    )(input);
    if (answer.ok !== true)
      throw serviceError(
        answer.code as ServiceRefusalCode,
        answer.message as string,
        {
          fields: answer.fields as { field: string; message: string }[],
          details: answer.details as never,
        }
      );
    return ("row" in answer ? answer.row : answer.value) as T;
  };

  const required = (quoteId: string): CommercialDocument => {
    const quote =
      documents.get(quoteId) ?? notFound(world, "id", "quoteNotFound");
    if (quote.type !== QUOTE) notFound(world, "id", "quoteNotFound");
    return quote;
  };
  /** A draft at the version the user saw: the only quote whose lines change. */
  const draftOf = (quoteId: string, stored: number): CommercialDocument => {
    const quote = required(quoteId);
    if (quote.finalizedAt !== null)
      throw serviceError("WRONG_STATUS", world.texts.quoteGiven, {
        details: { reason: "quoteGiven" },
      });
    if (quote.version !== stored)
      throw serviceError("CONFLICT", world.texts.quoteChanged, {
        details: { reason: "quoteChanged" },
      });
    return quote;
  };
  /** A given quote still waiting for its decision (or thought over). */
  const openOf = (quoteId: string): CommercialDocument => {
    const quote = required(quoteId);
    const state = stateOf(quote);
    if (state !== "sent" && state !== "considering")
      throw serviceError("WRONG_STATUS", world.texts.quoteDecided, {
        details: { reason: "quoteDecided" },
      });
    return quote;
  };
  const customerOf = (
    accountId: string | null
  ): { id: string; name: string; phone: string | null } => {
    const account =
      party.accounts.get(accountId as never) ??
      notFound(world, "account", "accountNotFound");
    const card = party.contacts.get(account.contactId) as {
      name: string;
      phoneE164: string;
    };
    return {
      id: account.id,
      name: card.name,
      phone: card.phoneE164 === "" ? null : card.phoneE164,
    };
  };
  /** The work order an accepted quote became, if any. */
  const workOrderOf = (quoteId: string): { id: string; code: string } | null =>
    (db
      .prepare(
        `SELECT id, code FROM workorder_work_order
         WHERE origin_type = ? AND origin_id = ? AND deleted_at IS NULL`
      )
      .get(QUOTE_RECORD, quoteId) as
      { id: string; code: string } | undefined) ?? null;
  /** The revisions of a quote's chain, the first first. */
  const chainOf = (quote: CommercialDocument): CommercialDocument[] => {
    let first = quote;
    while (first.revisionOf !== null) first = required(first.revisionOf);
    const chain = [first];
    const next = db.prepare(
      `SELECT id FROM commercialdocument_document
       WHERE revision_of = ? AND deleted_at IS NULL`
    );
    for (;;) {
      const found = next.get((chain.at(-1) as CommercialDocument).id) as
        { id: string } | undefined;
      if (found === undefined) return chain;
      chain.push(required(found.id));
    }
  };
  /** A non-empty draft: what a quote needs to be given (an option without lines is refused). */
  const requireLines = (quote: CommercialDocument): void => {
    const empty = quote.options.find(
      (option) => !quote.lines.some((line) => line.option === option.key)
    );
    if (quote.lines.length === 0 || empty !== undefined)
      throw serviceError("INVALID", world.texts.quoteNoLines, {
        details: { reason: "quoteNoLines" },
      });
  };

  const viewOf = (quote: CommercialDocument) => {
    const chain = chainOf(quote);
    return {
      id: quote.id,
      version: quote.version,
      number: quote.number,
      // The first is revision 1 on the screens (the package counts from 0).
      revision: quote.revisionNo + 1,
      date: quote.date,
      validUntil: quote.validUntil,
      subject: quote.note as string,
      state: stateOf(quote),
      decisionReason: quote.decisionReason,
      customer: customerOf(quote.accountId),
      selectedOption: quote.selectedOption,
      options: quote.options.map((option) => ({
        key: option.key,
        name: option.name,
        discussed: option.discussed,
        totals: {
          subtotal: option.totals.subtotal,
          vatTotal: option.totals.vatTotal,
          grandTotal: option.totals.grandTotal,
        },
        lines: quote.lines
          .filter((line) => line.option === option.key)
          .map(lineOf),
      })),
      grandTotal: quote.totals.grandTotal,
      workOrder: workOrderOf(quote.id),
      request:
        quote.origin?.type === "service.request"
          ? (db
              .prepare("SELECT id, code FROM service_request WHERE id = ?")
              .get(quote.origin.id) as { id: string; code: string })
          : null,
      revisions: chain.map((each) => ({
        id: each.id,
        number: each.number,
        revision: each.revisionNo + 1,
        date: each.date,
        grandTotal: each.totals.grandTotal,
        state: stateOf(each),
      })),
      // The latest revision is the one that changes; an older one reads only.
      latest: (chain.at(-1) as CommercialDocument).id,
    };
  };

  /** The draft's lines with one replaced, added or removed. */
  const withLines = (
    quote: CommercialDocument,
    lines: readonly LineInput[]
  ): CommercialDocument =>
    documents.updateDraft(quote.id, quote.version, {
      options: optionsOf(quote),
      lines,
    });

  /** The quotes, a chain as its latest revision; the open ones first, the newest first. */
  const listOf = (query: { search?: string; accountId?: string }) => {
    const found = documents.list({
      types: [QUOTE],
      ...query,
      limit: 5_000,
    }).rows;
    const revised = new Set(
      found.flatMap((row) => (row.revisionOf === null ? [] : [row.revisionOf]))
    );
    return found
      .filter((row) => !revised.has(row.id))
      .map((row) => {
        const state = stateOf(row);
        return {
          id: row.id,
          number: row.number,
          revision: row.revisionNo + 1,
          date: row.date,
          validUntil: row.validUntil,
          // The engine writes every quote's subject (`sales.quote.create`), "" for none.
          subject: row.note as string,
          customer: customerOf(row.accountId),
          grandTotal: row.totals.grandTotal,
          state,
          isOpen:
            state === "draft" || state === "sent" || state === "considering",
        };
      })
      .sort(
        (a, b) =>
          Number(b.isOpen) - Number(a.isOpen) || b.date.localeCompare(a.date)
      );
  };

  const reasons = (): readonly string[] =>
    world.setting("sales.lostReasons") as readonly string[];

  if (world.isModuleOn("sales"))
    world.registry.outputs.set("quote", {
      code: "quote",
      module: "sales",
      layouts: { A4: QUOTE_TEMPLATE },
      data: (quoteId, company) => {
        const quote = required(quoteId);
        if (quote.finalizedAt === null)
          throw serviceError("WRONG_STATUS", world.texts.quoteDraftPrint, {
            details: { reason: "quoteDraftPrint" },
          });
        const single = quote.options.length < 2;
        return {
          company,
          document: { title: "TEKLİF", subtitle: quote.number },
          quote: {
            number: quote.number,
            revision: quote.revisionNo + 1,
            date: quote.date,
            validUntil: quote.validUntil,
            subject: quote.note as string,
          },
          customer: customerOf(quote.accountId),
          options: quote.options.map((option, index) => ({
            heading: single
              ? "02 · KALEMLER"
              : `${String(index + 2).padStart(2, "0")} · ${option.name.toLocaleUpperCase("tr-TR")}`,
            totals: option.totals,
            lines: quote.lines
              .filter((line) => line.option === option.key)
              .map((line, position) => ({
                position: position + 1,
                description: line.description,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                vatRate: line.vatRate,
                amount: line.baseAmount,
              })),
          })),
        };
      },
    });

  return operationTable(world, "sales", {
    "sales.quote.list": operation({
      input: z.object({
        search: z.string().trim().optional(),
        account: id.optional(),
        limit: z.number().int().min(1).max(1000).default(200),
      }),
      run: ({ search, account, limit }) => {
        const rows = listOf({
          ...(search === undefined || search === "" ? {} : { search }),
          ...(account === undefined ? {} : { accountId: account }),
        });
        return { rows: rows.slice(0, limit), total: rows.length };
      },
    }),
    "sales.quote.counts": operation({
      input: z.object({}).optional(),
      run: () => {
        const rows = listOf({});
        return {
          all: rows.length,
          open: rows.filter((row) => row.isOpen).length,
        };
      },
    }),
    "sales.quote.get": operation({
      input: z.object({ id }),
      run: ({ id: quoteId }) => viewOf(required(quoteId)),
    }),
    "sales.quote.reasons": operation({
      input: z.object({}).optional(),
      run: () => reasons(),
    }),
    "sales.quote.create": operation({
      input: z.object({
        account: id,
        subject: z.string().trim().max(500).default(""),
        request: id.optional(),
      }),
      undo: "Teklif hazırlandı",
      run: ({ account, subject, request }) => {
        customerOf(account);
        const today = world.today();
        const days = world.setting("sales.validDays") as number;
        const draft = documents.createDraft({
          type: QUOTE,
          date: today,
          validUntil: addDays(today, days),
          accountId: account,
          note: subject,
          ...(request === undefined
            ? {}
            : { origin: { type: "service.request", id: request } }),
          options: [{ key: "s1", name: "Seçenek 1" }],
          lines: [],
        });
        return { id: draft.id };
      },
    }),
    "sales.quote.save": operation({
      input: z.object({
        id,
        version,
        subject: z.string().trim().max(500).optional(),
        validUntil: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      }),
      undo: "Teklif değişti",
      run: ({ id: quoteId, version: stored, subject, validUntil }) => {
        const quote = draftOf(quoteId, stored);
        if (validUntil !== undefined && validUntil < quote.date)
          throw serviceError("INVALID", world.texts.quoteValidUntil, {
            fields: [
              { field: "validUntil", message: world.texts.quoteValidUntil },
            ],
            details: { reason: "quoteValidUntil" },
          });
        return {
          version: documents.updateDraft(quote.id, quote.version, {
            ...(subject === undefined ? {} : { note: subject }),
            ...(validUntil === undefined ? {} : { validUntil }),
          }).version,
        };
      },
    }),
    "sales.quote.line.save": operation({
      input: z.object({
        id,
        version,
        line: id.optional(),
        option: z.string().min(1),
        kind: z.enum(["labour", "part"]),
        product: id.optional(),
        description: z.string().trim().max(500).optional(),
        quantity: z.number().int().positive(),
        unitPrice: z.number().int().min(0).optional(),
        vatRate: z.number().int().min(0).max(10_000).optional(),
      }),
      undo: "Teklif kalemi kaydedildi",
      run: ({ id: quoteId, version: stored, line: lineId, ...given }) => {
        const quote = draftOf(quoteId, stored);
        if (!quote.options.some((option) => option.key === given.option))
          notFound(world, "option", "quoteOptionNotFound");
        const card =
          given.product === undefined
            ? null
            : (product.products.get(given.product as never) ??
              notFound(world, "product", "productNotFound"));
        const variant = card?.variants[0] as { salePrice: number } | undefined;
        // As Kalem ekle prices them: a part at its sale price, a Hizmet's price (with its VAT)
        // net of it.
        const fromCard =
          card === null || variant === undefined
            ? null
            : card.kind === "service"
              ? Math.round(
                  (variant.salePrice * 10_000) / (10_000 + card.vatRate)
                )
              : variant.salePrice;
        const description =
          given.description ?? (card === null ? "" : card.name);
        if (description === "")
          throw serviceError("INVALID", world.texts.quoteLineDescription, {
            fields: [
              {
                field: "description",
                message: world.texts.quoteLineDescription,
              },
            ],
            details: { reason: "quoteLineDescription" },
          });
        const unitPrice = given.unitPrice ?? fromCard;
        if (unitPrice === null)
          throw serviceError("INVALID", world.texts.quoteLinePrice, {
            fields: [
              { field: "unitPrice", message: world.texts.quoteLinePrice },
            ],
            details: { reason: "quoteLinePrice" },
          });
        if (
          lineId !== undefined &&
          !quote.lines.some((line) => line.id === lineId)
        )
          notFound(world, "line", "quoteLineNotFound");
        const changed: LineInput = {
          ...(lineId === undefined ? {} : { id: lineId }),
          item: card === null ? null : { type: PRODUCT, id: card.id as string },
          itemCode: card === null ? null : card.code,
          description,
          quantity: given.quantity as never,
          unitCode: given.kind === "labour" ? HOURS : PIECE,
          unitPrice: unitPrice as never,
          vatRate: (given.vatRate ?? card?.vatRate ?? 2000) as never,
          option: given.option,
        };
        const lines = quote.lines.map((line) =>
          line.id === lineId ? changed : inputOf(line)
        );
        const saved = withLines(
          quote,
          lineId === undefined ? [...lines, changed] : lines
        );
        return { version: saved.version };
      },
    }),
    "sales.quote.line.remove": operation({
      input: z.object({ id, version, line: id }),
      undo: "Teklif kalemi silindi",
      run: ({ id: quoteId, version: stored, line: lineId }) => {
        const quote = draftOf(quoteId, stored);
        if (!quote.lines.some((line) => line.id === lineId))
          notFound(world, "line", "quoteLineNotFound");
        return {
          version: withLines(
            quote,
            quote.lines.filter((line) => line.id !== lineId).map(inputOf)
          ).version,
        };
      },
    }),
    "sales.quote.option.add": operation({
      input: z.object({
        id,
        version,
        name: z.string().trim().min(1).max(60),
        // The option whose lines the new one starts with (a variation of it).
        copyOf: z.string().min(1).optional(),
      }),
      undo: "Seçenek eklendi",
      run: ({ id: quoteId, version: stored, name, copyOf }) => {
        const quote = draftOf(quoteId, stored);
        if (quote.options.length >= QUOTE_OPTION_LIMIT)
          throw serviceError("BLOCKED", world.texts.quoteOptionLimit, {
            details: { reason: "quoteOptionLimit" },
          });
        const taken = new Set(quote.options.map((option) => option.key));
        // Under the limit, one of the four keys is free.
        const key = ["s1", "s2", "s3", "s4"].find(
          (each) => !taken.has(each)
        ) as string;
        const copied =
          copyOf === undefined
            ? []
            : quote.lines
                .filter((line) => line.option === copyOf)
                // A copy is a new line of the new option (no id of its own yet).
                .map((line) => ({
                  ...inputOf(line),
                  id: undefined,
                  option: key,
                }));
        const saved = documents.updateDraft(quote.id, quote.version, {
          options: [...optionsOf(quote), { key, name }],
          lines: [...quote.lines.map(inputOf), ...copied],
        });
        return { version: saved.version, option: key };
      },
    }),
    "sales.quote.option.rename": operation({
      input: z.object({
        id,
        version,
        option: z.string().min(1),
        name: z.string().trim().min(1).max(60),
      }),
      undo: "Seçeneğin adı değişti",
      run: ({ id: quoteId, version: stored, option: key, name }) => {
        const quote = draftOf(quoteId, stored);
        if (!quote.options.some((option) => option.key === key))
          notFound(world, "option", "quoteOptionNotFound");
        return {
          version: documents.updateDraft(quote.id, quote.version, {
            options: optionsOf(quote).map((option) =>
              option.key === key ? { ...option, name } : option
            ),
          }).version,
        };
      },
    }),
    "sales.quote.option.remove": operation({
      input: z.object({ id, version, option: z.string().min(1) }),
      undo: "Seçenek silindi",
      run: ({ id: quoteId, version: stored, option: key }) => {
        const quote = draftOf(quoteId, stored);
        if (!quote.options.some((option) => option.key === key))
          notFound(world, "option", "quoteOptionNotFound");
        if (quote.options.length === 1)
          throw serviceError("BLOCKED", world.texts.quoteLastOption, {
            details: { reason: "quoteLastOption" },
          });
        return {
          version: documents.updateDraft(quote.id, quote.version, {
            options: optionsOf(quote).filter((option) => option.key !== key),
            lines: quote.lines
              .filter((line) => line.option !== key)
              .map(inputOf),
          }).version,
        };
      },
    }),
    "sales.quote.option.discussed": operation({
      input: z.object({ id, option: z.string().min(1) }),
      undo: "Konuşulan seçenek işaretlendi",
      run: ({ id: quoteId, option }) => {
        const quote = required(quoteId);
        const state = stateOf(quote);
        if (state !== "draft" && state !== "sent" && state !== "considering")
          throw serviceError("WRONG_STATUS", world.texts.quoteDecided, {
            details: { reason: "quoteDecided" },
          });
        return { version: documents.markDiscussed(quote.id, option).version };
      },
    }),
    "sales.quote.give": operation({
      input: z.object({ id, version }),
      write: true,
      run: ({ id: quoteId, version: stored }) => {
        const quote = draftOf(quoteId, stored);
        requireLines(quote);
        const given = documents.finalize(quote.id, quote.version);
        documents.recordSent(given.id, {
          channel: "print",
          date: world.today(),
        });
        return { id: given.id, number: given.number };
      },
    }),
    "sales.quote.decide": operation({
      input: z.object({
        id,
        decision: z.enum(["considering", "rejected", "lost"]),
        reason: z.string().trim().max(200).optional(),
      }),
      write: true,
      run: ({ id: quoteId, decision, reason }) => {
        const quote = openOf(quoteId);
        if (decision !== "considering" && (reason ?? "") === "")
          throw serviceError("INVALID", world.texts.quoteReason, {
            fields: [{ field: "reason", message: world.texts.quoteReason }],
            details: { reason: "quoteReason" },
          });
        const decided = documents.setOutcome(
          quote.id,
          decision,
          reason === undefined || reason === "" ? null : reason
        );
        return { state: stateOf(decided) };
      },
    }),
    "sales.quote.revise": operation({
      input: z.object({ id }),
      write: true,
      run: ({ id: quoteId }) => {
        const quote = openOf(quoteId);
        const chain = chainOf(quote);
        if ((chain.at(-1) as CommercialDocument).id !== quote.id)
          throw serviceError("CONFLICT", world.texts.quoteRevised, {
            details: { reason: "quoteRevised" },
          });
        return { id: documents.revise(quote.id).id };
      },
    }),
    "sales.quote.compare": operation({
      input: z.object({ id }),
      run: ({ id: quoteId }) => {
        const quote = required(quoteId);
        if (quote.revisionOf === null)
          throw serviceError("WRONG_STATUS", world.texts.quoteFirstRevision, {
            details: { reason: "quoteFirstRevision" },
          });
        const before = required(quote.revisionOf);
        const compared = documents.compareRevisions(before.id, quote.id);
        return {
          before: {
            id: before.id,
            number: before.number,
            revision: before.revisionNo + 1,
          },
          lines: compared.lines,
          grandTotalBefore: compared.grandTotalBefore,
          grandTotalAfter: compared.grandTotalAfter,
          grandTotalDifference: compared.grandTotalDifference,
        };
      },
    }),
    "sales.quote.accept": operation({
      input: z.object({
        id,
        version,
        option: z.string().min(1).optional(),
        type: id,
        object: id.optional(),
        deposit: z
          .object({
            amount: z.number().int().positive(),
            method: z.enum(["cash", "card", "wire_transfer"]),
          })
          .optional(),
      }),
      write: true,
      run: ({
        id: quoteId,
        version: stored,
        option,
        type,
        object,
        deposit,
      }) => {
        let quote = required(quoteId);
        // Accepted on the spot: the draft is given (numbered) first.
        if (quote.finalizedAt === null) {
          quote = draftOf(quoteId, stored);
          requireLines(quote);
          quote = documents.finalize(quote.id, quote.version);
        } else {
          quote = openOf(quoteId);
          if (quote.version !== stored)
            throw serviceError("CONFLICT", world.texts.quoteChanged, {
              details: { reason: "quoteChanged" },
            });
        }
        // A quote has an option at least (its first unless one is named).
        const chosen = option ?? (quote.options[0] as { key: string }).key;
        if (!quote.options.some((each) => each.key === chosen))
          notFound(world, "option", "quoteOptionNotFound");
        const accepted = documents.setOutcome(
          quote.id,
          "accepted",
          null,
          chosen
        );
        const order = call<{ id: string; code: string }>(
          "workorder.work-order:save",
          {
            type,
            account: accepted.accountId,
            ...(object === undefined ? {} : { object }),
            complaint:
              (accepted.note ?? "") === ""
                ? `Teklif ${String(accepted.number)}`
                : `${String(accepted.note)} (Teklif ${String(accepted.number)})`,
          }
        );
        // The quote is the work order's origin (section 4.2 İş emri, "köken").
        db.prepare(
          "UPDATE workorder_work_order SET origin_type = ?, origin_id = ? WHERE id = ?"
        ).run(QUOTE_RECORD, accepted.id, order.id);
        const labour: (typeof accepted.lines)[number][] = [];
        for (const line of accepted.lines) {
          // The engine's quote lines are each an option's, in its price.
          if (line.option !== chosen) continue;
          const card =
            line.item?.type === PRODUCT
              ? product.products.get(line.item.id as never)
              : null;
          const units = line.quantity / ONE;
          if (card?.kind === "service" && Number.isInteger(units)) {
            // A Hizmet brings its parts (ux/oto-servis.md 1.11): once per unit quoted.
            for (let unit = 0; unit < units; unit += 1)
              call("workorder.line.addService", {
                workOrder: order.id,
                service: card.id,
                price: withVat(line.unitPrice, line.vatRate),
              });
            continue;
          }
          if (line.unitCode === HOURS) {
            labour.push(line);
            continue;
          }
          call("workorder.line.add", {
            workOrder: order.id,
            ...(card === null || card === undefined || card.kind === "service"
              ? {}
              : { product: card.id }),
            description: line.description,
            quantity: line.quantity,
            unitPrice: line.unitPrice,
            vatRate: line.vatRate,
          });
        }
        if (labour.length > 0) {
          // The quoted labours are the job's one amount, at its one VAT rate; their words are what
          // is to be done.
          const current = workOrders
            .listLines({ workOrderId: order.id as never })
            .find((line) => line.kind === "labour");
          const vatRate =
            current?.vatRate ?? (labour[0] as { vatRate: number }).vatRate;
          const { workDone } = workOrders.getWorkOrder({
            id: order.id as never,
          }) as { workDone: string };
          call("workorder.labour.save", {
            workOrder: order.id,
            vatRate,
            unitPrice: labour.reduce(
              (sum, line) =>
                sum +
                netOf(
                  withVat(
                    Math.round((line.unitPrice * line.quantity) / ONE),
                    line.vatRate
                  ),
                  vatRate
                ),
              current?.unitPrice ?? 0
            ),
            workDone: [workDone, ...labour.map((line) => line.description)]
              .filter(Boolean)
              .join("\n"),
          });
        }
        const taken =
          deposit === undefined
            ? null
            : call<{ id: string; number: string }>("billing.deposit.take", {
                workOrder: order.id,
                amount: deposit.amount,
                method: deposit.method,
                description: `Kapora · Teklif ${String(accepted.number)}`,
              });
        return {
          workOrder: { id: order.id, code: order.code },
          number: accepted.number,
          deposit: taken,
        };
      },
    }),
  });
};

export { salesOperations };
