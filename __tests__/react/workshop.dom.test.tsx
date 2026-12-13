import { fireEvent, render, screen } from "@testing-library/react";
import {
  Approvals,
  DayPlan,
  Intake,
  Reschedule,
  Safekeeping,
  ServiceShell,
  Uncollected,
  WorkshopBoard,
  operationInvoke,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import type * as AppKitReactModule from "@handijitcom/app-kit/react";
import type * as UiModuleTypes from "@handijitcom/ui";
import type { ReactElement } from "react";

type UiModule = typeof UiModuleTypes;
type AppKitReact = typeof AppKitReactModule;
import { describe, expect, it, vi } from "vitest";

import { SUBSCRIBED } from "../support/subscription";

const WAIT = { timeout: 5_000 };

/** What the signature pad hands over next (a drawn signature or an empty pad). */
const pad = vi.hoisted((): { blob: Blob | null } => ({ blob: null }));

vi.mock("@handijitcom/ui", async (importOriginal) => {
  const actual = await importOriginal<UiModule>();
  const { forwardRef, useImperativeHandle } = await import("react");
  return {
    ...actual,
    // jsdom draws no canvas: the pad answers what the test put in `pad`.
    SignaturePad: forwardRef((_props: object, ref) => {
      useImperativeHandle(ref, () => ({ toBlob: async () => pad.blob }));
      return <span>imza alanı</span>;
    }),
  };
});

type Slot = { start: string; end: string; resourceId?: string };

vi.mock("@handijitcom/app-kit/react", async (importOriginal) => {
  const actual = await importOriginal<AppKitReact>();
  const { Button } = await import("@handijitcom/ui");
  return {
    ...actual,
    // The boards drag with a pointer jsdom does not have: their callbacks are buttons here.
    CalendarBoard: (props: {
      events: { id: string; title: string; isLocked?: boolean }[];
      pool: { id: string; title: string }[];
      resources: { label: string }[];
      onPoolDrop: (id: string, slot: Slot) => void;
      onEventChange: (change: Slot & { id: string }) => void;
    }): ReactElement => (
      <div>
        {props.resources.map((resource) => (
          <span key={resource.label}>{resource.label}</span>
        ))}
        {props.events.map((event) => (
          <span key={event.id}>
            {event.title}
            {event.isLocked === true ? " (kilitli)" : ""}
          </span>
        ))}
        {props.pool.map((card) => (
          <span key={card.id}>havuz {card.title}</span>
        ))}
        <Button
          onClick={() =>
            props.onPoolDrop(props.pool[0]?.id as string, {
              start: "2026-11-12T10:00",
              end: "2026-11-12T11:30",
              resourceId: "r1",
            })
          }
        >
          bırak
        </Button>
        <Button
          onClick={() =>
            props.onEventChange({
              id: props.events[0]?.id as string,
              start: "2026-11-12T12:00",
              end: "2026-11-12T13:00",
              resourceId: "r1",
            })
          }
        >
          taşı
        </Button>
      </div>
    ),
    KanbanBoard: (props: {
      cards: {
        id: string;
        title: string;
        subtitle: string;
        columnId: string;
      }[];
      canMove: (card: unknown, column: string) => string | null;
      onMove: (card: string, column: string, index: number) => void;
    }): ReactElement => (
      <div>
        {props.cards.map((card) => (
          <span key={card.id}>
            {card.title} · {card.subtitle} · {card.columnId}
          </span>
        ))}
        <span data-testid="can-move">
          {props.canMove(props.cards[0], "x") ?? "taşınır"}
        </span>
        <Button
          onClick={() => props.onMove(props.cards[0]?.id as string, "r2", 0)}
        >
          kaydır
        </Button>
      </div>
    ),
  };
});

type Op = (input: Record<string, unknown>) => unknown;
const ok = (value: unknown) => ({ ok: true, value });
const no = (message: string) => ({ ok: false, message });

/** main's bridge: the data process's operations by name, main's own channels beside them. */
const bridgeOf = (
  ops: Record<string, Op>,
  main: Record<string, (input: Record<string, unknown>) => unknown> = {}
) => {
  const invoke = vi.fn(async (channel: string, input?: unknown) => {
    if (channel === "service:invoke") {
      const { channel: op, input: payload } = input as {
        channel: string;
        input: Record<string, unknown>;
      };
      return (ops[op] ?? (() => no(`yok: ${op}`)))(payload);
    }
    return (main[channel] ?? (() => ({ printed: true, error: null })))(
      input as Record<string, unknown>
    );
  });
  return { invoke } satisfies ServiceBridge;
};

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (text: string) => fireEvent.click(screen.getByText(text));

describe("the workshop's screens", () => {
  it("takes a car in through the wizard: identity, intake, photos, signature, slips", async () => {
    let found = false;
    const bridge = bridgeOf(
      {
        // A record list answers its page as it is, without `ok` (the M5b regression: the type
        // list read it as a refusal and stayed empty).
        "workorder.type:list": () => ({
          rows: [{ id: "t1", name: "Bakım" }],
          total: 1,
        }),
        "core.settings.get": () =>
          ok({ "intake.angles": { value: [{ code: "front", label: "Ön" }] } }),
        "intake.start": () =>
          ok({
            objects: found
              ? [
                  {
                    object: { id: "o1", code: "34ABC123", name: null },
                    deferred: [{}],
                    openWorkOrders: [],
                  },
                ]
              : [],
          }),
        "intake.finish": (input) =>
          input.meter === undefined
            ? no("Kilometreyi yazın.")
            : ok({
                workOrder: { id: "w1", code: "IE000001" },
                prints: [
                  { output: "intake-receipt", record: "w1" },
                  {
                    output: "label",
                    record: "w1",
                    params: { kind: "workOrder" },
                  },
                  { output: "other", record: "w1" },
                ],
              }),
      },
      {
        "attachments:add": () => ({ outcomes: [] }),
        "intake:signature": (input) =>
          input.signer === "Hata"
            ? { error: "İmza kaydedilemedi." }
            : { error: null },
        "outputs:print": (input) =>
          input.output === "intake-receipt"
            ? { printed: true, error: null }
            : input.output === "label"
              ? { printed: false, error: "Yazıcı yok." }
              : { printed: false, error: null },
      }
    );
    render(<Intake bridge={bridge} />);
    type("Plaka, seri ya da IMEI", "34 abc 123");
    click("İleri");
    expect(
      await screen.findByText(/Bu kimlikte kayıt yok/, {}, WAIT)
    ).toBeTruthy();
    found = true;
    click("İleri");
    await screen.findByLabelText("Şikâyet", {}, WAIT);
    fireEvent.click(screen.getByLabelText("İş emri türü"));
    fireEvent.click(await screen.findByRole("option", { name: "Bakım" }, WAIT));
    type("Şikâyet", "Ses");
    click("İleri");
    expect(
      await screen.findByText("Kilometreyi yazın.", {}, WAIT)
    ).toBeTruthy();
    type("Kilometre", "120000");
    click("İleri");
    fireEvent.click(await screen.findByText("Ön fotoğrafı ekle", {}, WAIT));
    expect(bridge.invoke).toHaveBeenCalledWith("attachments:add", {
      entity: { type: "workorder.work_order", id: "w1" },
      tag: "intake",
      angle: "front",
    });
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "intake.finish",
      input: { object: "o1", type: "t1", complaint: "Ses", meter: 120_000 },
    });
    // Back to the identity, which shows what was found, and on again: the order is made once.
    click("Geri");
    await screen.findByLabelText("Şikâyet", {}, WAIT);
    click("Geri");
    expect(await screen.findByTestId("intake-found", {}, WAIT)).toBeTruthy();
    click("İleri");
    await screen.findByLabelText("Şikâyet", {}, WAIT);
    click("İleri");
    await screen.findByText("Ön fotoğrafı ekle", {}, WAIT);
    click("İleri");
    // The signature: an empty pad goes on; a drawn one is stored, a refusal shown.
    await screen.findByText("imza alanı", {}, WAIT);
    pad.blob = new Blob([new Uint8Array([1, 2])], { type: "image/png" });
    type("İmzalayan", "Hata");
    click("İleri");
    expect(
      await screen.findByText("İmza kaydedilemedi.", {}, WAIT)
    ).toBeTruthy();
    type("İmzalayan", "Ahmet Demir");
    click("İleri");
    fireEvent.click(await screen.findByText("Kabul fişini yazdır", {}, WAIT));
    expect(
      await screen.findByText("Yazıcıya gönderildi.", {}, WAIT)
    ).toBeTruthy();
    click("Etiketi yazdır");
    expect(await screen.findByText("Yazıcı yok.", {}, WAIT)).toBeTruthy();
    click("other");
    click("Geri");
    pad.blob = null;
    click(await screen.findByText("İleri", {}, WAIT).then(() => "İleri"));
    fireEvent.click(await screen.findByText("Bitir", {}, WAIT));
    expect(await screen.findByText("Kabul tamamlandı.", {}, WAIT)).toBeTruthy();
  }, 20_000);

  it("delivers by the work order's number and the scanned label", async () => {
    let rows: unknown[] = [];
    let status = "closed";
    let listRefused = true;
    const bridge = bridgeOf({
      "workorder.type:list": () => ({ ok: true, rows: [] }),
      "core.settings.get": () => ok({ "intake.angles": { value: [] } }),
      "workorder.work-order:list": () =>
        rows.length === 0 && listRefused
          ? no("Liste okunamadı.")
          : { rows, total: rows.length },
      "intake.delivery.complete": (input) =>
        input.scan === "YANLIS"
          ? no("Okutulan etiket bu iş emrinin değil.")
          : ok({
              status,
              prints: [{ output: "delivery-receipt", record: "w1" }],
            }),
    });
    render(<Intake bridge={bridge} />);
    fireEvent.click(screen.getByText("Teslim"));
    type("İş emri no", "IE000001");
    click("Teslim et");
    expect(await screen.findByText("Liste okunamadı.", {}, WAIT)).toBeTruthy();
    listRefused = false;
    click("Teslim et");
    expect(
      await screen.findByText("Bu numarada iş emri yok.", {}, WAIT)
    ).toBeTruthy();
    rows = [{ id: "w1", version: 3 }];
    type("Okutulan etiket", "YANLIS");
    click("Teslim et");
    expect(
      await screen.findByText(/bu iş emrinin değil/, {}, WAIT)
    ).toBeTruthy();
    type("Okutulan etiket", "IE000001");
    const amount = screen.getByLabelText("Tahsilat");
    fireEvent.change(amount, { target: { value: "120" } });
    fireEvent.blur(amount);
    type("Teslim alan", "Ahmet");
    click("Teslim et");
    expect(await screen.findByText(/iş emri kapandı/, {}, WAIT)).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "intake.delivery.complete",
      input: {
        workOrder: "w1",
        version: 3,
        scan: "IE000001",
        payment: { amount: 12_000, method: "cash" },
        handedTo: "Ahmet",
      },
    });
    expect(bridge.invoke).toHaveBeenCalledWith("outputs:print", {
      output: "delivery-receipt",
      record: "w1",
    });
    status = "delivered";
    fireEvent.change(amount, { target: { value: "" } });
    fireEvent.blur(amount);
    type("Teslim alan", "");
    click("Teslim et");
    expect(
      await screen.findByText(/teslim edilmeyen emanet var/, {}, WAIT)
    ).toBeTruthy();
  });

  it("takes the customer's answer in the approval queue", async () => {
    let answered = 0;
    const request = (mode: string) => ({
      id: mode,
      mode,
      subject: { id: "w1" },
      lines: [
        { lineId: "l1", position: 1, label: "Balata", amount: 120_000 },
        { lineId: "l2", position: 2, label: "Disk", amount: 80_000 },
      ],
    });
    const bridge = bridgeOf({
      "approval.queue": () =>
        ok({
          rows: [
            {
              id: "code",
              workOrder: { id: "w1", code: "IE000001" },
              customer: "Ayşe",
              amount: 200_000,
              waitingHours: 3,
            },
            {
              id: "codeless",
              workOrder: { id: "w1", code: "IE000002" },
              customer: "Ali",
              amount: 1_000,
              waitingHours: 1,
            },
          ],
        }),
      "approval.get": (input) => ok(request(input.id as string)),
      "approval.answer": () => {
        answered += 1;
        return answered === 1
          ? ok({
              status: "wrong-code",
              message: "Onay kodu yanlış. 4 deneme hakkı kaldı.",
            })
          : answered === 2
            ? ok({ status: "recorded" })
            : no("Bu onay isteği yanıtlandı.");
      },
      "approval.remind": () => ok({ opened: 1 }),
    });
    render(<Approvals bridge={bridge} />);
    fireEvent.click(await screen.findByText(/IE000001 · Ayşe/, {}, WAIT));
    fireEvent.click(
      (await screen.findAllByText("Ertele", {}, WAIT))[1] as HTMLElement
    );
    type("Ertelenen işlerin tarihi", "2027-01-15");
    type("Onay kodu", "123456");
    click("Yanıtı kaydet");
    expect(
      await screen.findByText(/4 deneme hakkı kaldı/, {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenLastCalledWith("service:invoke", {
      channel: "approval.answer",
      input: {
        request: "code",
        replyChannel: "sms",
        code: "123456",
        lines: [
          { line: "l1", outcome: "approved" },
          {
            line: "l2",
            outcome: "deferred",
            urgency: "soon",
            until: "2027-01-15",
          },
        ],
      },
    });
    click("Onay listesini kaydet");
    expect(bridge.invoke).toHaveBeenCalledWith("outputs:pdf", {
      output: "approval-list",
      record: "code",
      params: { workOrder: "w1" },
    });
    click("Yanıtı kaydet");
    expect(await screen.findByText("Yanıt kaydedildi.", {}, WAIT)).toBeTruthy();
    fireEvent.click(await screen.findByText(/IE000002 · Ali/, {}, WAIT));
    type(
      await screen
        .findByLabelText("Yanıtlayan", {}, WAIT)
        .then(() => "Yanıtlayan"),
      "Ali"
    );
    click("Yanıtı kaydet");
    expect(
      await screen.findByText("Bu onay isteği yanıtlandı.", {}, WAIT)
    ).toBeTruthy();
    click("Yanıtsızlara görev aç");
    expect(
      await screen.findByText("1 hatırlatma görevi açıldı.", {}, WAIT)
    ).toBeTruthy();
  }, 20_000);

  it("plans on the day plan, moves cards on the board and re-plans an absence", async () => {
    let assigned = 0;
    const bridge = bridgeOf({
      "planning.board": () =>
        ok({
          resources: [{ id: "r1", name: "Lift 1" }],
          items: [
            {
              ownerId: "p1",
              workOrder: "w1",
              resourceId: "r1",
              startsAt: "2026-11-12T09:00",
              endsAt: "2026-11-12T10:00",
              title: "IE000001",
            },
            {
              ownerId: "a1",
              workOrder: null,
              resourceId: "r1",
              startsAt: "2026-11-12T14:00",
              endsAt: "2026-11-12T15:00",
              title: null,
            },
          ],
          pool: [{ id: "w2", code: "IE000002", account: "Ali" }],
        }),
      "planning.assign": () => {
        assigned += 1;
        return assigned === 2
          ? no("Lift 1 bu saatte dolu.")
          : ok({ plan: "p" });
      },
    });
    render(<DayPlan bridge={bridge} today="2026-11-12" />);
    expect(await screen.findByText("Lift 1", {}, WAIT)).toBeTruthy();
    expect(screen.getByText(/kilitli/)).toBeTruthy();
    click("bırak");
    expect(await screen.findByText("Planlandı.", {}, WAIT)).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "planning.assign",
      input: {
        workOrder: "w2",
        resources: ["r1"],
        startsAt: "2026-11-12T10:00",
        durationMin: 90,
      },
    });
    click("taşı");
    expect(
      await screen.findByText("Lift 1 bu saatte dolu.", {}, WAIT)
    ).toBeTruthy();
  });

  it("moves a card to another resource on the workshop board", async () => {
    let moves = 0;
    const board = (by: string) =>
      ok({
        columns: [{ key: by === "status" ? "open" : "r2", label: "Açık" }],
        cards: [
          {
            id: "w1",
            version: 2,
            code: "IE000001",
            account: "Ayşe",
            object: null,
            minutes: 5,
            column: "open",
          },
        ],
      });
    const bridge = bridgeOf({
      "planning.workshopBoard": (input) => board(input.by as string),
      "planning.moveCard": () => {
        moves += 1;
        return moves === 1 ? ok({ version: 3 }) : no("Plan yok.");
      },
    });
    render(<WorkshopBoard bridge={bridge} />);
    expect(
      await screen.findByText("IE000001 · Ayşe · open", {}, WAIT)
    ).toBeTruthy();
    expect(screen.getByTestId("can-move").textContent).toMatch(/adımlarıyla/);
    fireEvent.click(screen.getByText("Kaynağa göre"));
    expect(await screen.findByText("taşınır", {}, WAIT)).toBeTruthy();
    click("kaydır");
    expect(await screen.findByText("Kaynak değişti.", {}, WAIT)).toBeTruthy();
    click("kaydır");
    expect(await screen.findByText("Plan yok.", {}, WAIT)).toBeTruthy();
  });

  it("marks an absence and offers the work to the free ones", async () => {
    let rows: unknown[] = [];
    const bridge = bridgeOf({
      "staff.employee:list": () => ({
        ok: true,
        rows: [{ id: "s1", name: "Veli" }],
      }),
      "staff.availability.markAbsent": (input) =>
        input.employee === undefined || input.employee === null
          ? no("Personel seçin.")
          : ok({ affected: [] }),
      "planning.reschedule.suggest": () => ok(rows),
      "planning.assign": () => ok({ plan: "p" }),
    });
    render(<Reschedule bridge={bridge} today="2026-11-12" />);
    click("Gelemedi");
    expect(await screen.findByText("Personel seçin.", {}, WAIT)).toBeTruthy();
    click("Adayları göster");
    expect(
      await screen.findByText("Bu gün planlı işi yok.", {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(await screen.findByLabelText("Personel", {}, WAIT));
    fireEvent.click(await screen.findByRole("option", { name: "Veli" }, WAIT));
    type("Gün", "2026-11-13");
    rows = [
      {
        workOrder: { id: "w1", code: "IE000001" },
        startsAt: "2026-11-13T09:00",
        endsAt: "2026-11-13T10:00",
        candidates: [
          { resource: { id: "r2", name: "Ahmet" }, fits: true },
          { resource: { id: "r3", name: "Mehmet" }, fits: false },
        ],
      },
    ];
    click("Gelemedi");
    expect(
      await screen.findByText("1 iş yeniden planlanacak.", {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText("Mehmet")).toBeNull();
    click("Ahmet");
    expect(
      await screen.findByText("IE000001 Ahmet adına planlandı.", {}, WAIT)
    ).toBeTruthy();
  });

  it("places, readies and hands back goods; logs a call for the uncollected", async () => {
    let items: unknown[] = [];
    let grid = 0;
    const bridge = bridgeOf({
      "safekeeping.item:list": () => ({
        ok: true,
        rows: items,
        total: items.length,
      }),
      "safekeeping.occupancy": () => {
        grid += 1;
        return ok({
          bins: 2,
          occupied: 1,
          free: 1,
          cells: [
            { id: "b1", code: "A-01", item: { label: "E000001" } },
            { id: "b2", code: "A-02", item: null },
          ],
        });
      },
      "safekeeping.place": (input) =>
        input.binScan === "X" ? no("Raf bulunamadı.") : ok({ bin: "A-02" }),
      "safekeeping.release": () => ok({}),
      "safekeeping.ready": () => ok({}),
    });
    const invoke = operationInvoke(bridge);
    render(<Safekeeping bridge={bridge} invoke={invoke} />);
    expect(screen.getByText("Raflar okunuyor…")).toBeTruthy();
    expect(await screen.findByText("1 dolu, 1 boş göz", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("A-02: boş", { exact: false })).toBeTruthy();
    type("Raf etiketi", "X");
    type("Emanet etiketi", "E000002");
    click("Yerleştir");
    expect(await screen.findByText("Raf bulunamadı.", {}, WAIT)).toBeTruthy();
    type("Raf etiketi", "A-02");
    click("Yerleştir");
    expect(
      await screen.findByText("A-02 gözüne yerleşti.", {}, WAIT)
    ).toBeTruthy();
    type("Teslim edilecek etiket", "E000009");
    click("Teslim et");
    expect(
      await screen.findByText("Bu etiketle emanet bulunamadı.", {}, WAIT)
    ).toBeTruthy();
    items = [{ id: "i1", label: "E000001" }];
    click("Hazır");
    expect(
      await screen.findByText(/bekleme günü başladı/, {}, WAIT)
    ).toBeTruthy();
    click("Teslim et");
    expect(await screen.findByText(/göz boşaldı/, {}, WAIT)).toBeTruthy();
    expect(grid).toBeGreaterThan(2);
  });

  it("lists the uncollected and logs a call", async () => {
    let rows: unknown[] = [];
    const bridge = bridgeOf({
      "safekeeping.uncollected.list": () => ok(rows),
      "safekeeping.notice.record": () => ok(["n1"]),
    });
    const { unmount } = render(<Uncollected bridge={bridge} />);
    expect(
      await screen.findByText("Teslim alınmayan emanet yok.", {}, WAIT)
    ).toBeTruthy();
    unmount();
    rows = [
      {
        item: { id: "i1", label: "E000001" },
        owner: "Zeynep",
        phone: "+905331112233",
        waitingDays: 40,
        notices: 1,
      },
    ];
    render(<Uncollected bridge={bridge} />);
    fireEvent.click(await screen.findByText("Arandı", {}, WAIT));
    expect(
      await screen.findByText(/bildirim defterine yazıldı/, {}, WAIT)
    ).toBeTruthy();
  });

  it("opens the workshop's screens from the shell, F2, F4 and F8 among them", async () => {
    const screens = [
      "intake",
      "approvals",
      "day-plan",
      "workshop-board",
      "reschedule",
      "safekeeping",
      "uncollected",
    ];
    const layout = {
      name: "Servis Host",
      mark: "SH",
      modules: [],
      addons: [],
      tour: [],
      groups: [
        {
          id: "daily",
          items: screens.map((id) => ({ id, label: `ekran ${id}` })),
        },
      ],
    };
    const fake = bridgeOf({
      "workorder.type:list": () => ({ ok: true, rows: [] }),
      "core.settings.get": () => ok({ "intake.angles": { value: [] } }),
      "approval.queue": () => ok({ rows: [] }),
      "planning.board": () => ok({ resources: [], items: [], pool: [] }),
      "planning.workshopBoard": () => ok({ columns: [], cards: [] }),
      "staff.employee:list": () => ({ ok: true, rows: [] }),
      "safekeeping.item:list": () => ({ ok: true, rows: [], total: 0 }),
      "safekeeping.occupancy": () =>
        ok({ bins: 0, occupied: 0, free: 0, cells: [] }),
      "safekeeping.uncollected.list": () => ok([]),
    });
    const bridge: ServiceBridge = {
      invoke: async (channel, input) =>
        channel === "service:layout" ? layout : fake.invoke(channel, input),
    };
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(
      await screen.findByLabelText("Kabul ve teslim", {}, WAIT)
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: "F8" });
    expect(await screen.findByLabelText("Onay kuyruğu", {}, WAIT)).toBeTruthy();
    fireEvent.keyDown(window, { key: "F4" });
    expect(await screen.findByLabelText("Gün planı", {}, WAIT)).toBeTruthy();
    // A key a screen took (a sheet's F2 edits its cell) does not change the screen.
    const taken = new KeyboardEvent("keydown", { key: "F2", cancelable: true });
    taken.preventDefault();
    window.dispatchEvent(taken);
    expect(screen.getByLabelText("Gün planı")).toBeTruthy();
    fireEvent.keyDown(window, { key: "F2" });
    expect(
      await screen.findByLabelText("Kabul ve teslim", {}, WAIT)
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: "F9" });
    for (const [label, region] of [
      ["ekran workshop-board", "Atölye panosu"],
      ["ekran reschedule", "Yeniden planlama"],
      ["ekran safekeeping", "Emanet ve raf"],
      ["ekran uncollected", "Teslim alınmayanlar"],
    ] as const) {
      fireEvent.click(screen.getAllByText(label)[0] as HTMLElement);
      expect(await screen.findByLabelText(region, {}, WAIT)).toBeTruthy();
    }
  });

  it("ignores a function key whose screen the program does not have", async () => {
    const layout = {
      name: "Servis Host",
      mark: "SH",
      modules: [],
      addons: [],
      tour: [],
      groups: [
        { id: "daily", items: [{ id: "uncollected", label: "Bekleyen" }] },
      ],
    };
    const fake = bridgeOf({ "safekeeping.uncollected.list": () => ok([]) });
    const bridge: ServiceBridge = {
      invoke: async (channel, input) =>
        channel === "service:layout" ? layout : fake.invoke(channel, input),
    };
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(
      await screen.findByLabelText("Teslim alınmayanlar", {}, WAIT)
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: "F2" });
    expect(screen.getByLabelText("Teslim alınmayanlar")).toBeTruthy();
  });
});
