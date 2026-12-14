import { fireEvent, render, screen, within } from "@testing-library/react";
import { ServiceShell } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type * as UiModuleTypes from "@handijitcom/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { worldBridge } from "../support/screens";
import { SUBSCRIBED } from "../support/subscription";
import { rowOf, save, SLOW } from "../support/world";

type UiModule = typeof UiModuleTypes;

vi.mock("@handijitcom/ui", async (importOriginal) => {
  const actual = await importOriginal<UiModule>();
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    ...actual,
    // jsdom draws no canvas: the pad is left empty, which the intake goes past.
    SignaturePad: forwardRef((_props: object, ref) => {
      useImperativeHandle(ref, () => ({ toBlob: async () => null }));
      return <span>imza alanı</span>;
    }),
  };
});

const WAIT = { timeout: 20_000 };

/** A sector's words (oto servis's, with the work order said otherwise to see it change). */
const TERMS = {
  object: "Araç",
  "object.plural": "Araçlar",
  "object.acc": "aracı",
  workOrder: "Servis kaydı",
  "workOrder.plural": "Servis kayıtları",
  "workOrder.acc": "servis kaydını",
  plan: "Bakım planı",
  "plan.plural": "Bakım planları",
  "plan.acc": "bakım planını",
};

/** Section 1.1's maintenance suggestion (bakım 12 ay / 10.000 km, "öneri"). */
const MAINTENANCE = {
  name: "Periyodik bakım",
  interval_unit: "month",
  interval_every: 12,
  meter_every: 10_000,
  reminder_days: 15,
  label: "öneri",
};

const LAYOUT = {
  name: "Oto Servis",
  mark: "OS",
  modules: ["vehicle"],
  addons: [],
  tour: [],
  groups: [
    {
      id: "daily",
      items: [
        { id: "work-orders", label: "Servis kayıtları" },
        { id: "intake", label: "Kabul ve teslim" },
        { id: "invoices", label: "Faturalar" },
      ],
    },
    {
      id: "records",
      items: [
        { id: "accounts", label: "Hesaplar" },
        { id: "tags", label: "Etiketler" },
        { id: "vehicles", label: "Araçlar" },
        { id: "objects", label: "Araçlar (nesne)" },
      ],
    },
  ],
};

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
    sector: {
      terms: TERMS,
      settings: { "asset.planDefaults": [MAINTENANCE, { name: "Yalnız ad" }] },
    },
  });
});
afterEach(() => world.close());

/** A completed work order an insurer pays part of, and an open one. */
const seed = () => {
  const owner = save(world, "party.account", {
    name: "Ahmet Demir",
    kind: "individual",
  });
  const insurer = save(world, "party.account", {
    name: "Güven Sigorta",
    kind: "insurance",
  });
  const car = save(world, "vehicle.profile", {
    plate: "34 abc 123",
    owner: owner.id,
  });
  const type = save(world, "workorder.type", {
    code: "HASAR",
    name: "Sigortalı hasar",
    stage_set: "standart",
  });
  const insured = save(world, "workorder.work-order", {
    type: type.id,
    account: owner.id,
    object: car.object,
    coverage_type: "insurance",
    payer: insurer.id,
    complaint: "Çarpma",
  });
  for (const [description, coverageIncluded] of [
    ["Tampon", true],
    ["Cila", false],
  ] as const)
    world.call("workorder.line.add", {
      workOrder: insured.id,
      kind: "service",
      description,
      quantity: 10_000,
      unitPrice: 1_000_000,
      vatRate: 2000,
      coverageIncluded,
    });
  for (const transition of ["start", "complete"])
    world.call("workorder.transition", {
      id: insured.id,
      version: rowOf(world.call("workorder.work-order:get", insured.id))
        .version,
      transition,
    });
  save(world, "workorder.work-order", {
    type: type.id,
    account: owner.id,
    complaint: "Yağ kaçağı",
  });
};

const open = async (section: string, row: string | RegExp) => {
  fireEvent.click(screen.getAllByText(section)[0] as HTMLElement);
  fireEvent.click(
    (await screen.findAllByText(row, {}, WAIT))[0] as HTMLElement
  );
};
const tab = async (name: string) =>
  fireEvent.click(
    (await screen.findAllByRole("tab", { name }, WAIT))[0] as HTMLElement
  );

