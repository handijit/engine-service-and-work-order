import {
  initCompany,
  readCompany,
  updateCompany,
  writeCompanyLogo,
} from "@handijitcom/data/sqlite";
import type { CompanyRow } from "@handijitcom/data/sqlite";
import { newId } from "@handijitcom/data";
import { formatPhone } from "@handijitcom/tr";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { logoUrl, readablePhone } from "../company";
import type { ServiceWorld } from "../world";

/** A record the global search found (app-kit's `SearchHit`). */
type ShellHit = {
  readonly kind: "object" | "account" | "work-order" | "product";
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
};

type Row = Record<string, unknown> & { id: string };

/** The setting that says the file's first start is done (section 10). */
const FIRST_RUN_KEY = "shell.started";

/** How many hits of one kind the search answers. */
const PER_KIND = 5;

/** A work order's number as typed (`IE000001`, `ie 12`). */
const WORK_ORDER_NO = /^[a-z]{1,4}\s?\d{1,9}$/i;

const optionalText = z.string().trim().max(500).nullable().optional();

/** The company's details as Settings edits them (ORTAK section 1, D30). */
const companyFields = {
  name: z.string().trim().min(1).max(200),
  legal_name: optionalText,
  tax_office: optionalText,
  tax_number: z
    .string()
    .trim()
    .regex(/^(\d{10}|\d{11})?$/)
    .nullable()
    .optional(),
  address: optionalText,
  phone: optionalText,
  email: optionalText,
};

const companyOf = (row: CompanyRow | null): Record<string, unknown> | null =>
  row === null
    ? null
    : {
        id: row.id,
        version: row.version,
        name: row.name,
        legal_name: row.legal_name,
        tax_office: row.tax_office,
        tax_number: row.tax_number,
        address: row.address,
        phone: row.phone,
        email: row.email,
        time_zone: row.time_zone,
      };

/**
 * The shell module (`shell`, data process side): the global search of Ctrl+K (section 5.2
 * `shell.search`: a plate or serial, a phone, a work order's number, a name) over the modules
 * that are on, and the company's identity Settings edits (`data_company`, D30), which every
 * printout heads with. `shell.company.ensure` is main's: it sets a new file up as the company the
 * registry made it for.
 */
