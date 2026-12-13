import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { HOST_MODULES } from "@handijitcom/engine-service-and-work-order/testing";
import { createServiceDataHost } from "@handijitcom/engine-service-and-work-order/sqlite";
import { describe, expect, it } from "vitest";

import { SLOW } from "../support/world";

describe("the data process over the same file again", () => {
  it(
    "starts again without installing twice; a sector without flows has no stage set",
    () => {
      const directory = mkdtempSync(join(tmpdir(), "engine-service-host-"));
      const open = () => {
        const host = createServiceDataHost({ modules: HOST_MODULES });
        const init = host.answer(1, {
          type: "init",
          dataDirectory: join(directory, "data"),
          backupDirectory: join(directory, "backups"),
        });
        expect(init.ok).toBe(true);
        return host;
      };
      try {
        open().close();
        const host = open();
        const op = (channel: string, input: unknown) => {
          const reply = host.answer(2, {
            type: "op",
            channel,
            input,
            actorId: null,
          });
          return (reply as { result: { ok: boolean; row: { id: string } } })
            .result;
        };
        const type = op("workorder.type:save", {
          code: "B",
          name: "Bakım",
          stage_set: "standart",
        });
        const account = op("party.account:save", {
          name: "Ali",
          kind: "individual",
        });
        // The type names a stage set no flow of this program has: the order cannot start.
        expect(
          op("workorder.work-order:save", {
            type: type.row.id,
            account: account.row.id,
          }).ok
        ).toBe(false);
        host.close();
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    SLOW
  );
});
