import { join } from "node:path";

import type { BackupSettings } from "@handijitcom/data/node";
import { createBackupService } from "@handijitcom/data/node";
import { backupAttachments } from "@handijitcom/domain-attachment/node";
import { BACKUP_EXTENSION } from "@handijitcom/engine-service-and-work-order";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";

/** The backup service main builds (the `/main` entry), over a test world and its folder. */
const backupOf = (
  world: TestWorld,
  settings: Partial<BackupSettings> = {}
): ReturnType<typeof createBackupService> => {
  let current: BackupSettings = {
    autoEnabled: true,
    keepAuto: 14,
    extraFolder: null,
    lastAutoAt: null,
    extraFolderError: null,
    ...settings,
  };
  return createBackupService({
    data: world.data,
    backupDirectory: join(world.directory, "backups"),
    program: {
      slug: "engine-service-host",
      productName: "Servis motoru (host)",
      version: "0.2.0",
    },
    extension: BACKUP_EXTENSION,
    settings: {
      get: () => current,
      set: async (patch) => {
        current = { ...current, ...patch };
        return current;
      },
    },
    attachments: backupAttachments({ directory: world.attachments }),
  });
};

export { backupOf };
