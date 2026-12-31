import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { CallsPage } from "../lib/react/pages/calls";
import { ContractDialog, ContractsTab } from "../lib/react/pages/contracts";
import { DayPlanPage } from "../lib/react/pages/day-plan";
import { InvoiceDialog } from "../lib/react/pages/invoice-recipients";
import { PersonnelPage } from "../lib/react/pages/personnel";
import { QuotePage } from "../lib/react/pages/quotes";
import { ServiceSettingsPage } from "../lib/react/pages/settings";
import { DeliveryDialog } from "../lib/react/pages/work-order-dialogs";
import { deliver, save, setLabour, SLOW, valueOf } from "./support/world";

/**
 * What a form was filled with from one read is never saved with another choice: the caller, the
 * customer, the month or the person before it (`useLoad` keeps the last answer on the screen).
 */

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

const NOW = "2026-12-14T09:00:00.000Z";

let world: TestWorld;
/** What the program was asked, in order. */
let asked: { channel: string; input: Record<string, unknown> }[];
/** What a channel does before it answers: waits, or fails. */
let before: Map<string, (input: unknown) => Promise<void>>;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ["Date"] });
  world = createTestWorld({ now: () => Date.now() });
  asked = [];
  before = new Map();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
});
afterEach(() => {
  vi.useRealTimers();
  world.close();
});

const fails = (channel: string): void =>
  void before.set(channel, () => Promise.reject(new Error("cut")));
/** The channel's answers wait until the returned function lets them go. */
const holds = (channel: string): (() => Promise<void>) => {
  let open = (): void => undefined;
  const gate = new Promise<void>((done) => {
    open = done;
  });
  before.set(channel, () => gate);
  return () =>
    act(async () => {
      open();
      before.delete(channel);
      await new Promise((done) => setTimeout(done, 50));
    });
};
const sent = (channel: string): Record<string, unknown>[] =>
  asked.filter((each) => each.channel === channel).map(({ input }) => input);

const show = async (
  screenOf: ReactElement,
  profile: Record<string, unknown> = {}
): Promise<void> => {
  const bridge = {
    invoke: async (
      channel: string,
      input: { channel: string; input: Record<string, unknown> }
    ): Promise<unknown> => {
      if (channel !== "program:invoke")
        return channel === "program:info"
          ? { name: "Program", version: "1.0.0", readOnly: false }
          : channel === "encryption:state"
            ? { status: "off" }
            : [];
      asked.push(input);
      await before.get(input.channel)?.(input.input);
      return world.call(input.channel, input.input);
    },
  };
  await act(async () => {
    render(
      <ProgramFrame
        name="Program"
        glyph={"wrench" as never}
        bridge={bridge as never}
        initial={{ view: "calls" } as never}
        items={[]}
        settings={
          { id: "settings", route: { view: "settings" }, icon: null } as never
        }
        help={[]}
        helpScreenOf={() => "parts" as never}
      >
        {() => (
          <ServiceProvider
            bridge={bridge as never}
            profile={
              {
                sector: "x",
                terms: { object: "Cihaz", resource: "Usta" },
                menu: ["calls", "personnel"],
                customerTabs: [],
                modules: ["catalog", "parts", "party", "personnel"],
                ...profile,
              } as never
            }
          >
            {screenOf}
          </ServiceProvider>
        )}
      </ProgramFrame>
    );
    await Promise.resolve();
  });
};
const rest = (): Promise<void> =>
  act(() => new Promise<void>((done) => setTimeout(done, 100)));
const click = (element: HTMLElement): Promise<void> =>
  act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
const type = (name: RegExp, value: string): void =>
  void fireEvent.change(screen.getByRole("textbox", { name }), {
    target: { value },
  });
const textOf = (name: RegExp): string =>
  screen.getByRole<HTMLInputElement>("textbox", { name }).value;
