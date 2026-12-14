import { fireEvent, render, screen } from "@testing-library/react";
import {
  Reports,
  ServiceShell,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SUBSCRIBED } from "../support/subscription";

type Answer = (input: unknown) => unknown;

/** main's channels and the data process's operations behind `service:invoke`. */
const fakeBridge = (
  operations: Record<string, Answer>,
  main: Record<string, Answer> = {}
) => {
  const invoke = vi.fn(async (channel: string, input?: unknown) => {
    if (channel === "service:invoke") {
      const { channel: op, input: given } = input as {
        channel: string;
        input: unknown;
      };
      return (operations[op] as Answer)(given);
    }
    return (main[channel] as Answer)(input);
  });
  return { invoke } satisfies ServiceBridge;
};

const GROUPS = [
  {
    module: "workorder",
    label: "İş emri",
    reports: [
      {
        id: "service.r02",
        title: "Açık işler",
        description: "Bitmemiş iş emirleri.",
        code: "R02",
      },
      {
        id: "service.r16",
        title: "İş emri kârlılığı",
        description: null,
        code: "R16",
      },
    ],
  },
];

/** R02 as `dashboard.report.get` answers it: its view without the SQL. */
const OPENED = {
  definition: {
    id: "service.r02",
    title: "Açık işler",
    description: "Bitmemiş iş emirleri.",
    group: "workorder",
    restricted: "service.workorder.read",
    rowKey: "id",
    columns: [
      { key: "code", label: "İş emri", kind: "code", sort: true },
      { key: "gross", label: "Tutar", kind: "money", total: "sum" },
    ],
    filters: [
      { key: "type", label: "İş türü", type: "choice", column: "type_id" },
    ],
    sort: { key: "code", direction: "asc" },
  },
  granted: ["service.workorder.read"],
  today: "2026-12-13",
  timeZone: "Europe/Istanbul",
  options: { type: [{ value: "t1", label: "Mekanik" }] },
};

const PAGE = {
  rows: [{ key: "w1", values: { code: "IE000001", gross: 18_500 } }],
  next: null,
  total: 1,
  totals: { gross: { value: 18_500 } },
};

afterEach(() => {
  vi.restoreAllMocks();
});

