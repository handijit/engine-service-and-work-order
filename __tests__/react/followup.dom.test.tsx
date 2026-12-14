import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  Commission,
  Dashboard,
  Feedback,
  Recalls,
  ServiceShell,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SUBSCRIBED } from "../support/subscription";

const WAIT = { timeout: 5_000 };

type Answer = (input: unknown) => unknown;

/** main's channels; an operation answers as the engine does, a record list is empty. */
const fakeBridge = (
  operations: Record<string, Answer> = {},
  main: Record<string, Answer> = {}
) => {
  const invoke = vi.fn(async (channel: string, input?: unknown) => {
    if (channel === "service:invoke") {
      const { channel: op, input: given } = input as {
        channel: string;
        input: unknown;
      };
      const answer = operations[op];
      if (answer !== undefined) return answer(given);
      if (op.endsWith(":list"))
        return { ok: true, rows: [], nextCursor: null, total: 0 };
      return { ok: true, value: null };
    }
    return main[channel]?.(input);
  });
  return { invoke } satisfies ServiceBridge;
};

const ok = (value: unknown) => () => ({ ok: true, value });
const no = (message: string) => () => ({ ok: false, message });
const rows = (list: unknown[]) => () => ({
  ok: true,
  rows: list,
  nextCursor: null,
  total: list.length,
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe("the dashboard", () => {
  it(
    "draws the figures, today's plan and the attention list, and opens a tile's screen",
    { timeout: 30_000 },
    async () => {
      const onOpen = vi.fn();
      const bridge = fakeBridge({
        "dashboard.tiles": ok({
          figures: [
            {
              id: "billing.collected",
              title: "Bugünkü tahsilat",
              description: null,
              link: "cash-close",
              result: {
                status: "ok",
                rows: [{ key: "0", values: { amount: 123_456 } }],
              },
            },
            {
              id: "workorder.open",
              title: "Açık iş emirleri",
              description: "Teslim edilmemiş işler",
              link: null,
              result: {
                status: "ok",
                rows: [{ key: "0", values: { count: 7 } }],
              },
            },
            {
              id: "parts.waiting",
              title: "Parça bekleyen",
              description: null,
              link: null,
              result: { status: "ok", rows: [] },
            },
            {
              id: "approval.waiting",
              title: "Onay bekleyen",
              description: null,
              link: null,
              result: { status: "failed", message: "Okunamadı." },
            },
            {
              id: "recall.listed",
              title: "Hatırlatılacak",
              description: null,
              link: null,
            },
          ],
          today: [
            {
              id: "planning.today",
              title: "Bugünün planı",
              description: null,
              link: "day-plan",
              result: {
                status: "ok",
                rows: [
                  {
                    key: "p1",
                    values: { time: "09:30", code: "IE000001", object: "" },
                  },
                  {
                    key: "p2",
                    values: {
                      due: "2026-08-22",
                      at: "2026-12-14T11:12:24.981Z",
                    },
                  },
                ],
              },
            },
          ],
          attention: [],
        }),
      });
      render(<Dashboard bridge={bridge} onOpen={onOpen} />);
      expect(
        await screen.findByText("Bugünkü tahsilat", {}, WAIT)
      ).toBeTruthy();
      // The app-kit dashboard: the figures are boxes of one grid (audit E11).
      const grid = screen.getByTestId("dashboard");
      expect(grid.querySelectorAll(".hd-dashboard__tile")).toHaveLength(6);
      expect(screen.getByText(/1\.234,56/)).toBeTruthy();
      expect(screen.getByText("7")).toBeTruthy();
      expect(screen.getByText("0")).toBeTruthy();
      expect(screen.getByText(/Okunamadı\.$/)).toBeTruthy();
      expect(screen.getByText("Teslim edilmemiş işler")).toBeTruthy();
      expect(screen.getByText("09:30 · IE000001")).toBeTruthy();
      // Days and instants as people read them.
      expect(screen.getByText("22.08.2026 · 14.12.2026 14:12")).toBeTruthy();
      expect(
        screen.queryByText("Şimdilik ilgilenilmesi gereken bir şey yok.")
      ).toBeNull();
      expect(screen.queryByText(/: aç$/)).toBeNull();
      fireEvent.click(
        screen.getByText("Bugünkü tahsilat", { selector: "button" })
      );
      fireEvent.click(
        screen.getByText("Bugünün planı", { selector: "button" })
      );
      expect(onOpen.mock.calls).toEqual([["cash-close"], ["day-plan"]]);
      // F5's button reads every box again.
      fireEvent.click(screen.getByLabelText(/^Yenile/));
      expect(
        await screen.findByText(
          "Bugünkü tahsilat",
          { selector: "button" },
          WAIT
        )
      ).toBeTruthy();
    }
  );

  it(
    "lists the attention tiles, empty, failed or unread, and says why the dashboard failed",
    { timeout: 30_000 },
    async () => {
      const card = (id: string, result?: unknown) => ({
        id,
        title: id,
        description: null,
        link: null,
        ...(result === undefined ? {} : { result }),
      });
      const bridge = fakeBridge({
        "dashboard.tiles": ok({
          figures: [],
          today: [],
          attention: [
            card("boş", { status: "ok", rows: [] }),
            card("bozuk", { status: "failed", message: "Kutu okunamadı." }),
            card("okunmadı"),
          ],
        }),
      });
      const { unmount } = render(
        <Dashboard bridge={bridge} onOpen={() => undefined} />
      );
      expect(await screen.findByText("Kayıt yok.", {}, WAIT)).toBeTruthy();
      expect(screen.getByText(/Kutu okunamadı\.$/)).toBeTruthy();
      expect(screen.getByLabelText("okunmadı").getAttribute("aria-busy")).toBe(
        "true"
      );
      unmount();
      const none = render(
        <Dashboard
          bridge={fakeBridge({
            "dashboard.tiles": ok({ figures: [], today: [], attention: [] }),
          })}
          onOpen={() => undefined}
        />
      );
      expect(
        await screen.findByText(
          "Şimdilik ilgilenilmesi gereken bir şey yok.",
          {},
          WAIT
        )
      ).toBeTruthy();
      expect(screen.getByText("Panoda gösterilecek kutu yok.")).toBeTruthy();
      none.unmount();
      render(
        <Dashboard
          bridge={fakeBridge({ "dashboard.tiles": no("Yetkiniz yok.") })}
          onOpen={() => undefined}
        />
      );
      expect(await screen.findByText(/Yetkiniz yok\.$/, {}, WAIT)).toBeTruthy();
    }
  );
});

describe("the recall list", () => {
  it(
    "scans and prints the call list without the message add-on",
    { timeout: 30_000 },
    async () => {
      let printed: unknown = { printed: true, error: null };
      const bridge = fakeBridge(
        { "recall.scan": ok({ added: 3, changed: 0 }) },
        { "outputs:print": () => printed }
      );
      render(<Recalls bridge={bridge} addons={[]} />);
      expect(screen.queryByLabelText("Davet kampanyası")).toBeNull();
      fireEvent.click(screen.getByText("Tara"));
      expect(
        await screen.findByText("3 yeni satır listelendi.", {}, WAIT)
      ).toBeTruthy();
      fireEvent.click(screen.getByText("Arama listesini bas"));
      expect(
        await screen.findByText("Arama listesi yazıcıya gönderildi.", {}, WAIT)
      ).toBeTruthy();
      printed = { printed: false, error: null };
      fireEvent.click(screen.getByText("Arama listesini bas"));
      expect(
        await screen.findByText("Arama listesi basılmadı.", {}, WAIT)
      ).toBeTruthy();
      printed = { printed: false, error: "Yazıcı bulunamadı." };
      fireEvent.click(screen.getByText("Arama listesini bas"));
      expect(
        await screen.findByText("Yazıcı bulunamadı.", {}, WAIT)
      ).toBeTruthy();
      expect(bridge.invoke).toHaveBeenCalledWith("outputs:print", {
        output: "call-list",
        record: "all",
        params: {},
      });
      expect(
        await screen.findByTestId("service-recalls", {}, WAIT)
      ).toBeTruthy();
    }
  );

  it(
    "starts a campaign with the message add-on and tells a refusal",
    { timeout: 30_000 },
    async () => {
      const bridge = fakeBridge({
        "recall.campaign.wizard": (input) =>
          (input as { template: string }).template === ""
            ? { ok: false, message: "Şablon yok." }
            : {
                ok: true,
                value: { recipients: 70, plan: [{}, {}, {}] },
              },
      });
      render(<Recalls bridge={bridge} addons={["sms"]} />);
      fireEvent.click(screen.getByText("Kampanyayı başlat"));
      expect(await screen.findByText("Şablon yok.", {}, WAIT)).toBeTruthy();
      fireEvent.change(screen.getByLabelText("Şablon kodu"), {
        target: { value: "recall_invite" },
      });
      fireEvent.change(screen.getByLabelText("Günlük kapasite"), {
        target: { value: "25" },
      });
      fireEvent.click(screen.getByText("Kampanyayı başlat"));
      expect(
        await screen.findByText("70 kişiye davet 3 güne bölündü.", {}, WAIT)
      ).toBeTruthy();
      expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
        channel: "recall.campaign.wizard",
        input: { filter: {}, template: "recall_invite", dailyCap: 25 },
      });
    }
  );
});

