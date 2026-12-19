import type { TemplateDefinition } from "@handijitcom/doc-template";

/**
 * Saha formu (`field-form`, A4; engine document section 6.4): one field job on paper for the
 * technician to take along: the customer and the address, the device, the complaint, the last
 * intervention on the device, and ruled lines for what was done, the parts changed and what was
 * collected. No signature: the engine's printouts carry none.
 */
const FIELD_FORM_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.field-form",
  name: "Saha formu",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">{{workOrderLabel}}</div><div class="hd-field__value">{{job.code}}</div></div>
<div class="hd-field"><div class="hd-field__label">Gün ve saat</div><div class="hd-field__value">{{job.when | default:"–"}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">{{resourceLabel}}</div><div class="hd-field__value">{{job.technician | default:"–"}}</div></div>
</div>
<div class="hd-section">MÜŞTERİ VE ADRES</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{job.customer}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{job.phone | phone | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Adres</div><div class="hd-field__value hd-text">{{job.address | default:"–"}}</div></div>
</div>
<div class="hd-section">CİHAZ VE ŞİKÂYET</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">{{objectLabel}}</div><div class="hd-field__value">{{job.device | default:"–"}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Seri no</div><div class="hd-field__value">{{job.serial | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Şikâyet</div><div class="hd-field__value hd-text">{{job.complaint | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Önceki müdahale</div><div class="hd-field__value hd-text">{{job.previous | default:"Kayıtlı müdahale yok"}}</div></div>
</div>
<div class="hd-section">YERİNDE YAPILAN İŞLEM</div>
<div class="hd-lines"></div>
<div class="hd-section">DEĞİŞEN PARÇALAR, BAŞLANGIÇ VE BİTİŞ SAATİ, TAHSİL EDİLEN</div>
<div class="hd-lines"></div>
{{> footer}}`,
});

/**
 * Günlük iş listesi (`day-list`, A4; section 6.4): a technician's field jobs of a day in their
 * order, with the time, the customer, the phone, the address, the device and the complaint.
 */
const DAY_LIST_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.day-list",
  name: "Günlük iş listesi",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-section">{{resourceLabel}}: {{technician}}</div>
<table class="hd-table">
<thead><tr><th>Saat</th><th>{{workOrderLabel}}</th><th>Müşteri</th><th>Telefon</th><th>Adres</th><th>{{objectLabel}}</th><th>Şikâyet</th></tr></thead>
<tbody>
{{#each jobs as job}}
<tr><td class="hd-mono">{{job.time}}</td><td class="hd-mono">{{job.code}}</td><td>{{job.customer}}</td><td class="hd-mono">{{job.phone | phone | default:"–"}}</td><td>{{job.address | default:"–"}}</td><td>{{job.device | default:"–"}}</td><td>{{job.complaint | default:"–"}}</td></tr>
{{else}}
<tr><td colspan="7" class="hd-muted">Bu gün için planlı saha işi yok.</td></tr>
{{/each}}
</tbody>
</table>
{{> footer}}`,
});

/**
 * Kurulum tutanağı (`installation-report`, A4; the teknik servis row's "kurulum tutanağı"): an
 * installation job's record for the customer: the device and its serial, the address, the day it
 * was installed (the day its warranty runs from when the maker's service installs it), what was
 * done and the checks. No signature: the engine's printouts carry none.
 */
const INSTALLATION_REPORT_TEMPLATE: TemplateDefinition = Object.freeze({
  key: "service.installation-report",
  name: "Kurulum tutanağı",
  kind: "report",
  paper: "A4",
  source: `{{> letterhead}}
<div class="hd-boxes">
<div class="hd-field hd-field--key"><div class="hd-field__label">{{workOrderLabel}}</div><div class="hd-field__value">{{job.code}}</div></div>
<div class="hd-field"><div class="hd-field__label">Kurulum tarihi</div><div class="hd-field__value">{{job.installedOn | day | default:"–"}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">{{resourceLabel}}</div><div class="hd-field__value">{{job.technician | default:"–"}}</div></div>
</div>
<div class="hd-section">MÜŞTERİ VE ADRES</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">Müşteri</div><div class="hd-field__value">{{job.customer}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Telefon</div><div class="hd-field__value">{{job.phone | phone | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Adres</div><div class="hd-field__value hd-text">{{job.address | default:"–"}}</div></div>
</div>
<div class="hd-section">KURULAN CİHAZ</div>
<div class="hd-boxes">
<div class="hd-field hd-field--2"><div class="hd-field__label">{{objectLabel}}</div><div class="hd-field__value">{{job.device | default:"–"}}</div></div>
<div class="hd-field hd-field--2"><div class="hd-field__label">Seri no</div><div class="hd-field__value">{{job.serial | default:"–"}}</div></div>
<div class="hd-field hd-field--4"><div class="hd-field__label">Yapılan işlem</div><div class="hd-field__value hd-text">{{job.workDone | default:"–"}}</div></div>
</div>
<div class="hd-section">KONTROLLER</div>
<ul class="hd-checks hd-checks--boxed">
{{#each checks as check}}
<li class="hd-check">{{check}}</li>
{{/each}}
</ul>
<p class="hd-note">Kurulum yukarıdaki tarihte yapıldı; cihaz çalıştırıldı ve kullanımı müşteriye gösterildi.</p>
{{> footer}}`,
});

/** The checks an installation report lists, the engine's when the sector gives none. */
const INSTALLATION_CHECKS: readonly string[] = Object.freeze([
  "Cihaz yerine yerleştirildi ve terazisi ayarlandı",
  "Su, gaz ya da elektrik bağlantıları yapıldı, kaçak yok",
  "Taşıma emniyet parçaları söküldü",
  "Cihaz çalıştırıldı, deneme yapıldı",
  "Kullanım ve bakım müşteriye anlatıldı",
]);

export {
  DAY_LIST_TEMPLATE,
  FIELD_FORM_TEMPLATE,
  INSTALLATION_CHECKS,
  INSTALLATION_REPORT_TEMPLATE,
};
