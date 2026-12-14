import { DEFAULT_TYPE_CODE } from "@handijitcom/domain-vehicle";
import type { TrialRule } from "@handijitcom/engine-kit";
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

export { MAIN_WRITE_CHANNELS, serviceTrialRules };
