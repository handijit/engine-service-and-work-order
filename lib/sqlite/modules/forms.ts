import { OBJECT_ENTITY } from "@handijitcom/domain-asset";
import { normalValue } from "@handijitcom/domain-dynamic-form";
import type {
  TemplateDetail,
  TemplateRow,
} from "@handijitcom/domain-dynamic-form";
import {
  FORM_TEMPLATE,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { fieldOf, textOf as text } from "../values";
import type { RecordServiceRow } from "@handijitcom/engine-kit";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import type { ServiceWorld } from "../world";

/** What a form is about: a service object (section 8 `forms`: by object type). */

const orNull = (value: string): string | null => (value === "" ? null : value);

const reference = z.object({ type: z.string().min(1), id: z.string().min(1) });

/** A form's fields as domain-dynamic-form takes them (it checks each). */
const fieldList = z.array(z.record(z.string(), z.unknown()));

/** The fields a measurement form holds: one dialog's (TASARIM §4, FormDialog's seven). */
const MEASUREMENT_FIELDS = 7;

/**
 * The forms module (`forms`): domain-dynamic-form's templates (published as revisions) and the
 * responses of section 5.2. `forms.missingRequired`, the work order's completion check, is the
 * service's `responses.missingRequired`, which `workorder` asks directly.
 */
const formsOperations = (world: ServiceWorld): ModuleOps => {
  const { forms } = world.services;

  const row = (template: TemplateRow | TemplateDetail): RecordServiceRow => {
    const latest = forms.templates.latestRevision(template.id);
    return {
      id: template.id,
      version: template.version,
      created_at: template.createdAt,
      updated_at: template.updatedAt,
      deleted_at: null,
      code: template.code,
      name: template.name,
      kind: template.kind,
      object_type: orNull(template.targetKind),
      work_order_type: orNull(template.ownerKind),
      revision_no: latest?.revisionNo ?? null,
      effective_from: latest?.effectiveFrom ?? null,
    };
  };

  const records = world.bridge(FORM_TEMPLATE, {
    list: ({ search, filters, offset, limit }) => {
      const kinds = Array.isArray(filters.kind)
        ? (filters.kind as string[])
        : [];
      const rows = forms.templates
        .list(search === "" ? {} : { query: search })
        .filter(
          (template) => kinds.length === 0 || kinds.includes(template.kind)
        )
        .map(row);
      return { rows: rows.slice(offset, offset + limit), total: rows.length };
    },
    get: (id) => {
      const template = forms.templates.get(id);
      return template === null ? null : row(template);
    },
    save: ({ values, version }, previous) => {
      const value = fieldOf(values, previous);
      const draft = previous === null ? null : forms.templates.get(previous.id);
      return forms.templates.save({
        id: draft?.id ?? null,
        ...(draft === null ? {} : { version: version as number }),
        code: text(value("code")),
        name: text(value("name")),
        kind: text(value("kind")),
        targetType: draft?.targetType ?? OBJECT_ENTITY,
        targetKind: text(value("object_type")),
        ownerKind: text(value("work_order_type")),
        ...(draft === null
          ? {}
          : { description: draft.description, status: draft.status }),
        // The field editor writes the fields; the record keeps them as they are.
        fields: (draft?.fields ?? []) as never,
      }).id;
    },
    remove: ({ id, version }) => {
      forms.templates.remove(id, version);
    },
    restore: ({ id, version }) => row(forms.templates.restore(id, version)),
  });

  const id = z.string().min(1);

  const handwritten = operationTable(world, "forms", {
    "forms.template.publish": operation({
      input: z.object({
        id,
        version: z.number().int().min(1),
        effectiveFrom: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional(),
      }),
      write: true,
      run: ({ id: template, version, effectiveFrom }) =>
        forms.templates.publish(
          template,
          version,
          effectiveFrom === undefined ? {} : { effectiveFrom }
        ).revisionNo,
    }),
    "forms.template.fields.get": operation({
      input: z.object({ id }),
      run: ({ id: template }) => {
        // The field editor's read: the draft's fields and the version its save carries.
        const draft = forms.templates.get(template);
        if (draft === null)
          throw serviceError("NOT_FOUND", world.texts.notFound, {
            fields: [{ field: "id", message: world.texts.notFound }],
            details: { reason: "templateNotFound" },
          });
        return { id: draft.id, version: draft.version, fields: draft.fields };
      },
    }),
    "forms.template.fields.save": operation({
      input: z.union([
        z.object({ id, version: z.number().int().min(1), fields: fieldList }),
        z.object({
          code: z.string().trim().min(1),
          name: z.string().trim().min(1),
          kind: z.string().min(1),
          // The object type it is filled for (a sector's measurement form: its type's code).
          objectType: z.string().min(1).optional(),
          fields: fieldList,
        }),
      ]),
      undo: "Form alanları değişti",
      run: (given) => {
        // A measurement form is filled in one dialog: at most seven fields (TASARIM §4).
        const kind =
          "id" in given ? forms.templates.get(given.id)?.kind : given.kind;
        if (
          (kind === "measurement" || kind === "gas_refill") &&
          given.fields.length > MEASUREMENT_FIELDS
        )
          throw serviceError("INVALID", world.texts.measurementFields, {
            fields: [
              { field: "fields", message: world.texts.measurementFields },
            ],
            details: { reason: "tooManyFields" },
          });
        // The field editor's write (section 6.1 `form-templates`) and a sector's install
        // (section 8 `forms`): the draft's fields, which domain-dynamic-form checks (a template
        // has at least one); the next publish makes them a revision. Without an id, a new
        // template with its fields (the record alone cannot make one: it has none yet).
        if (!("id" in given)) {
          const made = forms.templates.save({
            id: null,
            code: given.code,
            name: given.name,
            kind: given.kind,
            targetType: OBJECT_ENTITY,
            ...(given.objectType === undefined
              ? {}
              : { targetKind: given.objectType }),
            fields: given.fields as never,
          });
          return { id: made.id, version: made.version };
        }
        const draft = forms.templates.get(given.id);
        if (draft === null)
          throw serviceError("NOT_FOUND", world.texts.notFound, {
            fields: [{ field: "id", message: world.texts.notFound }],
            details: { reason: "templateNotFound" },
          });
        const saved = forms.templates.save({
          id: draft.id,
          version: given.version,
          code: draft.code,
          name: draft.name,
          kind: draft.kind,
          targetType: draft.targetType,
          targetKind: draft.targetKind,
          ownerKind: draft.ownerKind,
          description: draft.description,
          status: draft.status,
          fields: given.fields as never,
        });
        return { id: saved.id, version: saved.version };
      },
    }),
    "forms.template.match": operation({
      input: z.object({
        kind: z.string().min(1),
        workOrderType: z.string().optional(),
        objectType: z.string().optional(),
      }),
      // The form a screen fills before its record exists (the intake's): the first
      // template `forms.response.start` would take, with the fields of its revision in force.
      run: ({ kind, workOrderType, objectType }) => {
        // The form is about the service object: a template made for objects matches too.
        const found = forms.templates.match({
          kind,
          targetType: OBJECT_ENTITY,
          ...(workOrderType === undefined ? {} : { ownerKind: workOrderType }),
          ...(objectType === undefined ? {} : { targetKind: objectType }),
        })[0];
        const revision =
          found === undefined
            ? null
            : forms.templates.revisionInForce(found.id, world.today());
        return found === undefined || revision === null
          ? null
          : {
              template: found.id,
              name: found.name,
              // Each field with its one normal answer (none: null), which the screen shows for
              // a field not answered: `forms.response.answer` records that one.
              fields: revision.fields.map((field) => ({
                ...field,
                normalAnswer: normalValue(field) ?? null,
              })),
            };
      },
    }),
    "forms.response.start": operation({
      input: z.object({
        template: id.optional(),
        workOrderType: z.string().optional(),
        objectType: z.string().optional(),
        kind: z.string().optional(),
        owner: reference,
        target: reference.optional(),
      }),
      undo: "Form açıldı",
      run: ({ template, workOrderType, objectType, kind, owner, target }) => {
        const templateId =
          template ??
          forms.templates.match({
            ...(workOrderType === undefined
              ? {}
              : { ownerKind: workOrderType }),
            ...(objectType === undefined
              ? {}
              : { targetType: OBJECT_ENTITY, targetKind: objectType }),
            ...(kind === undefined ? {} : { kind }),
          })[0]?.id;
        if (templateId === undefined)
          throw serviceError("NOT_FOUND", world.texts.formTemplateUnknown, {
            details: { reason: "noTemplate" },
          });
        return forms.responses.start({
          templateId,
          owner,
          ...(target === undefined ? {} : { target }),
        }).id;
      },
    }),
    "forms.response.answer": operation({
      input: z.object({
        id,
        version: z.number().int().min(1),
        values: z.record(z.string(), z.unknown()),
      }),
      undo: "Form yanıtlandı",
      run: ({ id: response, version, values }) => {
        const current = forms.responses.get(response);
        if (current === null)
          throw serviceError("NOT_FOUND", world.texts.notFound, {
            details: { reason: "responseNotFound" },
          });
        // Section 5.2: only what is out of normal is written; the rest takes its normal answer.
        const saved = forms.responses.save(
          current.revisionId,
          values as never,
          {
            id: response,
            version,
            fillNormal: true,
          } as never
        );
        return { version: saved.version, outOfNormal: saved.outOfNormal };
      },
    }),
    "forms.response.previous": operation({
      input: z.object({
        object: id,
        template: id,
        limit: z.number().int().min(1).max(50).optional(),
      }),
      run: ({ object, template, limit }) =>
        forms.responses
          .previousFor({
            templateId: template,
            target: { type: OBJECT_ENTITY, id: object },
            ...(limit === undefined ? {} : { limit }),
          })
          .map((response) => ({
            id: response.id,
            filledAt: response.filledAt,
            answers: response.answers,
          })),
    }),
  });

  return { ...records, ...handwritten };
};

export { formsOperations };