describe("satisfaction and complaints", () => {
  it(
    "records a score in its dialog, a low one with its complaint, and closes a complaint in its detail (audit N07)",
    { timeout: 30_000 },
    async () => {
      let task: string | null = null;
      const complaint = {
        id: "c1",
        version: 2,
        account: null,
        work_order: null,
        source: "call",
        description: "Araç kirli teslim edildi",
        assignee: null,
        opened_at: "2026-12-12T09:00:00.000Z",
        closed_at: null,
        resolution: null,
        open: true,
      };
      const closed = {
        ...complaint,
        id: "c2",
        description: "Randevu kaçtı",
        resolution: "Özür dilendi",
        open: false,
      };
      const bridge = fakeBridge({
        "workorder.work-order:list": rows([{ id: "w1", code: "IE000001" }]),
        "feedback.complaint:list": rows([complaint, closed]),
        "feedback.complaint:get": (id) => ({
          ok: true,
          row: id === "c1" ? complaint : closed,
        }),
        "feedback.score.record": () => ({ ok: true, value: { id: "s", task } }),
        "feedback.complaint.close": ok(3),
      });
      render(<Feedback bridge={bridge} />);
      // The score: a dialog of labelled fields, saved only with an order and a score.
      fireEvent.click(
        await screen.findByRole(
          "button",
          { name: "Memnuniyet puanı gir" },
          WAIT
        )
      );
      const dialog = await screen.findByRole("dialog", {}, WAIT);
      expect(
        (
          within(dialog)
            .getByText("Puanı kaydet")
            .closest("button") as HTMLButtonElement
        ).disabled
      ).toBe(true);
      fireEvent.click(within(dialog).getAllByLabelText(/^İş emri/)[0]!);
      fireEvent.click(
        await screen.findByRole("option", { name: "IE000001" }, WAIT)
      );
      fireEvent.click(within(dialog).getByLabelText(/^5 yıldız/));
      fireEvent.click(within(dialog).getByText("Puanı kaydet"));
      expect(
        await screen.findByText("Puan kaydedildi.", {}, WAIT)
      ).toBeTruthy();
      expect(screen.queryByRole("dialog")).toBeNull();
      task = "t1";
      fireEvent.click(
        screen.getByRole("button", { name: "Memnuniyet puanı gir" })
      );
      const again = await screen.findByRole("dialog", {}, WAIT);
      fireEvent.click(within(again).getAllByLabelText(/^İş emri/)[0]!);
      fireEvent.click(
        await screen.findByRole("option", { name: "IE000001" }, WAIT)
      );
      fireEvent.click(within(again).getByLabelText(/^2 yıldız/));
      fireEvent.change(within(again).getByLabelText("Not"), {
        target: { value: "Geç teslim" },
      });
      fireEvent.click(within(again).getByText("Puanı kaydet"));
      expect(
        await screen.findByText(
          "Puan kaydedildi; düşük puan için şikâyet açıldı.",
          {},
          WAIT
        )
      ).toBeTruthy();
      expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
        channel: "feedback.score.record",
        input: {
          workOrder: "w1",
          score: 2,
          note: "Geç teslim",
          channel: "phone",
        },
      });
      fireEvent.click(within(again).getByText("Vazgeç"));

      // A closed complaint shows its resolution; an open one closes with what was done.
      fireEvent.click(
        (await screen.findAllByText("Randevu kaçtı", {}, WAIT))[0]!
      );
      fireEvent.click(
        (await screen.findAllByRole("tab", { name: "Çözüm" }, WAIT))[0]!
      );
      expect(
        (await screen.findByTestId("complaint-resolution", {}, WAIT))
          .textContent
      ).toBe("Özür dilendi");
      fireEvent.click(
        (await screen.findAllByText("Araç kirli teslim edildi", {}, WAIT))[0]!
      );
      fireEvent.click(
        (await screen.findAllByRole("tab", { name: "Çözüm" }, WAIT))[0]!
      );
      const closing = await screen.findByRole(
        "form",
        { name: "Şikâyeti kapat" },
        WAIT
      );
      fireEvent.change(within(closing).getByLabelText(/^Çözüm/), {
        target: { value: "Ücretsiz yıkama yapıldı" },
      });
      fireEvent.click(within(closing).getByText("Şikâyeti kapat"));
      expect(
        await screen.findByText("Şikâyet kapandı.", {}, WAIT)
      ).toBeTruthy();
      expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
        channel: "feedback.complaint.close",
        input: { id: "c1", version: 2, resolution: "Ücretsiz yıkama yapıldı" },
      });
    }
  );
});

