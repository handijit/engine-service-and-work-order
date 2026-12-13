import type { TableDefinition } from "@handijitcom/data";
import type { SqlConnection } from "@handijitcom/data/sqlite";
import {
  ACCESS_TABLES,
  ACCESS_SCHEMA_VERSION,
  migrateAccessSchema,
} from "@handijitcom/access/sqlite";
import {
  DOC_TEMPLATE_SCHEMA_VERSION,
  DOC_TEMPLATE_TABLES,
  migrateDocTemplateSchema,
} from "@handijitcom/doc-template/sqlite";
import { ASSET_MODULE } from "@handijitcom/domain-asset/sqlite";
import {
  ATTACHMENT_SCHEMA_STEPS,
  ATTACHMENT_TABLES,
} from "@handijitcom/domain-attachment/sqlite";
import { COMMERCIAL_DOCUMENT_MODULE } from "@handijitcom/domain-commercial-document/sqlite";
import { COMMISSION_MODULE } from "@handijitcom/domain-commission/sqlite";
import {
  COMMUNICATION_SCHEMA_STEPS,
  COMMUNICATION_TABLES,
} from "@handijitcom/domain-communication/sqlite";
import {
  CUSTOM_FIELD_SCHEMA_VERSION,
  CUSTOM_FIELD_TABLES,
  migrateCustomFieldSchema,
} from "@handijitcom/domain-custom-field/sqlite";
import {
  CUSTOMER_APPROVAL_SCHEMA_STEPS,
  CUSTOMER_APPROVAL_TABLES,
} from "@handijitcom/domain-customer-approval/sqlite";
import {
  DYNAMIC_FORM_SCHEMA_STEPS,
  DYNAMIC_FORM_TABLES,
} from "@handijitcom/domain-dynamic-form/sqlite";
import { EMPLOYEE_MODULE } from "@handijitcom/domain-employee/sqlite";
import { PARTY_MODULE } from "@handijitcom/domain-party/sqlite";
import {
  PRODUCT_SCHEMA_STEPS,
  PRODUCT_TABLES,
} from "@handijitcom/domain-product/sqlite";
import {
  REMINDER_SCHEMA_STEPS,
  REMINDER_TABLES,
} from "@handijitcom/domain-reminder/sqlite";
import { SAFEKEEPING_MODULE } from "@handijitcom/domain-safekeeping/sqlite";
import {
  migrateSchedulingSchema,
  SCHEDULING_SCHEMA_VERSION,
  SCHEDULING_TABLES,
} from "@handijitcom/domain-scheduling/sqlite";
import {
  STOCK_SCHEMA_STEPS,
  STOCK_TABLES,
} from "@handijitcom/domain-stock/sqlite";
import {
  migrateTaxSchema,
  TAX_SCHEMA_VERSION,
  TAX_TABLES,
} from "@handijitcom/domain-tax/sqlite";
import { TREASURY_MODULE } from "@handijitcom/domain-treasury/sqlite";
import { VEHICLE_MODULE } from "@handijitcom/domain-vehicle/sqlite";
import {
  migrateWorkOrderSchema,
  WORK_ORDER_SCHEMA_VERSION,
  WORK_ORDER_TABLES,
} from "@handijitcom/domain-work-order/sqlite";
import { defineEngineModule } from "@handijitcom/engine-kit/sqlite";
import type { EngineModule } from "@handijitcom/engine-kit/sqlite";
import {
  migratePrintSchema,
  PRINT_SCHEMA_VERSION,
  PRINT_TABLES,
} from "@handijitcom/print/sqlite";
import {
  migrateReportSchema,
  REPORT_SCHEMA_VERSION,
  REPORT_TABLES,
} from "@handijitcom/report/sqlite";
import {
  WORKFLOW_SCHEMA_STEPS,
  WORKFLOW_TABLES,
} from "@handijitcom/workflow/sqlite";

import { SERVICE_SCHEMA_SQL, SERVICE_TABLES } from "./schema";

type Tables = Readonly<Record<string, TableDefinition>>;

/**
 * A package that publishes its migration as a function and its version only (not its steps):
 * the module has as many steps as the package's version, every one empty but the last, which
 * runs the package's own migration. Both keep their version in the same `<name>_schema` row,
 * so a file the package migrated alone is the same file, and the package's next step is the
 * engine's next step.
 *
 * TODO(owner): access, print, report, doc-template, domain-tax, domain-custom-field,
 * domain-scheduling and domain-work-order do not publish their steps (`*_SCHEMA_STEPS`) or an
 * engine module (`*_MODULE`); with them this adapter goes (package gap, FAZ4 section 3).
 */