const shellOperations = (world: ServiceWorld, ops: ModuleOps): ModuleOps => {
  const data = world.engine.context.data;
  const call = (channel: string, input?: unknown): unknown =>
    (ops[channel] as (input?: unknown) => unknown)(input);
  const page = (channel: string, search: string): Row[] =>
    (call(channel, { search, limit: PER_KIND }) as { rows: Row[] }).rows;

  const objects = (text: string): ShellHit[] =>
    (call("asset.object.lookup", { code: text }) as { value: Row[] }).value
      .slice(0, PER_KIND)
      .map((row) => ({
        kind: "object",
        id: row.id,
        title: String(row.code),
        ...(row.name ? { subtitle: String(row.name) } : {}),
      }));
  const accounts = (text: string): ShellHit[] =>
    page("party.account:list", text).map((row) => ({
      kind: "account",
      id: row.id,
      title: String(row.name),
      // The phone as people read it ("0532 987 65 43"), not as it is kept (a saved one is
      // always a valid E.164 number).
      ...(row.phone ? { subtitle: formatPhone(row.phone) as string } : {}),
    }));
  const workOrders = (text: string): ShellHit[] => {
    if (!WORK_ORDER_NO.test(text)) return [];
    const code = text.replace(/\s/g, "").toUpperCase();
    // Each with its object and customer, as the counter names it (audit N23):
    // "IE000041", "34 ORN 100 · Ayşe Yılmaz".
    return world.engine.db
      .all<{ id: string; code: string; subtitle: string }>(
        `SELECT w.id AS id, w.code AS code,
                COALESCE(service_object_code(o.id, o.code) || ' · ', '') || c.name AS subtitle
           FROM workorder_work_order w
           JOIN party_account a ON a.id = w.customer_account_id
           JOIN party_contact c ON c.id = a.contact_id
           LEFT JOIN asset_object o ON o.id = w.object_id
          WHERE w.deleted_at IS NULL AND (w.code = ? OR w.code LIKE ?)
          ORDER BY w.code DESC LIMIT ${PER_KIND}`,
        code,
        `%${code.replace(/^[A-Z]+/, "").padStart(6, "0")}`
      )
      .map((row) => ({
        kind: "work-order",
        id: row.id,
        title: row.code,
        subtitle: row.subtitle,
      }));
  };
  const products = (text: string): ShellHit[] =>
    page("catalog.product:list", text).map((row) => ({
      kind: "product",
      id: row.id,
      title: String(row.name),
      subtitle: String(row.code),
    }));

  return operationTable(world, "shell", {
    "shell.search": operation({
      input: z.object({ text: z.string().trim().min(1).max(100) }),
      run: ({ text }): ShellHit[] => [
        ...(world.isModuleOn("workorder") ? workOrders(text) : []),
        ...(world.isModuleOn("asset") ? objects(text) : []),
        ...(world.isModuleOn("party") ? accounts(text) : []),
        ...(world.isModuleOn("catalog") ? products(text) : []),
      ],
    }),
    "shell.company.get": operation({
      input: z.object({}).optional(),
      run: () => companyOf(readCompany(data)),
    }),
    "shell.company.save": operation({
      input: z.object({
        version: z.number().int().min(1).optional(),
        ...companyFields,
        name: companyFields.name.optional(),
      }),
      undo: "Firma bilgileri değiştirildi",
      // The phone kept as it is read (audit E23): Settings and every letterhead show it so. A
      // file with no company yet (a program started by app-kit's `startProgram`) gets it here,
      // at the first start or the first save of Ayarlar > Firma.
      run: ({ version, ...given }) => {
        const patch =
          given.phone === undefined
            ? given
            : { ...given, phone: readablePhone(given.phone) };
        const company = readCompany(data);
        if (company === null)
          return companyOf(
            initCompany(data, {
              id: newId(),
              ...patch,
              name: patch.name ?? "Firmam",
            } as never)
          );
        return companyOf(
          updateCompany(data, version ?? company.version, patch)
        );
      },
    }),
    // The logo every printout heads with (D30): PNG, JPEG or WebP, at most 1 MB (data's rule),
    // crossing the processes as base64; answered as a `data:` URL, or null.
    "shell.company.logo.get": operation({
      input: z.object({}).optional(),
      run: () => logoUrl(world),
    }),
    "shell.company.logo.save": operation({
      input: z.object({ base64: z.string().min(1).nullable() }),
      write: true,
      run: ({ base64 }) => {
        writeCompanyLogo(
          data,
          base64 === null ? null : Buffer.from(base64, "base64")
        );
        return logoUrl(world);
      },
    }),
    // Section 10's first start (audit E21): a file nobody has started yet and that has no
    // account of its own is offered the company's name and "örnek veriyle / boş başla".
    "shell.firstRun": operation({
      input: z.object({}).optional(),
      run: () => {
        const started = (
          call("core.settings.get", { keys: [FIRST_RUN_KEY] }) as {
            value: Record<string, { value: unknown }>;
          }
        ).value[FIRST_RUN_KEY]?.value;
        const accounts = world.engine.db.all<{ n: number }>(
          "SELECT COUNT(*) AS n FROM party_account WHERE deleted_at IS NULL"
        )[0]?.n;
        return {
          due: started !== true && accounts === 0,
          company: companyOf(readCompany(data)),
        };
      },
    }),
    "shell.firstRun.done": operation({
      input: z.object({}).optional(),
      write: true,
      run: () => {
        const answer = call("core.settings.save", {
          key: FIRST_RUN_KEY,
          value: true,
        }) as { ok: boolean };
        return { done: answer.ok };
      },
    }),
    "shell.company.ensure": operation({
      input: z.object({ id: z.uuid(), name: companyFields.name }),
      write: true,
      run: ({ id, name }) =>
        companyOf(readCompany(data) ?? initCompany(data, { id, name })),
    }),
  });
};

export type { ShellHit };
export { shellOperations };