const dialog = (): HTMLElement => screen.getByRole("dialog");
/** Enter in a field: the form is sent as it is, no field is left. */
const enter = (): Promise<void> =>
  act(async () => {
    fireEvent.submit(dialog().querySelector("form") as HTMLFormElement);
    await new Promise((done) => setTimeout(done, 100));
  });
const pick = async (field: RegExp, option: RegExp): Promise<void> => {
  await click(screen.getByRole("combobox", { name: field }));
  await click(await screen.findByRole("option", { name: option }));
};
const customer = (name: string, phone?: string, address?: string): string => {
  const { id } = save(world, "party.account", {
    name,
    kind: "individual",
    ...(phone === undefined ? {} : { phone }),
    ...(address === undefined ? {} : { address }),
  });
  return id;
};
const lira = (amount: number): number => amount * 100;

describe("Yeni çağrı", () => {
  const NAME = /^Ad(?!res|,)/u;
  const A = "0532 111 11 11";
  const B = "0532 222 22 22";
  let ayse: string;
  let burak: string;
  beforeEach(() => {
    ayse = customer("Ayşe Yılmaz", A);
    burak = customer("Burak Demir", B);
  });
  const open = async (): Promise<void> => {
    await show(<CallsPage />);
    await click(
      (await screen.findAllByRole("button", { name: /Yeni/u }))[0] as never
    );
    await rest();
    type(/^Telefon/u, A);
    fireEvent.blur(screen.getByRole("textbox", { name: /^Telefon/u }));
    await waitFor(() => expect(textOf(NAME)).toBe("Ayşe Yılmaz"));
    type(/^Şikâyet/u, "Isıtmıyor");
  };
  const calls = (): Record<string, unknown>[] =>
    world.read("SELECT account_id, caller_name FROM service_request");

  it(
    "saved by Enter in the phone's field is the new phone's caller, not the last one's",
    async () => {
      await open();
      type(/^Telefon/u, B);
      await enter();
      expect(calls()).toEqual([
        { account_id: burak, caller_name: "Burak Demir" },
      ]);
    },
    SLOW
  );

  it(
    "takes the next caller's name for the last one's, and keeps a name typed by hand",
    async () => {
      await open();
      type(/^Telefon/u, B);
      fireEvent.blur(screen.getByRole("textbox", { name: /^Telefon/u }));
      await waitFor(() => expect(textOf(NAME)).toBe("Burak Demir"));
      type(NAME, "Burak'ın eşi");
      type(/^Telefon/u, A);
      await enter();
      // Another name on Ayşe's phone is asked about, not taken for somebody else.
      await click(
        await screen.findByRole("button", { name: "Evet, aynı kişi" })
      );
      await rest();
      expect(calls()).toEqual([
        { account_id: ayse, caller_name: "Burak'ın eşi" },
      ]);
    },
    SLOW
  );

  it(
    "leaves no name of the last caller under a phone nobody has",
    async () => {
      await open();
      type(/^Telefon/u, "0532 333 33 33");
      fireEvent.blur(screen.getByRole("textbox", { name: /^Telefon/u }));
      await waitFor(() => expect(textOf(NAME)).toBe(""));
      await enter();
      expect(calls()).toEqual([]);
    },
    SLOW
  );
});

describe("Ödeme yap", () => {
  it(
    "offers a salary payment the chosen person's own amount, never the last one's",
    async () => {
      const staff = (name: string, salary: number): string =>
        valueOf<{ id: string }>(
          world.call("personnel.staff.create", {
            name,
            hiredOn: "2026-12-01",
            salary,
            isPlanned: true,
          })
        ).id;
      staff("Ali Usta", lira(30_000));
      staff("Veli Usta", 0);
      await show(<PersonnelPage />);
      await click(await screen.findByRole("button", { name: /Ödeme yap/u }));
      await rest();
      await click(within(dialog()).getByText("Maaş ödemesi"));
      await pick(/^Kişi|^Personel/u, /Ali Usta/u);
      await waitFor(() => expect(textOf(/^Tutar/u)).toBe("30.000,00"));
      await pick(/^Kişi|^Personel/u, /Veli Usta/u);
      await waitFor(() => expect(textOf(/^Tutar/u)).toBe(""));
      await enter();
      expect(sent("personnel.payment.record")).toEqual([]);
    },
    SLOW
  );
});

