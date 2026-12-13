import { existsSync } from "node:fs";
import { join } from "node:path";

import type { BackupSettings } from "@handijitcom/data/node";
import {
  BACKUP_JOB_ID,
  createServiceBackup,
  createUploadQueue,
  MAX_QUEUED,
} from "@handijitcom/engine-service-and-work-order/main";
import type { UploadItem } from "@handijitcom/engine-service-and-work-order/main";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it, vi } from "vitest";

import { SLOW } from "../support/world";

const memory = <T extends object>(initial: T) => {
  let value = initial;
  return {
    get: () => value,
    set: vi.fn(async (patch: Partial<T>) => {
      value = { ...value, ...patch };
      return value;
    }),
  };
};

describe("the server backup's upload queue", () => {
  it("queues the newest backups, never throws and only logs a failure", async () => {
    const store = memory<{ items: UploadItem[] }>({ items: [] });
    const onError = vi.fn();
    const queue = createUploadQueue({ store, now: () => 5, onError });
    for (let index = 0; index <= MAX_QUEUED; index += 1)
      queue.enqueue({ fileName: `y${index}.zip`, size: 1, createdAt: index });
    queue.enqueue({ fileName: "y3.zip", size: 2, createdAt: 3 });
    expect(queue.list()).toHaveLength(MAX_QUEUED);
    expect(queue.list().at(-1)).toEqual({
      fileName: "y3.zip",
      size: 2,
      createdAt: 3,
      queuedAt: 5,
    });
    store.set.mockRejectedValueOnce(new Error("disk"));
    queue.enqueue({ fileName: "z.zip", size: 1, createdAt: 9 });
    await vi.waitFor(() => expect(onError).toHaveBeenCalledTimes(1));
    const broken = createUploadQueue({
      store: {
        get: () => {
          throw new Error("read");
        },
        set: async () => undefined,
      },
      onError,
    });
    expect(() =>
      broken.enqueue({ fileName: "a", size: 1, createdAt: 1 })
    ).not.toThrow();
    expect(onError).toHaveBeenCalledTimes(2);
  });
});

describe("a program's backup", () => {
  it(
    "takes the automatic backup on its job and at close, queues each, and stops when off",
    async () => {
      const world = createTestWorld();
      try {
        const settings = memory<BackupSettings>({
          autoEnabled: true,
          keepAuto: 3,
          extraFolder: null,
          lastAutoAt: null,
          extraFolderError: null,
        });
        const queued: string[] = [];
        const onError = vi.fn();
        const backup = createServiceBackup({
          data: world.data,
          paths: {
            backups: join(world.directory, "backups"),
            attachments: world.attachments,
          },
          program: { slug: "host", productName: "Host", version: "0.1.0" },
          settings,
          queue: {
            enqueue: (entry) => queued.push(entry.fileName),
            list: () => [],
          },
          onError,
          now: () => Date.parse("2026-12-13T09:00:00.000Z"),
        });
        expect(backup.job).toMatchObject({
          id: BACKUP_JOB_ID,
          runAtStart: true,
        });
        expect(backup.job.isEnabled?.()).toBe(true);
        const entry = (await backup.job.run({} as never)) as { path: string };
        expect(existsSync(entry.path)).toBe(true);
        expect(await backup.job.run({} as never)).toBeNull();
        expect(await backup.atClose()).toMatchObject({ kind: "automatic" });
        expect(queued).toHaveLength(2);

        await settings.set({ autoEnabled: false });
        expect(await backup.atClose()).toBeNull();
        await settings.set({ autoEnabled: true });
        const broken = createServiceBackup({
          data: {
            request: () => Promise.reject(new Error("gone")),
          },
          paths: {
            backups: join(world.directory, "b2"),
            attachments: world.attachments,
          },
          program: { slug: "host", productName: "Host", version: "0.1.0" },
          settings,
          queue: { enqueue: vi.fn(), list: () => [] },
          onError,
        });
        expect(await broken.atClose()).toBeNull();
        expect(onError).toHaveBeenCalledTimes(1);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});

describe("backups that overlap", () => {
  it(
    "takes the backup at close even while the scheduled one is still running",
    async () => {
      const world = createTestWorld();
      try {
        const settings = memory<BackupSettings>({
          autoEnabled: true,
          keepAuto: 3,
          extraFolder: null,
          lastAutoAt: null,
          extraFolderError: null,
        });
        const onError = vi.fn();
        // One clock instant for both: the scheduled run and the close start together.
        const backup = createServiceBackup({
          data: world.data,
          paths: {
            backups: join(world.directory, "backups"),
            attachments: world.attachments,
          },
          program: { slug: "host", productName: "Host", version: "0.1.0" },
          settings,
          queue: { enqueue: vi.fn(), list: () => [] },
          onError,
          now: () => Date.parse("2026-12-13T09:00:00.000Z"),
        });
        const [scheduled, closing] = await Promise.all([
          backup.job.run({} as never),
          backup.atClose(),
        ]);
        expect(onError).not.toHaveBeenCalled();
        expect(scheduled).toMatchObject({ kind: "automatic" });
        expect(closing).toMatchObject({ kind: "automatic" });
        expect(existsSync((closing as unknown as { path: string }).path)).toBe(
          true
        );
        // data 2.2 numbers a backup name taken in the same second: both are kept.
        expect(
          (await backup.service.list()).map((entry) => entry.kind)
        ).toEqual(["automatic", "automatic"]);
        // A restore and a reset wait their turn the same way.
        await Promise.all([
          backup.service.restore((closing as unknown as { path: string }).path),
          backup.service.reset(),
        ]);
        expect(onError).not.toHaveBeenCalled();
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
