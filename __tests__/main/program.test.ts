import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { defineSector } from "@handijitcom/engine-kit";
import { startServiceProgram } from "@handijitcom/engine-service-and-work-order/main";
import type {
  OperationCall,
  ServiceProgramOptions,
} from "@handijitcom/engine-service-and-work-order/main";
import {
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { app, dialog, utilityProcess } from "electron";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { trays } from "../support/electron";
import { SLOW } from "../support/world";

const state = vi.hoisted(() => ({
  world: null as TestWorld | null,
  started: null as null | { instance: boolean },
  stops: 0,
  addons: ["sms"] as string[],
  logger: null as null | {
    warn: (m: string) => void;
    error: (m: string) => void;
  },
}));

vi.mock("@handijitcom/data/electron", async (original) => ({
  ...(await original<object>()),
  forkDataProcess: vi.fn(() => ({})),
  createDataClient: vi.fn(
    (options: { spawn: () => unknown; logger: never }) => {
      options.spawn();
      state.logger = options.logger;
      return {
        request: (message: never) =>
          (state.world as TestWorld).data.request(message),
        whenReady: async () => ({}),
        stop: async () => {
          state.stops += 1;
        },
        idleFor: () => 0,
      };
    }
  ),
}));

vi.mock("@handijitcom/print/electron", async (original) => ({
  ...(await original<object>()),
  printHtmlToPdf: vi.fn(async (createWindow: () => unknown) => {
    createWindow();
    return new Uint8Array([37, 80, 68, 70]);
  }),
  printHtmlSilently: vi.fn(async () => undefined),
  listSystemPrinters: vi.fn(async () => []),
}));

vi.mock("@handijitcom/electron/auth", async (original) => ({
  ...(await original<object>()),
  createAuth: vi.fn(() => ({
    handlers: { "auth:get-state": vi.fn() },
    attach: vi.fn(),
  })),
}));

vi.mock("@handijitcom/subscription/main", async (original) => ({
  ...(await original<object>()),
  createSubscription: vi.fn(() => ({
    start: vi.fn(async () => ({})),
    isEntitled: () => true,
    check: () => ({ isAllowed: true }),
    getState: () => ({ limits: { is_emri: 20 } }),
    license: () =>
      state.addons.length === 0
        ? null
        : { claims: { addons: [...state.addons, "eski"] } },
  })),
  createAddonPredicate: vi.fn(
    (license: { claims: { addons: string[] } } | null) => (id: string) =>
      license !== null && id === "sms"
  ),
  registerSubscriptionIpc: vi.fn(),
}));

vi.mock("@handijitcom/electron/main", async (original) => ({
  ...(await original<object>()),
  startApp: vi.fn(
    async (options: {
      handlers: (
        context: unknown
      ) => Record<string, (input: unknown) => unknown>;
      beforeWindow: (context: unknown) => Promise<void>;
    }) => {
      if (state.started?.instance === false) return null;
      const context = {
        logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
        policy: {},
        showWindow: vi.fn(() => "window"),
        handlers: {} as Record<string, (input: unknown) => unknown>,
      };
      context.handlers = options.handlers(context);
      await options.beforeWindow(context);
      return context;
    }
  ),
}));

const OPTIONS = (directory: string): ServiceProgramOptions => ({
  product: "engine-service-host",
  identity: {
    name: "Servis Host",
    glyph: "wrench",
    trayIcon: join(directory, "tray.png"),
  },
  modules: [
    "core",
    "party",
    "attachments",
    "asset",
    "vehicle",
    "shell",
    "transfer",
    "outputs",
  ],
  sector: defineSector({
    id: "deneme",
    label: "Deneme",
    screens: [{ id: "ozet", label: "Özet", component: null }],
    terms: { "object.plural": "Cihazlar" },
    rename: { vehicles: "Plakalar" },
  }),
  paths: {
    renderer: directory,
    preload: join(directory, "p.cjs"),
    dataProcess: "d.mjs",
  },
  channels: ["paket_deneme.ping:get"],
  auth: {
    authorizeUrl: "http://127.0.0.1/a",
    tokenEndpoint: "http://127.0.0.1/t",
  },
});

let directory = "";
beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "engine-service-program-"));
  app.setPath("appData", directory);
  state.world = createTestWorld();
  state.started = { instance: true };
  state.stops = 0;
  state.addons = ["sms"];
  app.removeAllListeners();
});
afterEach(() => {
  state.world?.close();
  rmSync(directory, { recursive: true, force: true });
});

