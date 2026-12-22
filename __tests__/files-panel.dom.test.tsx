import {
  existsSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";

import { exportTables } from "@handijitcom/data/sheet";
import {
  ATTACHMENT_TEXTS,
  createAttachmentDispatcher,
  createRecordsOverData,
} from "@handijitcom/domain-attachment";
import { createAttachmentPageService } from "@handijitcom/domain-attachment/electron";
import {
  createAttachmentService,
  createFileStore,
} from "@handijitcom/domain-attachment/node";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { PhotosTab } from "../lib/react/pages/work-order";
import { save, SLOW } from "./support/world";

const ENTITY = "party.account";

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld();
});
afterEach(() => {
  world.close();
});

/** Main's half as `serviceProgramOptions` builds it, without Electron: the shell is watched. */
const setup = async () => {
  const id = save(world, ENTITY, { name: "Sahip", kind: "individual" }).id;
  const opened = join(world.directory, "opened");
  const service = createAttachmentService({
    records: createRecordsOverData({
      request: (message) => world.data.request(message as never),
    }),
    files: createFileStore({ directory: world.attachments }),
    openDirectory: opened,
    timeZone: "Europe/Istanbul",
  });
  const word = exportTables(
    [{ name: "A", columns: [{ header: "A", kind: "text" }], rows: [["a"]] }],
    "xlsx"
  );
  const chosen = join(world.directory, "Sözleşme.docx");
  writeFileSync(chosen, word);
  await service.attachFiles({ entity: { type: ENTITY, id }, paths: [chosen] });
  const openPath = vi.fn<(path: string) => Promise<string>>(async () => "");
  const dispatch = createAttachmentDispatcher(
    createAttachmentPageService({
      service,
      dialog: {} as never,
      shell: { openPath },
      window: () => null,
    })
  );
  const bridge = {
    invoke: (_channel: string, input?: unknown): Promise<unknown> => {
      const { method, args } = input as { method: string; args: unknown[] };
      return dispatch(method, args);
    },
  };
  return { id, bridge, dispatch, openPath, opened, service, word };
};

describe("a record's photos and files", () => {
  it(
    "shows a file by its own name and type and opens a read-only copy of it",
    async () => {
      const { id, bridge, openPath, opened, word } = await setup();
      render(<PhotosTab workOrder={id} entityType={ENTITY} bridge={bridge} />);
      expect(await screen.findByText("Sözleşme")).toBeTruthy();
      expect(
        screen.getByText(new RegExp(ATTACHMENT_TEXTS.kinds.document))
      ).toBeTruthy();
      expect(screen.queryByText("Fotoğraf")).toBeNull();
      // The page's primary button is the record's next step.
      expect(
        screen.getByRole("button", { name: "Dosya ekle" }).className
      ).toMatch(/secondary/i);

      fireEvent.click(screen.getByRole("button", { name: "Aç: Sözleşme" }));
      await waitFor(() => expect(openPath).toHaveBeenCalledTimes(1));
      const path = String(openPath.mock.calls[0]?.[0]);
      expect(path.startsWith(opened)).toBe(true);
      expect(path.endsWith("Sözleşme.docx")).toBe(true);
      expect(readFileSync(path)).toEqual(Buffer.from(word));
      expect(statSync(path).mode & 0o222).toBe(0);
    },
    SLOW
  );

  it(
    "marks a file that is gone with main's sentence and does not offer to open it",
    async () => {
      const { id, bridge, openPath } = await setup();
      for (const name of readdirSync(world.attachments))
        rmSync(join(world.attachments, name));
      render(<PhotosTab workOrder={id} entityType={ENTITY} bridge={bridge} />);
      expect(await screen.findByText("Dosyası yok")).toBeTruthy();
      expect(
        screen.getByText(ATTACHMENT_TEXTS.errors.fileMissing)
      ).toBeTruthy();
      expect(
        screen.getByRole<HTMLButtonElement>("button", { name: "Aç: Sözleşme" })
          .disabled
      ).toBe(true);
      expect(openPath).not.toHaveBeenCalled();
    },
    SLOW
  );

  it(
    "opens nothing but a document of the program: a path is no document",
    async () => {
      const { dispatch, openPath, opened } = await setup();
      for (const documentId of [
        "/etc/passwd",
        "../data.sqlite",
        "01a29ba2-83a5-72d8-9028-8a2224959e81",
      ])
        expect(await dispatch("open", [{ documentId }])).toMatchObject({
          ok: false,
        });
      expect(openPath).not.toHaveBeenCalled();
      expect(existsSync(opened)).toBe(false);
    },
    SLOW
  );
});
