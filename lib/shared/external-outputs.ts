import type { TemplateDefinition } from "@handijitcom/doc-template";

import { UNBROKEN } from "./paper";

/**
 * Dış servis sevk fişi (`external-dispatch`, A5; section 6.4): a device sent out for repair or to
 * another branch: the dispatch number, the place, the day it went and is expected back, the
 * package, the work order, the object and what is wrong with it. What was not written is not printed.
 */
const EXTERNAL_DISPATCH_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.external-dispatch",
  name: "Dış servis sevk fişi",
  kind: "report",
  paper: "A5",
  source: `{{> letterhead}}
<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">Sevk no</div><div class="hd-field__value">{{job.dispatchNo}}</div></div>
<div class="hd-field"><div class="hd-field__label">Gönderim</div><div class="hd-field__value">{{job.sentOn | day}}</div></div>
{{#if job.expectedOn}}<div class="hd-field"><div class="hd-field__label">Beklenen dönüş</div><div class="hd-field__value">{{job.expectedOn | day}}</div></div>{{/if}}
{{#if job.packageNo}}<div class="hd-field"><div class="hd-field__label">Paket no</div><div class="hd-field__value">{{job.packageNo}}</div></div>{{/if}}
</div>
<div class="hd-section">GİDEN YER</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">Gönderim türü</div><div class="hd-field__value">{{job.kindLabel}}</div></div>
{{#if job.vendorName}}<div class="hd-field hd-field--2"><div class="hd-field__label">Servis ya da şube</div><div class="hd-field__value">{{job.vendorName}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Adres ve not</div><div class="hd-field__value hd-text">{{job.destination}}</div></div>{{else}}<div class="hd-field hd-field--2"><div class="hd-field__label">Servis ya da şube</div><div class="hd-field__value hd-text">{{job.destination}}</div></div>{{/if}}
</div>
<div class="hd-section">{{objectHeading}}</div>
<div class="hd-boxes">
<div class="hd-field"><div class="hd-field__label">{{workOrderLabel}}</div><div class="hd-field__value">{{job.workOrder.code}}</div></div>
{{#if object}}<div class="hd-field"><div class="hd-field__label">{{object.codeLabel}}</div><div class="hd-field__value">{{object.code | default:"–"}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">{{objectLabel}}</div><div class="hd-field__value">{{object.name | default:"–"}}</div></div>{{/if}}
{{#if job.complaint}}<div class="hd-field hd-field--4"><div class="hd-field__label">Şikâyet</div><div class="hd-field__value hd-text">{{job.complaint}}</div></div>{{/if}}
</div>
{{> footer}}`,
});

export { EXTERNAL_DISPATCH_TEMPLATE };

/**
 * Marka hakediş dökümü (`brand-claims`, A4 landscape; section 6.4 warranty): a brand's warranty
 * jobs of a month as it is reported to the brand: each job, its day, customer, device and serial,
 * what was wrong and what was done, the amount net of VAT, and the month's total.
 */
const BRAND_CLAIMS_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.brand-claims",
  name: "Marka hakediş dökümü",
  kind: "report",
  paper: "A4-landscape",
  source: `{{> letterhead}}
<table class="hd-table">
<thead><tr><th>#</th><th>{{workOrderLabel}}</th><th>Tamamlanma</th><th>Müşteri</th><th>{{objectLabel}}</th><th>Seri no</th><th>Şikâyet</th><th>Yapılan işler</th><th class="num">Tutar</th></tr></thead>
<tbody>
{{#each rows as row}}
<tr><td>{{row.position}}</td><td class="hd-mono" ${UNBROKEN}>{{row.workOrder.code}}</td><td>{{row.completedOn | day | default:"–"}}</td><td>{{row.customer.name}}</td><td>{{row.device | default:"–"}}</td><td class="hd-mono" ${UNBROKEN}>{{row.serial | default:"–"}}</td><td>{{row.complaint | default:"–"}}</td><td>{{row.workDone | default:"–"}}</td><td class="num">{{row.amount | money}}</td></tr>
{{else}}
<tr><td colspan="9" class="hd-muted">Bu ay bu markanın garantili işi yok.</td></tr>
{{/each}}
</tbody>
</table>
<table class="hd-totals">
<tr><td>Toplam (KDV hariç)</td><td class="num">{{total | money}}</td></tr>
</table>
{{> footer}}`,
});

export { BRAND_CLAIMS_TEMPLATE };
