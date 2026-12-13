import { createBackupService } from "@handijitcom/data/node";
import type {
  BackupEntry,
  BackupService,
  BackupSettings,
} from "@handijitcom/data/node";
import { backupAttachments } from "@handijitcom/domain-attachment/node";
import type { Job } from "@handijitcom/app-kit/main";
import {
  BACKUP_EXTENSION,
  backupRequester,
} from "@handijitcom/engine-service-and-work-order";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";

import type { UploadQueue } from "./upload-queue";

/** What a program's backup is made of. */
type ServiceBackupOptions = {
  /** The data client (`createDataClient`): its copy, restore and attachment names. */
  readonly data: BackupRequester;
  /** The company's folders (`createCompanyRegistry`'s `paths`). */
  readonly paths: { readonly backups: string; readonly attachments: string };
  /** Who takes the backups; a backup of another program is refused. */
  readonly program: {
    readonly slug: string;
    readonly productName: string;
    readonly version: string;
  };
  /** The company's backup settings (a settings store in its folder). */
  readonly settings: {
    readonly get: () => Readonly<BackupSettings>;
    readonly set: (patch: Partial<BackupSettings>) => Promise<unknown>;
  };
  readonly queue: UploadQueue;
  readonly onError: (cause: unknown) => void;
  readonly now?: () => number;
};

/** A program's backup: the service, its scheduled job and the backup at close. */
type ServiceBackup = {
  readonly service: BackupService<Record<string, unknown>>;
  /** `transfer.backup.auto` (engine document section 5.3), for app-kit's scheduler. */
  readonly job: Job;
  /** The backup at close: one automatic backup when they are on; never throws. */
  readonly atClose: () => Promise<BackupEntry | null>;
};

/** The automatic backup's job id (engine document section 5.3). */
const BACKUP_JOB_ID = "transfer.backup.auto";

/**
 * The backup of a service program (ORTAK section 12, FAZ4 section 4): `@handijitcom/data`'s
 * one-file backup (a zip with no password, D32: the database, its attachments and a manifest;
 * written beside its place and renamed when whole; a `before-restore` safety copy and a full
 * check before a restore; a copy to the second folder when one is set), the automatic backup on
 * app-kit's scheduler (looked at hourly, taken once the last is 20 hours old) and at close. Every
 * automatic backup is queued for the server; the queue never holds a local backup up. It runs
 * whether or not the subscription is in force. Backups, restores and resets run one at a time.
 */
const createServiceBackup = ({
  data,
  paths,
  program,
  settings,
  queue,
  onError,
  now,
}: ServiceBackupOptions): ServiceBackup => {
  const raw = createBackupService<Record<string, unknown>>({
    data: backupRequester(data),
    backupDirectory: paths.backups,
    program,
    extension: BACKUP_EXTENSION,
    settings,
    attachments: backupAttachments({ directory: paths.attachments }),
    ...(now === undefined ? {} : { now }),
  });
  // One backup operation at a time. `@handijitcom/data`'s service names its snapshot by the
  // millisecond and its file by the second, so two that overlap (the scheduled run still going
  // when the program closes, a manual backup during it) write over each other's snapshot and
  // the later one fails: the backup at close would be lost.
  let last: Promise<unknown> = Promise.resolve();
  const serial = <T>(work: () => Promise<T>): Promise<T> => {
    const run = last.then(work, work);
    last = run.catch(() => undefined);
    return run;
  };
  const service: BackupService<Record<string, unknown>> = {
    ...raw,
    create: (kind, targetPath) => serial(() => raw.create(kind, targetPath)),
    restore: (path, options) => serial(() => raw.restore(path, options)),
    reset: () => serial(() => raw.reset()),
    runAutomatic: () => serial(() => raw.runAutomatic()),
  };
  const queued = (entry: BackupEntry | null): BackupEntry | null => {
    if (entry !== null)
      queue.enqueue({
        fileName: entry.fileName,
        size: entry.size,
        createdAt: entry.createdAt,
      });
    return entry;
  };
  return {
    service,
    job: {
      id: BACKUP_JOB_ID,
      label: "Otomatik yedek",
      schedule: { kind: "every", minutes: 60 },
      runAtStart: true,
      isEnabled: () => settings.get().autoEnabled,
      run: async () => queued(await service.runAutomatic()),
    },
    atClose: async () => {
      if (!settings.get().autoEnabled) return null;
      try {
        return queued(await service.create("automatic"));
      } catch (cause) {
        onError(cause);
        return null;
      }
    },
  };
};

export type { ServiceBackup, ServiceBackupOptions };
export { BACKUP_JOB_ID, createServiceBackup };
