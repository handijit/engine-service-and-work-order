import type { JsonValue } from "@handijitcom/data";

import { DEFAULT_PRIORITY_RULES, DEFAULT_TRIAGE } from "./request";

/**
 * The engine's settings and their defaults (`core.settings.get`; a sector's defaults lie over
 * them, a saved `service_setting` row over both):
 * - `approval.autoThreshold`: the lines sent for approval whose total with VAT is below it
 *   (kuruş) are approved without a request; 0 is off.
 * - `approval.remindAfterHours`: a request unanswered this long opens one task.
 * - `asset.planDefaults`: section 8 `planDefaults`, the plan rules suggested on an object
 *   (`asset.plan.suggest`): `{ name, interval_unit, interval_every, meter_every, reminder_days,
 *   label }` each, K7's "öneri" by default. The engine has none; a sector gives its own (oto
 *   servis: bakım 12 ay / 10.000 km).
 * - `billing.debtsPosted`: 8.0.0 (ORTAK §17), set by the engine once the work orders written before
 *   it posted their debts on the customer accounts; never a user's setting.
 * - `contract.kinds`: the kinds of contract a program offers (`maintenance`, `corporate`,
 *   `safekeeping`), the first one the default; a sector gives its own (lastik oteli:
 *   `safekeeping`).
 * - `contract.visitWorkTypes`: the work type code a contract's visit of an object type takes
 *   (`{ <object type code>: <work type code> }`, a sector's: kombi `KOMBI → KOMBI_BAKIM`); an
 *   object type it does not name takes the first of `maintenance.workTypes`.
 * - `intake.angles`: the tags a photo may carry (ux/oto-servis.md 1.5: Ön, Arka, Sol, Sağ, İç,
 *   Hasar; none required), a sector's list over them.
 * - `intake.complaintCategories`: Araç kabul's "Şikâyet kategorisi" choices (ux/oto-servis.md 1.5)
 *   as `{ code, label }`; none by default (the field is not shown), a sector gives its own.
 * - `maintenance.dueWithinDays`: Bakımı gelenler lists a vehicle whose maintenance (by day or by
 *   its estimated kilometres) falls within this many days, or is overdue (ux/oto-servis.md 1.8:
 *   30).
 * - `maintenance.workTypes`: the work type codes whose job, delivered or closed, completes the
 *   vehicle's maintenance plan (a sector's: oto servis `BAKIM`).
 * - `request.triage`: the questions of the call dialog (section 8 `priorityRules`, the triage's
 *   schema: `{ key, label, kind: "choice" | "flag", options?, warning? }` each), the engine's
 *   "Aciliyet" (Normal, Bugün, Acil) unless a sector gives its own.
 * - `request.priorityRules`: the priority rules over the triage's facts (`triage.<key>`), installed
 *   once per condition when a file opens (domain-sla's `installPriorityRules`): Acil 80, Bugün 50.
 * - `recall.deferredLeadDays`: a deferred line comes on the recall list this many days before its
 *   day. TODO(owner): the document names the plan's reminder days (S05: 15), not the deferred
 *   line's; the same 15 until it does.
 */
const SERVICE_SETTINGS: Readonly<Record<string, JsonValue>> = Object.freeze({
  "approval.autoThreshold": 0,
  "approval.remindAfterHours": 24,
  "asset.planDefaults": [],
  // 8.0.0 (ORTAK §17): the work orders before it posted their debts once (the engine sets it).
  "billing.debtsPosted": false,
  "contract.kinds": ["maintenance"],
  "contract.visitWorkTypes": {},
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
  "maintenance.dueWithinDays": 30,
  "maintenance.workTypes": [],
  "recall.deferredLeadDays": 15,
  "request.priorityRules": DEFAULT_PRIORITY_RULES as unknown as JsonValue,
  "request.triage": DEFAULT_TRIAGE as unknown as JsonValue,
});

export { SERVICE_SETTINGS };
