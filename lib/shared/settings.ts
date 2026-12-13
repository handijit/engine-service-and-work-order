import type { JsonValue } from "@handijitcom/data";

/**
 * The engine's settings and their defaults (`core.settings.get`; a sector's defaults lie over
 * them, a saved `service_setting` row over both):
 * - `approval.autoThreshold`: K-2, the lines sent for approval whose total with VAT is below it
 *   (kuruş) are approved without a request; 0 is off.
 * - `approval.remindAfterHours`: K-4, a request unanswered this long opens one task.
 * - `intake.angles`: the intake's photo angles (section 9 S01: four), a sector's list over them.
 */
const SERVICE_SETTINGS: Readonly<Record<string, JsonValue>> = Object.freeze({
  "approval.autoThreshold": 0,
  "approval.remindAfterHours": 24,
  "intake.angles": [
    { code: "front", label: "Ön" },
    { code: "rear", label: "Arka" },
    { code: "left", label: "Sol" },
    { code: "right", label: "Sağ" },
  ],
});

export { SERVICE_SETTINGS };