describe("the prim periods", () => {
  it(
    "computes, approves, pays and prints the periods",
    { timeout: 30_000 },
    async () => {
      let warnings: unknown[] = [];
      const bridge = fakeBridge(
        {
          "commission.period.list": ok([
            {
              id: "p1",
              version: 1,
              label: "Ocak",
              status: "open",
              totalAmount: 0,
            },
            {
              id: "p2",
              version: 3,
              label: "Aralık",
              status: "computed",
              totalAmount: 15_433,
            },
            {
              id: "p3",
              version: 4,
              label: "Kasım",
              status: "approved",
              totalAmount: 380_000,
            },
            {
              id: "p4",
              version: 5,
              label: "Ekim",
              status: "eski",
              totalAmount: 1,
            },
          ]),
          "commission.period.compute": (input) => ({
            ok: true,
            value: {
              period: {
                label: (input as { label?: string }).label ?? "Yeniden",
                totalAmount: 400_000,
              },
              warnings,
            },
          }),
          "commission.period.approve": ok({}),
          "commission.period.markPaid": no("Dönem onaylı değil."),
        },
        { "outputs:print": () => ({ printed: true, error: null }) }
      );
      render(<Commission bridge={bridge} />);
      // The periods in a table of their own: name, state, total and their steps (audit E28).
      const periods = await screen.findByRole(
        "table",
        { name: "Prim dönemleri" },
        WAIT
      );
      const rowOf = (label: string) =>
        within(periods).getByText(label).closest("tr") as HTMLElement;
      expect(await within(periods).findByText("Aralık", {}, WAIT)).toBeTruthy();
      expect(within(rowOf("Aralık")).getByText("Hesaplandı")).toBeTruthy();
      expect(within(rowOf("Ekim")).getByText("eski")).toBeTruthy();
      fireEvent.change(screen.getByLabelText("İlk gün"), {
        target: { value: "2027-02-01" },
      });
      fireEvent.change(screen.getByLabelText("Son gün"), {
        target: { value: "2027-02-28" },
      });
      fireEvent.change(screen.getByLabelText("Dönem adı"), {
        target: { value: "Şubat" },
      });
      fireEvent.click(screen.getByText("Hesapla"));
      expect(
        await screen.findByText(/^Şubat hesaplandı: 4\.000,00 TL\.$/, {}, WAIT)
      ).toBeTruthy();
      warnings = [{}];
      fireEvent.click(screen.getAllByText("Yeniden hesapla")[0] as HTMLElement);
      expect(
        await screen.findByText(
          /^Yeniden hesaplandı: 4\.000,00 TL \(1 satır kurala uymadı\)\.$/,
          {},
          WAIT
        )
      ).toBeTruthy();
      fireEvent.click(screen.getByText("Onayla"));
      expect(
        await screen.findByText("Aralık onaylandı.", {}, WAIT)
      ).toBeTruthy();
      fireEvent.click(screen.getByText("Ödendi"));
      expect(
        await screen.findByText("Dönem onaylı değil.", {}, WAIT)
      ).toBeTruthy();
      fireEvent.click(within(rowOf("Kasım")).getByText("Dökümü yazdır"));
      expect(bridge.invoke).toHaveBeenCalledWith("outputs:print", {
        output: "commission-statement",
        record: "p3",
      });
      expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
        channel: "commission.period.compute",
        input: { startsOn: "2027-02-01", endsOn: "2027-02-28", label: "Şubat" },
      });
      fireEvent.change(screen.getByLabelText("Dönem adı"), {
        target: { value: "" },
      });
      fireEvent.click(screen.getByText("Hesapla"));
      expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
        channel: "commission.period.compute",
        input: { startsOn: "2027-02-01", endsOn: "2027-02-28" },
      });
      expect(
        await screen.findByTestId("service-commission-rules", {}, WAIT)
      ).toBeTruthy();
    }
  );
});

