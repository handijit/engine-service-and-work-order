import type { JsonValue } from "@handijitcom/data";
import {
  createSettingStore,
  settingsOps,
} from "@handijitcom/engine-kit/sqlite";
import { SERVICE_TERMS } from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import type { EarlierFile } from "../earlier-file";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { SERVICE_TABLE } from "../schema";
import type { ServiceWorld } from "../world";

/** What the core module is told by the program. */
type CoreOptions = {
  /** The defaults of the settings (the sector's under `sector.<id>.*`). */
  readonly settings: Readonly<Record<string, JsonValue>>;
  /** The sector's words over the engine's. */
  readonly terms: Readonly<Record<string, string>>;
  /** The file beside the open one that has records too (`earlier-file.ts`). */
  readonly earlierFile: () => EarlierFile | null;
};

/**
 * The core module (`core`): the settings (`service_setting`) and the terms (section 5.2).
 */
const coreOperations = (
  world: ServiceWorld,
  options: CoreOptions
): ModuleOps => {
  const settings = createSettingStore(world.engine.context.data, {
    table: SERVICE_TABLE.service_setting,
    defaults: options.settings,
  });

  return {
    // Ayarlar › Firma's bank accounts are checked by the package.
    ...settingsOps(world, {
      settings,
      terms: { ...SERVICE_TERMS, ...options.terms },
    }),
    ...operationTable(world, "core", {
      "core.earlierFile": operation({
        input: z.object({}).optional(),
        run: () => options.earlierFile(),
      }),
    }),
  };
};

export type { CoreOptions };
export { coreOperations };
