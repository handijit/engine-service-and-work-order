import { addDays, instantToZonedTime } from "@handijitcom/date";
import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import type {
  Field,
  ResponseDetail,
  TemplateRow,
} from "@handijitcom/domain-dynamic-form";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";
import { serviceError } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { jobLock } from "../job-lock";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { notFound } from "../world";
import type { ServiceWorld } from "../world";

/** The kinds of form a measurement screen shows (section 8 `forms`: ölçüm, gaz dolumu). */
const MEASUREMENT_KINDS = ["measurement", "gas_refill"] as const;

/**
 * A warning a sector asks for when one form is filled again soon on the same object
 * (`forms.repeatWarnings`, kombi: a second refill of a klima within twelve months is a leak
 * suspicion): the form's code, the days, the words shown.
 */
type RepeatWarning = {
  readonly template: string;
  readonly withinDays: number;
  readonly label: string;
  readonly text: string;
};

/** A form's field as a measurement screen draws it. */
type MeasurementField = Field;

/** A filled form as the screens show it: its answers by field code and what is out of normal. */
type Filled = {
  readonly id: string;
  readonly version: number;
  readonly filledAt: string;
  /** Its day in the company's zone: the day cut from the instant is the UTC one. */
  readonly filledOn: string;
  readonly workOrder: { readonly id: string; readonly code: string } | null;
  readonly answers: Readonly<Record<string, unknown>>;
  readonly outOfNormal: readonly string[];
};

const id = z.string().min(1);

/**
 * The measurement forms (engine document sections 4.2 Form şablonu, 5.2 forms, 6.5 R39): a
 * work order's or an object's forms of its object type, filled with only what is out of normal
 * typed (the rest takes its normal answer), each value beside the object's previous one, a value
 * outside its band kept and marked; İş emirleri › Ölçüm formları moves a band and
 * publishes a new revision. A form filled again within a sector's days marks the object (the
 * kombi's leak suspicion).
 */
