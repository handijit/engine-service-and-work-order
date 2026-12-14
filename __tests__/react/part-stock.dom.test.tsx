import { fireEvent, render, screen, within } from "@testing-library/react";
import { createDataContext } from "@handijitcom/data/sqlite";
import { createStockService } from "@handijitcom/domain-stock/sqlite";
import {
  operationInvoke,
  PartStockPanel,
  PartsWaitingScreen,
  PurchaseOrdersScreen,
  WorkOrderEditor,
} from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { ToastHub } from "@handijitcom/ui";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  orderAndReceive,
  orderSetup,
  partCard,
  partLine,
  step,
} from "../support/parts";
import { worldBridge } from "../support/screens";
import { save, SLOW, valueOf, writer } from "../support/world";

/** A real world's answers take a while on a shared runner. */
const WAIT = { timeout: 20_000 };

const notice = (text: string | RegExp) => screen.findByText(text, {}, WAIT);
const choose = async (label: string | RegExp, option: string | RegExp) => {
  fireEvent.click(await screen.findByLabelText(label, {}, WAIT));
  fireEvent.click(await screen.findByRole("option", { name: option }, WAIT));
};
/** The part line the panel shows, chosen anew (the panel reads its stock again). */
const showPart = async (description: string) => {
  await choose("Parça stoğu", description);
  return screen.findByTestId("part-stock-panel", {}, WAIT);
};

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld({
    now: () => Date.parse("2026-11-12T09:00:00.000Z"),
  });
});
afterEach(() => world.close());

/** A line's stock fields as the work order keeps them. */
const lineRow = (line: string) =>
  world.read<{ warehouse: string; serial: string | null; no: string | null }>(
    "SELECT warehouse_id AS warehouse, serial_id AS serial, serial_no AS no FROM workorder_line WHERE id = ?",
    line
  )[0];

