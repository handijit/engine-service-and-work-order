import { act, fireEvent, render, screen, within } from "@testing-library/react";
import {
  desktopBridge,
  ServiceSettings,
  ServiceShell,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { describe, expect, it, vi } from "vitest";

import { SUBSCRIBED } from "../support/subscription";

const WAIT = { timeout: 5_000 };

const LAYOUT = {
  name: "Servis Host",
  mark: "SH",
  modules: [],
  addons: [],
  tour: [],
  groups: [
    {
      id: "records",
      label: "Kayıtlar",
      items: [{ id: "accounts", label: "Hesaplar" }],
    },
    {
      id: "system",
      items: [
        { id: "settings", label: "Ayarlar" },
        { id: "nowhere", label: "Yakında" },
      ],
    },
  ],
};

const COMPANY = {
  id: "c",
  version: 1,
  name: "Usta Oto",
  legal_name: null,
  tax_office: null,
  tax_number: null,
  address: null,
  phone: null,
  email: null,
  time_zone: "Europe/Istanbul",
};

/** main's channels: the data process's operations answer as the engine does. */
const fakeBridge = (
  overrides: Record<string, (input: unknown) => unknown> = {}
) => {
  const operations: Record<string, (input: unknown) => unknown> = {
    "shell.search": () => ({
      ok: true,
      value: [
        { kind: "account", id: "a1", title: "Ayşe Yılmaz", subtitle: "+90532" },
      ],
    }),
    "shell.company.get": () => ({ ok: true, value: COMPANY }),
    "shell.company.save": (input) => ({
      ok: true,
      value: { ...COMPANY, ...(input as object), version: 2 },
    }),
    "sample.load": () => ({ ok: true, value: { rows: 14 } }),
    "sample.clear": () => ({ ok: false, message: "Silinemedi." }),
  };
  const main: Record<string, (input: unknown) => unknown> = {
    "service:layout": () => LAYOUT,
    "service:invoke": (input) => {
      const { channel, input: given } = input as {
        channel: string;
        input: unknown;
      };
      if (channel.endsWith(":list"))
        return { rows: [], nextCursor: null, total: 0 };
      return (operations[channel] ?? (() => ({ ok: true, value: null })))(
        given
      );
    },
    "backup:settings": () => ({
      autoEnabled: true,
      keepAuto: 14,
      extraFolder: null,
      lastAutoAt: null,
      extraFolderError: null,
    }),
    "backup:list": () => [
      { fileName: "yedek-1.zip", kind: "manual", size: 1, createdAt: 0 },
    ],
    "backup:create": () => ({
      fileName: "yedek-2.zip",
      kind: "manual",
      size: 1,
      createdAt: 1,
    }),
    "backup:restore": () => ({ restored: false, journalOk: null }),
    "backup:save-settings": () => ({}),
    "backup:choose-folder": () => {
      throw new Error("Klasöre yazılamıyor.");
    },
    "transfer:export-excel": () => ({ fileName: "aktarim.xlsx" }),
    ...overrides,
  };
  const invoke = vi.fn(async (channel: string, input?: unknown) =>
    main[channel]?.(input)
  );
  return { invoke } satisfies ServiceBridge;
};

describe("the shell of a service program", () => {
  it("draws the composed frame, finds a record and opens Settings", async () => {
    const bridge = fakeBridge();
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(screen.getByText("Program açılıyor…")).toBeTruthy();
    expect(
      await screen.findByTestId("service-accounts", {}, WAIT)
    ).toBeTruthy();
    // No accusative term: app-kit's own word, never the key ("account.acc").
    // The record's own accusative (audit E13).
    expect(
      await screen.findByText("İlk hesabı ekleyin", {}, WAIT)
    ).toBeTruthy();

    const box = screen.getByPlaceholderText(
      "Plaka, telefon, iş emri no ya da ad"
    );
    fireEvent.change(box, { target: { value: "ayşe" } });
    fireEvent.mouseDown(await screen.findByText("Ayşe Yılmaz", {}, WAIT));
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "shell.search",
      input: { text: "ayşe" },
    });

    fireEvent.click(screen.getAllByText("Yakında")[0] as HTMLElement);
    expect(
      await screen.findByText("Bu ekran sonraki sürümle gelecek.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getAllByText("Ayarlar")[0] as HTMLElement);
    expect(await screen.findByDisplayValue("Usta Oto", {}, WAIT)).toBeTruthy();
  });

  it("draws the program's D35 logo in the brand, the letters only without a pictogram", async () => {
    const brandOf = async (layout: Record<string, unknown>) => {
      const bridge = fakeBridge({
        "service:layout": () => ({ ...LAYOUT, ...layout }),
      });
      const view = render(
        <ServiceShell subscription={SUBSCRIBED} bridge={bridge} />
      );
      await screen.findByTestId("service-accounts", {}, WAIT);
      const brand = document.querySelector(".hd-app-shell__brand") as Element;
      const found = {
        logo:
          brand
            .querySelector(".hd-app-shell__logo svg")
            ?.getAttribute("aria-label") ?? null,
        mark: brand.querySelector(".hd-app-shell__mark")?.textContent ?? null,
      };
      view.unmount();
      return found;
    };
    // The registry's pictogram for the program's id, or the one the program names.
    expect(await brandOf({ product: "oto-servis", mark: "" })).toEqual({
      logo: "Servis Host logosu",
      mark: null,
    });
    expect(
      await brandOf({ product: "engine-service-host", glyph: "wrench" })
    ).toEqual({ logo: "Servis Host logosu", mark: null });
    // No pictogram (an unknown id, a name the library lacks): the letters, or nothing.
    expect(await brandOf({ product: "engine-service-host" })).toEqual({
      logo: null,
      mark: "SH",
    });
    expect(await brandOf({ glyph: "nope", mark: "" })).toEqual({
      logo: null,
      mark: null,
    });
  });

  it("runs the palette's commands", async () => {
    const bridge = fakeBridge();
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    await screen.findByTestId("service-accounts", {}, WAIT);
    const commands = () => screen.getByRole("button", { name: /komut/i });
    fireEvent.click(commands());
    fireEvent.click(
      within(await screen.findByRole("dialog", {}, WAIT)).getByText(
        "Şimdi yedek al"
      )
    );
    fireEvent.click(commands());
    fireEvent.click(
      within(await screen.findByRole("dialog", {}, WAIT)).getByText(
        "Excel'e aktar"
      )
    );
    expect(bridge.invoke).toHaveBeenCalledWith("backup:create");
    expect(bridge.invoke).toHaveBeenCalledWith("transfer:export-excel", {});
  });

  it("keeps the engine's words when the sector's cannot be read", async () => {
    const bridge = fakeBridge({
      "service:invoke": (input) => {
        const { channel } = input as { channel: string };
        if (channel === "core.terms.get")
          return { ok: false, message: "Okunamadı." };
        return channel.endsWith(":list")
          ? { rows: [], nextCursor: null, total: 0 }
          : { ok: true, value: null };
      },
    });
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    await screen.findByTestId("service-accounts", {}, WAIT);
    expect(
      screen.getByPlaceholderText("Plaka, telefon, iş emri no ya da ad")
    ).toBeTruthy();
  });

  it("opens Settings first when no section is composed", async () => {
    const bridge = fakeBridge({
      "service:layout": () => ({ ...LAYOUT, groups: [] }),
    });
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(await screen.findByDisplayValue("Usta Oto", {}, WAIT)).toBeTruthy();
  });
});

describe("Settings", () => {
  it("saves the company's identity and says why a save failed", async () => {
    const bridge = fakeBridge();
    render(<ServiceSettings bridge={bridge} />);
    expect(screen.getByText("Firma bilgisi okunuyor…")).toBeTruthy();
    const phone = await screen.findByLabelText("Telefon", {}, WAIT);
    fireEvent.change(phone, { target: { value: "0212 000 00 00" } });
    fireEvent.change(phone, { target: { value: "" } });
    fireEvent.change(phone, { target: { value: "0212" } });
    fireEvent.click(screen.getByText("Kaydet"));
    expect(
      await screen.findByText("Firma bilgileri kaydedildi.", {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "shell.company.save",
      input: expect.objectContaining({
        version: 1,
        phone: "0212",
        name: "Usta Oto",
      }),
    });
  });

  it("refuses a save with the engine's sentence", async () => {
    const bridge = fakeBridge({
      "service:invoke": (input) =>
        (input as { channel: string }).channel === "shell.company.get"
          ? { ok: true, value: COMPANY }
          : { ok: false, message: "Kayıt değişmiş." },
    });
    render(<ServiceSettings bridge={bridge} />);
    fireEvent.click(await screen.findByText("Kaydet", {}, WAIT));
    expect(await screen.findByText("Kayıt değişmiş.", {}, WAIT)).toBeTruthy();
  });

  it(
    "keeps the company's logo and says why one was refused",
    { timeout: 20_000 },
    async () => {
      let logo: string | null = null;
      const bridge = fakeBridge({
        "service:invoke": (input) => {
          const { channel, input: given } = input as {
            channel: string;
            input: { base64?: string | null };
          };
          if (channel === "shell.company.get")
            return { ok: true, value: COMPANY };
          if (channel === "shell.company.logo.get")
            return { ok: true, value: logo };
          if (given.base64 === "eg==")
            return { ok: false, message: "Logo PNG, JPEG ya da WebP olmalı." };
          logo =
            given.base64 === null
              ? null
              : `data:image/png;base64,${String(given.base64)}`;
          return { ok: true, value: logo };
        },
      });
      render(<ServiceSettings bridge={bridge} />);
      await screen.findByText("Logo dosyası", {}, WAIT);
      const input = document.querySelector(
        'input[type="file"]'
      ) as HTMLInputElement;
      fireEvent.change(input, {
        target: {
          files: [
            new File([new Uint8Array([1, 2])], "logo.png", {
              type: "image/png",
            }),
          ],
        },
      });
      expect(
        await screen.findByText("Logo kaydedildi.", {}, WAIT)
      ).toBeTruthy();
      expect(screen.getByAltText("Firma logosu")).toBeTruthy();
      fireEvent.click(screen.getByLabelText(/Logoyu kaldır/));
      expect(
        await screen.findByText("Logo kaldırıldı.", {}, WAIT)
      ).toBeTruthy();
      fireEvent.change(input, {
        target: { files: [new File(["z"], "logo.png", { type: "image/png" })] },
      });
      expect(
        await screen.findByText("Logo PNG, JPEG ya da WebP olmalı.", {}, WAIT)
      ).toBeTruthy();
    }
  );

  it("takes a backup, keeps its settings and shows no server row", async () => {
    const bridge = fakeBridge();
    render(<ServiceSettings bridge={bridge} initial="backup" />);
    expect(screen.getByText("Yedek ayarları okunuyor…")).toBeTruthy();
    // Each backup with its kind, file and size (audit E33).
    expect(
      await screen.findByText("yedek-1.zip · 1 KB", {}, WAIT)
    ).toBeTruthy();
    expect(screen.getByText(/· Elle alınan$/)).toBeTruthy();
    expect(screen.getByText("Henüz otomatik yedek alınmadı.")).toBeTruthy();
    expect(screen.queryByText(/sunucu/i)).toBeNull();
    fireEvent.click(screen.getByText("Yedek al"));
    expect(
      await screen.findByText("Yedek alındı: yedek-2.zip", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Açık"));
    expect(await screen.findByText("Ayar kaydedildi.", {}, WAIT)).toBeTruthy();
    fireEvent.click(screen.getByText("Klasör seç"));
    expect(
      await screen.findByText("Klasöre yazılamıyor.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Dosya seç"));
    expect(
      await screen.findByText("Geri yükleme yapılmadı.", {}, WAIT)
    ).toBeTruthy();
  });

  it("shows the last automatic backup, the second folder and a restore done", async () => {
    const bridge = fakeBridge({
      "backup:settings": () => ({
        autoEnabled: false,
        keepAuto: 14,
        extraFolder: "/usb",
        lastAutoAt: Date.UTC(2026, 11, 13, 9),
        extraFolderError: null,
      }),
      "backup:choose-folder": () => ({}),
      "backup:restore": () => ({ restored: true, journalOk: true }),
    });
    render(<ServiceSettings bridge={bridge} initial="backup" />);
    expect(
      await screen.findByText(/Son otomatik yedek: 13\.12\.2026/, {}, WAIT)
    ).toBeTruthy();
    expect(screen.getByText("/usb")).toBeTruthy();
    fireEvent.click(screen.getByText("Klasör seç"));
    expect(
      await screen.findByText("İkinci klasör güncellendi.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Dosya seç"));
    expect(
      await screen.findByText("Yedek geri yüklendi.", {}, WAIT)
    ).toBeTruthy();
  });

  it("exports to Excel, loads and clears the sample data and opens the lists", async () => {
    const bridge = fakeBridge();
    const { unmount } = render(
      <ServiceSettings bridge={bridge} initial="transfer" />
    );
    fireEvent.click(screen.getByRole("button", { name: "Excel'e aktar" }));
    expect(
      await screen.findByText("Kaydedildi: aktarim.xlsx", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Örnek veriyi yükle"));
    expect(
      await screen.findByText("14 örnek satır yüklendi.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Örnek veriyi sil"));
    expect(await screen.findByText("Silinemedi.", {}, WAIT)).toBeTruthy();
    unmount();

    const none = fakeBridge({
      "transfer:export-excel": () => ({ fileName: null }),
      "service:invoke": (input) =>
        (input as { channel: string }).channel.endsWith(":list")
          ? { rows: [], nextCursor: null, total: 0 }
          : { ok: true, value: { rows: 0 } },
    });
    render(<ServiceSettings bridge={none} initial="transfer" />);
    fireEvent.click(screen.getByRole("button", { name: "Excel'e aktar" }));
    expect(await screen.findByText("Aktarılmadı.", {}, WAIT)).toBeTruthy();
    fireEvent.click(screen.getByText("Örnek veriyi sil"));
    expect(
      await screen.findByText("0 örnek satır silindi.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Listeler"));
    expect(
      await screen.findByTestId("service-work-order-types", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(
      screen.getAllByRole("button", { name: "Aç" })[1] as HTMLElement
    );
    expect(
      await screen.findByTestId("service-object-types", {}, WAIT)
    ).toBeTruthy();
  });

  it("drops an answer that comes after the screen closed", async () => {
    let answer: (value: unknown) => void = () => undefined;
    const bridge = fakeBridge({
      "backup:settings": () => new Promise((resolve) => (answer = resolve)),
    });
    const { unmount } = render(
      <ServiceSettings bridge={bridge} initial="backup" />
    );
    unmount();
    await act(async () => answer({}));
    expect(bridge.invoke).toHaveBeenCalledWith("backup:settings");
  });
});

describe("the page's bridge", () => {
  it("calls window.desktop by channel", async () => {
    const desktop = { invoke: { "service:layout": vi.fn(async () => LAYOUT) } };
    expect(await desktopBridge(desktop).invoke("service:layout")).toBe(LAYOUT);
  });
});
