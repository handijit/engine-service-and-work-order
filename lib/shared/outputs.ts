import type {
  DocumentChoiceRules,
  TemplateDefinition,
} from "@handijitcom/doc-template";

import { UNBROKEN } from "./paper";

/**
 * The printed outputs built so far (engine document section 6.4): each code's name, the module
 * that owns its data, the record it prints (a polymorphic type) and its layouts, the first the
 * default, and whether it also gives an Excel file (`outputs.excel`; a period report takes its
 * days as `params: { from, to }`). An output with `images` prints the record's photos: main reads them
 * (domain-attachment's `printables`) and hands them in as `params.images`. A label's record is
 * the one its `params.kind` names (`object`, `workOrder`, `item`, `bin`, `part`); a safekeeping
 * slip's layout names its kind after the paper (`A5:release`, `receipt-80:pick`; a pick list's
 * record is its items' ids joined by `,`). The other outputs come with their modules.
 */
const SERVICE_OUTPUTS = Object.freeze({
  "work-order": {
    name: "İş emri",
    module: "workorder",
    record: "workorder.work_order",
    layouts: ["A4"],
  },
  receipt: {
    name: "Tahsilat makbuzu / kapora makbuzu",
    module: "billing",
    record: "treasury.movement",
    layouts: ["A5-landscape", "receipt-80"],
  },
  invoice: {
    name: "Fatura görünümü / dönem faturası dökümü",
    module: "billing",
    record: "commercialdocument.document",
    layouts: ["A4"],
  },
  "purchase-order": {
    name: "Tedarikçi sipariş formu",
    module: "parts",
    record: "commercialdocument.document",
    layouts: ["A4"],
    excel: true,
  },
  "period-report": {
    name: "Servis dökümü",
    module: "billing",
    record: "party.account",
    layouts: ["A4-landscape"],
    excel: true,
  },
  "cash-close": {
    name: "Kasa kapanış tutanağı",
    module: "billing",
    record: "treasury.session",
    layouts: ["A4", "receipt-80"],
  },
  "intake-receipt": {
    name: "Kabul fişi / kabul formu",
    module: "intake",
    record: "workorder.work_order",
    layouts: ["A4", "A5", "receipt-80"],
    images: true,
  },
  "delivery-receipt": {
    name: "Teslim fişi / araç teslim formu",
    module: "intake",
    record: "workorder.work_order",
    layouts: ["A4", "A5", "receipt-80"],
    images: true,
  },
  label: {
    name: "Etiket",
    module: "outputs",
    record: "params.kind",
    layouts: ["label-60x40", "label-40x30", "label-100x50"],
  },
  "safekeeping-receipt": {
    name: "Emanet fişi / saklama teslim fişi / hazırlık listesi",
    module: "safekeeping",
    record: "safekeeping.item",
    layouts: [
      "A5",
      "receipt-80",
      "A5:release",
      "receipt-80:release",
      "A5:pick",
      "receipt-80:pick",
    ],
  },
  "service-report": {
    name: "Servis raporu",
    module: "workorder",
    record: "workorder.work_order",
    layouts: ["A4"],
  },
  comparison: {
    name: "Onarım özeti (öncesi ve sonrası)",
    module: "attachments",
    record: "workorder.work_order",
    layouts: ["A4"],
    images: true,
  },
  "commission-statement": {
    name: "Prim dökümü",
    module: "commission",
    record: "commission.period",
    layouts: ["A4"],
  },
  "staff-statement": {
    name: "Hesap dökümü",
    module: "personnel",
    record: "employee.staff",
    layouts: ["A4"],
  },
  "account-statement": {
    name: "Hesap dökümü (müşteri)",
    module: "billing",
    record: "party.account",
    layouts: ["A4"],
    excel: true,
  },
  "supplier-statement": {
    name: "Hesap dökümü (tedarikçi)",
    module: "parts",
    record: "party.account",
    layouts: ["A4"],
    excel: true,
  },
  "call-list": {
    name: "Arama listesi (hatırlatma)",
    module: "recall",
    record: "params.filter",
    layouts: ["A4"],
  },
  proforma: {
    name: "Proforma fatura",
    module: "billing",
    record: "commercialdocument.document",
    layouts: ["A4"],
  },
  quote: {
    name: "Teklif",
    module: "sales",
    record: "commercialdocument.document",
    layouts: ["A4"],
  },
  "external-dispatch": {
    name: "Dış servis sevk fişi",
    module: "workorder",
    record: "service.external_job",
    layouts: ["A5"],
  },
  "brand-claims": {
    name: "Marka hakediş dökümü",
    module: "warranty",
    record: "service.brand",
    layouts: ["A4-landscape"],
    excel: true,
  },
  "field-form": {
    name: "Saha formu",
    module: "field",
    record: "workorder.work_order",
    layouts: ["A4"],
  },
  "day-list": {
    name: "Günlük iş listesi",
    module: "field",
    record: "scheduling.resource",
    layouts: ["A4"],
  },
  "installation-report": {
    name: "Kurulum tutanağı",
    module: "field",
    record: "workorder.work_order",
    layouts: ["A4"],
  },
} as const);

type ServiceOutputCode = keyof typeof SERVICE_OUTPUTS;

