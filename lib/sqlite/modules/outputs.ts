import { readCompany } from "@handijitcom/data/sqlite";
import { companyLogoUrl } from "@handijitcom/engine-kit/sqlite";
import type { DocumentCompany } from "@handijitcom/document-theme";
import {
  LABEL_TEMPLATES,
  SERVICE_OUTPUTS,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { readablePhone } from "@handijitcom/engine-kit";
import { objectCard } from "../object-card";
import type { OutputProvider, ServiceWorld } from "../world";

const text = (value: string | null): string | null =>
  value === null || value === "" ? null : value;

/**
 * The outputs module (`outputs`): the printed outputs the modules registered with `core` (section
 * 6.4: `work-order`, `receipt`, `invoice`, `purchase-order`, `period-report`, the cash close's
 * `cash-close`, and M3's `intake-receipt`, `delivery-receipt`, `approval-list`,
 * `safekeeping-receipt`, `service-report`, `comparison`) and its own `label` of the kinds the
 * modules registered, their Excel files (`outputs.excel`), several records of one output merged
 * (`outputs.merge`), their templates installed in `@handijitcom/doc-template`'s store at every
 * start (idempotent) in `@handijitcom/document-theme`'s look, rendered as a printable HTML document
 * with the company's identity at its head (ORTAK §15), and a template's change published as its
 * next revision. A PDF and a printer are main's (`@handijitcom/print`).
 *
 * The letterhead is the company's identity from `data_company` and its logo (engine-kit's
 * `companyLogoUrl`, a `data:` URL; ORTAK §15), which `@handijitcom/document-theme` fits to every
 * paper (A4, A5, a receipt roll) whatever its shape.
 */
const outputsOperations = (world: ServiceWorld): ModuleOps => {
  const { templates } = world.services;
  const data = world.engine.context.data;
  if (world.isModuleOn("outputs")) {
    // A label of any kind a module registered (section 6.4 `label`: the data is the owner's).
    world.registry.outputs.set("label", {
      code: "label",
      module: "outputs",
      layouts: LABEL_TEMPLATES,
      data: (record, _company, params) => {
        const fields = world.registry.labels.get(String(params.kind));
        if (fields === undefined)
          throw serviceError("INVALID", world.texts.labelKindUnknown, {
            fields: [{ field: "kind", message: world.texts.labelKindUnknown }],
            details: { reason: "labelKindUnknown" },
          });
        return fields(record);
      },
    });
    templates.install(
      [...world.registry.outputs.values()].flatMap((provider) =>
        Object.values(provider.layouts)
      )
    );
  }

  const companyOf = (): DocumentCompany => {
    const company = readCompany(data);
    // A file not set up as a company yet (data contract section 6.2) prints no letterhead: the
    // document lists `company.name` as missing.
    return company === null
      ? ({} as DocumentCompany)
      : {
          name: company.name,
          legalName: text(company.legal_name),
          address: text(company.address),
          taxOffice: text(company.tax_office),
          taxNumber: text(company.tax_number),
          phone: readablePhone(company.phone),
          email: text(company.email),
          // Ayarlar › Firma's logo (ORTAK §15), fitted to each paper by the theme.
          logo: companyLogoUrl(data),
        };
  };
  /**
   * The object a document's data names: a work order's own (the record is the order, whose data
   * named its object), else the one object that keeps the code it gave.
   */
  const objectIdOf = (
    output: string,
    record: string,
    given: { code?: unknown }
  ): string | null => {
    const declared = SERVICE_OUTPUTS[output as keyof typeof SERVICE_OUTPUTS];
    if (declared?.record === "workorder.work_order")
      return (
        world.services.workOrders.getWorkOrder({ id: record }) as {
          objectId: string;
        }
      ).objectId;
    const found = world.engine.db.all<{ id: string }>(
      "SELECT id FROM asset_object WHERE deleted_at IS NULL AND code = ? LIMIT 2",
      String(given.code)
    );
    return found.length === 1 ? (found[0] as { id: string }).id : null;
  };
  /**
   * A document's data as every template reads it: the sector's words
   * (`terms.object`) and the object it names as people read it (the object card: "Plaka"
   * 34 ORN 100, make and model, the work order's meter reading), whichever module gave the data.
   */
  const documentOf = (
    output: string,
    record: string,
    data: Readonly<Record<string, unknown>>
  ): Readonly<Record<string, unknown>> => {
    const terms = { object: world.term("object") };
    const given = data.object as { code?: unknown } | null;
    if (given === null || typeof given !== "object") return { ...data, terms };
    const objectId = objectIdOf(output, record, given);
    const declared = SERVICE_OUTPUTS[output as keyof typeof SERVICE_OUTPUTS];
    const card =
      objectId === null
        ? null
        : objectCard(
            world,
            objectId,
            declared?.record === "workorder.work_order" ? record : undefined
          );
    return {
      ...data,
      terms,
      object: card === null ? given : { ...given, ...card },
    };
  };
  const providerOf = (code: string): OutputProvider => {
    const provider = world.registry.outputs.get(code);
    if (provider === undefined)
      throw serviceError("NOT_FOUND", world.texts.outputUnknown, {
        fields: [{ field: "output", message: world.texts.outputUnknown }],
        details: { reason: "outputUnknown" },
      });
    return provider;
  };

  const layoutOf = (provider: OutputProvider, layout: string | undefined) => {
    const papers = Object.keys(provider.layouts);
    const paper = layout ?? (papers[0] as string);
    const template = provider.layouts[paper];
    if (template === undefined)
      throw serviceError("INVALID", world.texts.layoutUnknown, {
        fields: [{ field: "layout", message: world.texts.layoutUnknown }],
        details: { reason: "layoutUnknown", layouts: papers },
      });
    return { paper, template };
  };
  const printedOf = (
    paper: string,
    printed: ReturnType<typeof templates.render>,
    title?: string
  ) => ({
    html: printed.html,
    // The document's name on screen and as a file when its output words it (a work order's).
    ...(title === undefined ? {} : { title }),
    paper,
    widthMm: printed.widthMm,
    heightMm: printed.heightMm,
    missing: printed.missing,
    revisionId: printed.revisionId,
  });
  const item = z.object({
    output: z.string().min(1),
    record: z.string().min(1),
    layout: z.string().min(1).optional(),
    params: z.record(z.string(), z.unknown()).optional(),
  });

  return operationTable(world, "outputs", {
    "outputs.render": operation({
      input: item,
      run: ({ output, record, layout, params }) => {
        const provider = providerOf(output);
        // A label kind with an approved design prints that document whole (ux/oto-servis.md 1.10).
        const designed =
          output === "label"
            ? world.registry.labelDocuments.get(String(params?.kind))
            : undefined;
        if (designed !== undefined) {
          const printed = designed(record);
          return {
            html: printed.html,
            title: printed.title,
            paper: `label-${String(printed.widthMm)}x${String(printed.heightMm)}`,
            widthMm: printed.widthMm,
            heightMm: printed.heightMm,
            missing: [],
            revisionId: null,
          };
        }
        const { paper, template } = layoutOf(provider, layout);
        const title = provider.title?.();
        return printedOf(
          paper,
          templates.render(
            template.key,
            documentOf(
              output,
              record,
              provider.data(record, companyOf(), params ?? {}, paper)
            ),
            { title: title ?? template.name, stylesheet: world.stylesheet }
          ),
          title
        );
      },
    }),
    // Several records of one output in one document, each on its own page (main makes it one
    // PDF). TODO(package): doc-template prints the pages of one template only
    // (`renderPages`), so outputs of different templates are not merged.
    "outputs.merge": operation({
      input: z.object({ items: z.array(item).min(1).max(500) }),
      run: ({ items }) => {
        const first = items[0] as (typeof items)[number];
        const provider = providerOf(first.output);
        const { paper, template } = layoutOf(provider, first.layout);
        if (
          items.some(
            (other) =>
              other.output !== first.output ||
              layoutOf(provider, other.layout).paper !== paper
          )
        )
          throw serviceError("INVALID", world.texts.mergeMixed, {
            fields: [{ field: "items", message: world.texts.mergeMixed }],
            details: { reason: "mergeMixed" },
          });
        const company = companyOf();
        const title = provider.title?.();
        return printedOf(
          paper,
          templates.renderPages(
            template.key,
            items.map((other) =>
              documentOf(
                other.output,
                other.record,
                provider.data(other.record, company, other.params ?? {}, paper)
              )
            ),
            { title: title ?? template.name, stylesheet: world.stylesheet }
          ),
          title
        );
      },
    }),
    "outputs.excel": operation({
      input: item.omit({ layout: true }),
      run: ({ output, record, params }) => {
        const excel = providerOf(output).excel;
        if (excel === undefined)
          throw serviceError("INVALID", world.texts.excelUnknown, {
            fields: [{ field: "output", message: world.texts.excelUnknown }],
            details: { reason: "excelUnknown" },
          });
        return excel(record, params ?? {});
      },
    }),
    "outputs.template.save": operation({
      input: z.object({
        key: z.string().min(1),
        version: z.number().int().min(1),
        source: z.string().optional(),
        css: z.string().optional(),
        note: z.string().optional(),
      }),
      write: true,
      run: ({ key, version, note, ...patch }) => {
        const template = templates.get(key);
        const draft = templates.saveDraft(template.id, version, patch);
        const published = templates.publish(draft.id, draft.version, {
          note: note ?? null,
        });
        return published;
      },
    }),
  });
};

export { outputsOperations };