describe("a part line's warehouse, serial and lot in the work order (section 6.1 `work-order`)", () => {
  it(
    "picks a serial in stock, moves a line to another warehouse, shows where a lot comes from and the lot shortage's refusal",
    async () => {
      const { type, account } = orderSetup(world);
      const supplier = save(world, "party.account", {
        name: "Yedek Parça A",
        kind: "corporate",
      });
      const serialCard = partCard(world, "ALT", { tracking: "serial" });
      const lotCard = partCard(world, "YAG", { tracking: "lot" });
      const plainCard = partCard(world, "BUJ");
      orderAndReceive(
        world,
        [{ supplier: supplier.id, product: serialCard.id, quantity: 20_000 }],
        ["S1", "S2"]
      );

      // A second warehouse, a location, a lot with its expiry: the stock's own service.
      const db = writer(world);
      const stock = createStockService(createDataContext(db));
      const main = stock.warehouses.list().find((row) => row.code === "ANA");
      const side = stock.warehouses.save({
        id: null,
        code: "YAN",
        name: "Yan depo",
      });
      const variantOf = (product: string) =>
        (
          db
            .prepare("SELECT id FROM product_variant WHERE product_id = ?")
            .get(product) as { id: string }
        ).id as never;
      stock.post({ type: "test.seed", id: "1" } as never, [
        {
          variantId: variantOf(String(lotCard.id)),
          warehouseId: main?.id as never,
          locationId: stock.locations.save({
            id: null,
            warehouseId: main?.id as never,
            code: "A-01",
          }),
          lotId: stock.lots.getOrCreate({
            productId: lotCard.id as never,
            lotNo: "L-26",
            expiresOn: "2027-06-30",
          }),
          direction: 1,
          quantity: 20_000 as never,
          unitCost: 4_000_000 as never,
          kind: "receipt",
        },
        {
          variantId: variantOf(String(plainCard.id)),
          warehouseId: side,
          direction: 1,
          quantity: 10_000 as never,
          unitCost: 4_000_000 as never,
          kind: "receipt",
        },
      ]);
      db.close();

      // S2 is fitted on another work order: not offered here.
      const other = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      const otherLine = partLine(
        world,
        String(other.id),
        String(serialCard.id),
        10_000
      );
      valueOf(
        world.call("parts.serial.assign", {
          line: otherLine,
          version: 1,
          serialNo: "S2",
        })
      );
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      const id = String(order.id);
      const serialLine = partLine(world, id, String(serialCard.id), 10_000);
      partLine(world, id, String(lotCard.id), 30_000);
      partLine(world, id, String(plainCard.id), 10_000);
      // Started short of parts, the order waits for them; taken back to work by hand.
      step(world, id, "start");
      step(world, id, "resume");

      render(<WorkOrderEditor bridge={worldBridge(world)} id={id} />);

      // A serial-tracked part: the serials in stock in its warehouse, one picked, then let go.
      await showPart("Parça ALT");
      fireEvent.click(await screen.findByLabelText("Seri no", {}, WAIT));
      await screen.findByRole("option", { name: "S1" }, WAIT);
      expect(screen.queryByRole("option", { name: "S2" })).toBeNull();
      fireEvent.click(screen.getByRole("option", { name: "S1" }));
      await notice("Seri no atandı.");
      expect(lineRow(serialLine)).toMatchObject({ no: "S1" });
      expect(lineRow(serialLine)?.serial).not.toBeNull();
      fireEvent.click(await screen.findByText("Seriyi kaldır", {}, WAIT));
      await notice("Seri no kaldırıldı.");
      expect(lineRow(serialLine)).toMatchObject({ serial: null, no: null });

      // With a serial fitted, another warehouse lets it go first; none is in stock there.
      await choose("Seri no", "S1");
      await notice("Seri no atandı.");
      await choose("Depo", /Yan depo/);
      await notice("Depo değişti.");
      expect(lineRow(serialLine)).toMatchObject({
        warehouse: side,
        serial: null,
      });
      await screen.findByText("Bu depoda stokta seri yok", {}, WAIT);
      await choose("Depo", /Ana depo/);
      // The same sentence again: the serials of the main warehouse tell the panel read anew.
      await screen.findByText("Seri seçin", {}, WAIT);
      await choose("Seri no", "S1");
      await notice("Seri no atandı.");

      // A lot-tracked part: where its three units would come from, and the one missing.
      const lot = await showPart("Parça YAG");
      expect(
        await within(lot).findByText(
          /^Lot L-26 · SKT 2027-06-30 · Göz A-01 · 2/,
          {},
          WAIT
        )
      ).toBeTruthy();
      within(lot).getByText(
        /eksik\. Lot takipli parçada eksik stokla iş emri tamamlanmaz\./
      );

      // An untracked part: short in the main warehouse, whole in the other.
      const plain = await showPart("Parça BUJ");
      await within(plain).findByText(
        /Tamamlamada stok eksiye düşer\./,
        {},
        WAIT
      );
      await choose("Depo", /Yan depo/);
      await notice("Depo değişti.");
      const sources = await screen.findByRole(
        "list",
        { name: "Stoktan çıkacak yer" },
        WAIT
      );
      // The list draws before its rows arrive (an async read); wait for the row (slow runners).
      expect(
        await within(sources).findAllByRole("listitem", {}, WAIT)
      ).toHaveLength(1);

      // Completing with the lot short: domain-work-order's refusal (`BLOCKED`), nothing written.
      fireEvent.click(await screen.findByText("Tamamla", {}, WAIT));
      await notice(/Lot izlenen parçanın stoğu yetmiyor/);
      expect(
        world.read<{ status: string }>(
          "SELECT status FROM workorder_work_order WHERE id = ?",
          id
        )[0]?.status
      ).toBe("in_progress");
    },
    SLOW
  );
});

describe("the part stock panel's refusal", () => {
  it("shows why a line's stock cannot be read", async () => {
    const invoke = vi.fn(async () => ({
      ok: false,
      code: "NOT_FOUND",
      message: "Kalem bulunamadı.",
      fields: [],
      details: { reason: "lineNotFound" },
    }));
    render(
      <PartStockPanel
        invoke={invoke}
        line={{ id: "l1", version: 1, description: "Balata" }}
        write={vi.fn()}
      />
    );
    await notice("Kalem bulunamadı.");
    expect(screen.queryByTestId("part-stock-panel")).toBeNull();
  });
});

