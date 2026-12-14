import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  CashClose,
  Intake,
  WorkOrderEditor,
} from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type * as UiModuleTypes from "@handijitcom/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { worldBridge } from "../support/screens";
import { save, SLOW } from "../support/world";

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

/** A real world's answers take a while on a shared runner. */
const WAIT = { timeout: 20_000 };

/** An amount as the screens write it ("1.044,00 TL", audit N24). */
const lira = (kurus: number): string =>
  `${new Intl.NumberFormat("tr-TR", { minimumFractionDigits: 2 }).format(kurus / 100)} TL`;

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (text: string) => fireEvent.click(screen.getByText(text));
const choose = async (label: string | RegExp, option: string) => {
  fireEvent.click(await screen.findByLabelText(label, {}, WAIT));
  fireEvent.click(await screen.findByRole("option", { name: option }, WAIT));
};
const notice = (text: string | RegExp) => screen.findByText(text, {}, WAIT);

/** Edits a line's cell in the grid: the cell, its editor, the text, Enter. */
const editCell = async (row: string, column: number, text: string) => {
  const line = (await screen.findByText(row, {}, WAIT)).closest(
    '[role="row"]'
  ) as HTMLElement;
  const cell = line.querySelector(
    `[data-cell$=":${String(column)}"]`
  ) as HTMLElement;
  fireEvent.click(cell);
  fireEvent.doubleClick(cell);
  const editor = within(cell).getByRole("textbox");
  fireEvent.change(editor, { target: { value: text } });
  fireEvent.keyDown(editor, { key: "Enter" });
  return cell;
};

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
});
afterEach(() => world.close());

/** The counter's records: the owner, the car, a type of the sector's, the labour card. */
const seed = () => {
  const owner = save(world, "party.account", {
    name: "Ahmet Demir",
    kind: "individual",
    phone: "0532 987 65 43",
  });
  const car = save(world, "vehicle.profile", {
    plate: "34 abc 123",
    owner: owner.id,
  });
  save(world, "workorder.type", {
    code: "BAKIM",
    name: "Periyodik bakım",
    stage_set: "standart",
  });
  save(world, "catalog.product", {
    code: "ISC",
    name: "İşçilik",
    kind: "service",
    unit: "adet",
    sale_price: 5_000_000,
    vat_rate: 2000,
  });
  return { owner, car };
};

