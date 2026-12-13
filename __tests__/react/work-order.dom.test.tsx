import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  InvoicePanel,
  ObjectPlans,
  WorkOrderEditor,
  WorkOrderInvoices,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { describe, expect, it, vi } from "vitest";

const WAIT = { timeout: 5_000 };

type Answer = (input: Record<string, unknown>) => unknown;

const ok = (value: unknown) => ({ ok: true, value });
const no = (message: string) => ({
  ok: false,
  code: "INVALID",
  message,
  fields: [],
  details: { reason: "test" },
});

/** main's bridge with the data process's answers by channel; main's own by `main`. */
const bridgeOf = (
  operations: Record<string, Answer>,
  main: Record<string, Answer> = {}
) => {
  const invoke = vi.fn(async (channel: string, input?: unknown) => {
    if (channel === "service:invoke") {
      const { channel: op, input: given } = input as {
        channel: string;
        input: Record<string, unknown>;
      };
      return (operations[op] as Answer)(given);
    }
    return (main[channel] as Answer)(input as Record<string, unknown>);
  });
  return { invoke } satisfies ServiceBridge;
};

const ORDER = {
  id: "w1",
  version: 4,
  code: "IE000009",
  status: "in_progress",
  type: "t1",
  account: "a1",
  object: "o1",
  complaint: "Ses",
  coverage_type: "paid",
  opened_on: "2026-11-12",
};

const LINE = {
  id: "l1",
  version: 2,
  kind: "labour",
  description: "Fren ayarı",
  itemId: null,
  quantity: 10_000,
  unitPrice: 1_000_000,
  vatRate: 2000,
  approvalStatus: "pending",
  net: 100_000,
};

/** The editor's reads, each replaceable. */
const editorReads = (patch: Record<string, Answer> = {}) => ({
  "workorder.work-order:get": () => ({ ok: true, row: ORDER }),
  "workorder.type:get": () => ({ ok: true, row: { flow: "field" } }),
  "party.account:get": () => ({ ok: true, row: { name: "Ahmet Demir" } }),
  "asset.object:get": () => ({ ok: false, message: "Yok." }),
  "workorder.type:list": () => ({ rows: [] }),
  "catalog.product:list": () => ({ rows: [], total: 0 }),
  "workorder.line.list": () =>
    ok({
      lines: [LINE, { ...LINE, id: "l2", kind: "odd", description: "Diğer" }],
      total: { net: 100_000, vat: 20_000, gross: 120_000 },
    }),
  "workorder.timeline": () => ok({ history: [] }),
  ...patch,
});