/**
 * What each printout does with the company's document choices (Ayarlar, ORTAK §15); unsaid, the logo,
 * the phone and the note are the company's to choose and the rest is always printed. The slips given
 * to the customer keep the firm's phone; a VAT column may go only from what is not an invoice (its
 * totals keep the VAT); the slips' signature boxes are the law's (Satış Sonrası Hizmetler Yönetmeliği
 * art. 11), so no choice leaves them out.
 */
const DOCUMENT_RULES: Readonly<
  Partial<Record<ServiceOutputCode, DocumentChoiceRules>>
> = Object.freeze({
  "work-order": { vat: "on" },
  "intake-receipt": { signs: "always", photos: "on" },
  "delivery-receipt": { signs: "always", phone: "always" },
  "service-report": { signs: "always", phone: "always" },
  "safekeeping-receipt": { signs: "always" },
  proforma: { vat: "on" },
  quote: { vat: "on" },
});

/** An object's number, its own box: a device taken in without one prints none. */
const CODE_FIELD = `<div class="hd-field hd-field--accent{{#if object.meterLabel}}{{#if skipsEmpty}}{{#if object.meter}}{{else}} hd-field--2{{/if}}{{/if}}{{else}}{{#if object.kind}}{{else}} hd-field--2{{/if}}{{/if}}"><div class="hd-field__label">{{object.codeLabel | default:"Kimlik no"}}</div><div class="hd-field__value">{{object.code | default:"–"}}</div></div>`;
const CODE_BOX = `{{#if object.code}}${CODE_FIELD}{{else}}{{#if skipsEmpty}}{{else}}${CODE_FIELD}{{/if}}{{/if}}`;

/**
 * An object's block: its identity under its own name ("Plaka" 34 ORN 100, the outputs module's
 * object card), what `more` adds, the document's meter reading beside it (on a roll two stand in a
 * row), and its make and model in one box.
 */
const objectBoxes = (more = ""): string => `<div class="hd-boxes">
${CODE_BOX}${more}
{{#if object.meterLabel}}{{#if object.meter}}<div class="hd-field"><div class="hd-field__label">{{object.meterLabel}}</div><div class="hd-field__value">{{object.meter.value | number}} {{object.meter.unit}}</div></div>{{else}}{{#if skipsEmpty}}{{else}}<div class="hd-field"><div class="hd-field__label">{{object.meterLabel}}</div><div class="hd-field__value">–</div></div>{{/if}}{{/if}}{{/if}}
<div class="hd-field hd-field--2"><div class="hd-field__label">Marka ve model</div><div class="hd-field__value">{{object.name | default:"–"}}</div></div>
</div>`;
const OBJECT_BOXES = objectBoxes();

/** A device's kind ("Telefon"), on the slips given; a vehicle has none. */
const KIND_BOX = `
{{#if object.kind}}<div class="hd-field"><div class="hd-field__label">Cins</div><div class="hd-field__value">{{object.kind}}</div></div>{{/if}}`;

/**
 * The phone's box on a slip: the whole row when neither the slip's day nor an address follows it; on a
 * roll, where the address has a row of its own, whenever the day does not.
 */
const ALONE = `hd-field{{#if issuedOn}}{{else}} hd-slip-phone{{#if customer.address}}{{else}} hd-field--4{{/if}}{{/if}}`;
/** The same on a slip that never prints the address. */
const ALONE_WITHOUT_ADDRESS = `hd-field{{#if issuedOn}}{{else}} hd-slip-phone hd-field--4{{/if}}`;

const SLIP_OBJECT = objectBoxes(KIND_BOX);

/**
 * What a job comes to: its one total (`orderData`'s `totals`); the VAT is written apart only where
 * it was said to come on top of the prices (Teslim et, "KDV dahil" off).
 */
/** The lines' sum, what is let off and the whole; a slip an earlier version kept says "İndirim". */
const JOB_TOTAL = `{{#if totals.discount}}
<tr><td>Ara toplam</td><td class="num">{{totals.before | money}}</td></tr>
{{#if totals.letOff}}
<tr><td>{{totals.discountName}}</td><td class="num">{{totals.letOff | money}}</td></tr>{{else}}
<tr><td>İndirim</td><td class="num">{{totals.discount | money}}</td></tr>{{/if}}{{/if}}
{{#if isVatOnTop}}{{#if totals.discount}}{{else}}
<tr><td>Toplam</td><td class="num">{{totals.net | money}}</td></tr>{{/if}}
<tr><td>KDV</td><td class="num">{{totals.vat | money}}</td></tr>
<tr><td>Genel toplam</td><td class="num">{{totals.gross | money}}</td></tr>
{{else}}
<tr><td>Toplam</td><td class="num">{{totals.gross | money}}</td></tr>
{{/if}}`;

/**
 * What was paid for the job itself and what is left of it, under its total: only this job's money,
 * never the customer's other debts (they are on the account statement). The data's `money` is the
 * `workorder` module's; `own` is the customer's part of a job another pays for too.
 */
