import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  ServiceSettings,
  ServiceShell,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { describe, expect, it, vi } from "vitest";

import { SUBSCRIBED } from "../support/subscription";

const WAIT = { timeout: 5_000 };

type Answer = (input: Record<string, unknown>) => unknown;
const ok = (value: unknown) => ({ ok: true, value });

const layoutOf = (items: { id: string; label: string }[]) => ({
  name: "Servis Host",
  mark: "SH",
  modules: [],
  addons: [],
  tour: [],
  groups: [{ id: "daily", items }],
});

/** main's bridge: the data process's operations by name, main's own channels beside them. */
const bridgeOf = (
  layout: unknown,
  operations: Record<string, Answer>,
  main: Record<string, Answer> = {}
) => {
  const invoke = vi.fn(async (channel: string, input?: unknown) => {
    if (channel === "service:layout") return layout;
    if (channel === "service:invoke") {
      const { channel: op, input: given } = input as {
        channel: string;
        input: Record<string, unknown>;
      };
      const answer = operations[op];
      if (answer !== undefined) return answer(given);
      if (op.endsWith(":list")) return { rows: [], total: 0 };
      return ok(null);
    }
    return main[channel]?.(input as Record<string, unknown>);
  });
  return { invoke } satisfies ServiceBridge;
};

const calls = (bridge: { invoke: ReturnType<typeof vi.fn> }, op: string) =>
  bridge.invoke.mock.calls.filter(
    ([channel, input]) =>
      channel === "service:invoke" &&
      (input as { channel: string }).channel === op
  );

