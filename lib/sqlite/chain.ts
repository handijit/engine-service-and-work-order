import { ACCESS_MODULE } from "@handijitcom/access/sqlite";
import { DOC_TEMPLATE_MODULE } from "@handijitcom/doc-template/sqlite";
import { ASSET_MODULE } from "@handijitcom/domain-asset/sqlite";
import { ATTACHMENT_MODULE } from "@handijitcom/domain-attachment/sqlite";
import { BILLING_SCHEDULE_MODULE } from "@handijitcom/domain-billing-schedule/sqlite";
import { CASE_FILE_MODULE } from "@handijitcom/domain-case-file/sqlite";
import { COMMERCIAL_DOCUMENT_MODULE } from "@handijitcom/domain-commercial-document/sqlite";
import { COMMISSION_MODULE } from "@handijitcom/domain-commission/sqlite";
import { COMMUNICATION_MODULE } from "@handijitcom/domain-communication/sqlite";
import { CONTRACT_MODULE } from "@handijitcom/domain-contract/sqlite";
import { CUSTOM_FIELD_MODULE } from "@handijitcom/domain-custom-field/sqlite";
import { DYNAMIC_FORM_MODULE } from "@handijitcom/domain-dynamic-form/sqlite";
import { EMPLOYEE_MODULE } from "@handijitcom/domain-employee/sqlite";
import { FIELD_VISIT_MODULE } from "@handijitcom/domain-field-visit/sqlite";
import { OPPORTUNITY_MODULE } from "@handijitcom/domain-opportunity/sqlite";
import { PARTY_MODULE } from "@handijitcom/domain-party/sqlite";
import {
  dropInheritedVatRates,
  PRODUCT_MODULE,
} from "@handijitcom/domain-product/sqlite";
import { REMINDER_MODULE } from "@handijitcom/domain-reminder/sqlite";
import { SAFEKEEPING_MODULE } from "@handijitcom/domain-safekeeping/sqlite";
import { SCHEDULING_MODULE } from "@handijitcom/domain-scheduling/sqlite";
import { SLA_MODULE } from "@handijitcom/domain-sla/sqlite";
import { STOCK_MODULE } from "@handijitcom/domain-stock/sqlite";
import { TAX_MODULE } from "@handijitcom/domain-tax/sqlite";
import { TREASURY_MODULE } from "@handijitcom/domain-treasury/sqlite";
import { VEHICLE_MODULE } from "@handijitcom/domain-vehicle/sqlite";
import { WORK_ORDER_MODULE } from "@handijitcom/domain-work-order/sqlite";
import { VAT_RATE_SETTING } from "@handijitcom/app-kit";
import type { Pct2 } from "@handijitcom/decimal";
import { SERVICE_SETTINGS } from "@handijitcom/engine-service-and-work-order";
import { defineEngineModule } from "@handijitcom/engine-kit/sqlite";
import type {
  EngineModule,
  EngineModuleSpec,
} from "@handijitcom/engine-kit/sqlite";
import { PRINT_MODULE } from "@handijitcom/print/sqlite";
import { REPORT_MODULE } from "@handijitcom/report/sqlite";
import { WORKFLOW_MODULE } from "@handijitcom/workflow/sqlite";

import {
  SERVICE_SCHEMA_SQL,
  SERVICE_SCHEMA_STEP_2_SQL,
  SERVICE_SCHEMA_STEP_4_SQL,
  SERVICE_TABLES,
} from "./schema";

/** The engine's own module: section 3.1's tables. */
const SERVICE_MODULE: EngineModule = defineEngineModule({
  name: "service",
  layer: "engine",
  tables: SERVICE_TABLES,
  steps: [
    SERVICE_SCHEMA_SQL,
    SERVICE_SCHEMA_STEP_2_SQL,
    // Every card had to have a rate until now; one that is the company's is the company's to change.
    (db) => {
      dropInheritedVatRates(db, {
        companyRate: () => SERVICE_SETTINGS[VAT_RATE_SETTING] as Pct2,
      });
    },
    SERVICE_SCHEMA_STEP_4_SQL,
  ],
  after: [
    "access",
    "party",
    "asset",
    "workorder",
    "workflow",
    "employee",
    "scheduling",
    "reminder",
    "attachment",
    "dynamicform",
  ],
});

/**
 * The migration chain of the engine (engine document section 3.3, ORTAK section 8): data and
 * engine-kit (by `migrateModules` itself), the infrastructure, every domain package in the
 * document's order, then the engine. Each package declares its own module (`<NAME>_MODULE`), so
 * its name, layer, tables and steps never drift between engines. A module joins the chain only
 * forward and only by adding.
 */
const SERVICE_MIGRATION_CHAIN: readonly EngineModule[] = Object.freeze([
  ...(
    [
      ACCESS_MODULE,
      WORKFLOW_MODULE,
      PRINT_MODULE,
      REPORT_MODULE,
      DOC_TEMPLATE_MODULE,
      PARTY_MODULE,
      TAX_MODULE,
      CUSTOM_FIELD_MODULE,
      ATTACHMENT_MODULE,
      REMINDER_MODULE,
      COMMUNICATION_MODULE,
      PRODUCT_MODULE,
      STOCK_MODULE,
      COMMERCIAL_DOCUMENT_MODULE,
      TREASURY_MODULE,
      BILLING_SCHEDULE_MODULE,
      ASSET_MODULE,
      VEHICLE_MODULE,
      SCHEDULING_MODULE,
      EMPLOYEE_MODULE,
      WORK_ORDER_MODULE,
      DYNAMIC_FORM_MODULE,
      SAFEKEEPING_MODULE,
      CASE_FILE_MODULE,
      OPPORTUNITY_MODULE,
      CONTRACT_MODULE,
      SLA_MODULE,
      FIELD_VISIT_MODULE,
      COMMISSION_MODULE,
    ] as readonly EngineModuleSpec[]
  ).map((module) => defineEngineModule(module)),
  SERVICE_MODULE,
]);

export { SERVICE_MIGRATION_CHAIN, SERVICE_MODULE };
