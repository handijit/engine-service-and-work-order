import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";

import { serviceErrorFrom } from "@handijitcom/data";
import type { DataFailure, DataReply, DataRequest } from "@handijitcom/data";
import type { DataHost } from "@handijitcom/data/node";
import type { SqlValue } from "@handijitcom/data/sqlite";
import type { WorkOrderLayers } from "@handijitcom/domain-work-order";
import { EngineError } from "@handijitcom/engine-kit";
import { SERVICE_MODULE_CODES } from "@handijitcom/engine-service-and-work-order";
import type { BackupRequester } from "@handijitcom/engine-service-and-work-order";
import { createServiceDataHost } from "@handijitcom/engine-service-and-work-order/sqlite";
import type { ServiceSector } from "@handijitcom/engine-service-and-work-order/sqlite";

/** The host's module set (engine document section 1): every module of the engine on. */
const HOST_MODULES: readonly string[] = SERVICE_MODULE_CODES;

/**
 * A sample sector's hooks for scenario S30 (section 8 `hooks`): armed with an event type, the
 * next such event is refused in its write's transaction (`BLOCKED`, `details.reason: hook`).
 * Only a test's rule; a real sector package refuses by its own.
 */
type HookProbe = {
  readonly sector: ServiceSector;
  /** Refuses every event of `type` from now on. */
  readonly refuse: (type: string) => void;
  /** Lets every event through again. */
  readonly allow: () => void;
  /** The events seen so far, refused ones too. */
  readonly seen: () => readonly string[];
};

const createHookProbe = (types: readonly string[]): HookProbe => {
  let refused: string | null = null;
  const seen: string[] = [];
  return {
    sector: {
      operations: ({ context }) => {
        for (const type of types)
          context.events.on(type, (event) => {
            seen.push(event.type);
            if (event.type === refused)
              throw new EngineError(
                "Sektör kuralı bu kaydı kabul etmedi.",
                "BLOCKED" as never,
                {
                  details: { reason: "hook" },
                }
              );
          });
        return {};
      },
    },
    refuse: (type) => {
      refused = type;
    },
    allow: () => {
      refused = null;
    },
    seen: () => [...seen],
  };
};

/**
 * A sample sector's work order flows (the host's, section 1): one stage set, `standart`, on both
 * flows, which a test's work order type names.
 */
const SAMPLE_WORK_ORDER_FLOWS: WorkOrderLayers = Object.freeze({
  ...Object.fromEntries(
    (["field", "workshop"] as const).map((flow) => [
      flow,
      [
        {
          source: "sample",
          stageSets: [
            {
              key: "standart",
              label: "Standart",
              stages: [
                { key: "kabul", label: "Kabul", state: "open" },
                { key: "onarim", label: "Onarım", state: "in_progress" },
                { key: "hazir", label: "Hazır", state: "completed" },
              ],
            },
          ],
        },
      ],
    ])
  ),
});

/** A failure of the data process as the error it was (a fault without a code is `FAULT`). */
const errorOf = (failure: DataFailure): Error =>
  serviceErrorFrom({
    name: "ServiceError",
    code: "FAULT",
    fields: [],
    details: {},
    ...failure,
  } as never);

/** A world of the engine for a test: its data process over a temporary file, Electron-free. */
type TestWorld = {
  /** The data folder (the database file, its backups). */
  readonly directory: string;
  /**
   * The data process's reply to an operation, as main receives it; made by `actorId` when
   * given, else by the world's user.
   */
  readonly reply: (
    channel: string,
    input?: unknown,
    actorId?: string | null
  ) => DataReply;
  /** An operation's result; a failure is thrown as the `ServiceError` it was. */
  readonly call: <T = unknown>(
    channel: string,
    input?: unknown,
    actorId?: string | null
  ) => T;
  /**
   * The data process as main's data client talks to it (a backup's copy on its own thread), with
   * its attachment files named by engine-kit's data host: what `createBackupService` takes.
   */
  readonly data: BackupRequester;
  /** The attachments folder a backup carries. */
  readonly attachments: string;
  /** Rows of the file through a second, read-only connection (opened anew: a restore swaps it). */
  readonly read: <R = Record<string, unknown>>(
    sql: string,
    ...params: SqlValue[]
  ) => R[];
  /** Closes the data process and opens it again over the same folder. */
  readonly restart: () => void;
  /** Closes the file and removes the folder. */
  readonly close: () => void;
};

/** What `createTestWorld` takes. */
type TestWorldOptions = {
  /** The program's module set; default every module (the host's). */
  readonly modules?: readonly string[];
  readonly sector?: ServiceSector;
  /** The user every operation is made by; default none (the system). */
  readonly actorId?: string | null;
  /** The clock in milliseconds; default `Date.now()`. */
  readonly now?: () => number;
};

/**
 * test world (program-docs ORTAK.md section 18, "SQLite senaryoları"): the engine's data process
 * on a
 * `node:sqlite` file in a temporary folder, with the host's module set unless a test names its
 * own, migrated by the engine's chain at the start.
 */
const createTestWorld = ({
  modules = HOST_MODULES,
  sector,
  actorId = null,
  now,
}: TestWorldOptions = {}): TestWorld => {
  const directory = mkdtempSync(join(tmpdir(), "engine-service-"));
  let id = 0;
  const open = (): DataHost => {
    const opened = createServiceDataHost({
      modules,
      sector: { workOrderFlows: SAMPLE_WORK_ORDER_FLOWS, ...sector },
      ...(now === undefined ? {} : { now }),
    });
    const init = opened.answer(++id, {
      type: "init",
      dataDirectory: join(directory, "data"),
      backupDirectory: join(directory, "backups"),
    });
    if (!init.ok) {
      rmSync(directory, { recursive: true, force: true });
      throw errorOf(init.error);
    }
    return opened;
  };
  let host = open();
  const database = join(directory, "data", host.files.database);
  const reply = (
    channel: string,
    input?: unknown,
    actor: string | null = actorId
  ): DataReply =>
    host.answer(++id, { type: "op", channel, input, actorId: actor });
  const request = async <T>(message: DataRequest): Promise<T> => {
    const answer =
      message.type === "copy-to"
        ? await host.answerCopy(++id, message)
        : host.answer(++id, message);
    if (!answer.ok) throw errorOf(answer.error);
    return answer.result as T;
  };
  return {
    directory,
    attachments: join(directory, "data", "attachments"),
    data: { request },
    reply,
    call: <T>(channel: string, input?: unknown, actor?: string | null): T => {
      const answer = reply(channel, input, actor);
      if (!answer.ok) throw errorOf(answer.error);
      return answer.result as T;
    },
    read: <R>(sql: string, ...params: SqlValue[]): R[] => {
      const reader = new DatabaseSync(database, { readOnly: true });
      try {
        return reader.prepare(sql).all(...params) as R[];
      } finally {
        reader.close();
      }
    },
    restart: () => {
      host.close();
      host = open();
    },
    close: () => {
      host.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
};

export type { HookProbe, TestWorld, TestWorldOptions };
export {
  createHookProbe,
  createTestWorld,
  HOST_MODULES,
  SAMPLE_WORK_ORDER_FLOWS,
};
