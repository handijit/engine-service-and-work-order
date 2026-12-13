import { defineTrialCounters } from "@handijitcom/engine-kit";
import type { TrialCounters } from "@handijitcom/engine-kit";

/**
 * The engine's trial counters (engine document section 10): each program's handijit record
 * names the ones it limits in `freeLimits` (oto servis: `is_emri` 20, `arac` 30); a counter its
 * licence does not name is unlimited. Counted in the data process (`source: data`), the whole
 * trial long (`total`): live rows that are not sample data.
 *
 * TODO(owner): `cihaz` and `unite` count the device, boiler and unit types of the wave 2 and 3
 * sectors, whose type codes are not decided yet; they join with those sectors.
 */
const SERVICE_TRIAL_COUNTERS: TrialCounters = defineTrialCounters([
  { key: "is_emri", label: "iş emri", window: "total" },
  { key: "servis_fisi", label: "servis fişi", window: "total" },
  { key: "servis_kaydi", label: "servis kaydı", window: "total" },
  { key: "saklama_kaydi", label: "saklama kaydı", window: "total" },
  { key: "arac", label: "araç", window: "total" },
  { key: "parca", label: "parça", window: "total" },
]);

export { SERVICE_TRIAL_COUNTERS };