const measurementOperations = (world: ServiceWorld): ModuleOps => {
  const refuseLocked = jobLock(world);
  const { forms } = world.services;
  const db = world.engine.context.db;

  /** The object type's code of an object. */
  const typeOf = (object: string): string =>
    (
      db
        .prepare(
          `SELECT t.code AS code FROM asset_object o JOIN asset_type t ON t.id = o.type_id
            WHERE o.id = ?`
        )
        .get(object) as { code: string } | undefined
    )?.code ?? notFound(world, "object", "objectNotFound");

  /** A template's fields in force today; null for one never published. */
  const fieldsOf = (template: string): readonly MeasurementField[] | null =>
    forms.templates.revisionInForce(template, world.today())?.fields ?? null;

  /**
   * The measurement templates of an object type in force, with their fields: the measurements
   * first, a gas refill after them (each kind's by name).
   */
  const templatesOf = (
    objectType: string
  ): { template: TemplateRow; fields: readonly MeasurementField[] }[] =>
    forms.templates
      .list({ status: "active" })
      .filter(
        (template) =>
          (MEASUREMENT_KINDS as readonly string[]).includes(template.kind) &&
          template.targetKind === objectType
      )
      .sort(
        (a, b) =>
          (MEASUREMENT_KINDS as readonly string[]).indexOf(a.kind) -
          (MEASUREMENT_KINDS as readonly string[]).indexOf(b.kind)
      )

      .flatMap((template) => {
        const fields = fieldsOf(template.id);
        return fields === null ? [] : [{ template, fields }];
      });

  // A response is always about its record (`forms.response.start` asks for one).
  const orderCode = (owner: { type: string; id: string }) =>
    owner.type !== WORK_ORDER_TYPE
      ? null
      : {
          id: owner.id,
          code: (
            db
              .prepare("SELECT code FROM workorder_work_order WHERE id = ?")
              .get(owner.id) as { code: string }
          ).code,
        };

  const filledOf = (response: ResponseDetail): Filled => ({
    id: response.id,
    version: response.version,
    filledAt: response.filledAt,
    filledOn: instantToZonedTime(Date.parse(response.filledAt), {
      timeZone: world.timeZone,
    }).date,
    workOrder: orderCode(response.owner as { type: string; id: string }),
    answers: Object.fromEntries(
      Object.entries(response.answers).map(([code, answer]) => [
        code,
        answer.value,
      ])
    ),
    outOfNormal: response.outOfNormal,
  });

  /** An object's filled forms of a template, the latest first. */
  const filledFor = (template: string, object: string): Filled[] =>
    forms.responses
      .list({
        templateId: template as never,
        target: { type: OBJECT_ENTITY, id: object },
        limit: 1000,
      })
      .map((row) => filledOf(forms.responses.get(row.id) as ResponseDetail));

  /** The sector's repeat warnings an object's filled forms raise now. */
  const warningsOf = (
    object: string
  ): { readonly label: string; readonly text: string }[] => {
    const rules = world.setting("forms.repeatWarnings") as RepeatWarning[];
    return rules.flatMap((rule) => {
      const template = forms.templates
        .list({})
        .find((each) => each.code === rule.template);
      if (template === undefined) return [];
      const days = filledFor(template.id, object)
        .map((filled) => filled.filledOn)
        .sort();
      const repeated = days.some(
        (day, index) =>
          index > 0 &&
          day <= addDays(days[index - 1] as string, rule.withinDays)
      );
      return repeated ? [{ label: rule.label, text: rule.text }] : [];
    });
  };

  return operationTable(world, "forms", {
    "forms.measurement.ofWorkOrder": operation({
      input: z.object({ workOrder: id }),
      run: ({ workOrder }) => {
        const order = db
          .prepare(
            "SELECT object_id AS object FROM workorder_work_order WHERE id = ? AND deleted_at IS NULL"
          )
          .get(workOrder) as { object: string | null } | undefined;
        if (order === undefined)
          notFound(world, "workOrder", "workOrderNotFound");
        const object = (order as { object: string | null }).object;
        if (object === null) return { object: null, forms: [], warnings: [] };
        return {
          object,
          forms: templatesOf(typeOf(object)).map(({ template, fields }) => {
            const filled = filledFor(template.id, object);
            const here =
              filled.find((each) => each.workOrder?.id === workOrder) ?? null;
            return {
              template: template.id,
              code: template.code,
              name: template.name,
              fields,
              filled: here,
              previous:
                filled.find(
                  (each) =>
                    each.workOrder?.id !== workOrder &&
                    (here === null || each.filledAt < here.filledAt)
                ) ?? null,
            };
          }),
          warnings: warningsOf(object),
        };
      },
    }),
    "forms.measurement.ofObject": operation({
      input: z.object({ object: id }),
      run: ({ object }) => ({
        forms: templatesOf(typeOf(object)).map(({ template, fields }) => ({
          template: template.id,
          code: template.code,
          name: template.name,
          fields,
          filled: filledFor(template.id, object),
        })),
        warnings: warningsOf(object),
      }),
    }),
    "forms.measurement.save": operation({
      input: z.object({
        workOrder: id,
        template: id,
        values: z.record(z.string(), z.unknown()),
      }),
      undo: "Ölçüm kaydedildi",
      run: ({ workOrder, template, values }) => {
        const order = db
          .prepare(
            "SELECT object_id AS object FROM workorder_work_order WHERE id = ? AND deleted_at IS NULL"
          )
          .get(workOrder) as { object: string | null } | undefined;
        if (order?.object === null || order?.object === undefined)
          throw serviceError("WRONG_STATUS", world.texts.measurementObject, {
            details: { reason: "measurementObject" },
          });
        refuseLocked(workOrder);
        const object = order.object;
        const owner = { type: WORK_ORDER_TYPE, id: workOrder };
        const existing = forms.responses
          .list({ templateId: template as never, owner, limit: 1 })
          .at(0);
        const started =
          existing === undefined
            ? forms.responses.start({
                templateId: template as never,
                owner,
                target: { type: OBJECT_ENTITY, id: object },
                // Taken now: the company's moment (a sample's past job its own day).
                filledAt: world.moment(),
              })
            : (forms.responses.get(existing.id) as ResponseDetail);
        const saved = forms.responses.save(
          started.revisionId,
          values as never,
          { id: started.id, version: started.version, fillNormal: true }
        );
        const detail = forms.responses.get(saved.id) as ResponseDetail;
        return {
          // Every code out of normal is a field of the revision it was filled on.
          outOfNormal: detail.outOfNormal.map(
            (code) =>
              (
                detail.revision.fields.find(
                  (field) => field.code === code
                ) as MeasurementField
              ).label
          ),
          warnings: warningsOf(object),
        };
      },
    }),
    "forms.limits.save": operation({
      input: z.object({
        template: id,
        version: z.number().int().min(1),
        limits: z.record(
          z.string(),
          z.object({
            lower: z.number().int().nullable(),
            upper: z.number().int().nullable(),
          })
        ),
      }),
      write: true,
      run: ({ template, version, limits }) => {
        const draft =
          forms.templates.get(template as never) ??
          notFound(world, "template", "templateNotFound");
        const fields = draft.fields.map((field) => {
          const limit = limits[field.code];
          return field.kind === "measurement" && limit !== undefined
            ? { ...field, lower: limit.lower, upper: limit.upper }
            : field;
        });
        const saved = forms.templates.save({
          id: draft.id,
          version,
          code: draft.code,
          name: draft.name,
          kind: draft.kind,
          targetType: draft.targetType,
          targetKind: draft.targetKind,
          ownerKind: draft.ownerKind,
          description: draft.description,
          status: draft.status,
          fields: fields as never,
        });
        return {
          revision: forms.templates.publish(saved.id, saved.version).revisionNo,
        };
      },
    }),
    "forms.measurement.templates": operation({
      input: z.object({}).optional(),
      run: () =>
        forms.templates
          .list({ status: "active" })
          .filter((template) =>
            (MEASUREMENT_KINDS as readonly string[]).includes(template.kind)
          )
          .map((template) => {
            const draft = forms.templates.get(template.id) as NonNullable<
              ReturnType<typeof forms.templates.get>
            >;
            return {
              id: template.id,
              version: draft.version,
              code: template.code,
              name: template.name,
              objectType: template.targetKind,
              fields: draft.fields,
            };
          }),
    }),
  });
};

export type { RepeatWarning };
export { MEASUREMENT_KINDS, measurementOperations };