describe("the stage staff", () => {
  it(
    "reads a work order's stages, picks their staff and saves them",
    { timeout: 30_000 },
    async () => {
      const stages = [
        { stage: "kabul", label: "Kabul", employees: ["e1"] },
        { stage: "onarim", label: "Onarım", employees: [] },
      ];
      const bridge = fakeBridge({
        "commission.period.list": ok([]),
        "staff.employee:list": rows([
          { id: "e1", name: "Usta A" },
          { id: "e2", name: "Usta B" },
        ]),
        "commission.stageWork.get": (input) =>
          (input as { workOrder: string }).workOrder === "IE000001"
            ? {
                ok: true,
                value: { workOrder: { id: "w1", code: "IE000001" }, stages },
              }
            : { ok: false, message: "Kayıt bulunamadı." },
        "commission.stageWork.save": (input) => ({
          ok: true,
          value: {
            workOrder: { id: "w1", code: "IE000001" },
            stages: (
              input as { stages: { stage: string; employees: string[] }[] }
            ).stages.map((stage, index) => ({
              ...stage,
              label: stages[index]?.label,
            })),
          },
        }),
      });
      render(<Commission bridge={bridge} />);
      // A panel of its own, titled, its buttons in its foot (audit E28).
      const panel = screen.getByTestId("stage-work");
      expect(
        within(panel).getByRole("heading", { name: "Aşama çalışanları" })
      ).toBeTruthy();
      fireEvent.change(within(panel).getByLabelText("İş emri no"), {
        target: { value: "IE999999" },
      });
      fireEvent.click(within(panel).getByText("Aşamaları getir"));
      expect(
        await within(panel).findByText("Kayıt bulunamadı.", {}, WAIT)
      ).toBeTruthy();
      fireEvent.change(within(panel).getByLabelText("İş emri no"), {
        target: { value: " IE000001 " },
      });
      fireEvent.click(within(panel).getByText("Aşamaları getir"));
      expect(
        await within(panel).findByText("IE000001: 2 aşama.", {}, WAIT)
      ).toBeTruthy();
      const repair = within(panel).getByRole("group", { name: "Onarım" });
      fireEvent.click(within(repair).getByText("Usta B"));
      fireEvent.click(within(panel).getByText("Aşama çalışanlarını kaydet"));
      expect(
        await within(panel).findByText(
          "IE000001 aşama çalışanları kaydedildi.",
          {},
          WAIT
        )
      ).toBeTruthy();
      expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
        channel: "commission.stageWork.save",
        input: {
          workOrder: "w1",
          stages: [
            { stage: "kabul", employees: ["e1"] },
            { stage: "onarim", employees: ["e2"] },
          ],
        },
      });
    }
  );
});

