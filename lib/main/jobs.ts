import type { Job } from "@handijitcom/app-kit/main";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

/** The sector's settings (`ServiceSector.settings`) as the main process gets them. */
type SectorSettings = Readonly<Record<string, unknown>>;

/** A scheduled job of a module: its operation in the data process and when it runs. */
type JobSpec = {
  readonly module: string;
  readonly channel: string;
  readonly label: string;
  readonly schedule: Job["schedule"];
  /** Whether the sector's settings want it (default: whenever its module is on). */
  readonly when?: (settings: SectorSettings) => boolean;
};

/**
 * Whether a contract kind of the sector covers objects (default `maintenance`): a tyre hotel's
 * storage contracts alone plan no visits.
 */
const contractsVisit = (settings: SectorSettings): boolean => {
  const kinds = settings["contract.kinds"];
  return !Array.isArray(kinds) || kinds.some((kind) => kind !== "safekeeping");
};

/**
 * The engine's scheduled jobs of wave 1 (section 5.3) beside `transfer.backup.auto`, each its
 * owner module's: run while the program is open, made up at start (a scan at every start), each
 * writing once per its unique key (the operation's own check), outside the license's guard.
 */
const SERVICE_JOBS: readonly JobSpec[] = Object.freeze([
  {
    module: "recall",
    channel: "recall.scan",
    label: "Hatırlatma taraması",
    schedule: { kind: "daily", at: "02:00" },
  },
  {
    module: "safekeeping",
    channel: "safekeeping.uncollected.scan",
    label: "Teslim alınmayan emanetler",
    schedule: { kind: "daily", at: "02:00" },
  },
  {
    module: "request",
    channel: "request.refresh",
    label: "Çağrı öncelikleri",
    schedule: { kind: "every", minutes: 60 },
  },
  {
    module: "contract",
    channel: "contract.visits.generate",
    label: "Sözleşme ziyaretleri",
    schedule: { kind: "daily", at: "02:00" },
    when: contractsVisit,
  },
  {
    module: "contract",
    channel: "contract.renewal.scan",
    label: "Sözleşme yenilemeleri",
    schedule: { kind: "daily", at: "02:00" },
  },
  {
    module: "approval",
    channel: "approval.remind",
    label: "Yanıtsız onaylar",
    schedule: { kind: "every", minutes: 60 },
  },
]);

/**
 * The jobs of the modules that are on (a module that is off has none) that the sector's settings
 * want, for app-kit's scheduler: each asks the data process for its operation and fails with the
 * refusal's sentence.
 */
const serviceJobs = (
  data: BackupRequester,
  modules: readonly string[],
  settings: SectorSettings = {}
): Job[] =>
  SERVICE_JOBS.filter(
    (spec) => modules.includes(spec.module) && (spec.when?.(settings) ?? true)
  ).map((spec) => ({
    id: spec.channel,
    label: spec.label,
    schedule: spec.schedule,
    runAtStart: true,
    run: async () => {
      const answer = await data.request<{
        ok: boolean;
        value?: unknown;
        message?: string;
      }>({ type: "op", channel: spec.channel, input: {}, actorId: null });
      if (!answer.ok) throw new Error(answer.message);
      return answer.value;
    },
  }));

export type { JobSpec, SectorSettings };
export { SERVICE_JOBS, serviceJobs };