/** Edits a line's cell in the grid: the cell, its editor, the text, Enter. */
const editCell = (row: string, column: number, text: string) => {
  const line = screen.getByText(row).closest('[role="row"]') as HTMLElement;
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

describe("the work order editor", () => {
  it("says why the work order could not be read, and reads it again", async () => {
    let refuse = true;
    const bridge = bridgeOf(
      editorReads({
        "workorder.work-order:get": () =>
          refuse ? no("Okunamadı.") : { ok: true, row: ORDER },
        "catalog.product:list": () => {
          throw new Error("Kartlar okunamadı.");
        },
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    expect(await screen.findByText(/Okunamadı\./, {}, WAIT)).toBeTruthy();
    refuse = false;
    fireEvent.click(screen.getByText("Yeniden dene"));
    expect(await screen.findByText("İş emri IE000009", {}, WAIT)).toBeTruthy();
    // The field flow's transitions; an unknown kind shows as it is; a missing name as "–".
    expect(screen.getByText("Dış servise gönder")).toBeTruthy();
    expect(screen.getByText("odd")).toBeTruthy();
    expect(screen.getAllByText("–").length).toBeGreaterThan(0);
    expect(screen.getByText("Kartlar okunamadı.")).toBeTruthy();
  });

  it("refuses what a cell cannot take, sets an approval and removes a line", async () => {
    const setApproval = vi.fn(() => ok({}));
    const update = vi.fn(() => ok(3));
    const remove = vi.fn(() => ok({}));
    const bridge = bridgeOf(
      editorReads({
        "workorder.line.setApproval": setApproval,
        "workorder.line.update": update,
        "workorder.line.remove": remove,
        "workorder.line.add": () => ok("l3"),
      }),
      {
        "outputs:print": () => ({ printed: false, error: "Yazıcı yok." }),
      }
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    await screen.findByText("Fren ayarı", {}, WAIT);
    for (const [column, text, why] of [
      [1, " ", "Açıklama yazın."],
      [2, "x", "Miktarı sayı yazın."],
      [3, "x", "Fiyatı sayı yazın."],
      [4, "x", "KDV oranını yazın."],
      [5, "hiç", "Şunlardan birini yazın"],
    ] as const) {
      editCell("Fren ayarı", column, text);
      expect(
        (await screen.findAllByText(new RegExp(why), {}, WAIT)).length
      ).toBeGreaterThan(0);
      fireEvent.keyDown(document.activeElement as HTMLElement, {
        key: "Escape",
      });
    }
    editCell("Fren ayarı", 2, "2");
    await vi.waitFor(
      () =>
        expect(update).toHaveBeenCalledWith({
          id: "l1",
          version: 2,
          quantity: 20_000,
        }),
      WAIT
    );
    editCell("Fren ayarı", 5, "onaylandı");
    await vi.waitFor(
      () =>
        expect(setApproval).toHaveBeenCalledWith({
          lines: [{ id: "l1", version: 2 }],
          status: "approved",
        }),
      WAIT
    );
    // Mod+Backspace removes the active line (Enter went down to the second).
    fireEvent.keyDown(screen.getByRole("grid"), {
      key: "Backspace",
      ctrlKey: true,
    });
    await vi.waitFor(
      () => expect(remove).toHaveBeenCalledWith({ id: "l2", version: 2 }),
      WAIT
    );
    expect(await screen.findByText("Kalem silindi.", {}, WAIT)).toBeTruthy();
    // The lines' button comes to the add form; numbers it cannot read are refused there.
    fireEvent.click(screen.getByText("Satır ekle"));
    expect(document.activeElement).toBe(
      screen.getByLabelText("Kalem açıklaması")
    );
    fireEvent.change(screen.getByLabelText("Kalem miktarı"), {
      target: { value: "bir" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "Kalem ekle" }));
    expect(
      await screen.findByText("Miktarı, fiyatı ve KDV'yi sayı olarak yazın.")
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Yazdır"));
    expect(await screen.findByText("Yazıcı yok.", {}, WAIT)).toBeTruthy();
  });

  it("says why it could not read the work order again after a write", async () => {
    let reads = 0;
    const bridge = bridgeOf(
      editorReads({
        "workorder.work-order:get": () =>
          ++reads > 1 ? no("Bağlantı koptu.") : { ok: true, row: ORDER },
        "workorder.line.remove": () => ok({}),
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    await screen.findByText("Fren ayarı", {}, WAIT);
    fireEvent.click(screen.getByText("Fren ayarı"));
    fireEvent.keyDown(screen.getByRole("grid"), {
      key: "Backspace",
      metaKey: true,
    });
    expect(await screen.findByText(/Bağlantı koptu\./, {}, WAIT)).toBeTruthy();
  });
});

describe("the billing panels", () => {
  it("says what an invoice's reads and writes refused, and a receipt the printer did not take", async () => {
    let status = "approved";
    const bridge = bridgeOf(
      {
        "billing.invoice:get": (id) =>
          (id as unknown as string) === "missing"
            ? no("Fatura yok.")
            : {
                ok: true,
                row: {
                  id: "i1",
                  version: 1,
                  number: "SFT1",
                  party_name: "Ahmet Demir",
                  status,
                  payable: 1_000,
                  open_amount: 1_000,
                },
              },
        "billing.payment.collect": () => ok({ id: "m1", number: "TH-1" }),
        "billing.invoice:list": () => no("Liste okunamadı."),
      },
      {
        "outputs:print": () => ({ printed: false, error: null }),
      }
    );
    render(<InvoicePanel bridge={bridge} id="missing" />);
    expect(await screen.findByText("Fatura yok.", {}, WAIT)).toBeTruthy();
    render(<InvoicePanel bridge={bridge} id="i1" />);
    // A state the panel does not name is shown as it is.
    expect(await screen.findByText("approved", {}, WAIT)).toBeTruthy();
    status = "final";
    fireEvent.click(screen.getByText("Tahsil et"));
    fireEvent.click(await screen.findByText("Makbuzu yazdır", {}, WAIT));
    await vi.waitFor(
      () =>
        expect(bridge.invoke).toHaveBeenCalledWith("outputs:print", {
          output: "receipt",
          record: "m1",
          layout: "receipt-80",
        }),
      WAIT
    );
    render(<WorkOrderInvoices bridge={bridge} workOrder="w1" />);
    expect(await screen.findByText("Liste okunamadı.", {}, WAIT)).toBeTruthy();
  });

  it("refuses an issue and a draft the work order already has", async () => {
    const bridge = bridgeOf({
      "billing.invoice:get": () => ({
        ok: true,
        row: {
          id: "i1",
          version: 1,
          number: null,
          party_name: "Ahmet Demir",
          status: "draft",
          payable: 1_000,
          open_amount: 1_000,
        },
      }),
      "billing.invoice.issue": () => no("Sürüm eski."),
      "billing.invoice:list": () => ({ rows: [], total: 0 }),
      "billing.invoice.fromWorkOrder": () => no("Fatura zaten var."),
    });
    render(<InvoicePanel bridge={bridge} id="i1" />);
    fireEvent.click(await screen.findByText("Fatura kes", {}, WAIT));
    expect(await screen.findByText("Sürüm eski.", {}, WAIT)).toBeTruthy();
    render(<WorkOrderInvoices bridge={bridge} workOrder="w1" />);
    fireEvent.click(await screen.findByText("Fatura hazırla", {}, WAIT));
    expect(await screen.findByText("Fatura zaten var.", {}, WAIT)).toBeTruthy();
  });
});

describe("the object's plans", () => {
  it("lists a plan with no day yet and says what a read and a save refused", async () => {
    let read = false;
    const bridge = bridgeOf({
      "asset.plan:list": () =>
        read
          ? { rows: [{ id: "p1", name: "Yağ", due_on: null, days_left: null }] }
          : no("Planlar okunamadı."),
      "asset.plan.suggest": () =>
        ok([
          {
            name: "Bakım",
            interval_unit: "day",
            interval_every: 90,
            meter_every: null,
            reminder_days: 15,
            label: "öneri",
          },
        ]),
      "asset.plan:save": () => no("Kaydedilemedi."),
    });
    const { unmount } = render(<ObjectPlans bridge={bridge} object="o1" />);
    expect(
      await screen.findByText("Planlar okunamadı.", {}, WAIT)
    ).toBeTruthy();
    unmount();
    read = true;
    render(<ObjectPlans bridge={bridge} object="o1" />);
    expect(await screen.findByText("Yağ: –", {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/Bakım: 90 gün/)).toBeTruthy();
    fireEvent.click(screen.getByText("Öneriyi ekle"));
    expect(await screen.findByText("Kaydedilemedi.", {}, WAIT)).toBeTruthy();
  });
});
