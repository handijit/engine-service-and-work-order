import { DEFAULT_GRADE_THRESHOLDS, WAITING } from "@handijitcom/domain-sla";
import { createSlaService } from "@handijitcom/domain-sla/sqlite";
import { OPEN_REQUEST_STATUSES } from "@handijitcom/engine-service-and-work-order";
import type { TriageField } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/** A priority rule as Ayarlar › Öncelik kuralları lists it. */
type RuleView = {
  readonly id: string;
  readonly version: number;
  readonly field: string;
  readonly value: string;
  /** The condition in the call form's words: "Gaz kokusu: Evet". */
  readonly condition: string;
  readonly points: number;
  readonly description: string;
  readonly active: boolean;
};

/**
 * Ayarlar › Öncelik kuralları (the request module's priority rules, kombi servis ux section 1.4,
 * engine document section 1.1 "klimada öncelik ağırlıkları"): the rules over the call form's
 * questions (`request.triage`) with their points, each on or off, a new one for a question's
 * answer; the grades' thresholds and the waiting's points beside them. A change scores the open
 * calls again at once (`request.refresh`).
 */
const requestRuleOperations = (
  world: ServiceWorld,
  ops: Readonly<Record<string, (input?: unknown) => unknown>>
): ModuleOps => {
  const sla = createSlaService(world.engine.context.data);
  const db = world.engine.context.db;
  const triage = (): readonly TriageField[] =>
    world.setting("request.triage") as unknown as TriageField[];
  /** A rule's condition in words: its question's label and the answer's. */
  const conditionOf = (field: string, value: string): string => {
    const question = triage().find((each) => `triage.${each.key}` === field);
    if (question === undefined) return `${field}: ${value}`;
    const answer =
      question.kind === "flag"
        ? value === "true"
          ? "Evet"
          : "Hayır"
        : (question.options?.find((option) => option.value === value)?.label ??
          value);
    return `${question.label}: ${answer}`;
  };
  return operationTable(world, "request", {
    "request.rule.list": operation({
      input: z.object({}).optional(),
      run: () => ({
        rows: sla
          .listPriorityRules({ includeInactive: true })
          .map((rule): RuleView => ({
            id: rule.id,
            version: rule.version,
            field: rule.field,
            value: rule.value,
            condition: conditionOf(rule.field, rule.value),
            points: rule.points,
            description: rule.description,
            active: rule.active,
          })),
        // The call form's questions and answers a new rule is made of.
        questions: triage().map((question) => ({
          field: `triage.${question.key}`,
          label: question.label,
          answers:
            question.kind === "flag"
              ? [{ value: "true", label: "Evet" }]
              : (question.options ?? []).map((option) => ({ ...option })),
        })),
        thresholds: { ...DEFAULT_GRADE_THRESHOLDS },
        waiting: { ...WAITING },
      }),
    }),
    "request.rule.save": operation({
      input: z.object({
        id: z.string().min(1).optional(),
        version: z.number().int().min(1).optional(),
        field: z.string().min(1),
        value: z.string().min(1),
        points: z.number().int().min(-100).max(100),
        description: z.string().trim().min(1, "Kuralın açıklamasını yazın."),
        active: z.boolean(),
      }),
      undo: "Öncelik kuralı kaydedildi",
      run: (input) => {
        const saved = sla.savePriorityRule({
          ...input,
          id: (input.id ?? null) as never,
        });
        // Every open call scored again by the rules as they are now.
        db.prepare(
          `DELETE FROM service_request_priority WHERE request_id IN (
             SELECT id FROM service_request WHERE status IN (${OPEN_REQUEST_STATUSES.map(() => "?").join(", ")}))`
        ).run(...OPEN_REQUEST_STATUSES);
        (ops["request.refresh"] as (input?: unknown) => unknown)({});
        return { id: saved.id };
      },
    }),
  });
};

export type { RuleView };
export { requestRuleOperations };