// S01-kısa (FAZ4 section 2) through the screens: the plate at the counter, the work order's
// lines in its editor, complete, the invoice issued and collected into the till, the receipt
// printed, the till closed at the day's end.
describe("S01-kısa through the screens", () => {
  it(
    "takes the car in, fills the work order, completes, invoices, collects, prints and closes the till",
    async () => {
      seed();
      const bridge = worldBridge(world);

      // The day's till, opened with its count.
      const till = render(<CashClose bridge={bridge} />);
      await notice(/Kasa açık değil/);
      fireEvent.change(screen.getByLabelText("Açılış sayımı"), {
        target: { value: "500" },
      });
      fireEvent.blur(screen.getByLabelText("Açılış sayımı"));
      fireEvent.click(screen.getByRole("button", { name: "Kasayı aç" }));
      // A count other than what the till holds asks why (E18).
      await notice(
        "Kasada 0,00 TL olmalı, sayım 500,00 TL. Farkın nedenini yazın."
      );
      type("Fark nedeni", "Gün başı bozuk para");
      fireEvent.click(screen.getByRole("button", { name: "Kasayı aç" }));
      await notice("Kasa açıldı.");
      till.unmount();

      // The intake: the plate, a type of the real list (the `:list` reply has no `ok`).
      const opened = vi.fn();
      const intake = render(
        <Intake
          bridge={bridge}
          modules={["vehicle"]}
          onOpenWorkOrder={opened}
        />
      );
      type(/^Plaka/, "34 abc 123");
      click("İleri");
      await choose(/^İş emri türü/, "Periyodik bakım");
      type("Şikâyet", "Frenden ses geliyor");
      type("Kilometre", "120000");
      click("İleri");
      await screen.findByLabelText("Açı fotoğrafları", {}, WAIT);
      click("İleri");
      await screen.findByText("imza alanı", {}, WAIT);
      click("İleri");
      fireEvent.click(await screen.findByText("İş emri IE000001 aç", {}, WAIT));
      const [id] = opened.mock.calls[0] as [string];
      expect(
        world.read<{ type_id: string }>(
          "SELECT t.code AS type_id FROM workorder_work_order w JOIN workorder_type t ON t.id = w.type_id WHERE w.id = ?",
          id
        )
      ).toEqual([{ type_id: "BAKIM" }]);
      intake.unmount();

      // The work order's editor: labour from its card, a part without one, a rejected service.
      render(<WorkOrderEditor bridge={bridge} id={id} />);
      await screen.findByText("İş emri IE000001", {}, WAIT);
      expect(screen.getByText(/^Ahmet Demir/)).toBeTruthy();
      expect(screen.getByText(/^34 ABC 123/)).toBeTruthy();
      expect(screen.getByText("120.000 km")).toBeTruthy();
      // The card's picker (a combobox under its label): its options are the catalog's.
      fireEvent.click(screen.getByTitle("Kartsız"));
      fireEvent.click(
        await screen.findByRole("option", { name: "İşçilik" }, WAIT)
      );
      type("Miktar", "1,5");
      fireEvent.submit(screen.getByRole("form", { name: "Kalem ekle" }));
      await notice("Kalem eklendi.");
      expect(document.activeElement).toBe(screen.getByLabelText("Açıklama"));
      await choose("Kalem türü", "Parça");
      type("Açıklama", "Fren balatası");
      type("Birim fiyat", "120");
      type("KDV oranı", "20");
      fireEvent.submit(screen.getByRole("form", { name: "Kalem ekle" }));
      await screen.findByText("Fren balatası", {}, WAIT);
      await choose("Kalem türü", "Hizmet");
      type("Açıklama", "Klima gazı");
      type("Birim fiyat", "90");
      type("KDV oranı", "20");
      await choose("Onay durumu", "Reddedildi");
      fireEvent.submit(screen.getByRole("form", { name: "Kalem ekle" }));
      await screen.findByText("Klima gazı", {}, WAIT);
      // §3.4.1: the rejected line stays out of the total.
      const totals = screen.getByLabelText("Toplamlar");
      expect(within(totals).getByText(lira(104_400))).toBeTruthy();
      // …and says so beside it, muted (E15).
      expect(
        within(totals).getByText("Reddedilen (toplama girmez)")
      ).toBeTruthy();

      // An edit in place, then one over a version changed elsewhere: refused, never overwritten.
      await editCell("Fren balatası", 1, "Ön fren balatası");
      await screen.findByText("Ön fren balatası", {}, WAIT);
      const lines = world.call<{
        value: {
          lines: { id: string; version: number; description: string }[];
        };
      }>("workorder.line.list", { workOrder: id }).value.lines;
      const part = lines.find(
        (line) => line.description === "Ön fren balatası"
      ) as { id: string; version: number };
      world.call("workorder.line.update", {
        id: part.id,
        version: part.version,
        description: "Arka fren balatası",
      });
      const refused = await editCell("Ön fren balatası", 1, "Fren seti");
      await vi.waitFor(
        () => expect(refused.getAttribute("aria-invalid")).toBe("true"),
        WAIT
      );
      await screen.findByText("Arka fren balatası", {}, WAIT);

      // The flow: a transition over a version changed elsewhere is refused, then made.
      const order = world.call<{ row: { version: number } }>(
        "workorder.work-order:get",
        id
      ).row;
      world.call("workorder.work-order:save", {
        id,
        version: order.version,
        finding: "Balatalar bitmiş",
      });
      click("İşe başla");
      expect(
        await screen.findByText(/başka biri|değiştirildi|güncel/i, {}, WAIT)
      ).toBeTruthy();
      click("İşe başla");
      await notice("İşe başlandı.");
      click("Tamamla");
      await notice("İş emri tamamlandı.");
      // The order's lines lock, its flow goes on (E03).
      await notice(
        "İş emri tamamlandı; kalemleri değişmez. Değiştirmek için yeniden açın."
      );
      expect(
        (screen.getByRole("button", { name: "Teslim et" }) as HTMLButtonElement)
          .disabled
      ).toBe(false);
      expect(
        within(screen.getByLabelText("Geçmiş")).getAllByText("Tamamlandı")
      ).toHaveLength(1);
      fireEvent.click(
        screen
          .getAllByRole("button", { name: /^Yazdır/ })
          .find((button) =>
            button.textContent?.includes("Ctrl+P")
          ) as HTMLElement
      );
      await notice("Yazıcıya gönderildi.");
      expect(bridge.printed[0]?.html).toContain("IE000001");
      expect(bridge.printed[0]?.html).not.toContain("Klima gazı");

      // The invoice: drafted from the completed work order, issued, collected, its receipt.
      fireEvent.click(await screen.findByText("Fatura hazırla", {}, WAIT));
      // A draft owes nothing yet (E26).
      fireEvent.click(await screen.findByText("Fatura kes", {}, WAIT));
      expect(screen.queryByText("Kalan")).toBeNull();
      await notice("Fatura kesildi: SFT2026000000001.");
      fireEvent.click(
        await screen.findByRole("button", { name: "Tahsil et" }, WAIT)
      );
      await notice("Tahsil edildi, makbuz TH-2026-000001.");
      fireEvent.click(screen.getByText("Makbuzu yazdır"));
      await vi.waitFor(() => expect(bridge.printed).toHaveLength(2), WAIT);
      expect(bridge.printed[1]).toMatchObject({
        output: "receipt",
        layout: "receipt-80",
      });
      expect(bridge.printed[1]?.html).toContain("TH-2026-000001");
      // The issued invoice prints from its own panel (audit N02).
      const invoiceOutput = screen.getByRole("group", {
        name: "Fatura çıktısı",
      });
      fireEvent.click(within(invoiceOutput).getByText("Yazdır"));
      await vi.waitFor(() => expect(bridge.printed).toHaveLength(3), WAIT);
      expect(bridge.printed[2]).toMatchObject({ output: "invoice" });
      expect(bridge.printed[2]?.html).toContain("Satış faturası");
      expect(bridge.printed[2]?.html).toContain("İş emri IE000001");
      expect(
        world.call<{ rows: { open_amount: number }[] }>(
          "billing.invoice:list",
          { filters: { "work-order": [id] } }
        ).rows
      ).toMatchObject([{ open_amount: 0 }]);

      // The day's end: the till's expected cash holds the collection; counted, closed, saved.
      cleanup();
      render(<CashClose bridge={bridge} />);
      expect(
        (await screen.findByTestId("cash-expected", {}, WAIT)).textContent
      ).toBe(lira(154_400));
      fireEvent.change(screen.getByLabelText("Sayılan"), {
        target: { value: "1544" },
      });
      fireEvent.blur(screen.getByLabelText("Sayılan"));
      fireEvent.click(screen.getByRole("button", { name: "Kasayı kapat" }));
      await notice("Kasa kapandı; tutanak kasa.pdf olarak kaydedildi.");
    },
    SLOW
  );
});
