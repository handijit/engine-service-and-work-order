import type { WorkOrderLayers } from "@handijitcom/domain-work-order";
import type { WorkflowExtension } from "@handijitcom/workflow";

/** The steps that bring a cancelled job back: into work, or to where it had not begun yet. */
const RESTORE = "restore";
const RESTORE_OPEN = "restore_open";

/**
 * What the engine adds to the two flows: a job is cancelled from every state, handed over or not,
 * and a cancelled one comes back (`restore-job.ts`).
 */
const JOB_LAYER: WorkflowExtension = {
  source: "engine.service",
  transitionChanges: {
    cancel: { from: ["completed", "delivered", "closed"] },
  },
  transitions: [
    {
      key: RESTORE,
      label: "İptali geri al",
      from: ["cancelled"],
      to: "in_progress",
      tone: "warning",
    },
    {
      key: RESTORE_OPEN,
      label: "İptali geri al",
      from: ["cancelled"],
      to: "open",
      tone: "warning",
    },
  ],
};

const JOB_LAYERS: WorkOrderLayers = Object.freeze({
  field: [JOB_LAYER],
  workshop: [JOB_LAYER],
});

export { JOB_LAYERS, RESTORE, RESTORE_OPEN };
