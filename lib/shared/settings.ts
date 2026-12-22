import type { JsonValue } from "@handijitcom/data";

import { DEFAULT_PRIORITY_RULES, DEFAULT_TRIAGE } from "./request";
import { DEFAULT_LOST_REASONS } from "./sales";
import { DEFAULT_QUALITY_CLASSES } from "./quality";

/**
 * The engine's settings and their defaults (`core.settings.get`; a sector's defaults lie over
 * them, a saved `service_setting` row over both):
 * - `approval.autoThreshold`: the lines sent for approval whose total with VAT is below it
 *   (kuruş) are approved without a request; 0 is off.
 * - `approval.remindAfterHours`: a request unanswered this long opens one task.
 * - `asset.planDefaults`: section 8 `planDefaults`, the plan rules suggested on an object
 *   (`asset.plan.suggest`): `{ name, interval_unit, interval_every, meter_every, reminder_days,
 *   label }` each, K7's "öneri" by default. The engine has none; a sector gives its own (oto
 *   servis: bakım 12 ay / 10.000 km). An entry with `objectType` is that device type's
 *   maintenance, which every device of the type gets (`asset.device.plans.ensure`): every
 *   `interval_every` months, or with `seasonStart` (`MM-DD`) every year on that day (kombi servis:
 *   a kombi every 12 months, a klima before 1 April).
 * - `asset.imeiTypes`: the object type codes whose all-digit codes are IMEIs (a phone, a tablet):
 *   such a code must pass `@handijitcom/tr`'s `isImei` and is kept as its 15 bare digits; a code
 *   with letters is a serial number. None by default; a sector gives its own.
 * - `billing.debtsPosted`: 8.0.0 (ORTAK §17), set by the engine once the work orders written before
 *   it posted their debts on the customer accounts; never a user's setting.
 * - `contract.kinds`: the kinds of contract a program offers (`maintenance`, `corporate`,
 *   `safekeeping`), the first one the default; a sector gives its own (lastik oteli:
 *   `safekeeping`).
 * - `contract.visitWorkTypes`: the work type code a contract's visit of an object type takes
 *   (`{ <object type code>: <work type code> }`, a sector's: kombi `kombi → KOMBI_BAKIM`); an
 *   object type it does not name takes the first of `maintenance.workTypes`.
 * - `catalog.qualityClasses`: the parts' quality classes with their support days
 *   (`shared/quality.ts`); domain-product's Orijinal and Muadil without days by default, a
 *   sector's own list over them (telefon tamiri: Orijinal, Servis paketi, Muadil), the days set in
 *   Parça ve stok › Kurallar.
 * - `forms.repeatWarnings`: a warning an object shows when one form is filled again on it within
 *   some days (`{ template, withinDays, label, text }`, a sector's: kombi, a second refrigerant
 *   refill of a klima within 365 days is "Kaçak şüphesi"); none by default.
 * - `intake.angles`: the tags a photo may carry (ux/oto-servis.md 1.5: Ön, Arka, Sol, Sağ, İç,
 *   Hasar; none required), a sector's list over them.
 * - `intake.complaintCategories`: Araç kabul's "Şikâyet kategorisi" choices (ux/oto-servis.md 1.5)
 *   as `{ code, label }`; none by default (the field is not shown), a sector gives its own.
 * - `intake.workType`: the work type code the intake's "İş türü" starts with (a sector's usual
 *   job: teknik servis its workshop repair); empty, none (the counter chooses it).
 * - `maintenance.dueWithinDays`: Bakımı gelenler lists a vehicle whose maintenance (by day or by
 *   its estimated kilometres) falls within this many days, or is overdue (ux/oto-servis.md 1.8:
 *   30).
 * - `maintenance.workTypes`: the work type codes whose job, delivered or closed, completes the
 *   vehicle's maintenance plan (a sector's: oto servis `BAKIM`).
 * - `messaging.text.*` (`shared/messages.ts`): the ready texts WhatsApp opens with (Ayarlar ›
 *   Mesaj metinleri): `appointment` and `appointmentReminder` ({müşteri}, {tarih}, {saat},
 *   {firma}, {telefon}), `ready` ({iş} and {cihaz} or {plaka} besides), `approval` ({kalemler},
 *   {toplam} besides) and `maintenance` ({tarih} and {cihaz} or {plaka}). The engine's words
 *   are a device's; a vehicle program gives its own ({plaka} plakalı aracınız). No payment
 *   reminder (ORTAK §13).
 * - `sales.validDays`: how many days a new quote is valid (15).
 * - `sales.lostReasons`: why a quote is rejected or lost, offered as chips (a sector's own list).
 * - `workorder.installationTypes`: the work type codes whose job prints the installation report
 *   (Kurulum tutanağı; a sector's: teknik servis `KURULUM`); none by default.
 * - `request.triage`: the questions of the call dialog (section 8 `priorityRules`, the triage's
 *   schema: `{ key, label, kind: "choice" | "flag", options?, warning? }` each), the engine's
 *   "Aciliyet" (Normal, Bugün, Acil) unless a sector gives its own.
 * - `request.priorityRules`: the priority rules over the triage's facts (`triage.<key>`), installed
 *   once per condition when a file opens (domain-sla's `installPriorityRules`): Acil 80, Bugün 50.
 * - `request.workType`: the work type code a call's "… çevir" starts with (a sector's: kombi servis
 *   `KOMBI_ARIZA`); '' (default) the list's first.
 * - `recall.deferredLeadDays`: a deferred line comes on the recall list this many days before its
 *   day. TODO(owner): the document names the plan's reminder days (S05: 15), not the deferred
 *   line's; the same 15 until it does.
 * - `recall.seasons`: the tyre seasons a kept set is invited for (`{ season, startsOn }`, the day
 *   as `MM-DD`); none by default, a tyre hotel gives its own (lastik oteli: winter 11-15, summer
 *   04-01). `recall.seasonLeadDays`: the invitation list opens this many days before a season.
 *   `recall.seasonCapacity`: the season appointments a day takes; `recall.seasonSlotMinutes`:
 *   each one's length. `recall.seasonText`: the invitation's ready text ({müşteri}, {plaka},
 *   {sezon}, {firma}, {telefon}).
 * - `safekeeping.kind`: the goods a program keeps, `general` (a device on the shelf) or `tire_set`
 *   (a tyre hotel: Diş derinliği geçmişi is its report).
 * - `safekeeping.treadMin`: a tyre set at or below this tread (`Qty4` millimetres) is suggested
 *   for replacement; `safekeeping.maxAgeYears`: one this old or older by its DOT week. 0 is off.
 *   `safekeeping.noticeText`: an uncollected item's ready notice ({müşteri}, {etiket}, {gün},
 *   {firma}, {telefon}).
 */
