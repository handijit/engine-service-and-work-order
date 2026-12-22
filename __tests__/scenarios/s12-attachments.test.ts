import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { exportTables } from "@handijitcom/data/sheet";
import { createRecordsOverData } from "@handijitcom/domain-attachment";
import {
  createAttachmentService,
  createFileStore,
} from "@handijitcom/domain-attachment/node";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { backupOf } from "../support/backup";
import { save, SLOW } from "../support/world";

/** The files of a world's attachments folder by name (thumbnails and folders apart). */
const filesOf = (world: TestWorld): Record<string, string> =>
  Object.fromEntries(
    readdirSync(world.attachments, { withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => [
        entry.name,
        readFileSync(join(world.attachments, entry.name)).toString("base64"),
      ])
  );

// The file dialog of `attachments:add` names no type: whatever the user attached must come back.
describe("S12: a backup carries attachments of every type", () => {
  it(
    "restores Word, Excel, text, XML and PDF files on another computer",
    async () => {
      const world = createTestWorld();
      const other = createTestWorld();
      try {
        const owner = save(world, "party.account", {
          name: "Sahip",
          kind: "individual",
        });
        const chosen = join(world.directory, "chosen");
        mkdirSync(chosen);
        const workbook = (cell: string): Promise<Uint8Array> =>
          Promise.resolve(
            exportTables(
              [
                {
                  name: "Liste",
                  columns: [{ header: "Ad", kind: "text" }],
                  rows: [[cell]],
                },
              ],
              "xlsx"
            )
          );
        const contents: Record<string, Uint8Array | string> = {
          // A Word file is told from its extension over the same zip container.
          "sozlesme.docx": await workbook("Sözleşme"),
          "liste.xlsx": await workbook("Liste"),
          "not.txt": "Araç cuma günü teslim edilecek.\n",
          "e-fatura.xml": '<?xml version="1.0" encoding="UTF-8"?><Invoice/>',
          "belge.pdf": "%PDF-1.4\n%%EOF\n",
        };
        const paths = Object.entries(contents).map(([name, content]) => {
          const path = join(chosen, name);
          writeFileSync(path, content);
          return path;
        });
        // Main's attachment service as `serviceProgramOptions` builds it, without Electron.
        const service = createAttachmentService({
          records: createRecordsOverData({
            request: (message) => world.data.request(message as never),
          }),
          files: createFileStore({ directory: world.attachments }),
          openDirectory: join(world.directory, "opened"),
          timeZone: "Europe/Istanbul",
        });
        const outcomes = await service.attachFiles({
          entity: { type: "party.account", id: owner.id },
          paths,
        });
        expect(outcomes.map((each) => each.status)).toEqual(
          paths.map(() => "added")
        );
        const attached = filesOf(world);
        const extensions = Object.keys(attached).map((name) =>
          name.slice(name.lastIndexOf(".") + 1)
        );
        for (const extension of ["docx", "xlsx", "txt", "xml", "pdf"])
          expect(extensions).toContain(extension);

        const taken = await backupOf(world).create("manual");
        await backupOf(other).restore(taken.path);
        expect(filesOf(other)).toEqual(attached);
      } finally {
        world.close();
        other.close();
      }
    },
    SLOW
  );
});
