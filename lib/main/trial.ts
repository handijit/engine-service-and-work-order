import { DEFAULT_TYPE_CODE } from "@handijitcom/domain-vehicle";
import {
  createTrialGuard,
  describeTrialUsage,
  trialRefusal,
} from "@handijitcom/engine-kit";
import type {
  LicenseLike,
  Refusal,
  TrialCounters,
  TrialRule,
} from "@handijitcom/engine-kit";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

/** The work order counters: a work order counts toward each, the licence limits the one it names. */
const WORK_ORDER_COUNTERS = Object.freeze([
  "is_emri",
  "servis_fisi",
  "servis_kaydi",
]);

/** Main's own channels that write (files attached, a signature): refused in read-only mode. */
const MAIN_WRITE_CHANNELS = Object.freeze([
  "attachments:add",
  "intake:signature",
]);

/** The subscription as the guard reads it: engine-kit's licence and the limits of its state. */
type GuardLicense = LicenseLike & {
  readonly getState: () => {
    readonly limits: Readonly<Record<string, number>>;
  };
};

type ServiceGuardOptions = {
  readonly data: BackupRequester;
  readonly license: GuardLicense;
  /** The engine's counters with the sector's (`composeTrialCounters`). */
  readonly counters: TrialCounters;
  /** Every channel that writes: the engine's (`serviceWriteChannels`), main's and the sector's. */
  readonly writes: Iterable<string>;
};

/** One counter of the trial with a limit, as the trial's corner shows it. */
type TrialUsageLine = {
  readonly key: string;
  readonly label: string;
  readonly used: number;
  readonly max: number;
};

/** The trial and the read-only mode in main, in front of every page call. */
type ServiceGuard = {
  /** Null: the call may go ahead; else the refusal it answers with. */
  readonly check: (channel: string, input?: unknown) => Promise<Refusal | null>;
  /** The input an import commit gets: the most new records the trial leaves (`maxCreates`). */
  readonly limitImport: (channel: string, input: unknown) => Promise<unknown>;
  /** The counters the licence limits, with their use (`TrialStatus`). */
  readonly usage: () => Promise<TrialUsageLine[]>;
};

const isNew = (input: unknown): boolean =>
  typeof input !== "object" ||
  input === null ||
  typeof (input as { id?: unknown }).id !== "string";

const fieldOf = (input: unknown, field: string): unknown =>
  typeof input === "object" && input !== null
    ? (input as Record<string, unknown>)[field]
    : undefined;

/** An answer's value, null for a refusal. */
const answered = async <T>(answer: Promise<unknown>): Promise<T | null> => {
  const { ok, value, row } = (await answer) as {
    ok: boolean;
    value?: T;
    row?: T;
  };
  return ok ? ((value ?? row) as T) : null;
};

/**
 * The counted writes (engine document section 10): a new work order (its record, the intake, a
 * free revisit) counts toward the work order counters, a new vehicle (its card, or an object of
 * the vehicle type) toward `arac`, a kept item toward `saklama_kaydi`, a new part card toward
 * `parca`; a restore and an import commit of those records count too. Only the channels that
 * write in this program are given.
 */
