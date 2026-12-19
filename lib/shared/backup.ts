import type { DataRequest } from "@handijitcom/data";

/** What a backup service asks of the data process: `@handijitcom/data`'s `DataRequester`. */
type BackupRequester = {
  readonly request: <T>(request: DataRequest) => Promise<T>;
};

/** The backup's file extension: a zip any unzip tool opens (ORTAK sections 9 and 12). */
const BACKUP_EXTENSION = "zip";

/** How many automatic backups stay when the user has not said otherwise. */
const BACKUP_KEEP_AUTO = 14;

export type { BackupRequester };
export { BACKUP_EXTENSION, BACKUP_KEEP_AUTO };