const delegated = (
  name: string,
  layer: "infrastructure" | "domain",
  tables: Tables,
  version: number,
  migrate: (
    db: SqlConnection,
    options: { transaction: <T>(work: () => T) => T }
  ) => unknown,
  after: readonly string[] = []
): EngineModule =>
  defineEngineModule({
    name,
    layer,
    tables: Object.values(tables),
    steps: [
      ...new Array<string>(version - 1).fill(""),
      (db: SqlConnection): void => {
        migrate(db, { transaction: (work) => work() });
      },
    ],
    after,
  });

const stepped = (
  name: string,
  tables: Tables,
  steps: readonly (string | ((db: SqlConnection) => void))[],
  after: readonly string[] = []
): EngineModule =>
  defineEngineModule({
    name,
    layer: "domain",
    tables: Object.values(tables),
    steps,
    after,
  });

/** The engine's own module: section 3.1's tables in one step. */
const SERVICE_MODULE: EngineModule = defineEngineModule({
  name: "service",
  layer: "engine",
  tables: SERVICE_TABLES,
  steps: [SERVICE_SCHEMA_SQL],
  after: ["access", "party", "asset", "workorder"],
});

/**
 * The migration chain of the engine (engine document section 3.3, ORTAK section 8): data and
 * engine-kit (by `migrateModules` itself), the infrastructure, the domain packages of wave 1
 * in the document's order, then the engine. Wave 2's packages (`billingschedule`, `casefile`,
 * `opportunity`, `contract`, `sla`, `fieldvisit`) and the add-on infrastructure (`connect`) are
 * not published yet; they join as new modules of a later minor (FAZ4 R3).
 */
const SERVICE_MIGRATION_CHAIN: readonly EngineModule[] = Object.freeze([
  delegated(
    "access",
    "infrastructure",
    ACCESS_TABLES,
    ACCESS_SCHEMA_VERSION,
    migrateAccessSchema
  ),
  defineEngineModule({
    name: "workflow",
    layer: "infrastructure",
    tables: Object.values(WORKFLOW_TABLES),
    steps: WORKFLOW_SCHEMA_STEPS,
  }),
  delegated(
    "print",
    "infrastructure",
    PRINT_TABLES,
    PRINT_SCHEMA_VERSION,
    migratePrintSchema
  ),
  delegated(
    "report",
    "infrastructure",
    REPORT_TABLES,
    REPORT_SCHEMA_VERSION,
    migrateReportSchema
  ),
  delegated(
    "doctemplate",
    "infrastructure",
    DOC_TEMPLATE_TABLES,
    DOC_TEMPLATE_SCHEMA_VERSION,
    migrateDocTemplateSchema
  ),
  defineEngineModule(PARTY_MODULE),
  delegated("tax", "domain", TAX_TABLES, TAX_SCHEMA_VERSION, migrateTaxSchema),
  delegated(
    "customfield",
    "domain",
    CUSTOM_FIELD_TABLES,
    CUSTOM_FIELD_SCHEMA_VERSION,
    migrateCustomFieldSchema
  ),
  stepped("attachment", ATTACHMENT_TABLES, ATTACHMENT_SCHEMA_STEPS),
  stepped("reminder", REMINDER_TABLES, REMINDER_SCHEMA_STEPS),
  stepped("communication", COMMUNICATION_TABLES, COMMUNICATION_SCHEMA_STEPS, [
    "party",
  ]),
  stepped("product", PRODUCT_TABLES, PRODUCT_SCHEMA_STEPS),
  stepped("stock", STOCK_TABLES, STOCK_SCHEMA_STEPS, ["product"]),
  defineEngineModule(COMMERCIAL_DOCUMENT_MODULE),
  defineEngineModule(TREASURY_MODULE),
  defineEngineModule(ASSET_MODULE),
  defineEngineModule(VEHICLE_MODULE),
  delegated(
    "scheduling",
    "domain",
    SCHEDULING_TABLES,
    SCHEDULING_SCHEMA_VERSION,
    migrateSchedulingSchema
  ),
  defineEngineModule(EMPLOYEE_MODULE),
  delegated(
    "workorder",
    "domain",
    WORK_ORDER_TABLES,
    WORK_ORDER_SCHEMA_VERSION,
    migrateWorkOrderSchema,
    ["party", "workflow", "stock"]
  ),
  stepped("dynamicform", DYNAMIC_FORM_TABLES, DYNAMIC_FORM_SCHEMA_STEPS),
  stepped(
    "customerapproval",
    CUSTOMER_APPROVAL_TABLES,
    CUSTOMER_APPROVAL_SCHEMA_STEPS
  ),
  defineEngineModule(SAFEKEEPING_MODULE),
  defineEngineModule(COMMISSION_MODULE),
  SERVICE_MODULE,
]);

export { SERVICE_MIGRATION_CHAIN, SERVICE_MODULE };
