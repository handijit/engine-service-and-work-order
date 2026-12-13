import {
  createServiceHandlers,
  SERVICE_CONTRACT,
} from "@handijitcom/engine-service-and-work-order/main";
import type { ServiceGuard } from "@handijitcom/engine-service-and-work-order/main";
import { SERVICE_PRELOAD_CHANNELS } from "@handijitcom/engine-service-and-work-order/preload";
import { attachmentError } from "@handijitcom/domain-attachment";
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

/** A guard that lets everything through (the trial's own tests are trial.test.ts). */
const OPEN_GUARD = {
  check: async () => null,
  limitImport: async (_channel: string, input: unknown) => input,
  usage: async () => [],
};

const setup = (guard: ServiceGuard = OPEN_GUARD) => {
  const restart = vi.fn();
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
  const print = {
    toPdf: vi.fn(async () => new Uint8Array([37, 80, 68, 70])),
    print: vi.fn(async () => undefined),
    printers: vi.fn(async () => [
      { name: "HP", displayName: "HP LaserJet", description: "" },
    ]),
  };
  const attachments = {
    attachFiles: vi.fn(async () => [{ status: "added" }]),
    attachBytes: vi.fn(
      async (): Promise<
        { status: string; document?: { id: string }; message?: string }[]
      > => [{ status: "added", document: { id: "doc1" } }]
    ),
    printables: vi.fn(async () => [
      {
        document: {
          tag: "intake",
          angle: "front",
          title: "on.jpg",
          createdAt: "2026-12-13T09:00:00.000Z",
        },
        image: "data:image/png;base64,AA==",
      },
    ]),
    preview: vi.fn<
      (input: {
        documentId: string;
        no?: number;
      }) => Promise<{ image: string | null; thumbnail: string | null }>
    >(async () => ({
      image: "data:image/jpeg;base64,AA==",
      thumbnail: "data:image/png;base64,AA==",
    })),
  };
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
      tour: [],
    }),
    channels: new Set(["party.account:list"]),
    dialog,
    window: () => "window",
    writeFile,
    today: () => "2026-12-13",
    print,
    attachments,
    guard,
    restart,
  });
  const call = (channel: string, input?: unknown) =>
    (handlers as Record<string, (input: unknown, event: unknown) => unknown>)[
      channel
    ]?.(input, {});
  return {
    request,
    backup,
    dialog,
    writeFile,
    store,
    call,
    print,
    attachments,
    restart,
  };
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
        channel: "attachment-records",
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

  it("prints, saves PDFs and Excel files of the outputs and attaches files", async () => {
    const { call, request, dialog, writeFile, print, attachments } = setup();
    const printed = {
      ok: true,
      value: { html: "<p>x</p>", paper: "A4", widthMm: 210, heightMm: 297 },
    };
    const refused = { ok: false, message: "Bu belge çıktısı tanımlı değil." };
    request.mockResolvedValueOnce(printed as never);
    expect(
      await call("outputs:print", {
        output: "invoice",
        record: "1",
        printer: "HP",
      })
    ).toEqual({ printed: true, error: null });
    expect(print.print).toHaveBeenLastCalledWith({
      html: "<p>x</p>",
      widthMm: 210,
      heightMm: 297,
      deviceName: "HP",
    });
    request.mockResolvedValueOnce({
      ok: true,
      value: { ...printed.value, paper: "receipt-80", widthMm: 80 },
    } as never);
    await call("outputs:print", { output: "receipt", record: "1" });
    expect(print.print).toHaveBeenLastCalledWith({
      html: "<p>x</p>",
      widthMm: 80,
      heightMm: "content",
    });
    request.mockResolvedValueOnce(refused as never);
    expect(await call("outputs:print", { output: "yok", record: "1" })).toEqual(
      {
        printed: false,
        error: "Bu belge çıktısı tanımlı değil.",
      }
    );
    request.mockResolvedValueOnce({ ok: false } as never);
    expect(await call("outputs:print", { output: "yok", record: "1" })).toEqual(
      {
        printed: false,
        error: null,
      }
    );

    request.mockResolvedValueOnce(printed as never);
    dialog.showSaveDialog.mockResolvedValueOnce({
      canceled: false,
      filePath: "/d/fatura.pdf",
    });
    expect(
      await call("outputs:pdf", { output: "invoice", record: "1" })
    ).toEqual({
      fileName: "fatura.pdf",
      error: null,
    });
    expect(writeFile).toHaveBeenLastCalledWith(
      "/d/fatura.pdf",
      new Uint8Array([37, 80, 68, 70])
    );
    request.mockResolvedValueOnce(printed as never);
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: true });
    expect(
      await call("outputs:merge", {
        items: [{ output: "receipt", record: "1" }],
      })
    ).toEqual({ fileName: null, error: null });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({ channel: "outputs.merge" })
    );
    request.mockResolvedValueOnce(refused as never);
    expect(await call("outputs:pdf", { output: "yok", record: "1" })).toEqual({
      fileName: null,
      error: "Bu belge çıktısı tanımlı değil.",
    });
    request.mockResolvedValueOnce({ ok: false } as never);
    expect(await call("outputs:pdf", { output: "yok", record: "1" })).toEqual({
      fileName: null,
      error: null,
    });

    request.mockResolvedValueOnce({
      ok: true,
      value: {
        fileName: "siparis.xlsx",
        tables: [
          { name: "Sipariş", columns: [{ header: "Kod" }], rows: [["A"]] },
        ],
      },
    } as never);
    dialog.showSaveDialog.mockResolvedValueOnce({
      canceled: false,
      filePath: "/d/siparis.xlsx",
    });
    expect(
      await call("outputs:excel", { output: "purchase-order", record: "1" })
    ).toEqual({ fileName: "siparis.xlsx", error: null });
    // A report asked for as CSV is written as CSV.
    request.mockResolvedValueOnce({
      ok: true,
      value: {
        fileName: "Açık işler.csv",
        tables: [
          { name: "Rapor", columns: [{ header: "Kod" }], rows: [["A"]] },
        ],
      },
    } as never);
    dialog.showSaveDialog.mockResolvedValueOnce({
      canceled: false,
      filePath: "/d/Açık işler.csv",
    });
    expect(
      await call("outputs:excel", {
        output: "report",
        record: "service.r02",
        params: { format: "csv" },
      })
    ).toEqual({ fileName: "Açık işler.csv", error: null });
    expect(dialog.showSaveDialog).toHaveBeenLastCalledWith(expect.anything(), {
      title: "CSV dosyasını kaydedin",
      defaultPath: "Açık işler.csv",
      filters: [{ name: "CSV", extensions: ["csv"] }],
    });
    request.mockResolvedValueOnce(refused as never);
    expect(
      await call("outputs:excel", { output: "receipt", record: "1" })
    ).toEqual({ fileName: null, error: "Bu belge çıktısı tanımlı değil." });
    request.mockResolvedValueOnce({ ok: false } as never);
    expect(
      await call("outputs:excel", { output: "receipt", record: "1" })
    ).toEqual({ fileName: null, error: null });
    expect(await call("outputs:printers")).toEqual([
      { name: "HP", displayName: "HP LaserJet", description: "" },
    ]);

    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: true,
      filePaths: [],
    });
    const entity = { type: "party.account", id: "1" };
    expect(await call("attachments:add", { entity })).toEqual({ outcomes: [] });
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: [],
    });
    expect(await call("attachments:add", { entity })).toEqual({ outcomes: [] });
    dialog.showOpenDialog.mockResolvedValueOnce({
      canceled: false,
      filePaths: ["/d/on.jpg"],
    });
    expect(
      await call("attachments:add", { entity, tag: "intake", angle: undefined })
    ).toEqual({ outcomes: [{ status: "added" }] });
    expect(attachments.attachFiles).toHaveBeenLastCalledWith({
      entity,
      paths: ["/d/on.jpg"],
      tag: "intake",
    });
  });

  it("previews an attachment for a page, a missing one as its sentence", async () => {
    const { call, attachments } = setup();
    expect(await call("attachments:preview", { documentId: "d1" })).toEqual({
      image: "data:image/jpeg;base64,AA==",
      thumbnail: "data:image/png;base64,AA==",
      error: null,
    });
    expect(attachments.preview).toHaveBeenLastCalledWith({ documentId: "d1" });
    await call("attachments:preview", { documentId: "d1", no: 2 });
    expect(attachments.preview).toHaveBeenLastCalledWith({
      documentId: "d1",
      no: 2,
    });
    attachments.preview.mockRejectedValueOnce(
      attachmentError("Belge bulunamadı.", "notFound")
    );
    expect(await call("attachments:preview", { documentId: "d9" })).toEqual({
      image: null,
      thumbnail: null,
      error: "Belge bulunamadı.",
    });
    attachments.preview.mockRejectedValueOnce(new TypeError("bozuk"));
    await expect(
      call("attachments:preview", { documentId: "d9" }) as Promise<unknown>
    ).rejects.toThrow("bozuk");
    expect(
      SERVICE_CONTRACT.invoke["attachments:preview"].input.safeParse({
        documentId: "d1",
        no: 0,
      }).success
    ).toBe(false);
  });

  it("hands a printout its record's images and keeps a signature as the order's attachment", async () => {
    const { call, request, attachments, dialog } = setup();
    const printed = {
      ok: true,
      value: { html: "<p>x</p>", paper: "A4", widthMm: 210, heightMm: 297 },
    };
    request.mockResolvedValueOnce(printed as never);
    await call("outputs:print", { output: "intake-receipt", record: "w1" });
    expect(attachments.printables).toHaveBeenLastCalledWith({
      entity: { type: "workorder.work_order", id: "w1" },
      maxSide: 1200,
    });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        channel: "outputs.render",
        input: expect.objectContaining({
          params: {
            images: [
              {
                tag: "intake",
                angle: "front",
                title: "on",
                createdAt: "2026-12-13T09:00:00.000Z",
                image: "data:image/png;base64,AA==",
              },
            ],
          },
        }),
      })
    );
    // An approval list's photos are its work order's.
    request.mockResolvedValueOnce(printed as never);
    dialog.showSaveDialog.mockResolvedValueOnce({ canceled: true });
    await call("outputs:pdf", {
      output: "approval-list",
      record: "r1",
      params: { workOrder: "w2" },
    });
    expect(attachments.printables).toHaveBeenLastCalledWith({
      entity: { type: "workorder.work_order", id: "w2" },
      maxSide: 1200,
    });

    const png = new Uint8Array([137, 80, 78, 71]);
    const signature = { workOrder: "w1", png, signer: "Ahmet Demir" };
    expect(
      await call("intake:signature", { ...signature, stage: "intake" })
    ).toEqual({
      document: "doc1",
      error: null,
    });
    expect(attachments.attachBytes).toHaveBeenLastCalledWith({
      entity: { type: "workorder.work_order", id: "w1" },
      files: [{ name: "Ahmet Demir.png", bytes: png }],
      tag: "signature",
      angle: "intake",
    });
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        channel: "intake.signature.capture",
        input: { workOrder: "w1", document: "doc1", signer: "Ahmet Demir" },
      })
    );
    request.mockResolvedValueOnce({
      ok: false,
      message: "Kayıt bulunamadı.",
    } as never);
    expect(
      await call("intake:signature", { ...signature, stage: "intake" })
    ).toEqual({
      document: null,
      error: "Kayıt bulunamadı.",
    });
    request.mockResolvedValueOnce({ ok: false } as never);
    expect(
      await call("intake:signature", { ...signature, stage: "intake" })
    ).toEqual({
      document: null,
      error: null,
    });
    const calls = request.mock.calls.length;
    expect(
      await call("intake:signature", { ...signature, stage: "delivery" })
    ).toEqual({
      document: "doc1",
      error: null,
    });
    expect(request.mock.calls.length).toBe(calls);
    attachments.attachBytes.mockResolvedValueOnce([
      { status: "rejected", message: "Dosya çok büyük." },
    ]);
    expect(
      await call("intake:signature", { ...signature, stage: "intake" })
    ).toEqual({
      document: null,
      error: "Dosya çok büyük.",
    });
    attachments.attachBytes.mockResolvedValueOnce([{ status: "rejected" }]);
    expect(
      await call("intake:signature", { ...signature, stage: "intake" })
    ).toEqual({
      document: null,
      error: null,
    });
    expect(
      SERVICE_CONTRACT.invoke["intake:signature"].input.safeParse({
        ...signature,
        stage: "intake",
        png: "not bytes",
      }).success
    ).toBe(false);
  });

  it("names in the preload exactly the contract's channels", () => {
    expect(Object.keys(SERVICE_PRELOAD_CHANNELS.invoke).sort()).toEqual(
      Object.keys(SERVICE_CONTRACT.invoke).sort()
    );
    expect(Object.keys(SERVICE_PRELOAD_CHANNELS.events)).toEqual(
      Object.keys(SERVICE_CONTRACT.events)
    );
  });

  it("refuses a write past the trial's guard, its use and the restart", async () => {
    const refusal = {
      ok: false as const,
      code: "NOT_ENTITLED" as const,
      message: "Abonelik gerekiyor.",
      fields: [],
      details: { counter: null, max: null, reason: "readOnly" },
    };
    const line = { key: "is_emri", label: "iş emri", used: 3, max: 20 };
    const { call, request, attachments, restart } = setup({
      check: async (channel, input) =>
        channel === "party.account:list" &&
        (input as { refuse?: boolean }).refuse !== true
          ? null
          : refusal,
      limitImport: async (_channel, input) => ({
        ...(input as object),
        maxCreates: 2,
      }),
      usage: async () => [line],
    });
    expect(
      await call("service:invoke", { channel: "party.account:list", input: {} })
    ).toEqual({
      ok: true,
      value: expect.objectContaining({ input: { maxCreates: 2 } }),
    });
    const before = request.mock.calls.length;
    expect(
      await call("service:invoke", {
        channel: "party.account:list",
        input: { refuse: true },
      })
    ).toEqual(refusal);
    await expect(
      call("attachments:add", { entity: { type: "x", id: "1" } })
    ).resolves.toEqual({
      outcomes: [
        {
          status: "rejected",
          fileName: "",
          code: "NOT_ENTITLED",
          reason: "readOnly",
          message: "Abonelik gerekiyor.",
        },
      ],
    });
    await expect(
      call("intake:signature", {
        workOrder: "w",
        png: new Uint8Array([1]),
        signer: "A",
        stage: "intake",
      })
    ).resolves.toEqual({ document: null, error: "Abonelik gerekiyor." });
    expect(attachments.attachFiles).not.toHaveBeenCalled();
    expect(attachments.attachBytes).not.toHaveBeenCalled();
    expect(request.mock.calls.length).toBe(before);
    expect(await call("service:trial")).toEqual([line]);
    expect(await call("service:restart")).toBe(true);
    expect(restart).toHaveBeenCalledOnce();
  });
});
