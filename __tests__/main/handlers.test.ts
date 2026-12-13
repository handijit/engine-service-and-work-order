import {
  createServiceHandlers,
  SERVICE_CONTRACT,
} from "@handijitcom/engine-service-and-work-order/main";
import { SERVICE_PRELOAD_CHANNELS } from "@handijitcom/engine-service-and-work-order/preload";
import { describe, expect, it, vi } from "vitest";

const settings = () => {
  let value = {
    autoEnabled: true,
    keepAuto: 14,
    extraFolder: null as string | null,
    lastAutoAt: null,
    extraFolderError: null,
  };
  return {
    get: () => value,
    set: vi.fn(async (patch: object) => {
      value = { ...value, ...patch };
      return value;
    }),
  };
};

const ENTRY = {
  path: "/y/a.zip",
  fileName: "a.zip",
  kind: "manual" as const,
  size: 10,
  createdAt: 1,
};

const setup = () => {
  const request = vi.fn(async (message: { type: string; channel?: string }) => {
    if (message.channel === "transfer.integrity")
      return { ok: true, value: { journal: { ok: true } } };
    if (message.channel === "transfer.export.tables")
      return {
        ok: true,
        value: [
          { name: "Hesaplar", columns: [{ header: "Ad" }], rows: [["A"]] },
        ],
      };
    return { ok: true, value: message };
  });
  const backup = {
    directory: "/y",
    list: vi.fn(async () => [ENTRY]),
    create: vi.fn(async () => ENTRY),
    restore: vi.fn(async () => ({})),
  };
  const dialog = { showOpenDialog: vi.fn(), showSaveDialog: vi.fn() };
  const writeFile = vi.fn(async () => undefined);
  const store = settings();
  const handlers = createServiceHandlers({
    data: { request } as never,
    backup: () => backup as never,
    settings: () => store as never,
    layout: () => ({
      name: "Host",
      mark: "SM",
      modules: [],
      groups: [],
      addons: [],
    }),
    channels: new Set(["party.account:list"]),
    dialog,
    window: () => "window",
    writeFile,
    today: () => "2026-12-13",
  });
  const call = (channel: string, input?: unknown) =>
    (handlers as Record<string, (input: unknown, event: unknown) => unknown>)[
      channel
    ]?.(input, {});
  return { request, backup, dialog, writeFile, store, call };
};

describe("main's handlers of a service program", () => {
  it("passes only a page's channel on to the data process", async () => {
    const { call, request } = setup();
    expect(
      await call("service:invoke", { channel: "party.account:list", input: {} })
    ).toEqual({
      ok: true,
      value: {
        type: "op",
        channel: "party.account:list",
        input: {},
        actorId: null,
      },
    });
    expect(
      await call("service:invoke", {
        channel: "transfer.attachments.names",
        input: {},
      })
    ).toMatchObject({
      ok: false,
      code: "FORBIDDEN",
      details: { reason: "channelUnknown" },
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(await call("service:layout")).toMatchObject({ name: "Host" });
  });

  it("lists, takes and restores backups with their paths kept in main", async () => {
    const { call, backup, dialog } = setup();
    expect(await call("backup:list")).toEqual([
      { fileName: "a.zip", kind: "manual", size: 10, createdAt: 1 },
    ]);
    expect(await call("backup:create")).toMatchObject({ fileName: "a.zip" });
    expect(await call("backup:restore", { fileName: "../../a.zip" })).toEqual({
      restored: true,
      journalOk: true,
    });
    expect(backup.restore).toHaveBeenLastCalledWith("/y/a.zip");
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    });
    expect(await call("backup:restore", {})).toEqual({
      restored: false,
      journalOk: null,
    });
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [],
    });
    expect(await call("backup:restore", {})).toEqual({
      restored: false,
      journalOk: null,
    });
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/u/b.zip"],
    });
    expect(await call("backup:restore", {})).toMatchObject({ restored: true });
    expect(backup.restore).toHaveBeenLastCalledWith("/u/b.zip");
  });

  it("answers a restore whose journal cannot be read with no verdict", async () => {
    const { call, request } = setup();
    request.mockImplementation(async () => ({ ok: false }) as never);
    expect(await call("backup:restore", { fileName: "a.zip" })).toEqual({
      restored: true,
      journalOk: null,
    });
    request.mockImplementation(async () => ({ ok: true }) as never);
    expect(await call("backup:restore", { fileName: "a.zip" })).toEqual({
      restored: true,
      journalOk: null,
    });
  });

  it("keeps the backup settings and the second folder", async () => {
    const { call, dialog, store } = setup();
    expect(await call("backup:settings")).toMatchObject({ autoEnabled: true });
    expect(
      await call("backup:save-settings", { autoEnabled: false })
    ).toMatchObject({
      autoEnabled: false,
    });
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    });
    expect(await call("backup:choose-folder")).toMatchObject({
      extraFolder: null,
    });
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [],
    });
    expect(await call("backup:choose-folder")).toMatchObject({
      extraFolder: null,
    });
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/usb"],
    });
    expect(await call("backup:choose-folder")).toMatchObject({
      extraFolder: "/usb",
    });
    expect(store.set).toHaveBeenCalledTimes(2);
  });

  it("writes the Excel file where the user says and reads a spreadsheet for the dry run", async () => {
    const { call, dialog, writeFile, request } = setup();
    dialog.showSaveDialog.mockResolvedValueOnce({
      canceled: false,
      filePath: "/d/aktarim.xlsx",
    });
    expect(
      await call("transfer:export-excel", { kinds: ["party.account"] })
    ).toEqual({
      fileName: "aktarim.xlsx",
    });
    expect(dialog.showSaveDialog.mock.calls[0]?.[1]).toMatchObject({
      defaultPath: "aktarim-2026-12-13.xlsx",
    });
    expect(writeFile).toHaveBeenCalledWith(
      "/d/aktarim.xlsx",
      expect.any(Uint8Array)
    );
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: true });
    expect(await call("transfer:export-excel", {})).toEqual({ fileName: null });
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: false });
    expect(await call("transfer:export-excel", {})).toEqual({ fileName: null });
    request.mockResolvedValueOnce({ ok: false } as never);
    expect(await call("transfer:export-excel", {})).toEqual({ fileName: null });

    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    });
    expect(await call("transfer:read-sheet")).toEqual({
      fileName: null,
      sheets: [],
      error: null,
    });
    request.mockResolvedValueOnce({
      ok: true,
      sheets: [
        { name: "Sayfa1", rows: [["a", 1, new Date(Date.UTC(2026, 0, 2))]] },
      ],
    } as never);
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/d/x.xlsx"],
    });
    expect(await call("transfer:read-sheet")).toEqual({
      fileName: "x.xlsx",
      sheets: [{ name: "Sayfa1", rows: [["a", 1, "2026-01-02"]] }],
      error: null,
    });
    request.mockResolvedValueOnce({
      ok: false,
      code: "CORRUPT_FILE",
      message: "Dosya bozuk.",
    } as never);
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/d/y.xlsx"],
    });
    expect(await call("transfer:read-sheet")).toEqual({
      fileName: "y.xlsx",
      sheets: [],
      error: "Dosya bozuk.",
    });
  });

  it("names in the preload exactly the contract's channels", () => {
    expect(Object.keys(SERVICE_PRELOAD_CHANNELS.invoke).sort()).toEqual(
      Object.keys(SERVICE_CONTRACT.invoke).sort()
    );
    expect(Object.keys(SERVICE_PRELOAD_CHANNELS.events)).toEqual(
      Object.keys(SERVICE_CONTRACT.events)
    );
  });
});
