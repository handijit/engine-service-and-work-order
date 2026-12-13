import type { TemplateDefinition } from "@handijitcom/doc-template";

/**
 * The printed outputs built so far (engine document section 6.4): each code's name, the module
 * that owns its data, the record it prints (a polymorphic type) and its layouts, the first the
 * default, and whether it also gives an Excel file (`outputs.excel`; a period report takes its
 * days as `params: { from, to }`). The other outputs come with their modules (FAZ4 section 2).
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
    name: "Dönem servis dökümü",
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
} as const);

type ServiceOutputCode = keyof typeof SERVICE_OUTPUTS;

/**
 * İş emri (`work-order`, A4): the engine's own template in `@handijitcom/document-theme`'s look
 * (its letterhead, section bars, field boxes, line table, totals and signature boxes; only the
 * company's identity is printed, D30). Its data is the `workorder` module's.
 */
const WORK_ORDER_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.work-order",
  name: "İş emri",
  kind: "work_order",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">01 · MÜŞTERİ</div>
<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">İş emri no</div><div class="hd-field__value">{{workOrder.code}}</div></div>
<div class="hd-field"><div class="hd-field__label">Tarih</div><div class="hd-field__value">{{workOrder.openedOn | day}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Tür</div><div class="hd-field__value">{{workOrder.type}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{customer.name}}</div></div>
<div class="hd-field"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{customer.phone | phone}}</div></div>
<div class="hd-field"><div class="hd-field__label">Kimlik</div><div class="hd-field__value">{{object.code | default:"–"}}</div></div>
</div>
<div class="hd-section">02 · ŞİKÂYET VE YAPILAN İŞLEM</div>
<div class="hd-boxes">
<div class="hd-field hd-field--4"><div class="hd-field__label">Şikâyet</div><div class="hd-field__value hd-text">{{workOrder.complaint | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Tespit</div><div class="hd-field__value hd-text">{{workOrder.finding | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Yapılan işlem</div><div class="hd-field__value hd-text">{{workOrder.workDone | default:"–"}}</div></div>
</div>
<div class="hd-section">03 · KALEMLER</div>
<table class="hd-table">
<thead><tr><th>#</th><th>Açıklama</th><th class="num">Miktar</th><th class="num">Birim fiyat</th><th class="num">İskonto</th><th class="num">KDV</th><th class="num">Tutar</th></tr></thead>
<tbody>
{{#each lines as line}}
<tr><td>{{@number}}</td><td>{{line.description}}</td><td class="num">{{line.quantity | quantity:2}}</td><td class="num">{{line.unitPrice | price}}</td><td class="num">{{line.discountRate | pct}}</td><td class="num">{{line.vatRate | pct}}</td><td class="num">{{line.net | money}}</td></tr>
{{else}}
<tr><td colspan="7" class="hd-muted">Kalem yok.</td></tr>
{{/each}}
</tbody>
</table>
<table class="hd-totals">
<tr><td>Ara toplam</td><td class="num">{{totals.net | money}}</td></tr>
<tr><td>KDV</td><td class="num">{{totals.vat | money}}</td></tr>
<tr><td>Genel toplam</td><td class="num">{{totals.gross | money}}</td></tr>
</table>
<div class="hd-signs">
<div><div class="hd-sign__title">Teslim alan</div><div class="hd-sign__caption">Ad soyad, imza</div></div>
<div><div class="hd-sign__title">Müşteri</div><div class="hd-sign__caption">Ad soyad, imza</div></div>
</div>
{{> footer}}`,
});

export type { ServiceOutputCode };
export { SERVICE_OUTPUTS, WORK_ORDER_TEMPLATE };