describe("the screens in the sector's words", () => {
  it(
    "names every record by the sector's terms, opens the editor, splits the payers and suggests the plan",
    async () => {
      seed();
      const bridge = worldBridge(world, { layout: LAYOUT });
      render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
      await screen.findByTestId("service-work-orders", {}, WAIT);
      expect(
        screen.getByPlaceholderText("Plaka, telefon, servis kaydı no ya da ad")
      ).toBeTruthy();
      expect(document.body.textContent).not.toMatch(/workOrder|\.plural/);

      // The open work order from its record's tab: cancelled, with its reason asked.
      await open("Servis kayıtları", "IE000002");
      await tab("Servis kaydı");
      fireEvent.click(
        await screen.findByText("Servis kaydı IE000002 aç", {}, WAIT)
      );
      await screen.findByText("Servis kaydı IE000002", {}, WAIT);
      expect(screen.getAllByText("–").length).toBeGreaterThan(0);
      fireEvent.click(screen.getByText("İptal et"));
      fireEvent.click(await screen.findByText("Vazgeç", {}, WAIT));
      fireEvent.click(screen.getByText("İptal et"));
      fireEvent.change(await screen.findByLabelText(/Gerekçe/, {}, WAIT), {
        target: { value: "Müşteri vazgeçti" },
      });
      fireEvent.click(screen.getByText("Tamam"));
      expect(
        await screen.findByText("İş emri iptal edildi.", {}, WAIT)
      ).toBeTruthy();
      expect(screen.queryByLabelText("Kalem açıklaması")).toBeNull();
      expect(
        within(screen.getByLabelText("Geçmiş")).getByText("Müşteri vazgeçti")
      ).toBeTruthy();

      // The insured work order through the search: one draft per payer.
      fireEvent.change(
        screen.getByPlaceholderText("Plaka, telefon, servis kaydı no ya da ad"),
        { target: { value: "IE000001" } }
      );
      fireEvent.mouseDown(
        (await screen.findAllByText("IE000001", {}, WAIT))[0] as HTMLElement
      );
      fireEvent.click(await screen.findByText("Fatura hazırla", {}, WAIT));
      // One draft per payer, each its own panel.
      await screen.findByText(/Güven Sigorta/, {}, WAIT);
      expect(screen.getAllByText(/^Fatura taslağı · /)).toHaveLength(2);
      expect(await screen.findByText(/Güven Sigorta/, {}, WAIT)).toBeTruthy();

      // An invoice's billing from its record's tab.
      await open("Faturalar", "Güven Sigorta");
      await tab("Kes ve tahsil et");
      fireEvent.click(await screen.findByText("Fatura kes", {}, WAIT));
      expect(
        await screen.findByText(/^Fatura kesildi: SFT/, {}, WAIT)
      ).toBeTruthy();
      // The insurer's period statement from its account's tab (audit N02).
      await open("Hesaplar", "Güven Sigorta");
      await tab("Dönem dökümü");
      expect(await screen.findByTestId("period-report", {}, WAIT)).toBeTruthy();
      // A record without tabs of its own is its plain screen.
      fireEvent.click(screen.getAllByText("Etiketler")[0] as HTMLElement);
      expect(await screen.findByTestId("service-tags", {}, WAIT)).toBeTruthy();

      // The vehicle's plans: the sector's suggestion, taken with one key.
      await open("Araçlar", /^34 ?ABC ?123$/);
      await tab("Bakım planı önerileri");
      expect(
        await screen.findByText(
          /Periyodik bakım: 12 ay \/ 10\.000 km/,
          {},
          WAIT
        )
      ).toBeTruthy();
      expect(screen.getByText("Bu kayıtta bakım planı yok.")).toBeTruthy();
      expect(screen.getByText(/Yalnız ad:/)).toBeTruthy();
      fireEvent.click(screen.getAllByText("Öneriyi ekle")[0] as HTMLElement);
      expect(
        await screen.findByText("Periyodik bakım planı eklendi.", {}, WAIT)
      ).toBeTruthy();
      await open("Araçlar (nesne)", /^34 ?ABC ?123$/);
      await tab("Bakım planı önerileri");
      expect(
        await screen.findByText(/^Periyodik bakım: (–|\d{4}-)/, {}, WAIT)
      ).toBeTruthy();
      expect(screen.queryByText(/Periyodik bakım: 12 ay/)).toBeNull();

      // The intake opens the work order it made in the editor.
      fireEvent.click(screen.getAllByText("Kabul ve teslim")[0] as HTMLElement);
      fireEvent.change(await screen.findByLabelText(/^Plaka/, {}, WAIT), {
        target: { value: "34 abc 123" },
      });
      fireEvent.click(screen.getByText("İleri"));
      fireEvent.click(await screen.findByLabelText(/^İş emri türü/, {}, WAIT));
      fireEvent.click(
        await screen.findByRole("option", { name: "Sigortalı hasar" }, WAIT)
      );
      fireEvent.click(screen.getByText("İleri"));
      await screen.findByLabelText("Açı fotoğrafları", {}, WAIT);
      fireEvent.click(screen.getByText("İleri"));
      await screen.findByText("imza alanı", {}, WAIT);
      fireEvent.click(screen.getByText("İleri"));
      fireEvent.click(
        await screen.findByText("Servis kaydı IE000003 aç", {}, WAIT)
      );
      expect(
        await screen.findByText("Servis kaydı IE000003", {}, WAIT)
      ).toBeTruthy();
    },
    SLOW
  );
});
