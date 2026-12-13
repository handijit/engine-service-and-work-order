// The main process of a service program: one start for every program of the engine (FAZ4
// section 1), its contract and its parts.
export type { ServiceBackup, ServiceBackupOptions } from "./main/backup";
export { BACKUP_JOB_ID, createServiceBackup } from "./main/backup";
export { SERVICE_CONTRACT } from "./main/contract";
export type {
  DialogLike,
  ServiceHandlers,
  ServiceHandlersOptions,
  ServiceLayout,
} from "./main/handlers";
export { createServiceHandlers, MAX_IMPORT_ROWS } from "./main/handlers";
export type { JobSpec } from "./main/jobs";
export { SERVICE_JOBS, serviceJobs } from "./main/jobs";
export type { AttachmentPort, PrintJob, PrintPort } from "./main/outputs";
export type { ServiceProgram, ServiceProgramOptions } from "./main/program";
export { SERVICE_IPC_CONTRACT, startServiceProgram } from "./main/program";
export type {
  UploadItem,
  UploadQueue,
  UploadQueueStore,
} from "./main/upload-queue";
export { createUploadQueue, MAX_QUEUED } from "./main/upload-queue";
export type {
  GuardLicense,
  ServiceGuard,
  ServiceGuardOptions,
  TrialUsageLine,
} from "./main/trial";
export {
  createServiceGuard,
  MAIN_WRITE_CHANNELS,
  serviceTrialRules,
} from "./main/trial";