describe("A quote's line", () => {
  it(
    "keeps no price of the last card picked under one without a price",
    async () => {
      const card = (name: string, sale_price?: number): void =>
        void save(world, "catalog.product", {
          name,
          kind: "stock",
          ...(sale_price === undefined ? {} : { sale_price }),
        });
      card("Pompa", 5_000_000);
      card("Conta");
      const quote = valueOf<{ id: string }>(
        world.call("sales.quote.create", {
          account: customer("Ayşe Yılmaz"),
          subject: "Montaj",
        })
      ).id;
      await show(<QuotePage id={quote} />);
      await click(
        (
          await screen.findAllByRole("button", { name: /Kalem ekle/u })
        )[0] as never
      );
      await click(within(dialog()).getByText("Parça"));
      await rest();
      await pick(/listeden/u, /Pompa/u);
      expect(textOf(/^Fiyat/u)).toBe("500,00");
      await pick(/listeden/u, /Conta/u);
      expect(textOf(/^Açıklama/u)).toBe("Conta");
      expect(textOf(/^Fiyat/u)).toBe("");
    },
    SLOW
  );
});

describe("A quote accepted", () => {
  it(
    "offers the customer's own objects for the job it opens",
    async () => {
      save(world, "workorder.type", { code: "ONR", name: "Onarım" });
      const { id: kind } = save(world, "asset.type", {
        code: "KOMBI",
        name: "Kombi",
      });
      const account = customer("Ayşe Yılmaz");
      const own = (name: string, owner: string): string =>
        save(world, "asset.object", {
          type: kind,
          code: `SN-${name}`,
          name,
          status: "active",
          owner,
        }).id;
      const object = own("Salon kombisi", account);
      own("Komşu kombisi", customer("Burak Demir"));
      const quote = valueOf<{ id: string }>(
        world.call("sales.quote.create", { account, subject: "Montaj" })
      ).id;
      const read = valueOf<{
        version: number;
        options: { key: string }[];
      }>(world.call("sales.quote.get", { id: quote }));
      valueOf(
        world.call("sales.quote.line.save", {
          id: quote,
          version: read.version,
          option: read.options[0]?.key,
          kind: "labour",
          description: "Montaj",
          quantity: 1000,
          unitPrice: lira(500) * 100,
        })
      );
      const { version } = valueOf<{ version: number }>(
        world.call("sales.quote.get", { id: quote })
      );
      valueOf(world.call("sales.quote.give", { id: quote, version }));
      await show(<QuotePage id={quote} />);
      await click(
        (
          await screen.findAllByRole("button", { name: /Kabul edildi/u })
        )[0] as never
      );
      await rest();
      await click(within(dialog()).getByRole("combobox", { name: /^Cihaz/u }));
      expect(
        (await screen.findAllByRole("option")).map((each) => each.textContent)
      ).toEqual([expect.stringContaining("Salon kombisi")]);
      await click(screen.getByRole("option", { name: /Salon kombisi/u }));
      await enter();
      expect(sent("sales.quote.accept")).toEqual([
        expect.objectContaining({ object }),
      ]);
      expect(world.read("SELECT object_id FROM workorder_work_order")).toEqual([
        { object_id: object },
      ]);
    },
    SLOW
  );
});

