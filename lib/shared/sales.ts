import type { TemplateDefinition } from "@handijitcom/doc-template";

/**
 * A quote's state as the screens show it (ux/service-and-work-order.md 3, "Teklif"), from
 * domain-commercial-document's quote: a draft, given to the customer (final, numbered), the
 * customer still thinking it over, accepted, rejected, lost, or replaced by its next revision.
 */
type QuoteState =
  | "draft"
  | "sent"
  | "considering"
  | "accepted"
  | "rejected"
  | "lost"
  | "superseded";

type QuoteTone = "info" | "warning" | "success" | "neutral";

const QUOTE_STATES: Readonly<
  Record<QuoteState, { readonly label: string; readonly tone: QuoteTone }>
> = Object.freeze({
  draft: { label: "Taslak", tone: "neutral" },
  sent: { label: "Gönderildi", tone: "info" },
  considering: { label: "Düşünüyor", tone: "warning" },
  accepted: { label: "Kabul edildi", tone: "success" },
  rejected: { label: "Reddedildi", tone: "neutral" },
  lost: { label: "Kaybedildi", tone: "neutral" },
  superseded: { label: "Yeni sürümü var", tone: "neutral" },
});

/** The states a quote is still open in: a draft, given, or being thought over. */
const OPEN_QUOTE_STATES: readonly QuoteState[] = Object.freeze([
  "draft",
  "sent",
  "considering",
]);

/** domain-commercial-document's limit: a quote has at most four options. */
const QUOTE_OPTION_LIMIT = 4;

/** Why a quote is rejected or lost (teknik servis' ready list); the sector's `sales.lostReasons`. */
const DEFAULT_LOST_REASONS: readonly string[] = Object.freeze([
  "Fiyat yüksek",
  "Yenisini alacak",
  "Başka servis",
  "Vazgeçti",
]);

/**
 * Teklif (`quote`, A4; section 6.4 sales): the company's offer to its customer: its number,
 * revision, day and the day it is valid until, the customer and the subject, then each option's
 * lines and totals (one option prints as the quote's lines), and that it is not an invoice.
 */
const QUOTE_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.quote",
  name: "Teklif",
  kind: "offer",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">01 · MÜŞTERİ</div>
<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">Teklif no</div><div class="hd-field__value">{{quote.number}}</div></div>
<div class="hd-field"><div class="hd-field__label">Sürüm</div><div class="hd-field__value">{{quote.revision}}</div></div>
<div class="hd-field"><div class="hd-field__label">Tarih</div><div class="hd-field__value">{{quote.date | day}}</div></div>
<div class="hd-field"><div class="hd-field__label">Geçerlilik</div><div class="hd-field__value">{{quote.validUntil | day | default:"–"}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{customer.name}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{customer.phone | phone | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Konu</div><div class="hd-field__value hd-text">{{quote.subject | default:"–"}}</div></div>
</div>
{{#each options as option}}
<div class="hd-section">{{option.heading}}</div>
<table class="hd-table">
<thead><tr><th>#</th><th>Açıklama</th><th class="num">Miktar</th><th class="num">Birim fiyat</th><th class="num hd-vat">KDV</th><th class="num">Tutar</th></tr></thead>
<tbody>
{{#each option.lines as line}}
<tr><td>{{line.position}}</td><td>{{line.description}}</td><td class="num">{{line.quantity | quantity:2}}</td><td class="num">{{line.unitPrice | price}}</td><td class="num hd-vat">{{line.vatRate | pct}}</td><td class="num">{{line.amount | money}}</td></tr>
{{/each}}
</tbody>
</table>
<table class="hd-totals">
<tr><td>Ara toplam</td><td class="num">{{option.totals.subtotal | money}}</td></tr>
<tr><td>KDV</td><td class="num">{{option.totals.vatTotal | money}}</td></tr>
<tr><td>Genel toplam (KDV dahil)</td><td class="num">{{option.totals.grandTotal | money}}</td></tr>
</table>
{{/each}}
<p class="hd-note">Bu belge tekliftir, fatura değildir; {{quote.validUntil | day}} tarihine kadar geçerlidir.</p>
{{> footer}}`,
});

export type { QuoteState, QuoteTone };
export {
  DEFAULT_LOST_REASONS,
  OPEN_QUOTE_STATES,
  QUOTE_OPTION_LIMIT,
  QUOTE_STATES,
  QUOTE_TEMPLATE,
};