const JOB_MONEY = `{{#if money}}{{#if money.note}}
<tr><td colspan="2">{{money.note}}</td></tr>{{/if}}{{#if money.isShared}}
<tr><td>Müşterinin payı</td><td class="num">{{money.own | money}}</td></tr>{{/if}}{{#if money.received}}
<tr><td>Ödenen</td><td class="num">{{money.received | money}}</td></tr>{{/if}}{{#if money.toReturn}}
<tr><td>Geri verilecek</td><td class="num">{{money.toReturn | money}}</td></tr>{{else}}{{#if money.isOwed}}
<tr><td>Kalan</td><td class="num">{{money.remaining | money}}</td></tr>{{/if}}{{/if}}{{/if}}`;

/**
 * The customer's account on a slip an earlier version kept as it was given ("Önceki borcunuz + Bu
 * belge − Ödenen = Toplam borcunuz"): it prints again as it was; a slip of today has no such data.
 */
const ACCOUNT_LINE = `{{#if account}}
<table class="hd-totals hd-account">
<tr><td>Önceki borcunuz</td><td class="num">{{account.previous}}</td></tr>
<tr><td>Bu belge</td><td class="num">{{account.document}}</td></tr>
{{#if account.paid}}<tr><td>Ödenen</td><td class="num">{{account.paid}}</td></tr>{{/if}}
<tr><td>Toplam borcunuz</td><td class="num">{{account.total}}</td></tr>
</table>
<p class="hd-note">{{#if account.paid}}Önceki borcunuz + Bu belge − Ödenen = Toplam borcunuz{{else}}Önceki borcunuz + Bu belge = Toplam borcunuz{{/if}}</p>
{{/if}}`;

/**
 * The totals of a printout stand whole and never alone on a page: the last line of the table above
 * goes over with them. On a roll a slip's phone fills the row it is alone in.
 */
const TOTALS_CSS = `.hd-total-block { break-inside: avoid; break-before: avoid; }
.hd-table:has(+ .hd-total-block) { break-after: avoid; }
.hd-table:has(+ .hd-total-block) tr:last-child { break-before: avoid; break-after: avoid; }
.hd-doc--receipt .hd-slip-phone { grid-column: span 2; }`;

/**
 * The boxes a slip is signed in on paper, always printed and empty: the program takes no signature on
 * the screen. They stand in one block with what is signed, so they never go over to a page alone.
 */
const SIGNATURE_BOXES = `<div class="hd-signs">
<div><span class="hd-sign__title">Teslim eden</span></div>
<div><span class="hd-sign__title">Teslim alan</span></div>
</div>`;

/** What was told, found and done of a job, each only when it is written. */
const JOB_TEXTS = [
  ["complaint", "Şikâyet"],
  ["finding", "Tespit"],
  ["workDone", "Yapılan işler"],
]
  .map(
    ([field, label]) => `
{{#if workOrder.${field as string}}}<div class="hd-field hd-field--4"><div class="hd-field__label">${label as string}</div><div class="hd-field__value hd-text">{{workOrder.${field as string}}}</div></div>{{/if}}`
  )
  .join("");

/**
 * İş emri (`work-order`, A4): the engine's own template in `@handijitcom/document-theme`'s look
 * (its letterhead, section bars, field boxes, line table and totals; the shop's own paper, not
 * signed; only the company's identity is printed, ORTAK §15). Its data is the `workorder` module's.
 */
const WORK_ORDER_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.work-order",
  name: "İş emri",
  kind: "work_order",
  paper: "A4",
  css: TOTALS_CSS,
  source: `{{> letterhead}}
<div class="hd-section">01 · MÜŞTERİ</div>
<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">{{workOrder.term}} no</div><div class="hd-field__value">{{workOrder.code}}</div></div>
<div class="hd-field"><div class="hd-field__label">Tarih</div><div class="hd-field__value">{{workOrder.openedOn | day}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Tür</div><div class="hd-field__value">{{workOrder.type}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{customer.name}}</div></div>
{{#if customer.phone}}<div class="hd-field"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{customer.phone | phone}}</div></div>{{/if}}
</div>
{{#if object}}
<div class="hd-section">02 · {{terms.object | upper}}</div>
${OBJECT_BOXES}
{{/if}}
{{#if hasTexts}}<div class="hd-section">{{#if object}}03{{else}}02{{/if}} · ŞİKÂYET VE YAPILAN İŞLER</div>
<div class="hd-boxes">${JOB_TEXTS}
</div>{{/if}}
<div class="hd-section">{{#if hasTexts}}{{#if object}}04{{else}}03{{/if}}{{else}}{{#if object}}03{{else}}02{{/if}}{{/if}} · KALEMLER</div>
<table class="hd-table">
<thead><tr><th>#</th><th>Açıklama</th><th class="num">Miktar</th><th class="num">Fiyat</th><th class="num">Tutar</th></tr></thead>
<tbody>
{{#each lines as line}}
<tr><td>{{@number}}</td><td>{{line.description}}</td><td class="num">{{line.quantity | quantity:2}}</td><td class="num">{{line.unitPrice | price}}</td><td class="num">{{line.net | money}}</td></tr>
{{else}}
<tr><td colspan="5" class="hd-muted">Kalem yok.</td></tr>
{{/each}}
</tbody>
</table>
<div class="hd-total-block">
<table class="hd-totals">
${JOB_TOTAL}
${JOB_MONEY}
</table>
</div>
{{> payment}}
{{> footer}}`,
});