describe("Saha dönüşü", () => {
  it(
    "keeps what was typed for a job the program refused",
    async () => {
      const { id: type } = save(world, "workorder.type", {
        code: "SAHA",
        name: "Saha",
        flow: "field",
      });
      const usta = save(world, "planning.resource", {
        name: "Hasan",
        employee: save(world, "staff.employee", { name: "Hasan Usta" }).id,
      }).id;
      const order = save(world, "workorder.work-order", {
        type,
        account: customer("Ayşe Yılmaz"),
      }).id;
      valueOf(
        world.call("planning.assign", {
          workOrder: order,
          resources: [usta],
          startsAt: "2026-12-14T14:00",
          durationMin: 60,
        })
      );
      await show(<DayPlanPage tab="return" />);
      const field = await screen.findByRole("textbox", { name: /yapılan/iu });
      fireEvent.change(field, { target: { value: "Vana değişti" } });
      const call = world.call.bind(world);
      (world as { call: unknown }).call = ((channel: string, input: unknown) =>
        channel === "field.return.save"
          ? {
              ok: true,
              value: [{ workOrder: order, ok: false, message: "Olmadı." }],
            }
          : call(channel, input)) as never;
      await click(screen.getByRole("button", { name: "Saha dönüşünü kaydet" }));
      await rest();
      expect(
        screen.getByRole<HTMLInputElement>("textbox", { name: /yapılan/iu })
          .value
      ).toBe("Vana değişti");
    },
    SLOW
  );

  it(
    "writes only the jobs whose outcome was said, one nobody was home for on its next day",
    async () => {
      const { id: type } = save(world, "workorder.type", {
        code: "SAHA",
        name: "Saha",
        flow: "field",
      });
      const usta = save(world, "planning.resource", {
        name: "Hasan",
        employee: save(world, "staff.employee", { name: "Hasan Usta" }).id,
      }).id;
      const orders = ["Ayşe Yılmaz", "Ali Şahin"].map((name, index) => {
        const order = save(world, "workorder.work-order", {
          type,
          account: customer(name),
        }).id;
        valueOf(
          world.call("planning.assign", {
            workOrder: order,
            resources: [usta],
            startsAt: `2026-12-14T1${index}:00`,
            durationMin: 60,
          })
        );
        return order;
      });
      await show(<DayPlanPage tab="return" />);
      const saves = () =>
        asked.filter(({ channel }) => channel === "field.return.save");
      const save_ = () =>
        click(screen.getByRole("button", { name: "Saha dönüşünü kaydet" }));
      const [first] = await screen.findAllByRole("combobox", {
        name: /sonucu/u,
      });
      // Nothing is said of a job by itself.
      await save_();
      expect(saves()).toHaveLength(0);
      await click(first as HTMLElement);
      await click(
        await screen.findByRole("option", { name: "Evde yoktu, yapılmadı" })
      );
      expect(
        screen.getByLabelText<HTMLInputElement>("Yeniden gidilecek gün").value
      ).toBe("2026-12-15");
      await save_();
      await rest();
      expect(saves()).toHaveLength(1);
      expect(saves()[0]?.input).toMatchObject({
        rows: [{ workOrder: orders[0], outcome: "skip", next: "2026-12-15" }],
      });
    },
    SLOW
  );

  it(
    "leaves a job open that has only its measurement, and says so on its row and at the save",
    async () => {
      const { id: type } = save(world, "workorder.type", {
        code: "SAHA",
        name: "Saha",
        flow: "field",
      });
      const usta = save(world, "planning.resource", {
        name: "Hasan",
        employee: save(world, "staff.employee", { name: "Hasan Usta" }).id,
      }).id;
      const order = save(world, "workorder.work-order", {
        type,
        account: customer("Ayşe Yılmaz"),
      }).id;
      valueOf(
        world.call("planning.assign", {
          workOrder: order,
          resources: [usta],
          startsAt: "2026-12-14T14:00",
          durationMin: 60,
        })
      );
      const call = world.call.bind(world);
      (world as { call: unknown }).call = ((channel: string, input: unknown) =>
        channel === "forms.measurement.ofWorkOrder"
          ? {
              ok: true,
              value: { object: "x", forms: [{ filled: {} }], warnings: [] },
            }
          : call(channel, input)) as never;
      await show(<DayPlanPage tab="return" />, { modules: ["measurements"] });
      await rest();
      const note = /^Ölçüm yazıldı, iş açık\./u;
      expect(screen.getByText(note)).toBeTruthy();
      await click(screen.getByRole("button", { name: "Saha dönüşünü kaydet" }));
      await rest();
      expect(sent("field.return.save")).toHaveLength(0);
      expect(screen.getAllByText(/^Ölçümü yazılan iş açık: /u)).toHaveLength(1);
      // What was done ends it (KB19).
      fireEvent.change(screen.getByRole("textbox", { name: /yapılan/iu }), {
        target: { value: "Yıllık bakım" },
      });
      expect(screen.queryByText(note)).toBeNull();
      await click(screen.getByRole("button", { name: "Saha dönüşünü kaydet" }));
      await rest();
      expect(sent("field.return.save")[0]).toMatchObject({
        rows: [{ workOrder: order, outcome: "done" }],
      });
    },
    SLOW
  );
});

