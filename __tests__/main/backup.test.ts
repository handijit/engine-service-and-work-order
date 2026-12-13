import { existsSync } from "node:fs";
import { join } from "node:path";

import type { BackupSettings } from "@handijitcom/data/node";
import {
  BACKUP_JOB_ID,
  createServiceBackup,
} from "@handijitcom/engine-service-and-work-order/main";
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

describe("a program's backup", () => {
  it(
    "takes the automatic backup on its job and at close, and stops when off",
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
        const backup = createServiceBackup({
          data: world.data,
          paths: {
            backups: join(world.directory, "backups"),
            attachments: world.attachments,
          },
          program: { slug: "host", productName: "Host", version: "0.1.0" },
          settings,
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
