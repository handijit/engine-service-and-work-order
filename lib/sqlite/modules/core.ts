import type { JsonValue } from "@handijitcom/data";
import { createStore } from "@handijitcom/data/sqlite";
import {
  SERVICE_TERMS,
  serviceError,
} from "@handijitcom/engine-service-and-work-order";
import { z } from "zod";

import type { EarlierFile } from "../earlier-file";
import { operation, operationTable } from "../operation";
import type { ModuleOps } from "../operation";
import { SERVICE_TABLE } from "../schema";
import type { ServiceWorld } from "../world";

type SettingRow = {
  id: string;
  version: number;
  key: string;
  value_json: string;
};

/** What the core module is told by the program. */
type CoreOptions = {
  /** The defaults of the settings (the sector's under `sector.<id>.*`). */
  readonly settings: Readonly<Record<string, JsonValue>>;
  /** The sector's words over the engine's. */
  readonly terms: Readonly<Record<string, string>>;
  /** The file beside the open one that has records too (`earlier-file.ts`). */
  readonly earlierFile: () => EarlierFile | null;
};

const KEY = z.string().regex(/^[a-z][a-zA-Z0-9_.-]{0,99}$/);

/**
 * The core module (`core`): the settings (`service_setting`) and the terms (section 5.2).
 */
const coreOperations = (
  world: ServiceWorld,
  options: CoreOptions
): ModuleOps => {
  const settings = createStore<SettingRow>(
    world.engine.context.data,
    SERVICE_TABLE.service_setting
  );
  const stored = (key: string): SettingRow | undefined =>
    settings.list({ where: "key = ?", params: [key], limit: 1 })[0];

  return operationTable(world, "core", {
    "core.settings.get": operation({
      input: z.object({ keys: z.array(KEY).min(1) }),
      run: ({ keys }) =>
        Object.fromEntries(
          keys.map((key) => {
            const row = stored(key);
            return [
              key,
              row === undefined
                ? { value: options.settings[key] ?? null, version: null }
                : {
                    value: JSON.parse(row.value_json) as JsonValue,
                    version: row.version,
                  },
            ];
          })
        ),
    }),
    "core.settings.save": operation({
      input: z.object({
        key: KEY,
        value: z.json(),
        version: z.number().int().min(1).optional(),
      }),
      undo: "Ayar değiştirildi",
      run: ({ key, value, version }) => {
        const row = stored(key);
        const value_json = JSON.stringify(value);
        if (row === undefined)
          return settings.insert({ key, value_json }).version;
        if (version === undefined)
          throw serviceError("INVALID", world.texts.versionRequired, {
            fields: [
              { field: "version", message: world.texts.versionRequired },
            ],
            details: { reason: "versionRequired" },
          });
        return settings.update(row.id, version, { value_json }).version;
      },
    }),
    "core.earlierFile": operation({
      input: z.object({}).optional(),
      run: () => options.earlierFile(),
    }),
    "core.terms.get": operation({
      input: z.object({}).optional(),
      run: () => ({ ...SERVICE_TERMS, ...options.terms }),
    }),
  });
};

export type { CoreOptions };
export { coreOperations };