describe("a day left half typed, which its field tells as none", () => {
  const setDay = async (field: HTMLElement, value: string): Promise<void> => {
    fireEvent.change(field, { target: { value } });
    await rest();
  };

  it(
    "leaves a contract's end as it was, and a whole one moves it",
    async () => {
      await show(<ContractDialog onClose={vi.fn()} onSaved={vi.fn()} />);
      const start = within(dialog()).getByLabelText(/^Başlangıç/u);
      const end = within(dialog()).getByLabelText<HTMLInputElement>(/^Bitiş/u);
      expect(end.value).toBe("2027-12-13");
      const thrown: unknown[] = [];
      const hear = (event: ErrorEvent): void => {
        thrown.push(event.message);
        event.preventDefault();
      };
      window.addEventListener("error", hear);
      await setDay(start, "");
      window.removeEventListener("error", hear);
      expect(thrown).toEqual([]);
      expect(end.value).toBe("2027-12-13");
      await setDay(start, "2027-01-01");
      expect(end.value).toBe("2027-12-31");
    },
    SLOW
  );

  it(
    "keeps the list of the day that was read",
    async () => {
      await show(<DayPlanPage tab="return" />);
      await rest();
      await setDay(screen.getByLabelText("Gün"), "");
      expect(sent("field.day").filter(({ day }) => day === "")).toEqual([]);
      await setDay(screen.getByLabelText("Gün"), "2026-12-15");
      expect(sent("field.day").at(-1)).toMatchObject({ day: "2026-12-15" });
    },
    SLOW
  );
});

describe("Ayarlar", () => {
  it(
    "saves no company over one that could not be read",
    async () => {
      valueOf(
        world.call("shell.company.save", {
          name: "Usta Oto",
          address: "Sanayi Cad. 5",
        })
      );
      fails("shell.company.get");
      await show(<ServiceSettingsPage />);
      await rest();
      expect(screen.queryByLabelText(/^Firma adı/u)).toBeNull();
      expect(
        screen.getByRole("button", { name: /Yeniden dene/u })
      ).toBeTruthy();
    },
    SLOW
  );

  it(
    "refuses a text changed elsewhere since it was read, instead of writing over it",
    async () => {
      await show(<ServiceSettingsPage section="messages" />);
      await rest();
      const fields = await screen.findAllByRole<HTMLTextAreaElement>("textbox");
      const { channel, input } = asked.find(
        (each) =>
          each.channel === "core.settings.get" &&
          JSON.stringify(each.input).includes("messaging")
      ) as { channel: string; input: { keys: string[] } };
      const key = input.keys[0] as string;
      const stored = (): { value: string; version: number | null } =>
        (
          valueOf(world.call(channel, { keys: [key] })) as Record<
            string,
            { value: string; version: number | null }
          >
        )[key] as never;
      valueOf(
        world.call("core.settings.save", {
          key,
          value: "Başka yerde {müşteri}",
          ...(stored().version === null ? {} : { version: stored().version }),
        })
      );
      fireEvent.change(fields[0] as HTMLElement, {
        target: { value: "Benim metnim {müşteri}" },
      });
      await click(
        screen
          .getAllByRole("button", { name: /^Kaydet$/u })
          .at(-1) as HTMLElement
      );
      await rest();
      expect(stored().value).toBe("Başka yerde {müşteri}");
    },
    SLOW
  );
});