describe("the parts waiting and the purchase orders (S07 through the screens, E04)", () => {
  it(
    "drafts the waiting part's order, issues it and receives it, the order resuming",
    async () => {
      const { type, account } = orderSetup(world);
      // The supplier the draft's line is ordered from; a customer is never offered (N04).
      save(world, "party.account", {
        name: "Yedek Parça A",
        kind: "supplier",
      });
      save(world, "party.account", {
        name: "Müşteri Firma",
        kind: "corporate",
      });
      const card = partCard(world, "POMPA");
      const order = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      const id = String(order.id);
      partLine(world, id, String(card.id), 10_000);
      step(world, id, "start");
      const bridge = worldBridge(world);
      const waiting = render(
        <>
          <PartsWaitingScreen invoke={operationInvoke(bridge)} />
          <ToastHub />
        </>
      );
      // The line's own wait, and no "Yeni" for one: a wait is opened by its line.
      expect(
        (await screen.findAllByText("Sipariş edilecek", {}, WAIT)).length
      ).toBeGreaterThan(0);
      expect(screen.queryByText(/^Yeni /)).toBeNull();
      fireEvent.click(screen.getByText("Sipariş taslağı hazırla"));
      const dialog = await screen.findByRole("dialog", {}, WAIT);
      fireEvent.submit(
        within(dialog).getByRole("form", { name: "Sipariş edilecekler" })
      );
      expect(
        await within(dialog).findByText(
          "Sipariş için kalemlere tedarikçi seçin.",
          {},
          WAIT
        )
      ).toBeTruthy();
      fireEvent.click(within(dialog).getByTitle("Tedarikçi seçin"));
      expect(
        await screen.findByRole("option", { name: "Yedek Parça A" }, WAIT)
      ).toBeTruthy();
      expect(
        screen.queryByRole("option", { name: "Müşteri Firma" })
      ).toBeNull();
      fireEvent.click(screen.getByRole("option", { name: "Yedek Parça A" }));
      fireEvent.click(within(dialog).getByText("Taslakları hazırla"));
      expect(
        await notice(/1 tedarikçi için sipariş taslağı hazırlandı/)
      ).toBeTruthy();
      // Drafted, the part is still to order: the order is not given yet (N04).
      expect(world.read("SELECT status FROM service_part_wait")).toEqual([
        { status: "to_order" },
      ]);
      waiting.unmount();

      render(
        <>
          <PurchaseOrdersScreen bridge={bridge} />
          <ToastHub />
        </>
      );
      // The order's row (its supplier is also the panel's read-only "Ünvan").
      fireEvent.click(
        await within(await screen.findByRole("grid", {}, WAIT)).findByText(
          "Yedek Parça A",
          {},
          WAIT
        )
      );
      fireEvent.click(
        await screen.findByRole("tab", { name: "Sipariş ve mal kabul" }, WAIT)
      );
      fireEvent.click(await screen.findByText("Siparişi ver", {}, WAIT));
      expect(await notice(/Sipariş verildi: SAS/)).toBeTruthy();
      expect(world.read("SELECT status FROM service_part_wait")).toEqual([
        { status: "ordered" },
      ]);
      // The order stays open on its tab (app-kit's `revision`, audit AK3), read again.
      expect(
        screen
          .getByRole("tab", { name: "Sipariş ve mal kabul" })
          .getAttribute("aria-selected")
      ).toBe("true");
      fireEvent.click(await screen.findByText("Yazdır", {}, WAIT));
      fireEvent.click(screen.getByText("Excel"));
      fireEvent.change(
        await screen.findByLabelText("Tedarikçi irsaliye no", {}, WAIT),
        { target: { value: "IRS-1" } }
      );
      fireEvent.click(screen.getByRole("button", { name: "Mal kabul" }));
      expect(
        await notice(
          "Mal kabul edildi: 1 bekleyen kalem parçasını aldı, 1 iş emri işleme döndü."
        )
      ).toBeTruthy();
      expect(
        world.read<{ status: string }>(
          "SELECT status FROM workorder_work_order WHERE id = ?",
          id
        )[0]?.status
      ).toBe("in_progress");
    },
    SLOW
  );
});