describe("startServiceProgram", () => {
  it(
    "opens the company in the development folder, composes the layout and wires the backup",
    async () => {
      const updater = vi.fn();
      // The sector's install runs on the open file before the window (and the updater).
      const order: string[] = [];
      updater.mockImplementation(() => order.push("updater"));
      const setup = vi.fn(async (call: OperationCall) => {
        order.push("setup");
        expect(
          await call<Record<string, string>>("core.terms.get")
        ).toMatchObject({ account: "Hesap" });
        expect(await call("party.account:list", {})).toMatchObject({
          total: 0,
        });
        await expect(call("party.account:save", {})).rejects.toMatchObject({
          code: "INVALID",
        });
      });
      const program = await startServiceProgram({
        ...OPTIONS(directory),
        updater,
        setup,
      });
      expect(order).toEqual(["setup", "updater"]);
      expect(program).not.toBeNull();
      const running = program as NonNullable<typeof program>;
      expect(app.getPath("userData")).toBe(
        join(directory, "Servis Host (geliştirme)")
      );
      expect(utilityProcess.fork).not.toHaveBeenCalled();
      expect(running.layout()).toMatchObject({
        name: "Servis Host",
        // No letters (D27, deprecated): the page draws the named pictogram (D35).
        mark: "",
        product: "engine-service-host",
        glyph: "wrench",
        addons: ["sms"],
        groups: [
          {
            id: "records",
            // A term's section takes the sector's word; a renamed one keeps its name.
            items: [
              { id: "accounts", label: "Hesaplar" },
              { id: "vehicles", label: "Plakalar" },
              { id: "objects", label: "Cihazlar" },
            ],
          },
          { id: "sektor", items: [{ id: "sector:deneme" }] },
          {
            id: "system",
            items: [{ id: "import" }, { id: "settings" }],
          },
        ],
      });
      expect(updater).toHaveBeenCalledTimes(1);
      const company = (state.world as TestWorld).call<{
        value: { name: string };
      }>("shell.company.get");
      expect(company.value.name).toBe("Firmam");
      const handlers = (
        running.context as unknown as {
          handlers: Record<string, (input: unknown) => Promise<unknown>>;
        }
      ).handlers;
      expect(Object.keys(handlers)).toContain("auth:get-state");
      expect(await handlers["service:layout"]?.(undefined)).toMatchObject({
        glyph: "wrench",
      });
      // The sector's own channel passes main's check and reaches the data process.
      await expect(
        handlers["service:invoke"]?.({
          channel: "paket_deneme.ping:get",
          input: {},
        })
      ).rejects.toThrow("Unknown channel");
      expect(await handlers["backup:list"]?.(undefined)).toEqual([]);
      expect(await handlers["backup:settings"]?.(undefined)).toMatchObject({
        autoEnabled: true,
        keepAuto: 14,
      });
      vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
        canceled: false,
        filePath: join(directory, "aktarim.xlsx"),
      });
      expect(await handlers["transfer:export-excel"]?.({})).toEqual({
        fileName: "aktarim.xlsx",
      });
      expect(existsSync(join(directory, "aktarim.xlsx"))).toBe(true);
      // Printing and the PDF go through the hidden print window; files attach through main.
      const account = (state.world as TestWorld).call<{ row: { id: string } }>(
        "party.account:save",
        { name: "Ek Sahibi", kind: "individual" }
      ).row;
      expect(await handlers["outputs:printers"]?.(undefined)).toEqual([]);
      const note = join(directory, "not.txt");
      writeFileSync(note, "ruhsat fotokopisi");
      vi.mocked(dialog.showOpenDialog).mockResolvedValueOnce({
        canceled: false,
        filePaths: [note],
      });
      const added = (await handlers["attachments:add"]?.({
        entity: { type: "party.account", id: account.id },
        tag: "intake",
      })) as { outcomes: { status: string; document: { id: string } }[] };
      expect(added).toMatchObject({ outcomes: [{ status: "added" }] });
      // A text file has no image to preview; a missing document comes back as its sentence.
      expect(
        await handlers["attachments:preview"]?.({
          documentId: (added.outcomes[0] as { document: { id: string } })
            .document.id,
        })
      ).toEqual({ image: null, thumbnail: null, error: null });
      expect(
        await handlers["attachments:preview"]?.({
          documentId: "00000000-0000-7000-8000-000000000000",
        })
      ).toMatchObject({ image: null, error: expect.any(String) });
      const receipt = (state.world as TestWorld).call<{
        value: { id: string };
      }>("billing.payment.collect", {
        account: account.id,
        amount: 1_000,
        method: "cash",
      }).value.id;
      expect(
        await handlers["outputs:print"]?.({
          output: "receipt",
          record: receipt,
          layout: "receipt-80",
        })
      ).toEqual({ printed: true, error: null });
      vi.mocked(dialog.showSaveDialog).mockResolvedValueOnce({
        canceled: false,
        filePath: join(directory, "makbuz.pdf"),
      });
      expect(
        await handlers["outputs:pdf"]?.({ output: "receipt", record: receipt })
      ).toEqual({ fileName: "makbuz.pdf", error: null });
      state.logger?.warn("slow");
      state.logger?.error("gone");
      expect(running.scheduler.statuses().map((job) => job.id)).toEqual([
        "transfer.backup.auto",
      ]);
      const tray = trays.at(-1) as {
        menu: { items: { label?: string; click?: () => void }[] };
      };
      tray.menu.items.find((item) => item.label === "Aç")?.click?.();

      // The quit waits for the backup at close, the scheduler and the data process.
      const quit = { preventDefault: vi.fn() };
      app.emit("before-quit", quit);
      app.emit("before-quit", quit);
      expect(quit.preventDefault).toHaveBeenCalledTimes(1);
      await vi.waitFor(() => expect(app.quit).toHaveBeenCalled(), {
        timeout: 20_000,
      });
      expect(state.stops).toBe(1);
      // The start's automatic backup and the one at close (one file when both fall in the same
      // second); the close's never fails beside a run still going.
      const kinds = (await running.backup.list()).map((entry) => entry.kind);
      expect(kinds.length).toBeGreaterThan(0);
      expect(new Set(kinds)).toEqual(new Set(["automatic"]));
      const logged = (
        running.context as unknown as {
          logger: { error: ReturnType<typeof vi.fn> };
        }
      ).logger.error.mock.calls.map(([message]) => message);
      expect(logged).not.toContain("service program");
      // The trial's corner and a restart for a bought add-on.
      expect(await handlers["service:trial"]?.(undefined)).toEqual([
        { key: "is_emri", label: "iş emri", used: 0, max: 20 },
      ]);
      expect(await handlers["service:restart"]?.(undefined)).toBe(true);
      expect(app.relaunch).toHaveBeenCalledOnce();
    },
    SLOW
  );

  it(
    "keeps the packaged folder, needs no tray and no add-on, and stops at a second instance",
    async () => {
      (app as unknown as { isPackaged: boolean }).isPackaged = true;
      const userData = app.getPath("userData");
      state.addons = [];
      try {
        const options = OPTIONS(directory);
        const program = await startServiceProgram({
          ...options,
          identity: { name: "Servis Host", mark: "SH" },
          // Every module: the scheduler gets the modules' jobs too.
          modules: HOST_MODULES,
          sector: undefined,
          channels: undefined,
          writeChannels: ["paket_deneme.ping:save"],
          firstCompanyName: "Usta Oto",
          timeZone: "Europe/Istanbul",
        });
        expect(app.getPath("userData")).toBe(userData);
        expect(
          (program as NonNullable<typeof program>).scheduler
            .statuses()
            .map((job) => job.id)
        ).toContain("recall.scan");
        expect(
          (program as NonNullable<typeof program>).layout().addons
        ).toEqual([]);
        const quit = { preventDefault: vi.fn() };
        state.world = {
          ...(state.world as TestWorld),
          data: { request: () => Promise.reject(new Error("gone")) },
        };
        app.emit("before-quit", quit);
        await vi.waitFor(() => expect(app.quit).toHaveBeenCalled(), {
          timeout: 20_000,
        });
        state.started = { instance: false };
        expect(await startServiceProgram(options)).toBeNull();
      } finally {
        (app as unknown as { isPackaged: boolean }).isPackaged = false;
      }
    },
    SLOW
  );
});
