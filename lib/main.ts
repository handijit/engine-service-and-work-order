// The main process of a service program (engine 3.0): the engine's part of app-kit's
// `startProgram` (`serviceProgramOptions`: channels, writes, jobs, printing, attachments, files)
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
export type { JobSpec, SectorSettings } from "./main/jobs";
export { SERVICE_JOBS, serviceJobs } from "./main/jobs";
export type { OperationCall } from "./main/operation-call";
export { operationCall } from "./main/operation-call";
export type { AttachmentPort } from "./main/outputs";
export type { ServiceStartOptions } from "./main/service-program";
export {
  MAIN_WRITE_CHANNELS,
  serviceProgramOptions,
} from "./main/service-program";