const LAYOUT = {
  name: "Servis Host",
  mark: "SH",
  modules: [],
  addons: ["sms"],
  groups: [
    {
      id: "daily",
      label: "Günlük",
      items: [
        { id: "dashboard", label: "Pano" },
        { id: "recalls", label: "Hatırlatma" },
        { id: "feedback", label: "Memnuniyet ve şikâyet" },
        { id: "commission", label: "Prim" },
      ],
    },
  ],
  tour: [
    {
      id: "dashboard",
      screen: "dashboard",
      title: "Pano durağı",
      text: "Günün özeti.",
    },
    {
      id: "recalls",
      screen: "recalls",
      title: "Hatırlatma durağı",
      text: "Bakımı yaklaşanlar.",
    },
  ],
};

const shellBridge = (
  layout: unknown,
  sample: () => unknown = ok({ rows: 25 })
) =>
  fakeBridge(
    {
      "sample.status": sample,
      "dashboard.tiles": ok({
        figures: [
          {
            id: "recall.listed",
            title: "Hatırlatılacak",
            description: null,
            link: "recalls",
            result: {
              status: "ok",
              rows: [{ key: "0", values: { count: 4 } }],
            },
          },
        ],
        today: [],
        attention: [],
      }),
      "commission.period.list": ok([]),
    },
    { "service:layout": () => layout }
  );