/** app-kit's `reads`: nothing is saved until what the form shows is what was chosen. */
describe("a form whose read is on its way or failed", () => {
  const jobOf = (account: string): string =>
    save(world, "workorder.work-order", {
      type: save(world, "workorder.type", { code: "ONR", name: "Onarım" }).id,
      account,
    }).id;

  it(
    "covers no object of the customer chosen before",
    async () => {
      const { id: kind } = save(world, "asset.type", {
        code: "KOMBI",
        name: "Kombi",
      });
      for (const name of ["Ayşe Yılmaz", "Burak Demir"])
        save(world, "asset.object", {
          type: kind,
          code: `SN-${name.slice(0, 1)}`,
          name: `${name} kombisi`,
          status: "active",
          owner: customer(name),
        });
      await show(<ContractDialog onClose={vi.fn()} onSaved={vi.fn()} />);
      await pick(/^Müşteri/u, /Ayşe/u);
      expect(await screen.findByText(/Ayşe Yılmaz kombisi/u)).toBeTruthy();
      const release = holds("workorder.view.objects");
      await pick(/^Müşteri/u, /Burak/u);
      await enter();
      expect(sent("contract.save")).toEqual([]);
      await release();
      expect(screen.queryByText(/Ayşe Yılmaz kombisi/u)).toBeNull();
    },
    SLOW
  );

  it(
    "charges no month that is not shown yet",
    async () => {
      const id = valueOf<{ id: string }>(
        world.call("contract.save", {
          account: customer("Ayşe Yılmaz"),
          kind: "maintenance",
          startsOn: "2026-12-01",
          endsOn: "2027-11-30",
          amount: lira(1_000),
          paymentTerms: "monthly",
        })
      ).id;
      const { version } = valueOf<{ version: number }>(
        world.call("contract.get", { id })
      );
      valueOf(world.call("contract.activate", { id, version }));
      await show(
        <ContractsTab
          title="Sözleşmeler"
          tabs={
            { items: [], activeId: "contracts", onChange: vi.fn() } as never
          }
          search=""
          onSearch={vi.fn()}
          onCounted={vi.fn()}
        />
      );
      await click(
        await screen.findByRole("button", { name: /Bedelleri borca yaz/u })
      );
      await rest();
      holds("contract.accrual.preview");
      await pick(/^Ay/u, /Ocak 2027/u);
      await enter();
      expect(sent("contract.accrual.run")).toEqual([]);
    },
    SLOW
  );

  it(
    "issues no invoice before it says who it is made out to",
    async () => {
      const order = jobOf(customer("Ayşe Yılmaz"));
      setLabour(world, order, { unitPrice: 10_000_000 });
      deliver(world, order);
      fails("billing.invoice.payers");
      await show(
        <InvoiceDialog workOrder={order} onClose={vi.fn()} onIssued={vi.fn()} />
      );
      await rest();
      await enter();
      expect(sent("billing.invoice.issueWorkOrder")).toEqual([]);
      expect(
        within(dialog()).getByRole("button", { name: /Yeniden dene/u })
      ).toBeTruthy();
    },
    SLOW
  );

  it(
    "names the customer an invoice is made out to, whatever is searched after",
    async () => {
      const order = jobOf(customer("Ayşe Yılmaz"));
      customer("Burak Demir");
      setLabour(world, order, { unitPrice: 10_000_000 });
      deliver(world, order);
      await show(
        <InvoiceDialog workOrder={order} onClose={vi.fn()} onIssued={vi.fn()} />
      );
      await pick(/^Fatura alıcısı/u, /Burak/u);
      const field = (): HTMLInputElement =>
        screen.getByRole("combobox", { name: /^Fatura alıcısı/u });
      const type = async (value: string): Promise<void> => {
        await act(async () => {
          field().focus();
          await Promise.resolve();
        });
        await click(field());
        fireEvent.change(field(), { target: { value } });
        await act(() => new Promise((done) => setTimeout(done, 600)));
        await act(async () => {
          field().blur();
          await Promise.resolve();
        });
      };
      expect(field().value).toBe("Burak Demir");
      // The one customer the words find is the one it is made out to.
      await type("Ayşe");
      await waitFor(() => expect(field().value).toBe("Ayşe Yılmaz"));
      // Nobody of that name: no invoice goes to the one chosen before it.
      await type("Zeynep");
      await waitFor(() =>
        expect(field().getAttribute("aria-invalid")).toBe("true")
      );
      await enter();
      expect(sent("billing.invoice.issueWorkOrder")).toEqual([]);
    },
    SLOW
  );

  const CODE = /^KDV istisna kodu/u;
  /** A job whose one labour is at the company's rate. */
  const jobAtRate = (rate: number): string => {
    valueOf(
      world.call("core.settings.save", {
        key: "company.vat_rate",
        value: rate,
      })
    );
    const order = jobOf(customer("Ayşe Yılmaz"));
    setLabour(world, order, { unitPrice: 10_000_000 });
    return order;
  };
  const showDelivery = async (order: string): Promise<void> => {
    const delivery = valueOf<never>(
      world.call("workorder.delivery", { workOrder: order })
    );
    await show(
      <DeliveryDialog
        workOrder={order}
        delivery={delivery}
        isField={false}
        free={null}
        isInvoiced={false}
        onClose={vi.fn()}
        onDelivered={vi.fn()}
      />
    );
  };

  it(
    "asks in the delivery itself why a line has no VAT, and only when it is invoiced",
    async () => {
      await showDelivery(jobAtRate(0));
      expect(screen.queryByRole("combobox", { name: CODE })).toBeNull();
      await click(screen.getByRole("checkbox", { name: "Fatura kes" }));
      await rest();
      const code = screen.getByRole<HTMLInputElement>("combobox", {
        name: CODE,
      });
      // None is suggested.
      expect(code.value).toBe("");
      await enter();
      expect(sent("workorder.deliver")).toEqual([]);
      expect(within(dialog()).getByText(/istisna kodunu seçin/u)).toBeTruthy();
      await pick(CODE, /^350/u);
      // Cut there: what is printed after it is another test's.
      fails("workorder.deliver");
      await enter();
      expect(sent("workorder.deliver")).toMatchObject([
        { invoice: true, exemption: "350" },
      ]);
    },
    SLOW
  );

  it(
    "asks nothing of a delivery with VAT",
    async () => {
      await showDelivery(jobAtRate(2000));
      await click(screen.getByRole("checkbox", { name: "Fatura kes" }));
      await rest();
      expect(
        screen.getByRole("combobox", { name: /^Fatura alıcısı/u })
      ).toBeTruthy();
      expect(screen.queryByRole("combobox", { name: CODE })).toBeNull();
    },
    SLOW
  );

  it(
    "asks it before a handed-over job is invoiced",
    async () => {
      const order = jobAtRate(0);
      deliver(world, order);
      await show(
        <InvoiceDialog workOrder={order} onClose={vi.fn()} onIssued={vi.fn()} />
      );
      await rest();
      await enter();
      expect(sent("billing.invoice.issueWorkOrder")).toEqual([]);
      await pick(CODE, /^350/u);
      await enter();
      expect(sent("billing.invoice.issueWorkOrder")).toMatchObject([
        { workOrder: order, exemption: "350" },
      ]);
    },
    SLOW
  );
});
