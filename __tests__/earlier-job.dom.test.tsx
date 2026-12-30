import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { EarlierRecordsSettings } from "../lib/react/pages/earlier-records";
import { CustomersPage } from "../lib/react/pages/customers";
import { MaintenancePage } from "../lib/react/pages/maintenance";
import { PrimRulesSection } from "../lib/react/pages/prim-rules";
import { TodayPage } from "../lib/react/pages/today";
import { WorkOrderPage } from "../lib/react/pages/work-order";
import { EARLIER_NOW, earlierOf, withEarlier } from "./support/earlier";
import { SLOW, valueOf } from "./support/world";

// The frame around a program's screens: its updates and licence are other packages' screens.
vi.mock("@handijitcom/electron/renderer", () => ({
  syncTheme: () => () => undefined,
  onThemeChange: () => () => undefined,
  getTheme: () => new Promise(() => undefined),
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  updateClient: {},
}));
vi.mock("@handijitcom/electron/update-ui", () => ({
  UpdateGate: ({ children }: { children: ReactNode }) => children,
  UpdateBanner: () => null,
}));
vi.mock("@handijitcom/license/react", () => ({
  LicenseGate: ({ children }: { children: ReactNode }) => children,
  LicenseBanner: () => null,
  LicenseSettings: () => null,
  useLicense: () => ({ status: "active" }),
}));

const PROFILE = defineServiceProgram({
  sector: "test",
  terms: { object: "Araç" },
  menu: ["today", "work-orders", "customers", "staff", "reports"],

  customerTabs: ["customers", "recalls"],
  modules: [],
});

const { jobs } = earlierOf("14.5.2");
const job = (name: string): string => jobs[name] as string;
let world: TestWorld;
let clock = EARLIER_NOW;
/** What `core.earlierFile` answers in place of the world, and what was opened. */
let beside: object | null = null;
let opened: unknown[] = [];
beforeAll(() => {
  world = withEarlier("14.5.2", (file) =>
    createTestWorld({ now: () => clock, file })
  );
}, SLOW);
afterAll(() => {
  world.close();
});
beforeEach(() => {
  beside = null;
  opened = [];
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
});
afterEach(cleanup);

