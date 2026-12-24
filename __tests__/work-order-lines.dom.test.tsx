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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { CustomerPage } from "../lib/react/pages/customers";
import { WorkOrderPage } from "../lib/react/pages/work-order";
import { orderSetup, partCard, partLine } from "./support/parts";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "./support/world";
import type { Row } from "./support/world";

// The frame around a program's screens: its updates and licence are other packages' screens.
vi.mock("@handijitcom/electron/renderer", () => ({
  syncTheme: () => () => undefined,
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

  customerTabs: ["customers"],
  modules: [],
});

let world: TestWorld;
let order: string;
let part: string;
beforeEach(() => {
  world = createTestWorld();
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
  const { type, account } = orderSetup(world);
  part = partCard(world, "BALATA").id;
  order = save(world, "workorder.work-order", {
    type: type.id,
    account: account.id,
    complaint: "Fren sesi",
  }).id;
});
afterEach(() => {
  world.close();
});

/** A screen over the world's own channels, in the program's frame. */
const show = (screenOf: ReactElement): void => {
  const bridge = {
    invoke: (
      channel: string,
      input: { channel: string; input: unknown }
    ): Promise<unknown> =>
      Promise.resolve(
        channel === "program:invoke"
          ? world.call(input.channel, input.input)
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
      initial={{ view: "work-order", id: order } as never}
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
const settle = async (work: () => void): Promise<void> => {
  await act(async () => {
    work();
    await Promise.resolve();
  });
};
/** An editable cell, by its column and what it shows. */
const cell = (name: RegExp): Promise<HTMLElement> =>
  screen.findByRole("button", { name });
/** Opens a cell, types in it and takes it with Enter. */
const fill = async (
  name: RegExp,
  label: string,
  value: string
): Promise<void> => {
  const at = await cell(name);
  await settle(() => fireEvent.click(at));
  const field = await screen.findByRole("textbox", { name: label });
  await settle(() => fireEvent.change(field, { target: { value } }));
  await settle(() => fireEvent.keyDown(field, { key: "Enter" }));
};
/** Leaves what has the focus, as a press beside it does. */
const leave = (): Promise<void> =>
  settle(() => {
    const at = document.activeElement as HTMLElement;
    fireEvent.pointerDown(document.body);
    at.blur();
    fireEvent.click(document.body);
  });
/** Types in the open part cell's list and takes the row of that name. */
const choose = async (text: string, name: RegExp): Promise<void> => {
  const box = await screen.findByPlaceholderText("Ad ya da kodla arayın");
  await settle(() => fireEvent.change(box, { target: { value: text } }));
  const option = await screen.findByRole("option", { name, hidden: true });
  await settle(() => fireEvent.click(option));
};
type Saved = {
  kind: string;
  description: string;
  quantity: number;
  unitPrice: number;
};
const lines = (): readonly Saved[] =>
  valueOf<{ lines: Saved[] }>(
    world.call("workorder.line.list", { workOrder: order })
  ).lines;
const add = async (): Promise<void> => {
  const button = await screen.findByTestId("add-part");
  await settle(() => fireEvent.click(button));
};

describe("a work order's parts and labour", () => {
  it(
    "takes a part in an empty row of the table, saved once the row is left",
    async () => {
      show(<WorkOrderPage id={order} />);
      // An empty row left is nothing; each press gives one.
      await add();
      await add();
      await leave();
      expect(lines()).toHaveLength(0);
      expect(
        screen.getAllByRole("button", { name: "Satırı kaldır" })
      ).toHaveLength(2);
      await settle(() =>
        fireEvent.click(
          screen.getAllByRole("button", {
            name: "Satırı kaldır",
          })[0] as HTMLElement
        )
      );

      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", { name: /^Parça Parça seçin/ })
        )
      );
      await choose("BALATA", /Parça BALATA/);
      expect(lines()).toHaveLength(0);
      // The card's price and "Stoktan düş" come with it.
      expect(
        screen.getByRole<HTMLInputElement>("checkbox", { name: /Stoktan düş/ })
          .checked
      ).toBe(true);
      await leave();
      await waitFor(() => expect(lines()).toHaveLength(1));
      expect(lines()[0]).toMatchObject({
        description: "Parça BALATA",
        quantity: 10_000,
        unitPrice: 6_000_000,
      });
    },
    SLOW
  );

  it(
    "changes a part in its cell and removes it after a question",
    async () => {
      partLine(world, order, part, 10_000);
      show(<WorkOrderPage id={order} />);
      await fill(/^Miktar 1/, "Miktar", "3");
      await waitFor(() => expect(lines()[0]?.quantity).toBe(30_000));
      await fill(/^Fiyat 600/, "Fiyat", "750");
      await waitFor(() => expect(lines()[0]?.unitPrice).toBe(7_500_000));
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: /^Sil:/ }))
      );
      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Parçayı sil", hidden: true })
        )
      );
      await waitFor(() => expect(lines()).toHaveLength(0));
    },
    SLOW
  );

  it(
    "keeps one labour, saved as its field is left",
    async () => {
      show(<WorkOrderPage id={order} />);
      const amount =
        await screen.findByTestId<HTMLInputElement>("labour-amount");
      await settle(() => amount.focus());
      await settle(() =>
        fireEvent.change(amount, { target: { value: "4500" } })
      );
      await leave();
      await waitFor(() =>
        expect(lines()).toMatchObject([
          { kind: "labour", unitPrice: 45_000_000 },
        ])
      );
    },
    SLOW
  );

  it(
    "marks the wait for a part, and is only read once the job is over",
    async () => {
      partLine(world, order, part, 10_000);
      show(<WorkOrderPage id={order} />);
      const wait = await screen.findByRole("button", {
        name: "Parça bekliyor",
      });
      await settle(() => fireEvent.click(wait));
      await screen.findByRole("button", { name: "Parça geldi" });
      cleanup();
      deliver(world, order);
      show(<WorkOrderPage id={order} />);
      await screen.findByRole("cell", { name: /Parça BALATA/ });
      expect(screen.queryByTestId("add-part")).toBeNull();
      expect(screen.queryByRole("button", { name: /^Miktar/ })).toBeNull();
      await settle(() =>
        fireEvent.click(screen.getByRole("tab", { name: "Bilgiler" }))
      );
      await screen.findByText("Fren sesi");
      screen.getByRole("heading", { name: "Fatura ve tahsilat" });
      screen.getByRole("heading", { name: "Geçmiş" });
      expect(screen.getAllByRole("tab")).toHaveLength(2);
    },
    SLOW
  );
});

