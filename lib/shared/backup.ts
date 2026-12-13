import type { DataRequest } from "@handijitcom/data";

/** What a backup service asks of the data process: `@handijitcom/data`'s `DataRequester`. */
type BackupRequester = {
  readonly request: <T>(request: DataRequest) => Promise<T>;
};

/**
 * The data client as the backup service of `@handijitcom/data` takes it, with the attachment
 * names of a backup's snapshot (`copy-to`) given by the engine (`transfer.attachments.names`),
 * so the files travel with the database.
 *
 * TODO(package): engine-kit's `createEngineDataHost` passes no `attachments` list to
 * `@handijitcom/data`'s host, whose snapshot then names none; drop this once it does.
 */
const backupRequester = (data: BackupRequester): BackupRequester => ({
  request: async <T>(request: DataRequest): Promise<T> => {
    const answer = await data.request<T>(request);
    if (request.type !== "copy-to") return answer;
    const names = await data.request<{ ok: boolean; value?: string[] }>({
      type: "op",
      channel: "transfer.attachments.names",
    });
    return names.ok ? ({ ...answer, attachments: names.value } as T) : answer;
  },
});

/** The backup's file extension: a zip any unzip tool opens (D32, ORTAK section 12). */
const BACKUP_EXTENSION = "zip";

/** How many automatic backups stay when the user has not said otherwise. */
const BACKUP_KEEP_AUTO = 14;

export type { BackupRequester };
export { BACKUP_EXTENSION, BACKUP_KEEP_AUTO, backupRequester };
