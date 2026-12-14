// The trial's guard of a program's main as app-kit's `startProgram` builds it (engine-kit's
// `createTrialGuard` with the engine's rules), for the scenarios that drive the license and the
// trial over a test world.
import {
  createTrialGuard,
  describeTrialUsage,
  trialRefusal,
} from "@handijitcom/engine-kit";
import type { LicenseLike, TrialCounters } from "@handijitcom/engine-kit";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";
import { serviceTrialRules } from "@handijitcom/engine-service-and-work-order/main";

type ServiceGuardOptions = {
  readonly data: BackupRequester;
  readonly license: LicenseLike & {
    readonly getState: () => {
      readonly limits: Readonly<Record<string, number>>;
    };
  };
  readonly counters: TrialCounters;
  readonly writes: Iterable<string>;
};

const createServiceGuard = ({
  data,
  license,
  counters,
  writes,
}: ServiceGuardOptions) => {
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
    check: async (channel: string, input?: unknown) => {
      const verdict = await guard.check(channel, input);
      if (verdict.ok) return null;
      return trialRefusal(verdict);
    },
    limitImport: async (channel: string, input: unknown) => {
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

export { createServiceGuard };