describe("Reports: the report catalogue and one report on screen", () => {
  it("lists the reports by module, opens one, writes its file and prints it", async () => {
    const pageOf = vi.fn(() => ({ ok: true, value: PAGE }));
    const excel = vi.fn<Answer>(() => ({
      fileName: "Açık işler.xlsx",
      error: null,
    }));
    const print = vi.fn<Answer>(() => ({ printed: true, error: null }));
    const bridge = fakeBridge(
      {
        "dashboard.report.list": () => ({ ok: true, value: GROUPS }),
        "dashboard.report.get": () => ({ ok: true, value: OPENED }),
        "dashboard.report.page": pageOf,
      },
      { "outputs:excel": excel, "outputs:print": print }
    );
    render(<Reports bridge={bridge} />);
    // The page's title, the reports by name with their module, no inner code (audit N18).
    expect(
      await screen.findByRole("heading", { name: "Raporlar" })
    ).toBeTruthy();
    expect((await screen.findAllByText("Açık işler")).length).toBeGreaterThan(
      0
    );
    expect(screen.getAllByText("İş emri").length).toBeGreaterThan(0);
    expect(screen.queryByText(/R02/)).toBeNull();
    fireEvent.doubleClick(screen.getAllByText("Açık işler")[0] as HTMLElement);
    expect(await screen.findByText("Bitmemiş iş emirleri.")).toBeTruthy();
    const open = screen.getByRole("button", { name: "Raporu aç" });
    expect(open.className).toMatch(/primary/i);
    fireEvent.click(open);
    expect(await screen.findByText("IE000001")).toBeTruthy();
    expect(pageOf).toHaveBeenCalledWith(
      expect.objectContaining({ id: "service.r02" })
    );

    fireEvent.keyDown(window, { key: "e", metaKey: true });
    await vi.waitFor(() => expect(excel).toHaveBeenCalled());
    expect(excel.mock.calls[0]?.[0]).toMatchObject({
      output: "report",
      record: "service.r02",
      params: { format: "xlsx", columns: ["code", "gross"] },
    });
    fireEvent.keyDown(window, { key: "p", metaKey: true });
    await vi.waitFor(() => expect(print).toHaveBeenCalled());
    expect(print.mock.calls[0]?.[0]).toMatchObject({
      output: "report",
      record: "service.r02",
      params: { request: { cursor: null } },
    });

    // The way back is a secondary button.
    const back = screen.getByRole("button", { name: "Raporlar" });
    expect(back.className).not.toMatch(/primary/i);
    fireEvent.click(back);
    expect(
      (await screen.findAllByText("İş emri kârlılığı")).length
    ).toBeGreaterThan(0);
    fireEvent.doubleClick(
      screen.getAllByText("İş emri kârlılığı")[0] as HTMLElement
    );
    expect(
      await screen.findByRole("button", { name: "Raporu aç" })
    ).toBeTruthy();
  });

  it("says why a report or the list could not be read; a main refusal is its sentence", async () => {
    const failing = fakeBridge(
      {
        "dashboard.report.list": () => ({ ok: true, value: [] }),
        "dashboard.report.get": () => ({
          ok: false,
          message: "Bu raporu görme yetkiniz yok.",
        }),
      },
      {}
    );
    const { unmount } = render(
      <Reports bridge={failing} report="service.r16" />
    );
    expect(
      await screen.findByText(/Bu raporu görme yetkiniz yok\./)
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Raporlar" }));
    expect(
      await screen.findByText("Görebileceğiniz bir rapor yok")
    ).toBeTruthy();
    unmount();

    const refused = fakeBridge({
      "dashboard.report.list": () => ({ ok: false, message: "Modül kapalı." }),
    });
    const second = render(<Reports bridge={refused} />);
    expect(await screen.findByText(/Modül kapalı\./)).toBeTruthy();
    second.unmount();

    const excel = vi.fn(() => ({
      fileName: null,
      error: "Klasöre yazılamadı.",
    }));
    const bridge = fakeBridge(
      {
        "dashboard.report.get": () => ({ ok: true, value: OPENED }),
        "dashboard.report.page": () => ({ ok: true, value: PAGE }),
        "dashboard.report.list": () => ({ ok: true, value: GROUPS }),
      },
      { "outputs:excel": excel }
    );
    render(<Reports bridge={bridge} report="service.r02" />);
    expect(await screen.findByText("IE000001")).toBeTruthy();
    // The refusal goes back to the view as a failed export (its notice is ui's toast).
    fireEvent.keyDown(window, { key: "e", metaKey: true });
    await vi.waitFor(() => expect(excel).toHaveBeenCalled());
  });

  it("opens a report from a dashboard tile's link, and a screen from another", async () => {
    const tile = (id: string, link: string) => ({
      id,
      title: id === "open" ? "Açık iş emirleri" : "Bugünkü tahsilat",
      description: null,
      link,
      place: "figure",
      result: { status: "ok", rows: [{ key: "1", values: { count: 3 } }] },
    });
    const bridge = fakeBridge(
      {
        "sample.status": () => ({ ok: true, value: { rows: 0 } }),
        "dashboard.tiles": () => ({
          ok: true,
          value: {
            figures: [
              tile("open", "reports/service.r02"),
              tile("cash", "cash-close"),
            ],
            today: [],
            attention: [],
          },
        }),
        "dashboard.report.get": () => ({ ok: true, value: OPENED }),
        "dashboard.report.page": () => ({ ok: true, value: PAGE }),
        "billing.cashSession.current": () => ({ ok: true, value: null }),
        "dashboard.report.list": () => ({ ok: true, value: GROUPS }),
      },
      {
        "service:layout": () => ({
          name: "Servis",
          mark: "SV",
          groups: [
            {
              id: "daily",
              label: "Günlük",
              items: [
                { id: "dashboard", label: "Pano" },
                { id: "reports", label: "Raporlar" },
                { id: "cash-close", label: "Kasa kapanışı" },
              ],
            },
          ],
          addons: [],
          tour: [],
        }),
      }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    fireEvent.click(
      await screen.findByText("Açık iş emirleri", { selector: "button" })
    );
    expect(await screen.findByText("IE000001")).toBeTruthy();
    fireEvent.click(screen.getAllByText("Pano")[0] as HTMLElement);
    fireEvent.click(
      await screen.findByText("Bugünkü tahsilat", { selector: "button" })
    );
    await vi.waitFor(() =>
      expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
        channel: "billing.cashSession.current",
        input: expect.anything(),
      })
    );
    // The sidebar's section opens the catalogue.
    fireEvent.click(screen.getAllByText("Raporlar")[0] as HTMLElement);
    expect(
      (await screen.findAllByText("İş emri kârlılığı")).length
    ).toBeGreaterThan(0);
  });
});