/** The day a slip is given, when it is not the day of the intake. */
const ISSUED_BOX = `
{{#if issuedOn}}<div class="hd-field"><div class="hd-field__label">Fiş tarihi</div><div class="hd-field__value">{{issuedOn | day}}</div></div>{{/if}}`;

/** The customer's address, on a slip that needs it, when one is on record. */
const ADDRESS_BOX = `
{{#if customer.address}}<div class="hd-field hd-field--3"><div class="hd-field__label">Adres</div><div class="hd-field__value hd-text">{{customer.address}}</div></div>{{/if}}`;

/** The customer's block of a work order's printouts, with its object's. */
const customerBoxes = (
  more = "",
  object = OBJECT_BOXES,
  dayLabel = "Tarih",
  phone = "hd-field"
): string =>
  `<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">{{workOrder.term}} no</div><div class="hd-field__value">{{workOrder.code}}</div></div>
<div class="hd-field"><div class="hd-field__label">${dayLabel}</div><div class="hd-field__value">{{workOrder.openedOn | day}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{customer.name}}</div></div>
<div class="${phone}"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{customer.phone | phone | default:"–"}}</div></div>${more}
</div>
{{#if object}}${object}{{/if}}`;
const CUSTOMER_BOXES = customerBoxes();

/**
 * The photos of a printout, two by two, each whole in its own ratio with its angle under it
 * (document-theme's photo block; the ID card's portrait box cropped a landscape shot, N16).
 */
const PHOTOS = `{{#if photos}}
<div class="hd-photos">
{{#each photos as photo}}
<figure class="hd-photo"><img class="hd-photo__image" src="{{photo.image | image}}"><figcaption class="hd-photo__caption">{{photo.label}}</figcaption></figure>
{{/each}}
</div>
{{/if}}`;

/** A template for each paper of an output, one source. */
const onPapers = (
  key: string,
  name: string,
  kind: TemplateDefinition["kind"],
  papers: readonly string[],
  source: string
): Readonly<Record<string, TemplateDefinition>> =>
  Object.freeze(
    Object.fromEntries(
      papers.map((paper, index) => [
        paper,
        Object.freeze({
          key: index === 0 ? key : `${key}-${paper.toLowerCase()}`,
          name,
          kind,
          paper: paper as TemplateDefinition["paper"],
          css: TOTALS_CSS,
          source,
        }),
      ])
    )
  );

/**
 * Kabul fişi (`intake-receipt`, A4, A5, 80 mm): the order, the customer, the object with its
 * kilometre, the work type and the complaint (ux/oto-servis.md 1.5: no fuel, no pre-checks; the
 * complaint's category is only on a slip an earlier version gave), the photos, the declaration with the signature boxes
 * and the order's number as a QR code.
 */
const INTAKE_RECEIPT_TEMPLATES = onPapers(
  "service.intake-receipt",
  "Kabul fişi",
  "receipt",
  ["A4", "A5", "receipt-80"],
  `{{> letterhead}}
${customerBoxes(ISSUED_BOX, SLIP_OBJECT, "Kabul tarihi", ALONE_WITHOUT_ADDRESS)}
<div class="hd-section">ŞİKÂYET VE KABUL</div>
<div class="hd-boxes">
<div class="hd-field hd-field--{{#if skipsEmpty}}4{{else}}2{{/if}}"><div class="hd-field__label">İş türü</div><div class="hd-field__value">{{workOrder.type | default:"–"}}</div></div>{{#if skipsEmpty}}{{else}}
<div class="hd-field hd-field--2"><div class="hd-field__label">Şikâyet kategorisi</div><div class="hd-field__value">{{complaintCategory | default:"–"}}</div></div>{{/if}}
{{#if workOrder.complaint}}<div class="hd-field hd-field--4"><div class="hd-field__label">Şikâyet</div><div class="hd-field__value hd-text">{{workOrder.complaint}}</div></div>{{else}}{{#if skipsEmpty}}{{else}}<div class="hd-field hd-field--4"><div class="hd-field__label">Şikâyet</div><div class="hd-field__value hd-text">–</div></div>{{/if}}{{/if}}
</div>
${PHOTOS}
<div class="hd-keep">
<div class="hd-center"><img class="hd-code" src="{{workOrder.code | qr}}"></div>
<p class="hd-note">{{declaration}}</p>
${SIGNATURE_BOXES}
</div>
{{> footer}}`
);

/** The labour on a slip: its names and what it comes to, a model price's with its support period. */
const WORKS_TABLE = `<div class="hd-section">İŞÇİLİK</div>
<table class="hd-table">
<thead><tr><th>Yapılan iş</th>{{#if showServiceQuality}}<th>Kalite</th>{{/if}}{{#if showServiceSupport}}<th class="num">Destek (gün)</th>{{/if}}<th class="num">Tutar</th></tr></thead>
<tbody>
{{#each works as work}}
<tr><td>{{work.description}}</td>{{#if showServiceQuality}}<td>{{work.className | default:"–"}}</td>{{/if}}{{#if showServiceSupport}}<td class="num">{{work.supportDays | default:"–"}}</td>{{/if}}<td class="num">{{work.net | money}}</td></tr>
{{/each}}
</tbody>
</table>`;

