import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  Approvals,
  DayPlan,
  ServiceShell,
  Uncollected,
  WorkshopBoard,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { ToastHub } from "@handijitcom/ui";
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
/** Chooses a line's answer in the approval queue ("1. Balata" → "Onay"). */
const answer = async (line: RegExp, outcome: string) => {
  fireEvent.click(
    (await screen.findAllByLabelText(line, {}, WAIT))[0] as HTMLElement
  );
  fireEvent.click(await screen.findByRole("option", { name: outcome }, WAIT));
};

describe("the workshop's screens", () => {
  it("takes the customer's answer in the approval queue", async () => {
    let answered = 0;
    let reissued = false;
    const request = (id: string) => ({
      id,
      mode: id === "codeless" ? "codeless" : "code",
      channel: "sms",
      recipient: "+905321234567",
      expiresAt: "2026-11-15T09:00:00.000Z",
      status: id === "locked" ? "locked" : "pending",
      attemptsLeft: id === "codeless" ? null : 5,
      amount: 200_000,
      subject: { id: "w1" },
      lines: [
        { lineId: "l1", position: 1, label: "Balata", amount: 120_000 },
        { lineId: "l2", position: 2, label: "Disk", amount: 80_000 },
      ],
    });
    const row = (
      id: string,
      code: string,
      customer: string,
      status: string
    ) => ({
      id,
      workOrder: { id: "w1", code },
      customer,
      mode: id === "codeless" ? "codeless" : "code",
      amount: 200_000,
      waitingHours: 3,
      status,
    });
    const bridge = bridgeOf({
      "approval.queue": (input) =>
        ok({
          rows:
            input.status === "locked"
              ? reissued
                ? []
                : [row("locked", "IE000003", "Veli", "locked")]
              : [
                  row("code", "IE000001", "Ayşe", "pending"),
                  row("codeless", "IE000002", "Ali", "pending"),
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
      "approval.reissue": () => {
        reissued = true;
        return ok({ request: "new", code: "654321", expiresAt: null });
      },
      "approval.remind": () => ok({ opened: 1 }),
    });
    render(
      <>
        <Approvals bridge={bridge} />
        <ToastHub />
      </>
    );
    fireEvent.click(await screen.findByText("IE000001", {}, WAIT));
    // Each line is named with its amount above its answer (E10).
    expect(
      await screen.findByText(/2\. Disk \(800,00 TL\)/, {}, WAIT)
    ).toBeTruthy();
    // No line is answered before its answer is chosen (audit N12).
    type("Müşterinin söylediği kod", "123456");
    click("Yanıtı kaydet");
    expect(
      await screen.findByText(
        "Her kalem için müşterinin yanıtını seçin.",
        {},
        WAIT
      )
    ).toBeTruthy();
    expect(screen.getAllByText("Yanıtı seçin.")).toHaveLength(2);
    expect(bridge.invoke).not.toHaveBeenCalledWith(
      "service:invoke",
      expect.objectContaining({ channel: "approval.answer" })
    );
    await answer(/^1\. Balata/, "Onay");
    expect(screen.getAllByText("Yanıtı seçin.")).toHaveLength(1);
    await answer(/^2\. Disk/, "Ertele");
    type("Ertelenen işin tarihi", "2027-01-15");
    type("Müşterinin söylediği kod", "123456");
    click("Yanıtı kaydet");
    expect(
      await screen.findByText(/4 deneme hakkı kaldı/, {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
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
    // The choices stand after a wrong code: only the code is typed again.
    type("Müşterinin söylediği kod", "654321");
    click("Yanıtı kaydet");
    expect(
      await screen.findByText("IE000001: Yanıt kaydedildi.", {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith(
      "service:invoke",
      expect.objectContaining({
        input: expect.objectContaining({
          code: "654321",
          lines: expect.arrayContaining([
            expect.objectContaining({ line: "l2", outcome: "deferred" }),
          ]),
        }),
      })
    );
    fireEvent.click(await screen.findByText("IE000002", {}, WAIT));
    type(
      await screen
        .findByLabelText("Yanıtlayanın adı", {}, WAIT)
        .then(() => "Yanıtlayanın adı"),
      "Ali"
    );
    await answer(/^1\. Balata/, "Onay");
    await answer(/^2\. Disk/, "Ret");
    click("Yanıtı kaydet");
    expect(
      await screen.findByText("Bu onay isteği yanıtlandı.", {}, WAIT)
    ).toBeTruthy();
    click("Onay listesini yazdır");
    expect(bridge.invoke).toHaveBeenCalledWith("outputs:print", {
      output: "approval-list",
      record: "codeless",
      params: { workOrder: "w1" },
    });
    click("Yanıtsızlara görev aç");
    expect(
      await screen.findByText("1 hatırlatma görevi açıldı.", {}, WAIT)
    ).toBeTruthy();
    // A locked request is answered no more: a new one takes its place, its code shown once.
    fireEvent.click(screen.getByRole("radio", { name: "Kilitlenen" }));
    fireEvent.click(await screen.findByText("IE000003", {}, WAIT));
    expect(
      await screen.findByText(/beş yanlış kodla kilitlendi/, {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText("Yanıtı kaydet")).toBeNull();
    click("Yeni istek aç");
    expect(await screen.findByText("654 321", {}, WAIT)).toBeTruthy();
    expect(
      await screen.findByText("Bu durumda onay isteği yok", {}, WAIT)
    ).toBeTruthy();
  }, 20_000);

  it("moves a request locked by a wrong code to the locked ones (audit N13)", async () => {
    let locked = false;
    const queue = vi.fn((input: Record<string, unknown>) =>
      ok({
        rows:
          (input.status === "locked") === locked
            ? [
                {
                  id: "r1",
                  workOrder: { id: "w1", code: "IE000005" },
                  customer: "Ayşe",
                  mode: "code",
                  amount: 100,
                  waitingHours: 1,
                  status: locked ? "locked" : "pending",
                },
              ]
            : [],
      })
    );
    const bridge = bridgeOf({
      "approval.queue": queue,
      "approval.get": () =>
        ok({
          id: "r1",
          mode: "code",
          channel: "sms",
          recipient: null,
          expiresAt: null,
          status: locked ? "locked" : "pending",
          attemptsLeft: locked ? 0 : 1,
          amount: 100,
          subject: { id: "w1" },
          lines: [{ lineId: "l1", position: 1, label: "Balata", amount: 100 }],
        }),
      "approval.answer": () => {
        locked = true;
        return ok({
          status: "wrong-code",
          locked: true,
          message: "Onay kodu yanlış; istek kilitlendi.",
        });
      },
    });
    render(<Approvals bridge={bridge} />);
    fireEvent.click(await screen.findByText("IE000005", {}, WAIT));
    await answer(/^1\. Balata/, "Onay");
    type("Müşterinin söylediği kod", "000000");
    click("Yanıtı kaydet");
    await vi.waitFor(
      () =>
        expect(
          screen
            .getByRole("radio", { name: "Kilitlenen" })
            .getAttribute("aria-checked")
        ).toBe("true"),
      WAIT
    );
    expect(queue).toHaveBeenLastCalledWith({ status: "locked" });
    expect(
      await screen.findByText(/beş yanlış kodla kilitlendi/, {}, WAIT)
    ).toBeTruthy();
  });

  it("says what the queue could not do, and opens a new request for an expired one", async () => {
    let queue = 0;
    let remind = 0;
    const req = (id: string, status: string) => ({
      id,
      mode: "code",
      channel: "sms",
      recipient: null,
      expiresAt: null,
      status,
      attemptsLeft: 5,
      amount: 100,
      subject: { id: "w1" },
      lines: [{ lineId: "l1", position: 1, label: "Balata", amount: 100 }],
    });
    const listed = (id: string, status: string) => ({
      id,
      workOrder: { id: "w1", code: id.toUpperCase() },
      customer: "Ayşe",
      mode: "code",
      amount: 100,
      waitingHours: 80,
      status,
    });
    const bridge = bridgeOf(
      {
        "approval.queue": (input) => {
          queue += 1;
          if (queue === 1) return no("Kuyruk okunamadı.");
          return ok({
            rows:
              input.status === "expired"
                ? [listed("bozuk", "expired"), listed("eski", "expired")]
                : input.status === "answered"
                  ? [listed("tamam", "answered")]
                  : [listed("bekle", "pending")],
          });
        },
        "approval.get": (input) =>
          input.id === "bozuk"
            ? no("İstek okunamadı.")
            : ok(
                req(
                  input.id as string,
                  input.id === "eski"
                    ? "expired"
                    : input.id === "tamam"
                      ? "answered"
                      : "pending"
                )
              ),
        "approval.reissue": vi
          .fn()
          .mockReturnValueOnce(no("Yeni istek açılamadı."))
          .mockReturnValue(
            ok({
              request: "yeni",
              code: "112233",
              expiresAt: "2026-11-15T09:00:00.000Z",
            })
          ),
        "approval.remind": () => {
          remind += 1;
          return remind === 1 ? ok({ opened: 0 }) : no("Görev açılamadı.");
        },
      },
      { "outputs:print": () => ({ printed: true, error: null }) }
    );
    render(
      <>
        <Approvals bridge={bridge} />
        <ToastHub />
      </>
    );
    expect(await screen.findByText(/Kuyruk okunamadı/, {}, WAIT)).toBeTruthy();
    click("Yeniden dene");
    // The urgency of a deferred line is chosen with its day.
    fireEvent.click(await screen.findByText("BEKLE", {}, WAIT));
    await answer(/^1\. Balata/, "Ertele");
    fireEvent.click(
      await screen.findByLabelText("Ertelenen işin aciliyeti", {}, WAIT)
    );
    fireEvent.click(await screen.findByRole("option", { name: "Acil" }, WAIT));
    click("Yanıtsızlara görev aç");
    expect(
      await screen.findByText("Görev açılacak yanıtsız istek yok.", {}, WAIT)
    ).toBeTruthy();
    click("Yanıtsızlara görev aç");
    expect(await screen.findByText("Görev açılamadı.", {}, WAIT)).toBeTruthy();
    // An answered request shows its lines and nothing to answer.
    fireEvent.click(screen.getByRole("radio", { name: "Yanıtlanan" }));
    fireEvent.click(await screen.findByText("TAMAM", {}, WAIT));
    expect(await screen.findByText("İstenen işler", {}, WAIT)).toBeTruthy();
    expect(screen.getAllByText("Yanıtlandı").length).toBeGreaterThan(1);
    expect(screen.queryByText("Yanıtı kaydet")).toBeNull();
    // An expired one: a new request, its code shown once and printed.
    fireEvent.click(screen.getByRole("radio", { name: "Süresi geçen" }));
    fireEvent.click(await screen.findByText("BOZUK", {}, WAIT));
    expect(await screen.findByText(/İstek okunamadı/, {}, WAIT)).toBeTruthy();
    fireEvent.click(await screen.findByText("ESKI", {}, WAIT));
    expect(
      await screen.findByText(/kodunun süresi geçti/, {}, WAIT)
    ).toBeTruthy();
    click("Yeni istek aç");
    expect(
      await screen.findByText(/Yeni istek açılamadı/, {}, WAIT)
    ).toBeTruthy();
    click("Yeni istek aç");
    const dialog = await screen.findByRole("dialog", {}, WAIT);
    expect(within(dialog).getByText("112 233")).toBeTruthy();
    fireEvent.click(within(dialog).getByText("Onay listesini yazdır"));
    expect(
      await within(dialog).findByText(
        "Onay listesi yazıcıya gönderildi.",
        {},
        WAIT
      )
    ).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "Kapat" }));
    await vi.waitFor(
      () => expect(screen.queryByRole("dialog")).toBeNull(),
      WAIT
    );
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
    fireEvent.click(screen.getByText("Kaynak bazında"));
    expect(await screen.findByText("taşınır", {}, WAIT)).toBeTruthy();
    click("kaydır");
    expect(await screen.findByText("Kaynak değişti.", {}, WAIT)).toBeTruthy();
    click("kaydır");
    expect(await screen.findByText("Plan yok.", {}, WAIT)).toBeTruthy();
  });

  it("lists the uncollected and logs a call", async () => {
    let rows: unknown[] | null = null;
    const bridge = bridgeOf({
      "safekeeping.uncollected.list": () =>
        rows === null ? no("Liste okunamadı.") : ok(rows),
      "safekeeping.notice.record": () => ok(["n1"]),
    });
    // A list that cannot be read says so (audit N08).
    const failed = render(<Uncollected bridge={bridge} />);
    expect(await screen.findByText("Liste okunamadı.", {}, WAIT)).toBeTruthy();
    failed.unmount();
    rows = [];
    const { unmount } = render(<Uncollected bridge={bridge} />);
    expect(
      await screen.findByText("Teslim alınmayan emanet yok.", {}, WAIT)
    ).toBeTruthy();
    unmount();
    rows = [
      {
        item: { id: "i1", label: "E000001" },
        owner: "Zeynep",
        phone: "0533 111 22 33",
        waitingDays: 40,
        notices: 1,
      },
      {
        item: { id: "i2", label: "E000002" },
        owner: "Can",
        phone: null,
        waitingDays: 35,
        notices: 0,
      },
    ];
    render(<Uncollected bridge={bridge} />);
    // A page with its title and a table (audit N08); the phone as people read it.
    expect(
      await screen.findByRole("heading", { name: "Teslim alınmayanlar" }, WAIT)
    ).toBeTruthy();
    const table = await screen.findByRole(
      "table",
      { name: "Teslim alınmayanlar" },
      WAIT
    );
    expect(within(table).getByText("0533 111 22 33")).toBeTruthy();
    expect(within(table).getByText("–")).toBeTruthy();
    fireEvent.click(within(table).getAllByText("Arandı")[0]!);
    expect(
      await screen.findByText(
        "E000001: arama bildirim defterine yazıldı.",
        {},
        WAIT
      )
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
      "parts-waiting",
      "purchase-orders",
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
      "parts.wait:list": () => ({ rows: [], total: 0 }),
      "parts.purchase-order:list": () => ({ rows: [], total: 0 }),
    });
    const bridge: ServiceBridge = {
      invoke: async (channel, input) =>
        channel === "service:layout" ? layout : fake.invoke(channel, input),
    };
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(await screen.findByTestId("intake-screen", {}, WAIT)).toBeTruthy();
    fireEvent.keyDown(window, { key: "F8" });
    expect(
      await screen.findByLabelText("Onay istekleri", {}, WAIT)
    ).toBeTruthy();
    fireEvent.keyDown(window, { key: "F4" });
    expect(await screen.findByLabelText("Gün planı", {}, WAIT)).toBeTruthy();
    // A key a screen took (a sheet's F2 edits its cell) does not change the screen.
    const taken = new KeyboardEvent("keydown", { key: "F2", cancelable: true });
    taken.preventDefault();
    window.dispatchEvent(taken);
    expect(screen.getByLabelText("Gün planı")).toBeTruthy();
    fireEvent.keyDown(window, { key: "F2" });
    expect(await screen.findByTestId("intake-screen", {}, WAIT)).toBeTruthy();
    fireEvent.keyDown(window, { key: "F9" });
    for (const [label, testId] of [
      ["ekran workshop-board", "workshop-board-page"],
      ["ekran reschedule", "reschedule"],
      ["ekran safekeeping", "service-safekeeping"],
    ] as const) {
      fireEvent.click(screen.getAllByText(label)[0] as HTMLElement);
      expect(await screen.findByTestId(testId, {}, WAIT)).toBeTruthy();
    }
    fireEvent.click(screen.getAllByText("ekran uncollected")[0] as HTMLElement);
    expect(await screen.findByTestId("uncollected", {}, WAIT)).toBeTruthy();
    for (const [label, button] of [
      ["ekran parts-waiting", "Sipariş taslağı hazırla"],
      ["ekran purchase-orders", /Yeni/],
    ] as const) {
      fireEvent.click(screen.getAllByText(label)[0] as HTMLElement);
      expect(
        (await screen.findAllByText(button, {}, WAIT)).length
      ).toBeGreaterThan(0);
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
    expect(await screen.findByTestId("uncollected", {}, WAIT)).toBeTruthy();
    fireEvent.keyDown(window, { key: "F2" });
    expect(screen.getByTestId("uncollected")).toBeTruthy();
  });
});
