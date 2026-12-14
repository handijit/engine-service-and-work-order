// The main process of a service program (engine 3.0): the engine's part of app-kit's
// `startProgram` (`serviceProgramOptions`: channels, trial, jobs, printing, attachments, files)
// and its parts.
export { SERVICE_CONTRACT } from "./main/contract";
export type {
  DialogLike,
  ServiceHandlers,
  ServiceHandlersOptions,
} from "./main/handlers";
export {
  createServiceExtensionHandlers,
  MAX_IMPORT_ROWS,
} from "./main/handlers";
export type { JobSpec } from "./main/jobs";
export { SERVICE_JOBS, serviceJobs } from "./main/jobs";
export type { OperationCall } from "./main/operation-call";
export { operationCall } from "./main/operation-call";
export type { AttachmentPort, PrintJob, PrintPort } from "./main/outputs";
export { MAIN_WRITE_CHANNELS, serviceTrialRules } from "./main/trial";
export type { ServiceStartOptions } from "./main/service-program";
export { serviceProgramOptions } from "./main/service-program";
