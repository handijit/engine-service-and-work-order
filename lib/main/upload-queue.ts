/** A backup waiting to go to Han Dijit's server (ORTAK section 12). */
type UploadItem = {
  readonly fileName: string;
  readonly size: number;
  readonly createdAt: number;
  readonly queuedAt: number;
};

/** Where the queue is kept: `@handijitcom/electron`'s settings store has this shape. */
type UploadQueueStore = {
  readonly get: () => { readonly items: readonly UploadItem[] };
  readonly set: (patch: { items: UploadItem[] }) => Promise<unknown>;
};

type UploadQueue = {
  /** Queues a backup; never throws and never waits: a local backup is never held up by it. */
  readonly enqueue: (entry: Omit<UploadItem, "queuedAt">) => void;
  readonly list: () => readonly UploadItem[];
};

/** How many backups the queue keeps; the oldest drop out (only the newest matter on upload). */
const MAX_QUEUED = 10;

/**
 * The server backup's upload queue (ORTAK section 12, engine document section 5.3): every
 * automatic backup is queued here. The server's end is not built yet (FAZ4 section 6 J4), so
 * nothing is sent and the backup screen hides the server row; a failure to queue is only logged.
 *
 * TODO(package): `@handijitcom/api-client`'s resumable upload (FAZ4 section 3 P3) sends the
 * queue once handijit-api has its end; how often, how long it keeps them and the size limit are
 * the owner's call then.
 */
const createUploadQueue = ({
  store,
  now = Date.now,
  onError,
}: {
  store: UploadQueueStore;
  now?: () => number;
  onError: (cause: unknown) => void;
}): UploadQueue => ({
  enqueue: (entry) => {
    try {
      const items = [
        ...store.get().items.filter((item) => item.fileName !== entry.fileName),
        { ...entry, queuedAt: now() },
      ].slice(-MAX_QUEUED);
      store.set({ items }).catch(onError);
    } catch (cause) {
      onError(cause);
    }
  },
  list: () => store.get().items,
});

export type { UploadItem, UploadQueue, UploadQueueStore };
export { createUploadQueue, MAX_QUEUED };
