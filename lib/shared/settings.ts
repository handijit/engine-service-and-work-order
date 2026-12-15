import type { JsonValue } from "@handijitcom/data";

/**
 * The engine's settings and their defaults (`core.settings.get`; a sector's defaults lie over
 * them, a saved `service_setting` row over both):
 * - `approval.autoThreshold`: K-2, the lines sent for approval whose total with VAT is below it
 *   (kuruş) are approved without a request; 0 is off.
 * - `approval.remindAfterHours`: K-4, a request unanswered this long opens one task.
 * - `asset.planDefaults`: section 8 `planDefaults`, the plan rules suggested on an object
 *   (`asset.plan.suggest`): `{ name, interval_unit, interval_every, meter_every, reminder_days,
 *   label }` each, K7's "öneri" by default. The engine has none; a sector gives its own (oto
 *   servis: bakım 12 ay / 10.000 km).
 * - `billing.debtsPosted`: 8.0.0 (D40), set by the engine once the work orders written before it
 *   posted their debts on the customer accounts; never a user's setting.
 * - `intake.angles`: the intake's photo angles (section 9 S01: four), a sector's list over them.
 * - `recall.deferredLeadDays`: a deferred line comes on the recall list this many days before its
 *   day. TODO(owner): the document names the plan's reminder days (S05: 15), not the deferred
 *   line's; the same 15 until it does.
 */
const SERVICE_SETTINGS: Readonly<Record<string, JsonValue>> = Object.freeze({
  "approval.autoThreshold": 0,
  "approval.remindAfterHours": 24,
  "asset.planDefaults": [],
  // 8.0.0 (D40): the work orders before it posted their debts once (the engine sets it).
  "billing.debtsPosted": false,
  "intake.angles": [
    { code: "front", label: "Ön" },
    { code: "rear", label: "Arka" },
    { code: "left", label: "Sol" },
    { code: "right", label: "Sağ" },
  ],
  "recall.deferredLeadDays": 15,
});

export { SERVICE_SETTINGS };
