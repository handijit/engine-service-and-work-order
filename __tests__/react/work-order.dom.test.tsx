import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  InvoicePanel,
  ObjectPlans,
  operationInvoke,
  PartsWaitingScreen,
  PeriodReport,
  PurchaseOrdersScreen,
  WorkOrderEditor,
  WorkOrderInvoices,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { ToastHub } from "@handijitcom/ui";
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
  "workorder.type:get": () => ({
    ok: true,
    row: { flow: "field", name: "Mekanik", default_duration_min: null },
  }),
  "workorder.head": () =>
    ok({
      customer: { name: "Ahmet Demir", phone: null },
      object: null,
      vehicle: null,
      meter: null,
    }),
  "staff.employee:list": () => ({ rows: [], total: 0 }),
  "party.account:get": () => ({ ok: true, row: { name: "Ahmet Demir" } }),
  "asset.object:get": () => ({ ok: false, message: "Yok." }),
  "workorder.type:list": () => ({ rows: [] }),
  "catalog.product:list": () => ({ rows: [], total: 0 }),
  "workorder.line.list": () =>
    ok({
      lines: [LINE, { ...LINE, id: "l2", kind: "odd", description: "Diğer" }],
      total: {
        net: 100_000,
        vat: 20_000,
        gross: 120_000,
        pendingNet: 0,
        rejectedNet: 0,
        deferredNet: 0,
      },
    }),
  "workorder.timeline": () => ok({ history: [] }),
  ...patch,
});

/** The editor's own "Yazdır" (Mod+P), not a document's in its documents list. */
const printAction = (): HTMLElement =>
  screen
    .getAllByRole("button", { name: /^Yazdır/ })
    .find(
      (button) => button.textContent?.includes("Ctrl+P") === true
    ) as HTMLElement;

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
      [3, "x", "Miktarı sayı yazın."],
      [4, "x", "Fiyatı sayı yazın."],
      [5, "x", "KDV oranını yazın."],
      [6, "hiç", "Şunlardan birini yazın"],
    ] as const) {
      editCell("Fren ayarı", column, text);
      expect(
        (await screen.findAllByText(new RegExp(why), {}, WAIT)).length
      ).toBeGreaterThan(0);
      fireEvent.keyDown(document.activeElement as HTMLElement, {
        key: "Escape",
      });
    }
    editCell("Fren ayarı", 3, "2");
    await vi.waitFor(
      () =>
        expect(update).toHaveBeenCalledWith({
          id: "l1",
          version: 2,
          quantity: 20_000,
        }),
      WAIT
    );
    editCell("Fren ayarı", 6, "onaylandı");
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
    // The add form is the document's own (no second "Satır ekle"); numbers it cannot read are
    // refused there.
    expect(screen.queryByText("Satır ekle")).toBeNull();
    fireEvent.change(screen.getByLabelText("Miktar"), {
      target: { value: "bir" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "Kalem ekle" }));
    expect(
      await screen.findByText("Miktarı, fiyatı ve KDV'yi sayı olarak yazın.")
    ).toBeTruthy();
    fireEvent.click(printAction());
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

