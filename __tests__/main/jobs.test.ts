import {
  SERVICE_JOBS,
  serviceJobs,
} from "@handijitcom/engine-service-and-work-order/main";
import {
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { SLOW } from "../support/world";

const CONTEXT = {
  reason: "start" as const,
  since: null,
  missed: 0,
  signal: new AbortController().signal,
};

// Section 5.3's jobs as app-kit's scheduler runs them: each its module's, each a data operation.
describe("the scheduler's jobs of the modules", () => {
  it(
    "registers the jobs of the modules that are on and runs each in the data process",
    async () => {
      const world = createTestWorld();
      try {
        const jobs = serviceJobs(world.data, HOST_MODULES);
        expect(jobs.map((job) => job.id)).toEqual(
          SERVICE_JOBS.map((spec) => spec.channel)
        );
        expect(jobs.every((job) => job.runAtStart === true)).toBe(true);
        for (const job of jobs) await job.run(CONTEXT);
        expect(
          serviceJobs(world.data, ["core", "recall"]).map((job) => job.id)
        ).toEqual(["recall.scan"]);
        // Storage contracts alone (a tyre hotel's fees) plan no visits: no visits' job.
        expect(
          serviceJobs(world.data, ["core", "contract"], {
            "contract.kinds": ["safekeeping"],
          }).map((job) => job.id)
        ).toEqual(["contract.renewal.scan"]);
        expect(
          serviceJobs(world.data, ["core", "contract"], {
            "contract.kinds": ["maintenance", "safekeeping"],
          }).map((job) => job.id)
        ).toEqual(["contract.visits.generate", "contract.renewal.scan"]);
        // A refusal fails the run with its sentence.
        const [failing] = serviceJobs(
          {
            request: async <T>() => ({ ok: false, message: "Olmadı." }) as T,
          },
          ["approval"]
        );
        await expect(failing?.run(CONTEXT)).rejects.toThrow("Olmadı.");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
