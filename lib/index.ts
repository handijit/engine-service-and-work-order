// The pure entry: the engine's catalog, records, operations, permissions, texts and terms. It
// loads in every process (main, the data process, a preload and a page).
export type { BackupRequester } from "./shared/backup";
export { BACKUP_EXTENSION, BACKUP_KEEP_AUTO } from "./shared/backup";
export type { ModuleSetGap, ServiceModuleSpec } from "./shared/catalog";
export {
  assertModuleSet,
  moduleSetGaps,
  SERVICE_BUILT_MODULES,
  SERVICE_MODULE_CODES,
  SERVICE_MODULE_LIST,
  SERVICE_MODULES,
} from "./shared/catalog";
export type { ServiceRefusalCode } from "./shared/errors";
export {
  isServiceRefusal,
  SERVICE_REFUSAL_CODES,
  serviceError,
} from "./shared/errors";
export type { ServiceOperationSpec } from "./shared/operations";
export {
  SERVICE_INTERNAL_CHANNELS,
  SERVICE_OPERATIONS,
  serviceChannelRules,
  serviceChannels,
  serviceWriteChannels,
} from "./shared/operations";
export {
  modulePermissions,
  SERVICE_PERMISSION_SPECS,
  SERVICE_PERMISSIONS,
} from "./shared/permissions";
export {
  NO_OBJECT_CODE,
  ASSET_OBJECT,
  ASSET_PLAN,
  ASSET_TYPE,
  INTERVAL_UNIT_OPTIONS,
  METER_UNIT_OPTIONS,
  OBJECT_STATUS_OPTIONS,
} from "./shared/records/asset";
export {
  BRAND,
  FAULT_CODE,
  PRODUCT,
  PRODUCT_KIND_OPTIONS,
  QUALITY_CLASS_OPTIONS,
  TRACKING_OPTIONS,
  UNIT_OPTIONS,
} from "./shared/records/catalog";
export {
  DOCUMENT_SERIES,
  INVOICE,
  INVOICE_STATUS_OPTIONS,
  SERIES_TYPE_OPTIONS,
  TILL,
} from "./shared/records/billing";
export {
  PART_WAIT,
  PART_WAIT_STATUS_OPTIONS,
  PURCHASE_ORDER,
} from "./shared/records/parts";
export { FORM_KIND_OPTIONS, FORM_TEMPLATE } from "./shared/records/forms";
export {
  MESSAGE_CHANNEL_OPTIONS,
  MESSAGE_TEMPLATE,
  MESSAGE_TRIGGER,
  TASK,
  TASK_KIND_OPTIONS,
  TRIGGER_EVENT_OPTIONS,
  TRIGGER_STATUS_OPTIONS,
} from "./shared/records/messaging";
export { serviceRecord, SERVICE_RECORDS } from "./shared/records";
export {
  ACCOUNT,
  ACCOUNT_KINDS,
  CONTACT_PERSON,
  LOCATION,
  LOCATION_KINDS,
  TAG,
  TAG_TONES,
} from "./shared/records/party";
export { VEHICLE } from "./shared/records/vehicle";
export {
  RECALL,
  RECALL_REASON_OPTIONS,
  RECALL_STATUS_OPTIONS,
} from "./shared/records/recall";
export { REQUEST, REQUEST_CHANNEL_OPTIONS } from "./shared/records/request";
export type {
  PriorityRuleSpec,
  RequestGrade,
  RequestStatus,
  RequestTone,
  TriageField,
} from "./shared/request";
export {
  DEFAULT_PRIORITY_RULES,
  DEFAULT_TRIAGE,
  OPEN_REQUEST_STATUSES,
  REQUEST_GRADE_ORDER,
  REQUEST_GRADES,
  REQUEST_STATUSES,
  REQUEST_WINDOWS,
  triageFact,
  triageFacts,
  triageWarnings,
} from "./shared/request";
export {
  COMMISSION_METHOD_OPTIONS,
  COMMISSION_PERIOD_STATUS_OPTIONS,
  COMMISSION_RULE,
} from "./shared/records/commission";
export { EMPLOYEE, SKILL } from "./shared/records/staff";
export {
  APPOINTMENT,
  APPOINTMENT_STATUS_OPTIONS,
  RESOURCE,
  RESOURCE_STATUS_OPTIONS,
} from "./shared/records/planning";
export {
  SAFEKEEPING_ITEM,
  SAFEKEEPING_STATUS_OPTIONS,
  SAFEKEEPING_TYPE_OPTIONS,
  TIRE_SEASON_OPTIONS,
} from "./shared/records/safekeeping";
export { findsText } from "./shared/search";
export { SERVICE_SETTINGS } from "./shared/settings";
export type { MessageKind, MessageText } from "./shared/messages";
export { COMMON_MARKS, fillMessage, MESSAGE_TEXTS } from "./shared/messages";
export type { QualityClass } from "./shared/quality";
export {
  addedQualityClasses,
  MODEL_CODE_KIND,
  modelFits,
  modelKey,
  DEFAULT_QUALITY_CLASSES,
  PRODUCT_QUALITY_CLASSES,
  qualityClassesOf,
} from "./shared/quality";
export type { WorkOrderTransitionButton } from "./shared/records/workorder";
export {
  COVERAGE_TYPE_OPTIONS,
  LINE_KIND_OPTIONS,
  WORK_ORDER,
  WORK_ORDER_FLOW_OPTIONS,
  FIELD_STATUS_LABELS,
  READY_LABEL,
  WORK_ORDER_STATUS_OPTIONS,
  WORK_ORDER_TYPE_RECORD,
  workOrderTransitions,
} from "./shared/records/workorder";
export type { QuoteState, QuoteTone } from "./shared/sales";
export {
  DEFAULT_LOST_REASONS,
  OPEN_QUOTE_STATES,
  QUOTE_OPTION_LIMIT,
  QUOTE_STATES,
  QUOTE_TEMPLATE,
} from "./shared/sales";
export {
  BRAND_CLAIMS_TEMPLATE,
  EXTERNAL_DISPATCH_TEMPLATE,
} from "./shared/external-outputs";
export {
  DAY_LIST_TEMPLATE,
  FIELD_FORM_TEMPLATE,
  INSTALLATION_CHECKS,
  INSTALLATION_REPORT_TEMPLATE,
} from "./shared/field-outputs";
export type { ServiceOutputCode } from "./shared/outputs";
export {
  DOCUMENT_RULES,
  ACCOUNT_LINE,
  ACCOUNT_STATEMENT_TEMPLATE,
  SUPPLIER_STATEMENT_TEMPLATE,
  CALL_LIST_TEMPLATE,
  COMPARISON_TEMPLATE,
  DELIVERY_RECEIPT_TEMPLATES,
  INTAKE_RECEIPT_TEMPLATES,
  LABEL_TEMPLATES,
  PROFORMA_TEMPLATE,
  SERVICE_OUTPUTS,
  SERVICE_REPORT_TEMPLATE,
  STAFF_STATEMENT_TEMPLATE,
  WORK_ORDER_TEMPLATE,
} from "./shared/outputs";
export type { ServiceNavItem, ServiceTourStop } from "./shared/shell";
export { SERVICE_NAV, SERVICE_TOUR, serviceShell } from "./shared/shell";
export {
  assertSectorTerms,
  atHead,
  programTerms,
  SERVICE_TERMS,
  TERM_FORMS,
  termGaps,
  termLookupOf,
  termOf,
} from "./shared/terms";
export type { JobLabour, LabourLine } from "./shared/job-labour";
export { jobLabour } from "./shared/job-labour";
export type { ServiceTexts } from "./shared/texts";
export { SERVICE_TEXTS, serviceTexts } from "./shared/texts";
export type {
  CustomerTabId,
  HomeTileId,
  IntakeField,
  PartsTabId,
  ServiceHome,
  ServiceIntake,
  ServiceModuleId,
  ServiceMenuId,
  ServiceProgramProfile,
  Status as ServiceStatus,
  StatusTone as ServiceStatusTone,
} from "./shared/program";
export {
  appointmentStatus,
  DEFAULT_PARTS_TABS,
  defineServiceProgram,
  hasModule,
  inSentence,
  intakeOf,
  invoiceStatus,
  objectIdentity,
  partWaitStatus,
  purchaseOrderStatus,
  recallStatus,
  safekeepingStatus,
  searchHintOf,
  SERVICE_BRIDGE_EXTRA,
  SERVICE_EXTENSION_CHANNELS,
  SERVICE_PROFILE_MODULES,
  workOrderStatus,
} from "./shared/program";
export { withoutVat } from "./shared/price";
export type { StaffEntryKind } from "./shared/personnel";
export {
  optionLabel,
  STAFF_ENTRY_LABELS,
  STAFF_EXPENSE_PAYER_OPTIONS,
  STAFF_EXPENSE_TYPE_OPTIONS,
  STAFF_PAYMENT_KIND_OPTIONS,
  STAFF_PAYMENT_METHOD_OPTIONS,
} from "./shared/personnel";
export type {
  ContractKind,
  ContractShownStatus,
  PaymentTerm,
  VisitFrequency,
} from "./shared/contract";
export {
  accrualStatus,
  CONTRACT_KIND_OPTIONS,
  CONTRACT_STATUS_OPTIONS,
  contractStatus,
  yearlyFee,
  frequencyOfRule,
  monthLabel,
  monthsOf,
  PAYMENT_TERM_OPTIONS,
  periodRule,
  VISIT_FREQUENCY_OPTIONS,
  visitStatus,
} from "./shared/contract";
// A paper's file name as every program writes it: main reaches the pure entries by this one.
export { outputFileName } from "@handijitcom/app-kit";