const serviceTrialRules = (
  data: BackupRequester,
  writes: ReadonlySet<string>
): Record<string, TrialRule> => {
  const call = (channel: string, input: unknown) =>
    data.request({ type: "op", channel, input, actorId: null });
  const vehicleType = async (typeId: unknown): Promise<boolean> =>
    typeof typeId === "string" &&
    (await answered<{ code: string }>(call("asset.type:get", typeId)))?.code ===
      DEFAULT_TYPE_CODE;
  const objectIsVehicle = async (objectId: unknown): Promise<boolean> =>
    vehicleType(
      (await answered<{ type: string }>(call("asset.object:get", objectId)))
        ?.type
    );
  const record = (
    base: string,
    counted: readonly string[] | string,
    when: (input: unknown) => boolean | Promise<boolean> = () => true
  ): Record<string, TrialRule> => ({
    [`${base}:save`]: async (input) =>
      isNew(input) && (await when(input)) ? counted : null,
    [`${base}:restore`]: () => counted,
    [`${base}:import-commit`]: () => counted,
  });
  const rules: Record<string, TrialRule> = {
    ...record("workorder.work-order", WORK_ORDER_COUNTERS),
    "workorder.freeRevisit.create": () => WORK_ORDER_COUNTERS,
    "intake.finish": () => WORK_ORDER_COUNTERS,
    ...record("vehicle.profile", "arac"),
    ...record("asset.object", "arac", (input) =>
      vehicleType(fieldOf(input, "type"))
    ),
    "asset.object:restore": async (input) =>
      (await objectIsVehicle(fieldOf(input, "id"))) ? "arac" : null,
    ...record("safekeeping.item", "saklama_kaydi"),
    "safekeeping.item.receive": () => "saklama_kaydi",
    ...record(
      "catalog.product",
      "parca",
      (input) => fieldOf(input, "kind") === "stock"
    ),
  };
  return Object.fromEntries(
    Object.entries(rules).filter(([channel]) => writes.has(channel))
  );
};

/**
 * The trial's guard of a service program (ORTAK section 11, FAZ4 section 4): engine-kit's
 * `createTrialGuard` over the subscription. While no licence is in force (the trial or the
 * subscription is over) every write is refused `NOT_ENTITLED` and nothing else: reading,
 * reports, backups and exports stay open. During the trial a counted write is refused
 * `LIMIT_REACHED` once its counter has reached the licence's limit, and an import commit adds at
 * most what the trial leaves. The counters are counted in the data process (`core.trial.usage`).
 */
const createServiceGuard = ({
  data,
  license,
  counters,
  writes,
}: ServiceGuardOptions): ServiceGuard => {
  const writing = new Set(writes);
  const rules = serviceTrialRules(data, writing);
  const guard = createTrialGuard({
    counters,
    license,
    writes: writing,
    // An import commit is not refused at the limit (section 10: the import stays open); it adds
    // at most what is left (`limitImport`), its updates go through.
    rules: Object.fromEntries(
      Object.entries(rules).filter(
        ([channel]) => !channel.endsWith(":import-commit")
      )
    ),
    usage: async (keys) => {
      const counted = (
        await data.request<{ value: Record<string, number> }>({
          type: "op",
          channel: "core.trial.usage",
          input: {},
          actorId: null,
        })
      ).value;
      // The data process counts every counter it knows (`createTrialUsage`).
      return Object.fromEntries(
        keys.map((key) => [key, counted[key] as number])
      );
    },
  });
  return {
    check: async (channel, input) => {
      const verdict = await guard.check(channel, input);
      if (verdict.ok) return null;
      const refusal = trialRefusal(verdict);
      // TODO(package): engine-kit's `trialRefusal` gives no `details.reason` (ORTAK section 10).
      return {
        ...refusal,
        details: {
          ...refusal.details,
          reason: verdict.code === "LIMIT_REACHED" ? "trialLimit" : "readOnly",
        },
      };
    },
    limitImport: async (channel, input) => {
      const rule = rules[channel];
      if (!channel.endsWith(":import-commit") || rule === undefined)
        return input;
      const keys = [rule(input) as readonly string[] | string].flat();
      const { limits } = license.getState();
      const limited = keys.filter((key) => limits[key] !== undefined);
      if (limited.length === 0) return input;
      const used = await guard.usage(limited);
      const left = Math.min(
        ...limited.map((key) =>
          Math.max(0, (limits[key] as number) - (used[key] as number))
        )
      );
      return { ...(input as object), maxCreates: left };
    },
    usage: async () =>
      describeTrialUsage({
        counters,
        usage: await guard.usage(),
        limits: license.getState().limits,
      }).flatMap(({ key, label, used, max }) =>
        max === null ? [] : [{ key, label, used, max }]
      ),
  };
};

export type { GuardLicense, ServiceGuard, ServiceGuardOptions, TrialUsageLine };
export { createServiceGuard, MAIN_WRITE_CHANNELS, serviceTrialRules };