/**
 * The work on a slip an earlier version gave, printed again as it was: its services, a row each,
 * with the labour's list beside them.
 */
const workTable = (
  section: string,
  heading: string,
  lists: readonly string[]
): string => `<div class="hd-section">${section}</div>
<table class="hd-table">
<thead><tr><th>${heading}</th><th class="num">Miktar</th>{{#if showServiceQuality}}<th>Kalite</th>{{/if}}{{#if showServiceSupport}}<th class="num">Destek (gün)</th>{{/if}}{{#if showPrice}}<th class="num">Fiyat</th>{{/if}}{{#if amounts}}<th class="num">Tutar</th>{{/if}}</tr></thead>
<tbody>
${lists
  .map(
    (list) => `{{#each ${list} as service}}
<tr><td>{{service.description}}</td><td class="num">{{service.quantity | quantity:2}}</td>{{#if showServiceQuality}}<td>{{service.className | default:"–"}}</td>{{/if}}{{#if showServiceSupport}}<td class="num">{{service.supportDays | default:"–"}}</td>{{/if}}{{#if showPrice}}<td class="num">{{service.unitPrice | price}}</td>{{/if}}{{#if amounts}}<td class="num">{{service.net | money}}</td>{{/if}}</tr>
{{/each}}`
  )
  .join("\n")}
</tbody>
</table>`;

/**
 * Teslim fişi (`delivery-receipt`, A4, A5, 80 mm): the customer with the address, the complaint and
 * the finding and the work done (each only when written; `repair` is a slip's from before the
 * services had lines), the labour and the parts changed with their support days and what each
 * comes to, the totals in a block of their own (the parts, the labour and their sum;
 * a kept slip without `amounts` or `showPrice` is printed as it was given), who took the object and the signature
 * boxes.
 */
const DELIVERY_RECEIPT_TEMPLATES = onPapers(
  "service.delivery-receipt",
  "Teslim fişi",
  "receipt",
  ["A4", "A5", "receipt-80"],
  `{{> letterhead}}
${customerBoxes(ISSUED_BOX + ADDRESS_BOX, SLIP_OBJECT, "Kabul tarihi", ALONE)}
{{#if hasReport}}<div class="hd-section">ŞİKÂYET VE TESPİT</div>
<div class="hd-boxes">
{{#if workOrder.complaint}}<div class="hd-field hd-field--4"><div class="hd-field__label">Şikâyet</div><div class="hd-field__value hd-text">{{workOrder.complaint}}</div></div>{{/if}}
{{#if workOrder.finding}}<div class="hd-field hd-field--4"><div class="hd-field__label">Tespit</div><div class="hd-field__value hd-text">{{workOrder.finding}}</div></div>{{/if}}
</div>{{/if}}
{{#if workOrder.workDone}}<div class="hd-section">YAPILAN İŞLER</div>
<div class="hd-boxes"><div class="hd-field hd-field--4"><div class="hd-field__value hd-text">{{workOrder.workDone}}</div></div>{{#if repair}}
<div class="hd-field hd-field--2"><div class="hd-field__label">Kalite</div><div class="hd-field__value">{{repair.className}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Destek (gün)</div><div class="hd-field__value">{{repair.supportDays | default:"–"}}</div></div>{{/if}}</div>{{/if}}
{{#if works}}${WORKS_TABLE}{{else}}{{#if hasLabour}}${workTable("HİZMETLER VE İŞÇİLİK", "Yapılan iş", ["services", "labours"])}{{else}}{{#if hasServices}}${workTable("HİZMETLER", "Hizmet", ["services"])}{{/if}}{{/if}}{{/if}}
{{#if hasParts}}<div class="hd-section">DEĞİŞEN {{terms.parts | upper}}</div>
<table class="hd-table">
<thead><tr><th>{{terms.part}}</th><th class="num">Miktar</th>{{#if showQuality}}<th>Kalite</th>{{/if}}{{#if showSupport}}<th class="num">Destek (gün)</th>{{/if}}{{#if showPrice}}<th class="num">Fiyat</th>{{/if}}{{#if amounts}}<th class="num">Tutar</th>{{/if}}</tr></thead>
<tbody>
{{#each parts as part}}
<tr><td>{{part.description}}</td><td class="num">{{part.quantity | quantity:2}}</td>{{#if showQuality}}<td>{{part.className | default:"–"}}</td>{{/if}}{{#if showSupport}}<td class="num">{{part.supportDays | default:"–"}}</td>{{/if}}{{#if showPrice}}<td class="num">{{part.unitPrice | price}}</td>{{/if}}{{#if amounts}}<td class="num">{{part.net | money}}</td>{{/if}}</tr>
{{/each}}
</tbody>
</table>{{/if}}
<div class="hd-total-block">
<div class="hd-section">TUTAR</div>
<table class="hd-totals">
{{#if amounts}}{{#if amounts.parts}}<tr><td>{{terms.parts}}</td><td class="num">{{amounts.parts | money}}</td></tr>{{/if}}
{{#if works}}{{#if worksNet}}<tr><td>İşçilik</td><td class="num">{{worksNet | money}}</td></tr>{{/if}}{{else}}{{#if amounts.services}}<tr><td>Hizmetler</td><td class="num">{{amounts.services | money}}</td></tr>{{/if}}
{{#if amounts.labour}}<tr><td>İşçilik</td><td class="num">{{amounts.labour | money}}</td></tr>{{/if}}{{/if}}{{/if}}
${JOB_TOTAL}
${JOB_MONEY}
</table>
<div class="hd-boxes">
<div class="hd-field {{#if skipsEmpty}}{{#if handedTo}}hd-field--2{{else}}hd-field--4{{/if}}{{else}}hd-field--2{{/if}}"><div class="hd-field__label">Teslim tarihi</div><div class="hd-field__value">{{deliveredAt | datetime | default:"–"}}</div></div>
{{#if handedTo}}<div class="hd-field hd-field--2"><div class="hd-field__label">Teslim alan</div><div class="hd-field__value">{{handedTo}}</div></div>{{else}}{{#if skipsEmpty}}{{else}}<div class="hd-field hd-field--2"><div class="hd-field__label">Teslim alan</div><div class="hd-field__value">–</div></div>{{/if}}{{/if}}
</div>
${ACCOUNT_LINE}
${SIGNATURE_BOXES}
</div>
{{> payment}}
{{> footer}}`
);

/**
 * Etiket (`label`, 60×40, 40×30, 100×50): one label of a record (an object, a work order's key
 * tag, a kept item, a bin, a part) with its bar code; the owner module gives its fields.
 */
const LABEL_TEMPLATES = onPapers(
  "service.label",
  "Etiket",
  "label",
  ["label-60x40", "label-40x30", "label-100x50"],
  `<div class="hd-label">
<div class="hd-label__title">{{title}}</div>
<div class="hd-label__text">{{text}}</div>
<div class="hd-label__code"><img src="{{code | barcode}}"></div>
<div class="hd-label__meta"><span>{{meta}}</span><span>{{code}}</span></div>
</div>`
);

/**
 * Servis raporu (`service-report`, A4): what was found and done, the parts and the labour, the
 * forms' measurements and the signature boxes.
 */
const SERVICE_REPORT_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.service-report",
  name: "Servis raporu",
  kind: "report",
  paper: "A4",
  css: TOTALS_CSS,
  source: `{{> letterhead}}
${customerBoxes(ADDRESS_BOX)}
{{#if hasTexts}}<div class="hd-section">TESPİT VE YAPILAN İŞLER</div>
<div class="hd-boxes">${JOB_TEXTS}
</div>{{/if}}
<div class="hd-section">{{terms.part | upper}} VE İŞÇİLİK</div>
<table class="hd-table">
<thead><tr><th>Kalem</th><th class="num">Miktar</th><th class="num">Fiyat</th><th class="num">Tutar</th></tr></thead>
<tbody>
{{#each lines as line}}
<tr><td>{{line.description}}</td><td class="num">{{line.quantity | quantity:2}}</td><td class="num">{{line.unitPrice | price}}</td><td class="num">{{line.net | money}}</td></tr>
{{else}}
<tr><td colspan="4" class="hd-muted">Kalem yok.</td></tr>
{{/each}}
</tbody>
</table>
<div class="hd-total-block">
<table class="hd-totals">
${JOB_TOTAL}
</table>
{{#if answers}}<div class="hd-section">ÖLÇÜMLER</div>
<div class="hd-boxes">
{{#each answers as answer}}
<div class="hd-field"><div class="hd-field__label">{{answer.label}}</div><div class="hd-field__value">{{answer.value}}</div></div>
{{/each}}
</div>{{/if}}
${SIGNATURE_BOXES}
</div>
{{> footer}}`,
});

/** Onarım özeti (`comparison`, A4): the intake and delivery photos side by side, by angle. */
const COMPARISON_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.comparison",
  name: "Onarım özeti",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
${CUSTOMER_BOXES}
<div class="hd-section">ÖNCESİ VE SONRASI</div>
{{#each pairs as pair}}
<div class="hd-photos hd-keep">
<figure class="hd-photo"><img class="hd-photo__image" src="{{pair.before | image}}"><figcaption class="hd-photo__caption">{{pair.label}} · öncesi</figcaption></figure>
<figure class="hd-photo"><img class="hd-photo__image" src="{{pair.after | image}}"><figcaption class="hd-photo__caption">{{pair.label}} · sonrası</figcaption></figure>
</div>
{{else}}
<p class="hd-muted">Eşleşen fotoğraf yok.</p>
{{/each}}
{{> footer}}`,
});

/**
 * Arama listesi (`call-list`, A4): the recall rows to call (`recall.callList.print`); its record is any text, its `params` the list's filter.
 */
const CALL_LIST_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.call-list",
  name: "Arama listesi",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">ARANACAK MÜŞTERİLER</div>
<table class="hd-table">
<thead><tr><th>#</th><th>Müşteri</th><th>Telefon</th><th>Konu</th><th>Gün</th><th>Not</th></tr></thead>
<tbody>
{{#each rows as row}}
<tr><td>{{row.position}}</td><td>{{row.account}}</td><td class="hd-mono" ${UNBROKEN}>{{row.phone | phone | default:"–"}}</td><td>{{row.title}}</td><td>{{row.dueOn | day}}</td><td></td></tr>
{{else}}
<tr><td colspan="6" class="hd-muted">Aranacak satır yok.</td></tr>
{{/each}}
</tbody>
</table>
<p class="hd-note">Aramada randevu verilirse listede işaretleyin.</p>
{{> footer}}`,
});

/**
 * Personel hesap dökümü (`staff-statement`, A4): a person's account for a month (`params.month`)
 * or from the start: what was carried in, each movement with the running remaining (kalan
 * alacak), and the month's entitlement, payments and the business's staff costs.
 */
const STAFF_STATEMENT_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.staff-statement",
  name: "Hesap dökümü",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">01 · PERSONEL</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">Ad soyad</div><div class="hd-field__value">{{person.name}}</div></div>
<div class="hd-field"><div class="hd-field__label">Görev</div><div class="hd-field__value">{{person.title | default:"–"}}</div></div>
<div class="hd-field"><div class="hd-field__label">Aylık net maaş</div><div class="hd-field__value">{{person.monthlySalary | money}}</div></div>
<div class="hd-field hd-field--key"><div class="hd-field__label">Dönem</div><div class="hd-field__value">{{period}}</div></div>
</div>
<div class="hd-section">02 · HAREKETLER</div>
<table class="hd-table">
<thead><tr><th>Gün</th><th>Hareket</th><th>Açıklama</th><th class="num">Tutar</th><th class="num">Kalan alacak</th></tr></thead>
<tbody>
<tr><td></td><td>Devreden</td><td></td><td class="num"></td><td class="num">{{opening | money}}</td></tr>
{{#each rows as row}}
<tr><td>{{row.date | day}}</td><td>{{row.kindLabel}}</td><td>{{row.description | default:"–"}}</td><td class="num">{{row.signed | money}}</td><td class="num">{{row.remaining | money}}</td></tr>
{{else}}
<tr><td colspan="8" class="hd-muted">Bu dönemde hareket yok.</td></tr>
{{/each}}
</tbody>
</table>
<table class="hd-totals">
<tr><td>Hak edilen</td><td class="num">{{totals.entitlement | money}}</td></tr>
<tr><td>Ödenen</td><td class="num">{{totals.paid | money}}</td></tr>
<tr><td>{{remainingLabel}}</td><td class="num">{{remainingAmount | money}}</td></tr>
{{#if totals.businessExpenses}}<tr><td>İşletmenin personel masrafı</td><td class="num">{{totals.businessExpenses | money}}</td></tr>{{/if}}
</table>
{{#if totals.businessExpenses}}<p class="hd-note">İşletmenin personel için yaptığı masraf kalan alacağı değiştirmez.</p>{{/if}}
{{> footer}}`,
});

/**
 * Müşteri hesap dökümü (`account-statement`, A4 and Excel): a customer's account for a range
 * (`params.from`, `params.to`) or from the start: the balance carried in, each movement (its
 * work order, invoice, collection or devir) with what is owed after it ("Kalan borç", in words),
 * and the range's totals.
 */
const ACCOUNT_STATEMENT_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.account-statement",
  name: "Hesap dökümü",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">01 · MÜŞTERİ</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{customer.name}}</div></div>
<div class="hd-field"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{customer.phone | phone | default:"–"}}</div></div>
<div class="hd-field hd-field--key"><div class="hd-field__label">Dönem</div><div class="hd-field__value">{{period}}</div></div>
</div>
<div class="hd-section">02 · HAREKETLER</div>
<table class="hd-table">
<thead><tr><th>Tarih</th><th>Tür</th><th>No</th><th>{{aboutLabel}}</th><th>Açıklama</th><th class="num">Tutar</th><th class="num">Ödenen</th><th class="num">Kalan borç</th></tr></thead>
<tbody>
{{#if isCarried}}<tr><td></td><td colspan="4">Devreden</td><td class="num"></td><td class="num"></td><td class="num">{{opening}}</td></tr>{{/if}}
{{#each rows as row}}
<tr><td>{{row.date | day}}</td><td>{{row.type}}</td><td ${UNBROKEN}>{{row.no}}</td><td ${UNBROKEN}>{{row.plate}}</td><td>{{row.description}}</td><td class="num">{{#if row.debit}}{{row.debit | money}}{{/if}}</td><td class="num">{{#if row.credit}}{{row.paid | money}}{{/if}}</td><td class="num">{{row.balance}}</td></tr>
{{else}}
<tr><td colspan="8" class="hd-muted">Bu dönemde hareket yok.</td></tr>
{{/each}}
</tbody>
</table>
<table class="hd-totals">
<tr><td>Borç toplamı</td><td class="num">{{totals.debit | money}}</td></tr>
<tr><td>Ödenen toplamı</td><td class="num">{{totals.credit | money}}</td></tr>
<tr><td>{{closingLabel}}</td><td class="num">{{closing}}</td></tr>
</table>
{{> payment}}
{{> footer}}`,
});

/**
 * Tedarikçi hesap dökümü (`supplier-statement`, A4 and Excel): what the shop owes a supplier over a
 * range: what was carried in, the goods received, what was paid (below zero) and what is left after
 * each. Nobody pays by it: it carries no bank account.
 */
const SUPPLIER_STATEMENT_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.supplier-statement",
  name: "Tedarikçi hesap dökümü",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">01 · TEDARİKÇİ</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">Tedarikçi</div><div class="hd-field__value">{{customer.name}}</div></div>
<div class="hd-field"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{customer.phone | phone | default:"–"}}</div></div>
<div class="hd-field hd-field--key"><div class="hd-field__label">Dönem</div><div class="hd-field__value">{{period}}</div></div>
</div>
<div class="hd-section">02 · HAREKETLER</div>
<table class="hd-table">
<thead><tr><th>Tarih</th><th>Tür</th><th>No</th><th>Açıklama</th><th class="num">Tutar</th><th class="num">Ödenen</th><th class="num">Kalan</th></tr></thead>
<tbody>
{{#if isCarried}}<tr><td></td><td colspan="3">Devreden</td><td class="num"></td><td class="num"></td><td class="num">{{owed.opening | money}}</td></tr>{{/if}}
{{#each owed.rows as row}}
<tr><td>{{row.date | day}}</td><td>{{row.type}}</td><td ${UNBROKEN}>{{row.no}}</td><td>{{row.description}}</td><td class="num">{{#if row.bought}}{{row.bought | money}}{{/if}}</td><td class="num">{{#if row.paid}}{{row.paid | money}}{{/if}}</td><td class="num">{{row.left | money}}</td></tr>
{{else}}
<tr><td colspan="7" class="hd-muted">Bu dönemde hareket yok.</td></tr>
{{/each}}
</tbody>
</table>
<table class="hd-totals">
<tr><td>Alınan mal toplamı</td><td class="num">{{owed.bought | money}}</td></tr>
<tr><td>Ödenen toplamı</td><td class="num">{{owed.paid | money}}</td></tr>
<tr><td>Kalan borcumuz</td><td class="num">{{owed.closing | money}}</td></tr>
</table>
{{> footer}}`,
});

/**
 * Proforma fatura (`proforma`, A4; ux/oto-servis.md 1.2): a work order's counted lines offered to
 * its customer before the work is invoiced, domain-commercial-document's `proforma` (it posts no
 * debt: the debt is the work order's lines). The customer, the object, the lines, the totals with
 * VAT, the day it is valid until and "Bu belge fatura değildir". Its data is the package's print
 * data with the work order's code and its object.
 */
const PROFORMA_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.proforma",
  name: "Proforma fatura",
  kind: "offer",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">01 · MÜŞTERİ</div>
<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">Proforma no</div><div class="hd-field__value">{{facts.number | default:"–"}}</div></div>
<div class="hd-field"><div class="hd-field__label">Tarih</div><div class="hd-field__value">{{facts.date | day}}</div></div>
<div class="hd-field"><div class="hd-field__label">Geçerlilik</div><div class="hd-field__value">{{facts.validUntil | day}}</div></div>
<div class="hd-field"><div class="hd-field__label">{{workOrder.term}} no</div><div class="hd-field__value">{{workOrder.code}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{party.name}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{party.phone | phone | default:"–"}}</div></div>
</div>
{{#if object}}
<div class="hd-section">02 · {{terms.object | upper}}</div>
${OBJECT_BOXES}
{{/if}}
<div class="hd-section">{{#if object}}03{{else}}02{{/if}} · KALEMLER</div>
<table class="hd-table">
<thead><tr><th>#</th><th>Açıklama</th><th class="num">Miktar</th><th class="num">Fiyat</th><th class="num">Tutar</th></tr></thead>
<tbody>
{{#each lines as line}}
<tr><td>{{line.number}}</td><td>{{line.name}}</td><td class="num">{{line.quantity | quantity:2}}</td><td class="num">{{line.unitPrice | price}}</td><td class="num">{{line.amount | money}}</td></tr>
{{/each}}
</tbody>
</table>
<table class="hd-totals">
{{#each breakdown as row}}<tr><td>{{row.label}}</td><td class="num">{{row.amount | money}}</td></tr>
{{/each}}
</table>
<p class="hd-note">Bu belge fatura değildir. {{facts.validUntil | day}} tarihine kadar geçerlidir.</p>
{{> payment}}
{{> footer}}`,
});

export type { ServiceOutputCode };
export {
  DOCUMENT_RULES,
  ACCOUNT_LINE,
  ACCOUNT_STATEMENT_TEMPLATE,
  CALL_LIST_TEMPLATE,
  COMPARISON_TEMPLATE,
  DELIVERY_RECEIPT_TEMPLATES,
  INTAKE_RECEIPT_TEMPLATES,
  LABEL_TEMPLATES,
  PROFORMA_TEMPLATE,
  SERVICE_OUTPUTS,
  SERVICE_REPORT_TEMPLATE,
  STAFF_STATEMENT_TEMPLATE,
  SUPPLIER_STATEMENT_TEMPLATE,
  WORK_ORDER_TEMPLATE,
};