describe("the first start, the trial's corner and the menu's new screens (audit E21, E27, E32, E33)", () => {
  it("asks the company's name and how to start, loads the sample and marks the file started", async () => {
    let due = true;
    const bridge = bridgeOf(
      layoutOf([{ id: "nowhere", label: "Yakında" }]),
      {
        "shell.firstRun": () =>
          ok({ due, company: { version: 3, name: "Firmam" } }),
        "shell.company.save": (input) => ok({ ...input }),
        "sample.load": () => ok({ rows: 120 }),
        "shell.firstRun.done": () => {
          due = false;
          return ok({ done: true });
        },
      },
      { "service:trial": () => [] }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    const name = await screen.findByLabelText(/^Firma adı/, {}, WAIT);
    expect((name as HTMLInputElement).value).toBe("");
    fireEvent.change(name, { target: { value: " " } });
    fireEvent.click(screen.getByText("İleri"));
    expect(
      (await screen.findAllByText("Firmanızın adını yazın.", {}, WAIT)).length
    ).toBeGreaterThan(0);
    fireEvent.change(name, { target: { value: "Usta Oto" } });
    fireEvent.change(screen.getByLabelText("Telefon"), {
      target: { value: "0216 123 45 67" },
    });
    fireEvent.click(screen.getByText("İleri"));
    expect(
      await screen.findByText(/Tur örnek veriyle başlar/, {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Boş başla"));
    expect(screen.getByText(/Program boş açılır/)).toBeTruthy();
    fireEvent.click(screen.getByText("Örnek veriyle başla"));
    fireEvent.click(screen.getByText(/^(Bitir|Başla)$/));
    expect(
      (await screen.findAllByText("Yakında", {}, WAIT)).length
    ).toBeGreaterThan(0);
    expect(calls(bridge, "shell.company.save")[0]?.[1]).toEqual({
      channel: "shell.company.save",
      input: { version: 3, name: "Usta Oto", phone: "0216 123 45 67" },
    });
    expect(calls(bridge, "sample.load")).toHaveLength(1);
    expect(calls(bridge, "shell.firstRun.done")).toHaveLength(1);
  });

  it("starts empty when the first start is skipped, and opens even if marking fails", async () => {
    const bridge = bridgeOf(layoutOf([{ id: "nowhere", label: "Yakında" }]), {
      "shell.firstRun": () => ok({ due: true, company: null }),
      "shell.firstRun.done": () => ({ ok: false, message: "Salt okunur." }),
    });
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    fireEvent.click(await screen.findByText("Şimdilik geç", {}, WAIT));
    expect(
      (await screen.findAllByText("Yakında", {}, WAIT)).length
    ).toBeGreaterThan(0);
    expect(calls(bridge, "sample.load")).toHaveLength(0);
  });

  it("finishes empty without a company to name, or without a phone", async () => {
    const bridge = bridgeOf(
      { ...layoutOf([{ id: "nowhere", label: "Yakında" }]), glyph: "wrench" },
      { "shell.firstRun": () => ok({ due: true, company: null }) }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    // The program's logo beside the welcome (audit N33).
    expect(
      (await screen.findByText(/kurulumu$/, {}, WAIT)).previousElementSibling
        ?.className
    ).toBe("hd-first-run__logo");
    fireEvent.change(await screen.findByLabelText(/^Firma adı/, {}, WAIT), {
      target: { value: "Usta Oto" },
    });
    fireEvent.click(screen.getByText("İleri"));
    fireEvent.click(await screen.findByText("Boş başla", {}, WAIT));
    fireEvent.click(screen.getByText(/^(Bitir|Başla)$/));
    expect(
      (await screen.findAllByText("Yakında", {}, WAIT)).length
    ).toBeGreaterThan(0);
    expect(calls(bridge, "shell.company.save")).toHaveLength(0);
    expect(calls(bridge, "sample.load")).toHaveLength(0);
  });

  it("names the company without a phone", async () => {
    const bridge = bridgeOf(layoutOf([{ id: "nowhere", label: "Yakında" }]), {
      "shell.firstRun": () =>
        ok({ due: true, company: { version: 1, name: "Firmam" } }),
      "shell.company.save": (input) => ok(input),
    });
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    fireEvent.change(await screen.findByLabelText(/^Firma adı/, {}, WAIT), {
      target: { value: "Usta Oto" },
    });
    fireEvent.click(screen.getByText("İleri"));
    fireEvent.click(await screen.findByText("Boş başla", {}, WAIT));
    fireEvent.click(screen.getByText(/^(Bitir|Başla)$/));
    await vi.waitFor(() =>
      expect(calls(bridge, "shell.company.save")[0]?.[1]).toEqual({
        channel: "shell.company.save",
        input: { version: 1, name: "Usta Oto" },
      })
    );
  });

  it("reads the trial's counters again after every write that went through", async () => {
    let trials = 0;
    let backs = 0;
    const bridge = bridgeOf(
      layoutOf([{ id: "deferred", label: "Ertelenen işler" }]),
      {
        "shell.firstRun": () => ({ ok: false, message: "Okunamadı." }),
        "workorder.deferred.list": () =>
          ok({
            rows: [
              {
                id: "l1",
                version: 2,
                description: "Ön balata",
                net: 120_000,
                deferUrgency: "soon",
                deferUntil: "2026-12-24",
                deferredOutcome: null,
                workOrderCode: "IE000003",
                customerAccountId: "a1",
                objectId: "o1",
              },
              {
                id: "l2",
                version: 1,
                description: "Silecek",
                net: 30_000,
                deferUrgency: null,
                deferUntil: null,
                deferredOutcome: "abandoned",
                workOrderCode: "IE000004",
                customerAccountId: null,
                objectId: "o-gone",
              },
            ],
            total: 2,
          }),
        "party.account:get": () => ({
          ok: true,
          row: { id: "a1", name: "Ayşe Kaya" },
        }),
        "asset.object:get": (id) =>
          (id as unknown) === "o1"
            ? { ok: true, row: { id: "o1", code: "34 ORN 100" } }
            : { ok: false, message: "Yok." },
        "workorder.deferred.abandon": (input) => {
          if (input.id !== "l2") return ok({});
          backs += 1;
          return backs === 1
            ? { ok: false, message: "Satır değişti; yeniden açın." }
            : ok({});
        },
      },
      {
        "service:trial": () => {
          trials += 1;
          return [];
        },
      }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    const table = await screen.findByRole("table", {}, WAIT);
    expect(within(table).getByText("Yakında")).toBeTruthy();
    expect(within(table).getByText("24.12.2026")).toBeTruthy();
    expect(within(table).getByText("34 ORN 100")).toBeTruthy();
    expect(within(table).getByText("Ayşe Kaya")).toBeTruthy();
    expect(within(table).getByText(/1\.200,00/)).toBeTruthy();
    const before = trials;
    fireEvent.click(within(table).getByText("Vazgeçildi"));
    expect(
      await screen.findByText("Ön balata: vazgeçildi.", {}, WAIT)
    ).toBeTruthy();
    await vi.waitFor(() => expect(trials).toBeGreaterThan(before));
    const after = trials;
    // A refused write counts for nothing and is said as a danger.
    fireEvent.click(within(table).getByText("Geri al"));
    expect(
      await screen.findByText("Satır değişti; yeniden açın.", {}, WAIT)
    ).toBeTruthy();
    expect(trials).toBe(after);
    fireEvent.click(within(table).getByText("Geri al"));
    expect(
      await screen.findByText("Silecek yeniden bekleyenlerde.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Vazgeçilen"));
    await vi.waitFor(() =>
      expect(
        calls(bridge, "workorder.deferred.list").some(
          ([, input]) =>
            (input as { input: { outcome: string } }).input.outcome ===
            "abandoned"
        )
      ).toBe(true)
    );
  });

  it("says there is no deferred work, and a list that cannot be read", async () => {
    let refuse = false;
    const bridge = bridgeOf(
      layoutOf([{ id: "deferred", label: "Ertelenen işler" }]),
      {
        "workorder.deferred.list": () =>
          refuse
            ? { ok: false, message: "Liste okunamadı." }
            : ok({ rows: [], total: 0 }),
      }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(await screen.findByText("Ertelenen iş yok.", {}, WAIT)).toBeTruthy();
    refuse = true;
    fireEvent.click(screen.getByText("Tümü"));
    expect(await screen.findByText("Liste okunamadı.", {}, WAIT)).toBeTruthy();
  });

  it("imports a kind from a file main reads, and says a file it could not read", async () => {
    let read: unknown = { fileName: null, error: null, sheets: [] };
    const bridge = bridgeOf(
      layoutOf([{ id: "import", label: "İçe aktarma" }]),
      {
        "transfer.import.kinds": () =>
          ok([
            { kind: "party.account", label: "Hesaplar", fields: [] },
            { kind: "catalog.product", label: "Ürünler", fields: [] },
          ]),
      },
      { "transfer:read-sheet": () => read }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(await screen.findByTestId("import", {}, WAIT)).toBeTruthy();
    fireEvent.click(await screen.findByText("Ürünler", {}, WAIT));
    const pick = async () => {
      const buttons = await screen.findAllByRole("button", {}, WAIT);
      const choose = buttons.find((button) =>
        /dosya/i.test(button.textContent ?? "")
      ) as HTMLElement;
      fireEvent.click(choose);
    };
    await pick();
    read = { fileName: "x.xlsx", error: "Dosya okunamadı.", sheets: [] };
    await pick();
    expect(await screen.findByText(/Dosya okunamadı\./, {}, WAIT)).toBeTruthy();
    // A workbook without a sheet has no columns to match.
    read = { fileName: "bos.xlsx", error: null, sheets: [] };
    await pick();
    expect(await screen.findByText(/bos\.xlsx/, {}, WAIT)).toBeTruthy();
    read = {
      fileName: "urunler.xlsx",
      error: null,
      sheets: [
        {
          name: "Sayfa1",
          rows: [
            ["Kod", "Ad", null],
            ["P1", "Filtre", 3],
          ],
        },
      ],
    };
    await pick();
    expect(await screen.findByText(/urunler\.xlsx/, {}, WAIT)).toBeTruthy();
  });

  it("says why the kinds cannot be read, and starts a given-up import again", async () => {
    let refuse = true;
    const bridge = bridgeOf(
      layoutOf([{ id: "import", label: "İçe aktarma" }]),
      {
        "transfer.import.kinds": () =>
          refuse
            ? { ok: false, message: "Yetkiniz yok." }
            : ok([{ kind: "party.account", label: "Hesaplar", fields: [] }]),
      }
    );
    const { unmount } = render(
      <ServiceShell subscription={SUBSCRIBED} bridge={bridge} />
    );
    expect(await screen.findByText("Yetkiniz yok.", {}, WAIT)).toBeTruthy();
    unmount();
    refuse = false;
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    fireEvent.click(await screen.findByText("Vazgeç", {}, WAIT));
    expect(await screen.findByText("Vazgeç", {}, WAIT)).toBeTruthy();
    expect(screen.queryByRole("radiogroup")).toBeNull();
  });

  it("says the program has nothing to import", async () => {
    const bridge = bridgeOf(
      layoutOf([{ id: "import", label: "İçe aktarma" }]),
      {
        "transfer.import.kinds": () => ok([]),
      }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(
      await screen.findByText("İçe aktarılacak kayıt türü yok.", {}, WAIT)
    ).toBeTruthy();
  });

  it("restores a backup from its row after asking", async () => {
    const bridge = bridgeOf(
      layoutOf([]),
      {},
      {
        "backup:settings": () => ({
          autoEnabled: false,
          keepAuto: 14,
          extraFolder: null,
          lastAutoAt: null,
          extraFolderError: null,
        }),
        "backup:list": () => [
          {
            fileName: "yedek-1.zip",
            kind: "automatic",
            size: 2_600_000,
            createdAt: 0,
          },
          { fileName: "yedek-2.zip", kind: "odd", size: 900, createdAt: 0 },
        ],
        "backup:restore": (input) => ({
          restored: input.fileName === "yedek-1.zip",
          journalOk: true,
        }),
      }
    );
    render(<ServiceSettings bridge={bridge} initial="backup" />);
    expect(
      await screen.findByText("yedek-1.zip · 2,5 MB", {}, WAIT)
    ).toBeTruthy();
    expect(screen.getByText("yedek-2.zip · 1 KB")).toBeTruthy();
    expect(screen.getByText(/· odd$/)).toBeTruthy();
    fireEvent.click(screen.getAllByText("Geri yükle")[0] as HTMLElement);
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    fireEvent.click(within(dialog).getByText("Vazgeç"));
    fireEvent.click(screen.getAllByText("Geri yükle")[0] as HTMLElement);
    fireEvent.click(
      within(await screen.findByRole("dialog", {}, WAIT)).getByText(
        "Geri yükle"
      )
    );
    expect(
      await screen.findByText("Yedek geri yüklendi.", {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("backup:restore", {
      fileName: "yedek-1.zip",
    });
    fireEvent.click(screen.getAllByText("Geri yükle")[1] as HTMLElement);
    fireEvent.click(
      within(await screen.findByRole("dialog", {}, WAIT)).getByText(
        "Geri yükle"
      )
    );
    expect(
      await screen.findByText("Geri yükleme yapılmadı.", {}, WAIT)
    ).toBeTruthy();
  });

  it("shows no backups yet", async () => {
    const bridge = bridgeOf(
      layoutOf([]),
      {},
      {
        "backup:settings": () => ({
          autoEnabled: false,
          keepAuto: 14,
          extraFolder: null,
          lastAutoAt: null,
          extraFolderError: null,
        }),
        "backup:list": () => [],
      }
    );
    render(<ServiceSettings bridge={bridge} initial="backup" />);
    expect(await screen.findByText("Henüz yedek yok.", {}, WAIT)).toBeTruthy();
    // Settings is a page with its title (audit E33).
    expect(
      screen.getByRole("heading", { name: "Ayarlar", level: 2 })
    ).toBeTruthy();
  });
});