/** A screen over the world's own channels, in the program's frame. */
const show = (screenOf: ReactElement): void => {
  const answer = (channel: string, input: unknown): unknown => {
    if (channel === "core.earlierFile") return { ok: true, value: beside };
    if (channel === "core.earlierFile.open") {
      opened.push(input);
      return { ok: true, value: true };
    }
    return world.call(channel, input);
  };
  const bridge = {
    invoke: (
      channel: string,
      input: { channel: string; input: unknown }
    ): Promise<unknown> =>
      Promise.resolve(
        channel === "program:invoke"
          ? answer(input.channel, input.input)
          : channel === "program:info"
            ? { name: "Program", version: "1.0.0", readOnly: false }
            : channel === "encryption:state"
              ? { status: "off" }
              : []
      ),
  };
  render(
    <ProgramFrame
      name="Program"
      glyph={"wrench" as never}
      bridge={bridge as never}
      initial={{ view: "today" } as never}
      items={[]}
      settings={
        { id: "settings", route: { view: "settings" }, icon: null } as never
      }
      help={[]}
      helpScreenOf={() => "parts" as never}
    >
      {() => (
        <ServiceProvider bridge={bridge as never} profile={PROFILE}>
          {screenOf}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};
const press = async (
  role: "button" | "tab" | "combobox" | "option",
  name: RegExp | string
): Promise<void> => {
  const at = await screen.findByRole(role, { name });
  await act(async () => {
    fireEvent.click(at);
    await Promise.resolve();
  });
};
const staffOf = (workOrder: string): Set<string> =>
  new Set(
    valueOf<{ lines: { employeeId: string | null }[] }>(
      world.call("workorder.line.list", { workOrder })
    ).lines.flatMap((line) => line.employeeId ?? [])
  );

describe("a job of an earlier version on the screen", () => {
  it(
    "is handed over or opened again when its work had ended",
    async () => {
      show(<WorkOrderPage id={job("ready")} />);
      await screen.findByRole("button", { name: "Teslim et" });
      expect(screen.queryByTestId("add-part")).toBeNull();
      await press("button", "Diğer işlemler");
      await screen.findByRole("menuitem", { name: "Yeniden aç" });
    },
    SLOW
  );

  it(
    "says its note among its particulars",
    async () => {
      show(<WorkOrderPage id={job("answered")} />);
      const note = await screen.findByRole<HTMLTextAreaElement>("textbox", {
        name: "İş notu",
      });
      expect(note.value).toMatch(/Pahalı/u);
    },
    SLOW
  );

  it(
    "says that its deposit was counted to another debt of the customer",
    async () => {
      const [{ id }] = world.read<{ id: string }>(
        "SELECT id FROM workorder_work_order WHERE code = 'IE000017'"
      ) as [{ id: string }];
      show(<WorkOrderPage id={id} />);
      const taken = await screen.findByRole("button", {
        name: "Alınan ödemeler: 0,00 TL",
      });
      await act(async () => {
        fireEvent.click(taken);
        await Promise.resolve();
      });
      await screen.findByText(
        "Bunun 500,00 TL kadarı müşterinin başka bir borcuna sayıldı."
      );
    },
    SLOW
  );

  it(
    "names every staff member, and asks before one takes all the rows",
    async () => {
      const workOrder = job("many");
      show(<WorkOrderPage id={workOrder} />);
      await waitFor(() =>
        expect(
          screen.getByRole("combobox", { name: /Usta|Personel/u }).textContent
        ).toContain("Ali Usta, Veli Usta, Cem Usta")
      );
      const choose = async (): Promise<void> => {
        await press("combobox", /Usta|Personel/u);
        await press("option", "Veli Usta");
        await screen.findByText(/satırları ayrı kişilerde/u);
      };
      await choose();
      await press("button", "Vazgeç");
      expect(staffOf(workOrder).size).toBe(3);
      await choose();
      await press("button", "Satırları geçir");
      await waitFor(() => expect(staffOf(workOrder).size).toBe(1));
    },
    SLOW
  );

  it(
    "takes a picked part at the price without its VAT, as its other rows are",
    async () => {
      const workOrder = job("open");
      show(<WorkOrderPage id={workOrder} />);
      const add = await screen.findByTestId("add-part");
      await act(async () => {
        fireEvent.click(add);
        await Promise.resolve();
      });
      fireEvent.change(await screen.findByPlaceholderText("Parça seçin"), {
        target: { value: "Balata" },
      });
      // The card, beside what was typed as it is.
      const [option] = (await screen.findAllByRole("option", {
        name: /Balata/u,
        hidden: true,
      })) as [HTMLElement];
      expect(option.textContent).toContain("Stokta");
      await act(async () => {
        fireEvent.click(option);
        await Promise.resolve();
      });
      await act(async () => {
        const at = document.activeElement as HTMLElement;
        fireEvent.pointerDown(document.body);
        at.blur();
        fireEvent.click(document.body);
        await Promise.resolve();
      });
      await waitFor(() =>
        expect(
          valueOf<{ lines: { description: string; unitPrice: number }[] }>(
            world.call("workorder.line.list", { workOrder })
          ).lines.filter(({ description }) => description === "Balata")
        ).toContainEqual(expect.objectContaining({ unitPrice: 2_345_678 }))
      );
    },
    SLOW
  );

  it(
    "calls for a deferred work on its day and takes it off both lists",
    async () => {
      clock = Date.parse("2026-12-22T07:00:00.000Z");
      try {
        show(<MaintenancePage />);
        await screen.findByText("Ertelenen iş: Rot değişimi");
        const row = (): HTMLElement =>
          screen
            .getByText("Ertelenen iş: Rot değişimi")
            .closest("tr") as HTMLElement;
        // Nothing defers it again.
        await press("button", /^Diğer işlemler, /u);
        expect(
          screen.getAllByRole("menuitem").map((item) => item.textContent)
        ).toEqual(["Listeden kaldır"]);
        fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" });
        fireEvent.click(within(row()).getByRole("button", { name: "Aradım" }));
        await waitFor(() => expect(row().textContent).toContain("22.12.2026"));
        cleanup();
        show(<CustomersPage tab="recalls" />);
        await screen.findByText(/Ertelenen iş: Rot değişimi/u);
        await press("button", "Listeden kaldır");
        await waitFor(() =>
          expect(
            screen.queryByRole("button", { name: "Listeden kaldır" })
          ).toBeNull()
        );
        cleanup();
        show(<MaintenancePage />);
        await screen.findByTestId("maintenance");
        await waitFor(() =>
          expect(screen.queryByText("Ertelenen iş: Rot değişimi")).toBeNull()
        );
      } finally {
        clock = EARLIER_NOW;
      }
    },
    SLOW
  );

  it(
    "keeps its hourly and stage share rules, said to be for the earlier jobs",
    async () => {
      show(<PrimRulesSection />);
      await screen.findByText("Saatlik · yalnız eski işler");
      await screen.findByText("Aşama payı · yalnız eski işler");
      await screen.findByText(/Yeni işler için yeni bir kural ekleyin/u);
    },
    SLOW
  );
});

describe("a file beside the open one", () => {
  const facts = (customers: number, jobsOf: number, lastAt: string) => ({
    customers,
    jobs: jobsOf,
    lastAt,
    isUsed: true,
    madeAt: null,
  });

  it(
    "is told on Bugün and in the settings, and opened after a question",
    async () => {
      beside = {
        file: "data.sqlite.eski-surum-20261224-090507",
        earlier: facts(1204, 356, "2026-12-23T12:00:00.000Z"),
        current: facts(2, 3, "2026-12-25T12:00:00.000Z"),
      };
      show(<TodayPage />);
      await screen.findByText(/Önceki sürümün kayıtları duruyor/u);
      cleanup();
      show(<EarlierRecordsSettings />);
      await screen.findByText(
        /1\.204 müşteri, 356 iş emri, son kayıt 23\.12\.2026.*2 müşteri, 3 iş emri, son kayıt 25\.12\.2026/u
      );
      await press("button", "Önceki kayıtlara geç");
      await screen.findByText(/İki dosya birleştirilmez/u);
      expect(opened).toEqual([]);
      const [confirm] = screen
        .getAllByRole("button", { name: "Önceki kayıtlara geç" })
        .slice(-1) as [HTMLElement];
      fireEvent.click(confirm);
      await waitFor(() =>
        expect(opened).toEqual([
          { file: "data.sqlite.eski-surum-20261224-090507" },
        ])
      );
    },
    SLOW
  );

  it(
    "is said nowhere while there is none",
    async () => {
      show(
        <>
          <EarlierRecordsSettings />
          <p>Hazır</p>
        </>
      );
      await screen.findByText("Hazır");
      expect(screen.queryByText("Önceki dosya")).toBeNull();
    },
    SLOW
  );
});