const SERVICE_SETTINGS: Readonly<Record<string, JsonValue>> = Object.freeze({
  "approval.autoThreshold": 0,
  "approval.remindAfterHours": 24,
  "asset.planDefaults": [],
  // The 15-digit codes of these object types are IMEIs (a phone, a tablet): checked and kept bare.
  "asset.imeiTypes": [],
  // 8.0.0 (ORTAK §17): the work orders before it posted their debts once (the engine sets it).
  "billing.debtsPosted": false,
  "contract.kinds": ["maintenance"],
  "contract.visitWorkTypes": {},
  // The parts' quality classes and their support days (shared/quality.ts); a sector gives its own.
  "catalog.qualityClasses": DEFAULT_QUALITY_CLASSES as unknown as JsonValue,
  "forms.repeatWarnings": [],
  "intake.angles": [
    { code: "front", label: "Ön" },
    { code: "back", label: "Arka" },
    // An older file's photos say "rear".
    { code: "rear", label: "Arka" },
    { code: "left", label: "Sol" },
    { code: "right", label: "Sağ" },
    { code: "inside", label: "İç" },
    { code: "damage", label: "Hasar" },
  ],
  "intake.complaintCategories": [],
  "intake.workType": "",
  "maintenance.dueWithinDays": 30,
  "maintenance.workTypes": [],
  "messaging.text.appointment":
    "Sayın {müşteri}, {tarih} günü saat {saat} için randevunuz alındı. {firma} {telefon}",
  "messaging.text.appointmentReminder":
    "Sayın {müşteri}, {tarih} günü saat {saat} randevunuzu hatırlatırız. Gelemeyecekseniz lütfen bize haber verin. {firma} {telefon}",
  "messaging.text.ready":
    "Sayın {müşteri}, {cihaz} cihazınız hazır; teslim alabilirsiniz. {firma} {telefon}",
  "messaging.text.approval":
    "Sayın {müşteri}, {cihaz} cihazınız için onayınızı bekleyen işler:\n{kalemler}\nToplam: {toplam} (KDV hariç)\nOnaylıyorsanız bu mesaja yanıt verebilir ya da bizi arayabilirsiniz. {firma} {telefon}",
  "messaging.text.maintenance":
    "Sayın {müşteri}, {cihaz} cihazınızın bakım zamanı geldi ({tarih}). Randevu için bizi arayabilirsiniz. {firma} {telefon}",
  "recall.deferredLeadDays": 15,
  "request.priorityRules": DEFAULT_PRIORITY_RULES as unknown as JsonValue,
  "request.triage": DEFAULT_TRIAGE as unknown as JsonValue,
  "request.workType": "",

  "recall.seasons": [],
  "recall.seasonLeadDays": 30,
  "recall.seasonCapacity": 16,
  "recall.seasonSlotMinutes": 30,
  "recall.seasonText":
    "Sayın {müşteri}, {sezon} lastiği değişim zamanı geldi. {plaka} aracınızın lastikleri hazır; randevu için bizi arayabilirsiniz. {firma} {telefon}",
  "safekeeping.kind": "general",
  "safekeeping.treadMin": 30_000,
  "safekeeping.maxAgeYears": 6,
  "safekeeping.noticeText":
    "Sayın {müşteri}, {etiket} etiketli emanetiniz {gün} gündür teslim alınmayı bekliyor. Teslim almak için bizi arayabilirsiniz. {firma} {telefon}",
  "workorder.installationTypes": [],
  "sales.validDays": 15,
  "sales.lostReasons": DEFAULT_LOST_REASONS as unknown as JsonValue,
});

export { SERVICE_SETTINGS };