describe("the shell's follow-up screens and its tour", () => {
  it(
    "opens the tour once on a first start with sample data and walks its stops",
    { timeout: 30_000 },
    async () => {
      render(
        <ServiceShell subscription={SUBSCRIBED} bridge={shellBridge(LAYOUT)} />
      );
      const tour = await screen.findByRole("dialog", {}, WAIT);
      expect(within(tour).getByText("Pano durağı")).toBeTruthy();
      fireEvent.click(within(tour).getByText("İleri"));
      expect(
        await screen.findByText("Hatırlatma durağı", {}, WAIT)
      ).toBeTruthy();
      expect(
        await screen.findByTestId("service-recalls", {}, WAIT)
      ).toBeTruthy();
      expect(screen.getByLabelText("Davet kampanyası")).toBeTruthy();
      fireEvent.click(screen.getByText("Turu geç"));
      expect(window.localStorage.getItem("service.tour.seen")).toBe("1");
      fireEvent.click(
        screen.getAllByText("Memnuniyet ve şikâyet")[0] as HTMLElement
      );
      expect(
        await screen.findByTestId("service-feedback", {}, WAIT)
      ).toBeTruthy();
      fireEvent.click(screen.getAllByText("Prim")[0] as HTMLElement);
      expect(
        await screen.findByTestId("service-commission-rules", {}, WAIT)
      ).toBeTruthy();
      fireEvent.click(screen.getAllByText("Pano")[0] as HTMLElement);
      fireEvent.click(
        await screen.findByText("Hatırlatılacak", { selector: "button" }, WAIT)
      );
      expect(screen.getByText("Tara")).toBeTruthy();
    }
  );

  it(
    "does not open the tour by itself once seen, without sample data or tour; the palette opens it",
    { timeout: 30_000 },
    async () => {
      window.localStorage.setItem("service.tour.seen", "1");
      const { unmount } = render(
        <ServiceShell subscription={SUBSCRIBED} bridge={shellBridge(LAYOUT)} />
      );
      await screen.findByTestId("dashboard", {}, WAIT);
      expect(screen.queryByRole("dialog")).toBeNull();
      fireEvent.click(screen.getByRole("button", { name: /komut/i }));
      fireEvent.click(
        within(await screen.findByRole("dialog", {}, WAIT)).getByText(
          "Turu başlat"
        )
      );
      expect(await screen.findByText("Pano durağı", {}, WAIT)).toBeTruthy();
      unmount();
      window.localStorage.clear();

      const empty = shellBridge(LAYOUT, ok({ rows: 0 }));
      const second = render(
        <ServiceShell subscription={SUBSCRIBED} bridge={empty} />
      );
      await screen.findByTestId("dashboard", {}, WAIT);
      // The shell reads the first-run state before the sample state; wait for the read rather
      // than assume it already happened when the dashboard draws (slow runners).
      await waitFor(
        () =>
          expect(empty.invoke).toHaveBeenCalledWith("service:invoke", {
            channel: "sample.status",
            input: {},
          }),
        WAIT
      );
      expect(screen.queryByRole("dialog")).toBeNull();
      second.unmount();

      const refused = shellBridge(LAYOUT, no("Okunamadı."));
      const third = render(
        <ServiceShell subscription={SUBSCRIBED} bridge={refused} />
      );
      await screen.findByTestId("dashboard", {}, WAIT);
      expect(screen.queryByRole("dialog")).toBeNull();
      third.unmount();

      const none = shellBridge({ ...LAYOUT, tour: [] });
      render(<ServiceShell subscription={SUBSCRIBED} bridge={none} />);
      await screen.findByTestId("dashboard", {}, WAIT);
      fireEvent.click(screen.getByRole("button", { name: /komut/i }));
      fireEvent.click(
        within(await screen.findByRole("dialog", {}, WAIT)).getByText(
          "Turu başlat"
        )
      );
      expect(screen.queryByText("Pano durağı")).toBeNull();
      expect(none.invoke).not.toHaveBeenCalledWith("service:invoke", {
        channel: "sample.status",
        input: {},
      });
    }
  );

  it(
    "opens the tour where the page's storage is blocked",
    { timeout: 30_000 },
    async () => {
      vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new Error("blocked");
      });
      render(
        <ServiceShell subscription={SUBSCRIBED} bridge={shellBridge(LAYOUT)} />
      );
      const tour = await screen.findByRole("dialog", {}, WAIT);
      fireEvent.click(within(tour).getByText("Turu geç"));
      expect(screen.queryByText("Pano durağı")).toBeNull();
    }
  );
});