describe("the work order editor's flow (audit E02, E03, E05, E14, E15, E16, E26)", () => {
  it("locks a completed order's lines, keeps its flow open and says so in its own words", async () => {
    const transition = vi.fn(() => ok({ warnings: [] }));
    const bridge = bridgeOf(
      editorReads({
        "workorder.work-order:get": () => ({
          ok: true,
          row: { ...ORDER, status: "completed" },
        }),
        "workorder.type:get": () => ({
          ok: true,
          row: { flow: "workshop", name: "Mekanik", default_duration_min: 60 },
        }),
        "workorder.transition": transition,
        "billing.invoice:list": () => ({ rows: [], total: 0 }),
      })
    );
    // Without the intake module the delivery is the flow's own step.
    render(<WorkOrderEditor bridge={bridge} id="w1" modules={["workorder"]} />);
    expect(
      await screen.findByText(
        "İş emri tamamlandı; kalemleri değişmez. Değiştirmek için yeniden açın.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(screen.queryByText(/Bu belge kesinleşti/)).toBeNull();
    expect(screen.queryByRole("form", { name: "Kalem ekle" })).toBeNull();
    expect(screen.queryByText("Onaya gönder")).toBeNull();
    const deliver = screen.getByRole("button", {
      name: "Teslim et",
    }) as HTMLButtonElement;
    expect(deliver.disabled).toBe(false);
    fireEvent.click(deliver);
    await vi.waitFor(
      () =>
        expect(transition).toHaveBeenCalledWith(
          expect.objectContaining({ transition: "deliver" })
        ),
      WAIT
    );
    expect(
      await screen.findByText("Araç teslim edildi.", {}, WAIT)
    ).toBeTruthy();
    expect(
      (screen.getByRole("button", { name: "Yeniden aç" }) as HTMLButtonElement)
        .disabled
    ).toBe(false);
  });

  it("finalises a cancelled order with its own sentence", async () => {
    const bridge = bridgeOf(
      editorReads({
        "workorder.work-order:get": () => ({
          ok: true,
          row: { ...ORDER, status: "cancelled" },
        }),
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    expect(
      await screen.findByText("İş emri iptal edildi; değiştirilemez.", {}, WAIT)
    ).toBeTruthy();
  });

  it("lays out the head, mutes a line out of the total and names what waits or was refused", async () => {
    const bridge = bridgeOf(
      editorReads({
        "workorder.head": () =>
          ok({
            customer: { name: "Ahmet Demir", phone: "+905321234567" },
            object: { code: "34 ABC 123", name: "" },
            vehicle: { make: "Fiat", model: "Doblo", year: 2019 },
            meter: { value: 123_456, unit: "km" },
          }),
        "staff.employee:list": () => ({
          rows: [{ id: "e1", name: "Rıza Usta" }],
          total: 1,
        }),
        "workorder.line.list": () =>
          ok({
            lines: [
              { ...LINE, employeeId: "e1" },
              {
                ...LINE,
                id: "l2",
                description: "Disk",
                approvalStatus: "rejected",
                net: 40_000,
              },
            ],
            total: {
              net: 0,
              vat: 0,
              gross: 0,
              pendingNet: 100_000,
              rejectedNet: 40_000,
              deferredNet: 0,
            },
          }),
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    await screen.findByText("Fren ayarı", {}, WAIT);
    expect(
      [...document.querySelectorAll(".hd-document__field")].map(
        (field) => field.textContent
      )
    ).toEqual([
      "HesapAhmet Demir · +905321234567",
      "Nesne34 ABC 123 · Fiat Doblo 2019",
      "Kilometre123.456 km",
      "İş emri türüMekanik",
      "Kapsam tipiÜcretli",
      "Açılış12.11.2026",
      "ŞikâyetSes",
    ]);
    expect(await screen.findByText("Rıza Usta", {}, WAIT)).toBeTruthy();
    const disk = screen
      .getByText("Disk")
      .closest('[role="row"]') as HTMLElement;
    expect(disk.getAttribute("data-muted")).toBe("true");
    expect(within(disk).getByText("(400,00 TL)")).toBeTruthy();
    expect(
      screen.getByText("Onay bekleyen (KDV hariç, toplama girmez)")
    ).toBeTruthy();
    expect(screen.getByText("Reddedilen (toplama girmez)")).toBeTruthy();
  });

  it("tells a started order short of a part that it waits, and drops the stale sentence", async () => {
    const bridge = bridgeOf(
      editorReads({
        "workorder.type:get": () => ({
          ok: true,
          row: { flow: "workshop", name: "Mekanik", default_duration_min: 60 },
        }),
        "workorder.work-order:get": () => ({
          ok: true,
          row: { ...ORDER, status: "open" },
        }),
        "workorder.transition": () =>
          ok({
            warnings: [
              {
                reason: "awaitingParts",
                message:
                  "Stokta olmayan parça var (Filtre); iş emri parça bekliyor.",
              },
            ],
          }),
        "workorder.line.remove": () => ok({}),
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    fireEvent.click(await screen.findByText("İşe başla", {}, WAIT));
    expect(await screen.findByText("İşe başlandı.", {}, WAIT)).toBeTruthy();
    expect(screen.getByTestId("work-order-warning").textContent).toContain(
      "parça bekliyor"
    );
    fireEvent.click(screen.getByText("Fren ayarı"));
    fireEvent.keyDown(screen.getByRole("grid"), {
      key: "Backspace",
      ctrlKey: true,
    });
    expect(await screen.findByText("Kalem silindi.", {}, WAIT)).toBeTruthy();
    expect(screen.queryByText("İşe başlandı.")).toBeNull();
    expect(screen.queryByTestId("work-order-warning")).toBeNull();
  });

  it("plans the order on the first free lift and a technician at the time chosen", async () => {
    const assign = vi.fn(() => ok({ plan: "p1" }));
    const bridge = bridgeOf(
      editorReads({
        "workorder.type:get": () => ({
          ok: true,
          row: { flow: "workshop", name: "Mekanik", default_duration_min: 90 },
        }),
        "workorder.work-order:get": () => ({
          ok: true,
          row: { ...ORDER, status: "open" },
        }),
        "planning.suggestResource": () =>
          ok({
            lifts: [
              {
                resource: { id: "r1", name: "Lift 1" },
                freeAt: "2026-11-12T10:00",
              },
            ],
            technicians: [
              {
                resource: { id: "r2", name: "Rıza" },
                freeAt: "2026-11-12T09:00",
              },
            ],
          }),
        "planning.assign": assign,
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    fireEvent.click(await screen.findByText("Planla", {}, WAIT));
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    await within(dialog).findByText(
      "Lift 1 · 2026-11-12 10:00".replace("2026-11-12", "12.11.2026"),
      {},
      WAIT
    );
    expect(
      (within(dialog).getByLabelText("Süre (dakika)") as HTMLInputElement).value
    ).toBe("90");
    fireEvent.submit(within(dialog).getByRole("form", { name: "Plan" }));
    await vi.waitFor(
      () =>
        expect(assign).toHaveBeenCalledWith({
          workOrder: "w1",
          resources: ["r1", "r2"],
          startsAt: "2026-11-12T10:00",
          durationMin: 90,
        }),
      WAIT
    );
    expect(
      await screen.findByText("İş planlandı: 12.11.2026 10:00.", {}, WAIT)
    ).toBeTruthy();
  });

  it("refuses a plan without a time and says why planning could not be read", async () => {
    const bridge = bridgeOf(
      editorReads({
        "workorder.type:get": () => ({
          ok: true,
          row: {
            flow: "workshop",
            name: "Mekanik",
            default_duration_min: null,
          },
        }),
        "workorder.work-order:get": () => ({
          ok: true,
          row: { ...ORDER, status: "open" },
        }),
        "planning.suggestResource": vi
          .fn()
          .mockReturnValueOnce(no("Planlama kapalı."))
          .mockReturnValue(ok({ lifts: [], technicians: [] })),
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    fireEvent.click(await screen.findByText("Planla", {}, WAIT));
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    expect(
      await within(dialog).findByText("Planlama kapalı.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.submit(within(dialog).getByRole("form", { name: "Plan" }));
    expect(
      await within(dialog).findByText("Bir kaynak seçin.", {}, WAIT)
    ).toBeTruthy();
    // No lift nor technician free: nothing is chosen for the user.
    fireEvent.click(within(dialog).getByText("Vazgeç"));
    fireEvent.click(screen.getByText("Planla"));
    const empty = await screen.findByRole("dialog", {}, WAIT);
    await vi.waitFor(
      () =>
        expect(
          (within(empty).getByLabelText("Başlangıç") as HTMLInputElement).value
        ).toBe(""),
      WAIT
    );
    fireEvent.submit(within(empty).getByRole("form", { name: "Plan" }));
    expect(
      await within(empty).findByText("Bir kaynak seçin.", {}, WAIT)
    ).toBeTruthy();
  });

  it("asks the customer about the lines, with the code shown once and the list printed", async () => {
    const request = vi.fn(() =>
      ok({
        request: "q1",
        code: "123456",
        expiresAt: "2026-11-15T09:00:00.000Z",
        recipient: "+905321234567",
        autoApproved: false,
      })
    );
    const bridge = bridgeOf(
      editorReads({
        "workorder.line.list": () =>
          ok({
            lines: [
              { ...LINE, approvalStatus: "not_required" },
              {
                ...LINE,
                id: "l2",
                description: "Disk",
                approvalStatus: "approved",
              },
            ],
            total: {
              net: 100_000,
              vat: 20_000,
              gross: 120_000,
              pendingNet: 0,
              rejectedNet: 0,
              deferredNet: 0,
            },
          }),
        "approval.request": request,
      }),
      { "outputs:print": () => ({ printed: true, error: null }) }
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    fireEvent.click(await screen.findByText("Onaya gönder", {}, WAIT));
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    // Only the lines not answered yet are offered.
    expect(
      within(dialog).getByText("Fren ayarı · 1.000,00 TL + KDV")
    ).toBeTruthy();
    expect(within(dialog).queryByText(/Disk/)).toBeNull();
    fireEvent.submit(within(dialog).getByRole("form", { name: "Onay isteği" }));
    await vi.waitFor(
      () =>
        expect(request).toHaveBeenCalledWith({
          workOrder: "w1",
          lines: ["l1"],
          mode: "code",
          channel: "sms",
        }),
      WAIT
    );
    expect(await within(dialog).findByText("123 456", {}, WAIT)).toBeTruthy();
    expect(
      within(dialog).getByText(/\(\+905321234567\) siz iletin/)
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Onay listesini yazdır"));
    await vi.waitFor(
      () =>
        expect(bridge.invoke).toHaveBeenCalledWith("outputs:print", {
          output: "approval-list",
          record: "q1",
          params: { workOrder: "w1", code: "123456" },
        }),
      WAIT
    );
  });
});

describe("the work order editor's edges", () => {
  it("names an hour meter, a staff member and a deferred line, and plans after its refusals", async () => {
    const assign = vi
      .fn()
      .mockReturnValueOnce(no("Lift dolu."))
      .mockReturnValue(ok({ plan: "p1" }));
    const add = vi.fn(() => ok("l9"));
    const bridge = bridgeOf(
      editorReads({
        "workorder.type:get": () => ({
          ok: true,
          row: { flow: "workshop", name: "Mekanik", default_duration_min: 60 },
        }),
        "workorder.work-order:get": () => ({
          ok: true,
          row: { ...ORDER, status: "open" },
        }),
        "workorder.head": () =>
          ok({
            customer: { name: "Ahmet Demir", phone: null },
            object: { code: "FORK-1", name: "Forklift" },
            vehicle: null,
            meter: { value: 1_250, unit: "hour" },
          }),
        "staff.employee:list": () => ({
          rows: [{ id: "e1", name: "Rıza Usta" }],
          total: 1,
        }),
        "workorder.line.list": () =>
          ok({
            lines: [LINE],
            total: {
              net: 100_000,
              vat: 20_000,
              gross: 120_000,
              pendingNet: 0,
              rejectedNet: 0,
              deferredNet: 50_000,
            },
          }),
        "workorder.timeline": () =>
          ok({
            history: [
              {
                transition: null,
                from: null,
                to: "open",
                at: "2026-11-12T08:00:00Z",
                reason: null,
              },
              {
                transition: "reopen",
                from: "completed",
                to: "in_progress",
                at: "2026-11-12T09:00:00Z",
                reason: "Eksik iş",
              },
            ],
          }),
        "workorder.line.add": add,
        "planning.suggestResource": () =>
          ok({
            lifts: [
              {
                resource: { id: "r1", name: "Lift 1" },
                freeAt: "2026-11-12T10:00",
              },
              {
                resource: { id: "r3", name: "Lift 2" },
                freeAt: "2026-11-12T11:00",
              },
            ],
            technicians: [],
          }),
        "planning.assign": assign,
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    expect(await screen.findByText("1.250 saat", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("Çalışma saati")).toBeTruthy();
    expect(screen.getByText("FORK-1 · Forklift")).toBeTruthy();
    expect(screen.getByText("Ertelenen (toplama girmez)")).toBeTruthy();
    expect(screen.getByText("Eksik iş")).toBeTruthy();
    // A line by a staff member: the form's choice goes with it.
    fireEvent.click(await screen.findByLabelText("Personel", {}, WAIT));
    fireEvent.click(
      await screen.findByRole("option", { name: "Rıza Usta" }, WAIT)
    );
    fireEvent.change(screen.getByLabelText("Açıklama"), {
      target: { value: "Bakım" },
    });
    fireEvent.submit(screen.getByRole("form", { name: "Kalem ekle" }));
    await vi.waitFor(
      () =>
        expect(add).toHaveBeenCalledWith(
          expect.objectContaining({ employee: "e1", description: "Bakım" })
        ),
      WAIT
    );
    // The next line starts without the last one's technician (audit N10).
    await vi.waitFor(
      () =>
        expect(
          screen.getByRole("combobox", { name: "Personel" }).textContent
        ).toContain("Seçilmedi"),
      WAIT
    );
    // Enter under the last line comes to the add form.
    const last = document.querySelector<HTMLElement>(
      '[data-cell="0:1"]'
    ) as HTMLElement;
    fireEvent.click(last);
    fireEvent.keyDown(screen.getByRole("grid"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(screen.getByLabelText("Açıklama"));

    fireEvent.click(screen.getByText("Planla"));
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    fireEvent.click(await within(dialog).findByLabelText("Lift", {}, WAIT));
    fireEvent.click(
      await screen.findByRole("option", { name: /Lift 2/ }, WAIT)
    );
    expect(
      (within(dialog).getByLabelText("Başlangıç") as HTMLInputElement).value
    ).toBe("2026-11-12T11:00");
    const minutes = within(dialog).getByLabelText("Süre (dakika)");
    fireEvent.change(minutes, { target: { value: "x" } });
    fireEvent.submit(within(dialog).getByRole("form", { name: "Plan" }));
    expect(
      await within(dialog).findByText("Süreyi dakika olarak yazın.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.change(minutes, { target: { value: "45" } });
    fireEvent.change(within(dialog).getByLabelText("Başlangıç"), {
      target: { value: "" },
    });
    fireEvent.submit(within(dialog).getByRole("form", { name: "Plan" }));
    expect(
      await within(dialog).findByText(
        "Başlangıç gününü ve saatini seçin.",
        {},
        WAIT
      )
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText("Başlangıç"), {
      target: { value: "2026-11-12T12:00" },
    });
    fireEvent.submit(within(dialog).getByRole("form", { name: "Plan" }));
    expect(
      await within(dialog).findByText("Lift dolu.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.submit(within(dialog).getByRole("form", { name: "Plan" }));
    expect(
      await screen.findByText("İş planlandı: 12.11.2026 12:00.", {}, WAIT)
    ).toBeTruthy();
    expect(assign).toHaveBeenLastCalledWith(
      expect.objectContaining({ resources: ["r3"], durationMin: 45 })
    );
    // The dialogs close without a write.
    for (const action of ["Planla", "Onaya gönder"]) {
      fireEvent.click(screen.getByText(action));
      const open = await screen.findByRole("dialog", {}, WAIT);
      fireEvent.click(within(open).getByText("Vazgeç"));
      await vi.waitFor(
        () => expect(screen.queryByRole("dialog")).toBeNull(),
        WAIT
      );
    }
  });

  it("asks for a line, a channel and a recipient, and tells each answer of a request", async () => {
    const request = vi
      .fn()
      .mockReturnValueOnce(no("Telefon numarasını kontrol edin."))
      .mockReturnValueOnce(
        ok({ request: null, code: null, expiresAt: null, autoApproved: true })
      )
      .mockReturnValue(
        ok({ request: "q2", code: null, expiresAt: null, autoApproved: false })
      );
    const bridge = bridgeOf(
      editorReads({
        "workorder.line.list": () =>
          ok({
            lines: [{ ...LINE, approvalStatus: "not_required" }],
            total: {
              net: 100_000,
              vat: 20_000,
              gross: 120_000,
              pendingNet: 0,
              rejectedNet: 0,
              deferredNet: 0,
            },
          }),
        "approval.request": request,
      }),
      {
        "outputs:print": () => ({ printed: false, error: "Yazıcı yok." }),
      }
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    const ask = async () => {
      fireEvent.click(await screen.findByText("Onaya gönder", {}, WAIT));
      return screen.findByRole("dialog", {}, WAIT);
    };
    let dialog = await ask();
    const box = within(dialog).getByLabelText(/Fren ayarı/);
    fireEvent.click(box);
    fireEvent.submit(within(dialog).getByRole("form", { name: "Onay isteği" }));
    expect(
      await within(dialog).findByText(
        "Onaya gönderilecek en az bir kalem seçin.",
        {},
        WAIT
      )
    ).toBeTruthy();
    fireEvent.click(box);
    // Without a code any channel; with one only those that carry it.
    fireEvent.click(within(dialog).getByRole("radio", { name: "Kodsuz" }));
    fireEvent.click(within(dialog).getByLabelText("Kanal"));
    fireEvent.click(
      await screen.findByRole("option", { name: "Yüz yüze" }, WAIT)
    );
    expect(within(dialog).queryByLabelText("Telefon")).toBeNull();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Kodlu" }));
    expect(within(dialog).getByLabelText("Telefon")).toBeTruthy();
    fireEvent.click(within(dialog).getByLabelText("Kanal"));
    fireEvent.click(
      await screen.findByRole("option", { name: "E-posta" }, WAIT)
    );
    fireEvent.change(within(dialog).getByRole("textbox", { name: "E-posta" }), {
      target: { value: "ayse@example.com" },
    });
    fireEvent.submit(within(dialog).getByRole("form", { name: "Onay isteği" }));
    expect(
      await within(dialog).findByText(
        "Telefon numarasını kontrol edin.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(request).toHaveBeenLastCalledWith(
      expect.objectContaining({
        channel: "email",
        recipient: "ayse@example.com",
      })
    );
    fireEvent.submit(within(dialog).getByRole("form", { name: "Onay isteği" }));
    expect(
      await within(dialog).findByText(/eşiğinin altında/, {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Tamam"));
    dialog = await ask();
    fireEvent.click(within(dialog).getByRole("radio", { name: "Kodsuz" }));
    fireEvent.submit(within(dialog).getByRole("form", { name: "Onay isteği" }));
    expect(
      await within(dialog).findByText(/Onay isteği açıldı/, {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Onay listesini yazdır"));
    expect(
      await within(dialog).findByText("Yazıcı yok.", {}, WAIT)
    ).toBeTruthy();
  });

  it("goes on without the staff list", async () => {
    const bridge = bridgeOf(
      editorReads({
        "staff.employee:list": () => no("Personel modülü kapalı."),
      })
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    await screen.findByText("Fren ayarı", {}, WAIT);
    expect(screen.queryByLabelText("Personel")).toBeNull();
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

describe("the parts screens' refusals", () => {
  it("says what the order draft could not read or write, and an empty list", async () => {
    let lists = 0;
    const accounts = vi
      .fn()
      .mockReturnValueOnce({
        rows: [{ id: "s1", name: "Yedek Parça A" }],
        total: 1,
      })
      .mockImplementationOnce(() => {
        throw new Error("Tedarikçiler okunamadı.");
      })
      .mockReturnValue({
        rows: [{ id: "s2", name: "Yedek Parça B" }],
        total: 1,
      });
    const bridge = bridgeOf({
      "parts.wait:list": () => ({ rows: [], total: 0 }),
      "party.account:list": accounts,
      // The supplier a line already names, kept beside another search's suppliers.
      "party.account:get": vi
        .fn()
        .mockReturnValueOnce({
          ok: true,
          row: { id: "s1", name: "Yedek Parça A" },
        })
        .mockImplementation(() => {
          throw new Error("Hesap okunamadı.");
        }),
      "parts.toOrder.list": () => {
        lists += 1;
        return lists === 1
          ? no("Liste okunamadı.")
          : lists === 2
            ? ok([])
            : ok([
                {
                  supplier: "s1",
                  lines: [
                    {
                      line: "l1",
                      workOrderCode: "IE000001",
                      description: "Pompa",
                      quantity: 10_000,
                    },
                  ],
                },
              ]);
      },
      "parts.purchaseOrder.draft": () => no("Tedarikçi pasif."),
    });
    render(<PartsWaitingScreen invoke={operationInvoke(bridge)} />);
    expect(await screen.findByText("Henüz kayıt yok", {}, WAIT)).toBeTruthy();
    const open = async () => {
      fireEvent.click(screen.getByText("Sipariş taslağı hazırla"));
      return screen.findByRole("dialog", {}, WAIT);
    };
    let dialog = await open();
    expect(
      await within(dialog).findByText("Liste okunamadı.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Vazgeç"));
    dialog = await open();
    expect(
      await within(dialog).findByText("Sipariş edilecek parça yok", {}, WAIT)
    ).toBeTruthy();
    expect(
      await within(dialog).findByText("Tedarikçiler okunamadı.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Kapat" }));
    dialog = await open();
    await within(dialog).findAllByText(/IE000001 · Pompa/, {}, WAIT);
    // The picker lists the suppliers only (audit N04).
    expect(accounts).toHaveBeenCalledWith(
      expect.objectContaining({ filters: { kind: ["supplier"] } })
    );
    fireEvent.click(within(dialog).getByText("Taslakları hazırla"));
    expect(
      await within(dialog).findByText("Tedarikçi pasif.", {}, WAIT)
    ).toBeTruthy();
    // A supplier's name that cannot be read leaves its line listed, not the dialog empty.
    fireEvent.click(within(dialog).getByText("Vazgeç"));
    dialog = await open();
    expect(
      (await within(dialog).findAllByText(/IE000001 · Pompa/, {}, WAIT)).length
    ).toBeGreaterThan(0);
  });

  it("issues, receives with serials and lots, and says what it could not", async () => {
    let reads = 0;
    const order = (status: string, received: number[]) => ({
      id: "o1",
      version: 2,
      number: status === "draft" ? null : "SAS1",
      status,
      lines: [
        {
          id: "a",
          position: 1,
          code: "ALT",
          description: "Alternatör",
          quantity: 10_000,
          received: received[0],
          tracking: "serial",
        },
        {
          id: "b",
          position: 2,
          code: null,
          description: "Yağ",
          quantity: 20_000,
          received: received[1],
          tracking: "lot",
        },
        {
          id: "c",
          position: 3,
          code: "BUJ",
          description: "Buji",
          quantity: 10_000,
          received: received[2],
          tracking: "none",
        },
      ],
    });
    const receive = vi.fn(() => ok({ reserved: 0, resumed: [] }));
    const bridge = bridgeOf(
      {
        "parts.purchase-order:list": () => ({
          rows: [
            {
              id: "o1",
              version: 2,
              number: null,
              party_name: "Yedek Parça A",
              status: "draft",
            },
          ],
          total: 1,
        }),
        "parts.purchase-order:get": () => ({
          ok: true,
          row: {
            id: "o1",
            version: 2,
            number: null,
            party_name: "Yedek Parça A",
            status: "draft",
          },
        }),
        "party.account:get": () => ({
          ok: true,
          row: { id: "s1", name: "Yedek Parça A" },
        }),
        "parts.purchaseOrder.lines": () => {
          reads += 1;
          return reads === 1
            ? no("Sipariş okunamadı.")
            : reads === 2
              ? ok(order("draft", [0, 0, 0]))
              : reads === 3
                ? ok(order("final", [0, 0, 0]))
                : ok(order("closed", [10_000, 20_000, 10_000]));
        },
        "parts.purchaseOrder.issue": vi
          .fn()
          .mockReturnValueOnce(no("Sürüm eski."))
          .mockReturnValue(ok({ number: "SAS1" })),
        "parts.receive": receive,
      },
      {
        "outputs:print": () => ({ printed: false, error: "Yazıcı yok." }),
        "outputs:excel": () => ({ fileName: "siparis.xlsx", error: null }),
      }
    );
    const first = render(<PurchaseOrdersScreen bridge={bridge} />);
    const flow = async () => {
      fireEvent.click(
        await screen
          .findByText("Yedek Parça A", { selector: "span, div" }, WAIT)
          .catch(() =>
            screen
              .findAllByText("Yedek Parça A", {}, WAIT)
              .then((all) => all[0] as HTMLElement)
          )
      );
      fireEvent.click(
        await screen.findByRole("tab", { name: "Sipariş ve mal kabul" }, WAIT)
      );
    };
    await flow();
    expect(
      await screen.findByText("Sipariş okunamadı.", {}, WAIT)
    ).toBeTruthy();
    first.unmount();
    // A step's sentence is the shell's notice (audit N14).
    render(
      <>
        <PurchaseOrdersScreen bridge={bridge} />
        <ToastHub />
      </>
    );
    await flow();
    fireEvent.click(await screen.findByText("Siparişi ver", {}, WAIT));
    expect(await screen.findByText("Sürüm eski.", {}, WAIT)).toBeTruthy();
    fireEvent.click(screen.getByText("Yazdır"));
    expect(await screen.findByText("Yazıcı yok.", {}, WAIT)).toBeTruthy();
    fireEvent.click(screen.getByText("Excel"));
    expect(
      await screen.findByText("siparis.xlsx kaydedildi.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("Siparişi ver"));
    expect(
      await screen.findByText("Sipariş verildi: SAS1.", {}, WAIT)
    ).toBeTruthy();
    await flow();
    const form = await screen.findByRole("form", { name: "Mal kabul" }, WAIT);
    for (const name of ["Alternatör: gelen", "Yağ: gelen", "Buji: gelen"])
      fireEvent.change(within(form).getByLabelText(name), {
        target: { value: "0" },
      });
    fireEvent.submit(form);
    expect(
      await screen.findByText("Gelen miktarı yazın.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.change(within(form).getByLabelText("Alternatör: gelen"), {
      target: { value: "1" },
    });
    fireEvent.change(
      within(form).getByLabelText("Alternatör: seri numaraları"),
      { target: { value: "S1, " } }
    );
    fireEvent.change(within(form).getByLabelText("Yağ: gelen"), {
      target: { value: "2" },
    });
    fireEvent.change(within(form).getByLabelText("Yağ: lot no"), {
      target: { value: "L-26" },
    });
    fireEvent.submit(form);
    expect(
      await screen.findByText(
        "Mal kabul edildi: 0 bekleyen kalem parçasını aldı.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(receive).toHaveBeenCalledWith({
      order: "o1",
      lines: [
        { line: "a", quantity: 10_000, serials: ["S1"] },
        { line: "b", quantity: 20_000, lot: "L-26" },
      ],
    });
    // A closed order: everything came, nothing to receive.
    await flow();
    expect(await screen.findByText("3. BUJ · Buji", {}, WAIT)).toBeTruthy();
    expect(screen.queryByText("Mal kabul")).toBeNull();
  });
});

describe("the work order's delivery, documents and reopening (audit N02, N03, N19)", () => {
  const completed = (status: string) =>
    editorReads({
      "workorder.work-order:get": () => ({
        ok: true,
        row: { ...ORDER, status },
      }),
      "workorder.type:get": () => ({
        ok: true,
        row: { flow: "workshop", name: "Mekanik", default_duration_min: 60 },
      }),
      "billing.invoice:list": () => ({
        rows: [
          { id: "i1", number: "SFT2026000000001", status: "final" },
          { id: "i2", number: null, status: "draft" },
        ],
        total: 2,
      }),
      "billing.invoice:get": () => ({
        ok: true,
        row: {
          id: "i1",
          version: 1,
          number: "SFT2026000000001",
          party_name: "Ahmet Demir",
          status: "final",
          payable: 120_000,
          open_amount: 0,
        },
      }),
    });

  it("delivers through the label scan and the slip, never a bare transition", async () => {
    const transition = vi.fn(() => ok({ warnings: [] }));
    const complete = vi
      .fn()
      .mockReturnValueOnce(no("Okutulan etiket bu iş emrinin değil."))
      .mockReturnValue(
        ok({
          status: "closed",
          prints: [{ output: "delivery-receipt", record: "w1" }],
        })
      );
    const print = vi.fn(() => ({ printed: true, error: null }));
    const bridge = bridgeOf(
      {
        ...completed("completed"),
        "workorder.transition": transition,
        "intake.delivery.complete": complete,
      },
      { "outputs:print": print }
    );
    render(
      <WorkOrderEditor
        bridge={bridge}
        id="w1"
        modules={["workorder", "intake"]}
      />
    );
    fireEvent.click(
      await screen.findByRole("button", { name: "Teslim et" }, WAIT)
    );
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    fireEvent.submit(within(dialog).getByRole("form", { name: "Teslim" }));
    expect(
      await within(dialog).findByText("Etiketi okutun ya da yazın.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Okutulan etiket/), {
      target: { value: "YANLIS" },
    });
    fireEvent.submit(within(dialog).getByRole("form", { name: "Teslim" }));
    expect(
      await within(dialog).findByText(
        "Okutulan etiket bu iş emrinin değil.",
        {},
        WAIT
      )
    ).toBeTruthy();
    fireEvent.change(within(dialog).getByLabelText(/Okutulan etiket/), {
      target: { value: "IE000009" },
    });
    fireEvent.change(within(dialog).getByLabelText("Teslim alan"), {
      target: { value: "Ayşe Yılmaz" },
    });
    fireEvent.submit(within(dialog).getByRole("form", { name: "Teslim" }));
    expect(
      await screen.findByText(
        "Teslim edildi, iş emri kapandı. Teslim fişi yazıcıya gönderildi.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(complete).toHaveBeenLastCalledWith({
      workOrder: "w1",
      version: 4,
      scan: "IE000009",
      handedTo: "Ayşe Yılmaz",
    });
    expect(print).toHaveBeenCalledWith({
      output: "delivery-receipt",
      record: "w1",
    });
    expect(transition).not.toHaveBeenCalled();
  });

  it("says a delivery's printer refusal and a slip left open by kept goods", async () => {
    const bridge = bridgeOf(
      {
        ...completed("completed"),
        "intake.delivery.complete": () =>
          ok({
            status: "delivered",
            prints: [{ output: "delivery-receipt", record: "w1" }],
          }),
      },
      { "outputs:print": () => ({ printed: false, error: "Yazıcı yok." }) }
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Teslim et" }, WAIT)
    );
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    fireEvent.change(within(dialog).getByLabelText(/Okutulan etiket/), {
      target: { value: "IE000009" },
    });
    fireEvent.submit(within(dialog).getByRole("form", { name: "Teslim" }));
    expect(
      await screen.findByText(
        "Teslim edildi; teslim edilmeyen emanet var, iş emri açık. Yazıcı yok.",
        {},
        WAIT
      )
    ).toBeTruthy();
    fireEvent.click(await screen.findByRole("button", { name: "Teslim et" }));
    fireEvent.click(
      within(await screen.findByRole("dialog", {}, WAIT)).getByText("Vazgeç")
    );
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("prints and saves the order's documents on its screen", async () => {
    const print = vi.fn(() => ({ printed: true, error: null }));
    const pdf = vi
      .fn()
      .mockReturnValueOnce({ fileName: null, error: null })
      .mockReturnValueOnce({ fileName: "service-report.pdf", error: null })
      .mockReturnValue({ fileName: null, error: "Belge okunamadı." });
    const bridge = bridgeOf(completed("closed"), {
      "outputs:print": print,
      "outputs:pdf": pdf,
    });
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    const documents = await screen.findByTestId(
      "work-order-documents",
      {},
      WAIT
    );
    for (const name of [
      "İş emri",
      "Kabul fişi",
      "Servis raporu",
      "Teslim fişi",
    ])
      expect(within(documents).getByText(name)).toBeTruthy();
    const report = within(documents).getByTestId(
      "work-order-output-service-report"
    );
    fireEvent.click(within(report).getByText("Yazdır"));
    expect(
      await screen.findByText("Yazıcıya gönderildi.", {}, WAIT)
    ).toBeTruthy();
    expect(print).toHaveBeenCalledWith({
      output: "service-report",
      record: "w1",
    });
    // A save dialog closed says nothing; a saved file its name; a refusal its sentence.
    fireEvent.click(within(report).getByText("PDF olarak kaydet"));
    await vi.waitFor(() => expect(pdf).toHaveBeenCalledTimes(1), WAIT);
    await vi.waitFor(
      () =>
        expect(
          (
            within(report)
              .getByText("PDF olarak kaydet")
              .closest("button") as HTMLButtonElement
          ).getAttribute("aria-busy")
        ).not.toBe("true"),
      WAIT
    );
    fireEvent.click(within(report).getByText("PDF olarak kaydet"));
    expect(
      await screen.findByText("service-report.pdf kaydedildi.", {}, WAIT)
    ).toBeTruthy();
    const slip = within(documents).getByTestId(
      "work-order-output-delivery-receipt"
    );
    fireEvent.click(within(slip).getByText("PDF olarak kaydet"));
    expect(await screen.findByText("Belge okunamadı.", {}, WAIT)).toBeTruthy();
    expect(pdf).toHaveBeenLastCalledWith({
      output: "delivery-receipt",
      record: "w1",
    });
  });

  it("names an issued invoice before an invoiced order is reopened", async () => {
    const transition = vi.fn(() => ok({ warnings: [] }));
    const bridge = bridgeOf(
      { ...completed("closed"), "workorder.transition": transition },
      {}
    );
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Yeniden aç" }, WAIT)
    );
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    expect(
      await within(dialog).findByText(
        /kesilmiş fatura var \(SFT2026000000001\)/,
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(
      within(dialog).getByText(/iade ya da fark faturasıyla/)
    ).toBeTruthy();
  });

  it("names no invoice when the billing module does not answer", async () => {
    const bridge = bridgeOf({
      ...completed("completed"),
      "billing.invoice:list": () => {
        throw new Error("Fatura modülü kapalı.");
      },
    });
    render(<WorkOrderEditor bridge={bridge} id="w1" />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Yeniden aç" }, WAIT)
    );
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    expect(within(dialog).queryByText(/kesilmiş fatura/)).toBeNull();
  });
});

describe("an account's period statement (audit N02)", () => {
  it("prints, saves and writes the period's statement, and refuses a period turned round", async () => {
    const print = vi.fn(() => ({ printed: true, error: null }));
    const excel = vi.fn(() => ({ fileName: "donem.xlsx", error: null }));
    const bridge = bridgeOf(
      {},
      {
        "outputs:print": print,
        "outputs:excel": excel,
        "outputs:pdf": () => {
          throw new Error("Error invoking remote method");
        },
      }
    );
    render(
      <PeriodReport
        bridge={bridge}
        account="a1"
        today={new Date(2026, 11, 14)}
      />
    );
    const from = screen.getByLabelText("İlk gün") as HTMLInputElement;
    expect(from.value).toBe("2026-12-01");
    expect((screen.getByLabelText("Son gün") as HTMLInputElement).value).toBe(
      "2026-12-14"
    );
    fireEvent.click(screen.getByText("Yazdır"));
    expect(
      await screen.findByText("Yazıcıya gönderildi.", {}, WAIT)
    ).toBeTruthy();
    expect(print).toHaveBeenCalledWith({
      output: "period-report",
      record: "a1",
      params: { from: "2026-12-01", to: "2026-12-14" },
    });
    fireEvent.click(screen.getByText("Excel"));
    expect(
      await screen.findByText("donem.xlsx kaydedildi.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getByText("PDF olarak kaydet"));
    expect(
      await screen.findByTestId("period-report-notice", {}, WAIT)
    ).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Son gün"), {
      target: { value: "2026-12-31" },
    });
    fireEvent.change(from, { target: { value: "2027-01-02" } });
    expect(screen.getByText("Son gün ilk günden önce olamaz.")).toBeTruthy();
    expect(screen.queryByText("Yazdır")).toBeNull();
  });
});
