// The pure entry: the engine's catalog, records, operations, permissions, texts and terms. It
// loads in every process (main, the data process, a preload and a page).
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
} from "./shared/operations";
export {
  modulePermissions,
  SERVICE_PERMISSION_SPECS,
  SERVICE_PERMISSIONS,
} from "./shared/permissions";
export {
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
  UNIT_OPTIONS,
} from "./shared/records/catalog";
export { FORM_KIND_OPTIONS, FORM_TEMPLATE } from "./shared/records/forms";
export { serviceRecord, SERVICE_RECORDS } from "./shared/records";
export {
  ACCOUNT,
  ACCOUNT_KINDS,
  CONTACT_PERSON,
  LOCATION,
  LOCATION_KINDS,
} from "./shared/records/party";
export { VEHICLE } from "./shared/records/vehicle";
export { SERVICE_TERMS, termOf } from "./shared/terms";
export type { ServiceTexts } from "./shared/texts";
export { SERVICE_TEXTS, serviceTexts } from "./shared/texts";
export { SERVICE_TRIAL_COUNTERS } from "./shared/trial";