describe("a job's papers and its customer", () => {
  const menu = async (item: string): Promise<void> => {
    const more = await screen.findByRole("button", { name: "Diğer işlemler" });
    await settle(() => fireEvent.click(more));
    const row = await screen.findByRole("menuitem", { name: item });
    await settle(() => fireEvent.click(row));
  };
  const papers = async (): Promise<(string | null)[]> => {
    await menu("Belgeler");
    return within(screen.getByTestId("papers-dialog"))
      .getAllByRole("button", { hidden: true })
      .map((button) => button.textContent)
      .filter((text) => text !== "");
  };

  it(
    "gathers every paper under Belgeler, as the job stands",
    async () => {
      partLine(world, order, part, 10_000);
      show(<WorkOrderPage id={order} />);
      expect(await papers()).toEqual(["Proforma hazırla"]);
      cleanup();
      deliver(world, order);
      show(<WorkOrderPage id={order} />);
      expect(await papers()).toEqual(["Servis raporu"]);
    },
    SLOW
  );

  it(
    "merges a customer that is the same person into the open one",
    async () => {
      const [keep, gone] = ["Veli Can", "Veli C."].map(
        (name) =>
          save(world, "party.account", {
            name,
            kind: "individual",
            phone: "0532 111 22 33",
          }).id
      ) as [string, string];
      show(<CustomerPage id={keep} />);
      await menu("Başka bir müşteriyle birleştir");
      const use = await screen.findByRole("button", {
        name: "Bunu kullan: Veli C.",
        hidden: true,
      });
      screen.getByText(/“Birleştirmeyi geri al” ile dönersiniz/);
      await settle(() => fireEvent.click(use));
      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Birleştir", hidden: true })
        )
      );
      await waitFor(() =>
        expect(world.call("party.account:get", gone)).toMatchObject({
          ok: false,
        })
      );
      expect(world.call("party.account:get", keep)).toMatchObject({ ok: true });
    },
    SLOW
  );
});

describe("cancelling a job opened again after its invoice", () => {
  /** Hands the job over (with its invoice or not), opens it again and opens its cancel dialog. */
  const openCancel = async (invoice: boolean): Promise<void> => {
    setLabour(world, order, { unitPrice: 100_000, workDone: "Balata" });
    deliver(world, order, { invoice });
    const { version } = rowOf(world.call("workorder.work-order:get", order));
    valueOf(
      world.call("workorder.transition", {
        id: order,
        version,
        transition: "reopen",
        reason: "Yanlış teslim",
      })
    );
    show(<WorkOrderPage id={order} />);
    const menu = await screen.findByRole("button", { name: /Diğer işlemler/ });
    await settle(() => fireEvent.click(menu));
    const item = await screen.findByRole("menuitem", { name: /iptal et/ });
    await settle(() => fireEvent.click(item));
  };
  /** The page keeps its closed dialogs mounted. */
  const openDialog = (): HTMLElement =>
    document.querySelector("dialog[open]") as HTMLElement;
  const invoiceOf = (): Row =>
    (
      world.call("billing.invoice:list", {
        filters: { "work-order": [order] },
      }) as { rows: Row[] }
    ).rows[0] as Row;

  it.each([true, false])(
    "names the invoice and takes it back with the job when it is ticked (%s)",
    async (isTicked) => {
      await openCancel(true);
      const { number, status } = invoiceOf();
      const dialog = openDialog();
      expect(dialog.textContent).toContain(String(number));
      const box = within(dialog).getByRole<HTMLInputElement>("checkbox", {
        name: /Faturayı da iptal et/,
        hidden: true,
      });
      expect(box.checked).toBe(true);
      if (!isTicked) await settle(() => fireEvent.click(box));
      await settle(() =>
        fireEvent.change(
          within(dialog).getByRole("textbox", { name: /Neden/, hidden: true }),
          { target: { value: "Müşteri vazgeçti" } }
        )
      );
      await settle(() =>
        fireEvent.click(
          within(dialog).getByRole("button", { name: "İptal et", hidden: true })
        )
      );
      await waitFor(() =>
        expect(
          rowOf(world.call("workorder.work-order:get", order)).status
        ).toBe("cancelled")
      );
      expect(invoiceOf().status).toBe(isTicked ? "cancelled" : status);
    },
    SLOW
  );

  it(
    "asks only why when the job has no invoice",
    async () => {
      await openCancel(false);
      const dialog = openDialog();
      expect(
        within(dialog).queryByRole("checkbox", { hidden: true })
      ).toBeNull();
    },
    SLOW
  );
});
