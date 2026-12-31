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
import { NO_OBJECT_CODE } from "../lib/shared/records/asset";
import { orderSetup, partCard, partLine } from "./support/parts";
import {
  deliver,
  rowOf,
  save,
  setLabour,
  SLOW,
  valueOf,
} from "./support/world";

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

  customerTabs: ["customers"],
  modules: [],
});

let world: TestWorld;
let order: string;
let part: string;
/** What the page opened to be printed, as main rendered it. */
let printed: { output: string; text: string }[] = [];
/** The next document cannot be drawn. */
let isUndrawn = false;
beforeEach(() => {
  world = createTestWorld();
  printed = [];
  isUndrawn = false;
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
    ): Promise<unknown> => {
      if (channel === "outputs:render" && isUndrawn) {
        isUndrawn = false;
        return Promise.resolve({ document: null, error: "Belge çizilemedi." });
      }
      if (channel === "outputs:render") {
        const [item] = (input as unknown as { items: { output: string }[] })
          .items as [{ output: string }];
        const document = valueOf<{ html: string }>(
          world.call("outputs.render", item)
        );
        printed.push({
          output: item.output,
          text: document.html
            .replace(/<style[\s\S]*?<\/style>/g, " ")
            .replace(/<[^>]+>/g, " ")
            .replace(/&nbsp;|\s+/g, " "),
        });
        return Promise.resolve({ document, error: null });
      }
      // A write takes its time: what is pressed next must wait for it.
      if (input?.channel === "workorder.labour.save")
        return new Promise((resolve) =>
          setTimeout(() => resolve(world.call(input.channel, input.input)), 80)
        );
      return Promise.resolve(
        channel === "program:invoke"
          ? world.call(input.channel, input.input)
          : channel === "program:info"
            ? { name: "Program", version: "1.0.0", readOnly: false }
            : channel === "encryption:state"
              ? { status: "off" }
              : []
      );
    },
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
  // A new row's next empty cell is open already.
  const isOpen = (): boolean =>
    screen.queryByRole("textbox", { name: label }) !== null;
  await waitFor(() =>
    expect(isOpen() || screen.queryByRole("button", { name }) !== null).toBe(
      true
    )
  );
  if (!isOpen()) {
    const at = await cell(name);
    await settle(() => fireEvent.click(at));
  }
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
const choose = async (
  text: string,
  name: RegExp,
  placeholder = "Parça seçin"
): Promise<void> => {
  const box = await screen.findByPlaceholderText(placeholder);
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
/** Types in İşçilik adı and takes the row of that name from what it offers. */
const pickLabour = async (text: string, name: RegExp): Promise<void> => {
  const box = await screen.findByRole("combobox", { name: "İşçilik adı" });
  await settle(() => box.focus());
  await settle(() => fireEvent.click(box));
  await settle(() => fireEvent.change(box, { target: { value: text } }));
  const option = await screen.findByRole("option", { name, hidden: true });
  await settle(() => fireEvent.click(option));
};
const lines = (): readonly Saved[] =>
  valueOf<{ lines: Saved[] }>(
    world.call("workorder.line.list", { workOrder: order })
  ).lines;
const add = async (): Promise<void> => {
  const button = await screen.findByTestId("add-part");
  await settle(() => fireEvent.click(button));
};

/** What Tutar says of the job's money. */
const bar = (): string => screen.getByTestId("job-sum").textContent;

/** Takes a step of Diğer işlemler. */
const menu = async (item: string): Promise<void> => {
  const more = await screen.findByRole("button", { name: "Diğer işlemler" });
  await settle(() => fireEvent.click(more));
  const row = await screen.findByRole("menuitem", { name: item });
  await settle(() => fireEvent.click(row));
};

describe("a job's device without a number", () => {
  it(
    "is known by its name over the job, on its tab and in the window it is changed in",
    async () => {
      const [job] = world.read<{ type: string; account: string }>(
        "SELECT type_id AS type, customer_account_id AS account FROM workorder_work_order"
      ) as [{ type: string; account: string }];
      const kind = save(world, "asset.type", { code: "BEYAZ", name: "Beyaz" });
      const device = save(world, "asset.object", {
        type: kind.id,
        code: NO_OBJECT_CODE,
        name: "Vestel buzdolabı",
        owner: job.account,
      });
      order = save(world, "workorder.work-order", {
        ...job,
        object: device.id,
      }).id;
      show(<WorkOrderPage id={order} tab="work" />);
      await screen.findByRole("heading", {
        level: 1,
        name: "Vestel buzdolabı",
      });
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Düzenle" }))
      );
      const window_ = await screen.findByRole("dialog");
      const shown = within(window_)
        .getAllByRole("combobox")
        .map((each) => (each as HTMLInputElement).value ?? each.textContent);
      expect(shown).toContain("Vestel buzdolabı");
      expect(document.body.textContent).not.toContain(NO_OBJECT_CODE);
    },
    SLOW
  );
});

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
    "has the parts and one labour alone: no services",
    async () => {
      show(<WorkOrderPage id={order} />);
      await screen.findByTestId("job-labour");
      expect(
        screen
          .getAllByRole("heading", { level: 2 })
          .map((each) => each.textContent)
      ).toEqual(["Parçalar", "İşçilik", "Tutar"]);
      expect(document.body.textContent).not.toMatch(/hizmet/i);
    },
    SLOW
  );

  it(
    "adds the works picked from the cards up in one amount, and takes one out again",
    async () => {
      for (const [name, price] of [
        ["Fren bakımı", 12_000_000],
        ["Rot ayarı", 3_000_000],
      ] as const)
        valueOf(
          world.call("catalog.service.save", { name, price, vatRate: 2000 })
        );
      show(<WorkOrderPage id={order} />);
      await pickLabour("Fren", /Fren bakımı/);
      await waitFor(() => expect(bar()).toMatch(/İşçilik1\.200,00/));
      await pickLabour("Rot", /Rot ayarı/);
      await waitFor(() => expect(bar()).toMatch(/İşçilik1\.500,00/));
      // Picked again it is not added twice: its row is shown.
      await pickLabour("Rot", /Rot ayarı/);
      await screen.findByText(/Rot ayarı bu işte zaten var/);
      expect(screen.getByText("Rot ayarı").closest("li")?.className).toBe(
        "is-found"
      );
      expect(lines()).toHaveLength(2);
      // The name is free for another one; the works stand under it.
      expect(
        screen.getByRole<HTMLInputElement>("combobox", { name: "İşçilik adı" })
          .value
      ).toBe("");
      const amount = screen.getByTestId<HTMLInputElement>("labour-amount");
      expect(amount.value).toBe("1.500,00");
      // The whole typed over them.
      await settle(() => amount.focus());
      await settle(() =>
        fireEvent.change(amount, { target: { value: "1750" } })
      );
      await leave();
      await waitFor(() =>
        expect(lines()).toMatchObject([
          { kind: "service", description: "Fren bakımı" },
          { kind: "service", description: "Rot ayarı" },
          { kind: "labour", unitPrice: 2_500_000 },
        ])
      );
      // What no work of the list accounts for is told too: the list adds up to the amount.
      expect(
        within(screen.getByRole("list", { name: "Tutardaki işler" }))
          .getAllByRole("listitem")
          .map((each) => each.textContent)
      ).toEqual([
        "Fren bakımı1.200,00 TLÇıkar",
        "Rot ayarı300,00 TLÇıkar",
        "Diğer işçilik250,00 TL",
      ]);
      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Çıkar: Rot ayarı" })
        )
      );
      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Çıkar", hidden: true })
        )
      );
      await waitFor(() => expect(bar()).toMatch(/İşçilik1\.450,00/));
    },
    SLOW
  );

  it(
    "brings the parts of the work picked, and asks whether they go with it",
    async () => {
      valueOf(
        world.call("catalog.service.save", {
          name: "Balata değişimi",
          price: 5_000_000,
          vatRate: 2000,
          parts: [{ product: part, quantity: 10_000 }],
        })
      );
      show(<WorkOrderPage id={order} />);
      await pickLabour("Balata", /Balata değişimi.*1 parça ile gelir/);
      await waitFor(() => expect(lines()).toHaveLength(2));
      fireEvent.click(
        await screen.findByRole("button", { name: "Çıkar: Balata değişimi" })
      );
      const dialog = screen.getByTestId("remove-labour-row");
      expect(dialog.textContent).toContain("Parça BALATA");
      await settle(() =>
        fireEvent.click(
          within(dialog).getByRole("button", {
            name: "Balata değişimi çıksın, parça kalsın",
            hidden: true,
          })
        )
      );
      await waitFor(() => expect(lines()).toMatchObject([{ kind: "part" }]));
      await pickLabour("Balata", /Balata değişimi/);
      await waitFor(() => expect(lines()).toHaveLength(3));
      fireEvent.click(
        await screen.findByRole("button", { name: "Çıkar: Balata değişimi" })
      );
      await settle(() =>
        fireEvent.click(
          within(screen.getByTestId("remove-labour-row")).getByRole("button", {
            name: "Hepsini çıkar",
            hidden: true,
          })
        )
      );
      await waitFor(() => expect(lines()).toHaveLength(1));
    },
    SLOW
  );

  it(
    "takes a labour's name as it is written, and offers it on the next job",
    async () => {
      setLabour(world, order, { unitPrice: 0, name: "Kaput boyama" });
      const next = save(world, "workorder.work-order", {
        type: rowOf(world.call("workorder.work-order:get", order)).type,
        account: rowOf(world.call("workorder.work-order:get", order)).account,
      }).id;
      order = next;
      show(<WorkOrderPage id={order} />);
      const box = await screen.findByRole("combobox", { name: "İşçilik adı" });
      await settle(() => box.focus());
      await settle(() =>
        fireEvent.change(box, { target: { value: "Motor indirme" } })
      );
      await leave();
      await waitFor(() =>
        expect(lines()).toMatchObject([
          { kind: "labour", description: "Motor indirme" },
        ])
      );
      await pickLabour("kaput", /Kaput boyama/);
      await waitFor(() =>
        expect(lines()).toMatchObject([
          { kind: "labour", description: "Kaput boyama" },
        ])
      );
    },
    SLOW
  );

  it(
    "asks of the shelf only for a part that is kept on one",
    async () => {
      show(<WorkOrderPage id={order} />);
      await add();
      await choose("Vida", /Yazdığınız gibi/);
      expect(screen.queryByText("Stoktan düş")).toBeNull();
      await fill(/^Fiyat/, "Fiyat", "20");
      await leave();
      await waitFor(() => expect(lines()).toHaveLength(1));
      expect(screen.queryByText("Stoktan düş")).toBeNull();
      await add();
      await choose("BALATA", /Parça BALATA/);
      expect(screen.getAllByText("Stoktan düş").length).toBeGreaterThan(0);
    },
    SLOW
  );

  it(
    "marks the wait for a part, and is only read once the job is over",
    async () => {
      partLine(world, order, part, 10_000);
      show(<WorkOrderPage id={order} />);
      // Another's debt or the job's own words are never in the way of its lines.
      await menu("Parça bekliyor");
      await waitFor(() =>
        expect(
          rowOf(world.call("workorder.work-order:get", order)).status
        ).toBe("awaiting_parts")
      );
      cleanup();
      deliver(world, order);
      show(<WorkOrderPage id={order} />);
      await screen.findByRole("cell", { name: /Parça BALATA/ });
      expect(screen.queryByTestId("add-part")).toBeNull();
      expect(screen.queryByRole("button", { name: /^Miktar/ })).toBeNull();
      // Nothing of it is typed in; it is corrected by opening it again, in sight.
      expect(screen.queryAllByRole("textbox")).toHaveLength(0);
      screen.getByText("Fren sesi");
      screen.getByRole("button", { name: "Yeniden aç" });
      await settle(() =>
        fireEvent.click(screen.getByRole("tab", { name: "Bilgiler" }))
      );
      screen.getByRole("heading", { name: "Fatura ve tahsilat" });
      screen.getByRole("heading", { name: "Geçmiş" });
      expect(screen.getAllByRole("tab")).toHaveLength(2);
    },
    SLOW
  );
});

describe("a past day's job entered as handed over", () => {
  it(
    "says the day it closes on, is written like any job and is locked once handed over",
    async () => {
      const { workOrder } = valueOf<{ workOrder: string }>(
        world.call("request.create", {
          name: "Merve Koç",
          description: "Su damlatıyor",
          type: rowOf(world.call("workorder.work-order:get", order)).type,
          receivedOn: "2020-03-03",
          deliveredOn: "2020-03-05",
        })
      );
      show(<WorkOrderPage id={workOrder} />);
      expect((await screen.findByTestId("past-day")).textContent).toContain(
        "05.03.2020"
      );
      await screen.findByTestId("add-part");
      cleanup();
      deliver(world, workOrder);
      show(<WorkOrderPage id={workOrder} />);
      await screen.findByRole("button", { name: "Yeniden aç" });
      expect(screen.queryByTestId("past-day")).toBeNull();
      expect(screen.queryByTestId("add-part")).toBeNull();
    },
    SLOW
  );
});

describe("a job's papers and its customer", () => {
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
      expect(await papers()).toEqual(["Teklif (proforma) yazdır"]);
      cleanup();
      deliver(world, order);
      show(<WorkOrderPage id={order} />);
      expect(await papers()).toEqual(["Servis raporu"]);
    },
    SLOW
  );

  it(
    "prints the labour typed a moment ago, on the work order and on its proforma",
    async () => {
      partLine(world, order, part, 10_000);
      for (const [name, price] of [
        ["Fren bakımı", 12_000_000],
        ["Rot ayarı", 3_000_000],
      ] as const)
        valueOf(
          world.call("workorder.line.addService", {
            workOrder: order,
            service: valueOf<string>(
              world.call("catalog.service.save", { name, price, vatRate: 2000 })
            ),
          })
        );
      show(<WorkOrderPage id={order} />);
      const type = async (value: string): Promise<void> => {
        const amount =
          await screen.findByTestId<HTMLInputElement>("labour-amount");
        await settle(() => amount.focus());
        await settle(() => fireEvent.change(amount, { target: { value } }));
        // The press on the button is what takes the focus from the field.
        amount.blur();
      };
      await type("1950");
      const button = screen.getByRole("button", { name: "İş emri yazdır" });
      await settle(() => fireEvent.click(button));
      await waitFor(() => expect(printed).toHaveLength(1));
      expect(printed[0]?.output).toBe("work-order");
      expect(printed[0]?.text).toMatch(
        /Parça BALATA .*600,00 TL .*İşçilik · Fren bakımı, Rot ayarı .*1\.950,00 TL .*Toplam 2\.550,00 TL/
      );
      // On the screen too: what each kind comes to, and their sum.
      expect(bar()).toMatch(/Parçalar600,00.*İşçilik1\.950,00/);
      expect(bar()).toMatch(/Toplam2\.550,00/);
      cleanup();
      show(<WorkOrderPage id={order} />);
      await type("2400");
      await papers();
      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", {
            name: "Teklif (proforma) yazdır",
            hidden: true,
          })
        )
      );
      await waitFor(() => expect(printed).toHaveLength(2));
      expect(printed[1]?.output).toBe("proforma");
      expect(printed[1]?.text).toMatch(
        /Parça BALATA .*Fren bakımı .*Rot ayarı .*İşçilik .*900,00 TL .*Genel toplam 3\.000,00 TL/
      );
    },
    SLOW
  );

  it(
    "keeps Belgeler open until the paper is there, and makes one proforma",
    async () => {
      partLine(world, order, part, 10_000);
      show(<WorkOrderPage id={order} />);
      await papers();
      const press = (): Promise<void> =>
        settle(() =>
          fireEvent.click(
            screen.getByRole("button", {
              name: "Teklif (proforma) yazdır",
              hidden: true,
            })
          )
        );
      isUndrawn = true;
      await press();
      await screen.findByText("Belge çizilemedi.");
      const isOpen = (): boolean =>
        screen.queryByTestId<HTMLDialogElement>("papers-dialog")?.open === true;
      expect(isOpen()).toBe(true);
      await press();
      await waitFor(() => expect(printed).toHaveLength(1));
      await waitFor(() => expect(isOpen()).toBe(false));
      expect(
        valueOf<unknown[]>(
          world.call("billing.proforma.list", { workOrder: order })
        )
      ).toHaveLength(1);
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

describe("a job's one screen", () => {
  type Money = { received: number; remaining: number; toReturn: number };
  const moneyOf = (): Money =>
    valueOf<Money>(world.call("workorder.money", { workOrder: order }));
  const status = (): unknown =>
    rowOf(world.call("workorder.work-order:get", order)).status;
  /** The page keeps its closed dialogs mounted: the one open. */
  const openDialog = async (testId: string): Promise<HTMLElement> => {
    await waitFor(() =>
      expect(document.querySelector("dialog[open]")).not.toBeNull()
    );
    return screen.getByTestId(testId);
  };
  const press = (name: string | RegExp, inside?: HTMLElement): Promise<void> =>
    settle(() =>
      fireEvent.click(
        (inside === undefined ? screen : within(inside)).getByRole("button", {
          name,
          hidden: inside !== undefined,
        })
      )
    );
  /** One of the choices of a question. */
  const pick = (name: string, inside: HTMLElement): Promise<void> =>
    settle(() => fireEvent.click(within(inside).getByText(name)));
  /** Types in a field and leaves it. */
  const write = async (field: HTMLElement, value: string): Promise<void> => {
    await settle(() => field.focus());
    await settle(() => fireEvent.change(field, { target: { value } }));
    await settle(() => field.blur());
  };
  const priced = (): void => {
    setLabour(world, order, { unitPrice: 10_000_000, workDone: "Balata" });
  };
  const deposit = (amount: number): void => {
    valueOf(
      world.call("billing.payment.collect", {
        workOrder: order,
        amount,
        method: "cash",
        ownFirst: true,
      })
    );
  };

  it(
    "saves what is still being typed when the page is left through its question",
    async () => {
      show(<WorkOrderPage id={order} />);
      await screen.findByTestId("job-sum");
      const field = screen.getByTestId("labour-amount");
      await settle(() => field.focus());
      await settle(() => fireEvent.change(field, { target: { value: "750" } }));
      // The sum says what is on the screen, before it is saved.
      expect(bar()).toContain("750,00");
      const [settings] = screen
        .getAllByRole("link")
        .filter((each) => /Ayarlar/.test(each.textContent ?? ""));
      await settle(() => fireEvent.click(settings as HTMLElement));
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Kaydet ve çık" }))
      );
      await waitFor(() =>
        expect(moneyOf()).toMatchObject({ remaining: 75_000 })
      );
      await waitFor(() =>
        expect(
          screen.queryByRole("button", { name: "Kaydet ve çık" })
        ).toBeNull()
      );
    },
    SLOW
  );

  it(
    "says what was taken and what is left under the work, with the discount and the VAT",
    async () => {
      priced();
      deposit(30_000);
      show(<WorkOrderPage id={order} />);
      await screen.findByTestId("job-sum");
      expect(bar()).toMatch(/Toplam1\.000,00.*Alınan300,00.*Kalan700,00/);
      // The badge says where the job is: no steps are drawn beside it.
      expect(screen.queryByRole("list", { name: /aşama/i })).toBeNull();
      const totals = (label: string): string =>
        screen.getByText(label, { selector: "dt" }).parentElement
          ?.textContent ?? "";
      await write(screen.getByTestId("job-discount"), "100");
      await waitFor(() => expect(bar()).toMatch(/Toplam900,00.*Kalan600,00/));
      expect(
        screen.getByTestId<HTMLInputElement>("job-discount").value
      ).toMatch(/^100/);
      // Less than nothing is no discount: the field says so and nothing is saved.
      await write(screen.getByTestId("job-discount"), "-100");
      expect(
        screen.getByTestId("job-discount").getAttribute("aria-invalid")
      ).toBe("true");
      screen.getByText("İskonto eksi olamaz.");
      expect(bar()).toMatch(/Toplam900,00/);
      await press("Teslim et");
      expect(document.querySelector("dialog[open]")).toBeNull();
      await write(screen.getByTestId("job-discount"), "100");
      await settle(() => fireEvent.click(screen.getByText("KDV hariç")));
      await waitFor(() =>
        expect(bar()).toMatch(/Toplam1\.080,00.*Kalan780,00/)
      );
      expect(totals("KDV hariç tutar")).toMatch(/900,00/);
      expect(totals("KDV")).toMatch(/180,00/);
    },
    SLOW
  );

  it(
    "changes its words, its type and its customer in one window, in one step",
    async () => {
      priced();
      deposit(30_000);
      const type = save(world, "workorder.type", {
        code: "KPRT",
        name: "Kaporta",
      }).id;
      const right = save(world, "party.account", {
        name: "Elif Ak",
        kind: "individual",
      }).id;
      show(<WorkOrderPage id={order} />);
      const facts = await screen.findByTestId("job-facts");
      expect(facts.textContent).toMatch(/İş türü Onarım.*Şikâyet Fren sesi/);
      expect(facts.textContent).not.toContain("Tespit");
      await press("Düzenle");
      const dialog = await openDialog("job-edit");
      const inside = within(dialog);
      await write(
        inside.getByRole("textbox", { name: "Tespit", hidden: true }),
        "Disk çizik"
      );
      await settle(() =>
        fireEvent.click(
          inside.getByRole("combobox", { name: "İş türü", hidden: true })
        )
      );
      await settle(() =>
        fireEvent.click(
          screen.getByRole("option", { name: "Kaporta", hidden: true })
        )
      );
      await settle(() =>
        fireEvent.click(
          inside.getByRole("combobox", { name: /Müşteri/, hidden: true })
        )
      );
      const option = await screen.findByRole("option", {
        name: /Elif Ak/,
        hidden: true,
      });
      await settle(() => fireEvent.click(option));
      expect(inside.getByTestId("job-moves").textContent).toContain(
        "300,00 TL"
      );
      // Nothing is written before Kaydet.
      expect(
        rowOf(world.call("workorder.work-order:get", order)).finding
      ).toBeNull();
      await press("Kaydet", dialog);
      await waitFor(() =>
        expect(
          rowOf(world.call("workorder.work-order:get", order))
        ).toMatchObject({ finding: "Disk çizik", type, account: right })
      );
      expect(moneyOf().received).toBe(30_000);
      await waitFor(() =>
        expect(screen.getByTestId("job-facts").textContent).toMatch(
          /İş türü Kaporta.*Tespit Disk çizik/
        )
      );
    },
    SLOW
  );

  it(
    "is put right only once it is opened again when it is handed over",
    async () => {
      priced();
      deliver(world, order);
      show(<WorkOrderPage id={order} />);
      await screen.findByText(
        "Teslim edildi. Düzeltmek için Yeniden aç'a basın."
      );
      expect(screen.queryByRole("button", { name: "Düzenle" })).toBeNull();
    },
    SLOW
  );

  it(
    "takes a part of the money and lets the rest off, the last line typed in it",
    async () => {
      priced();
      show(<WorkOrderPage id={order} />);
      await add();
      await choose("BALATA", /Parça BALATA/);
      // Straight from the open row to the button.
      await press("Teslim et");
      const dialog = await openDialog("delivery-dialog");
      expect(dialog.textContent).toMatch(/Alınacak1\.600,00/);
      await pick("Bir kısmını aldım", dialog);
      await write(
        within(dialog).getByRole("textbox", { name: /^Alınan/, hidden: true }),
        "1500"
      );
      await press("Teslim et", dialog);
      expect(dialog.textContent).toContain("Birini seçin.");
      await pick("İskonto yap", dialog);
      await press("Teslim et", dialog);
      await waitFor(() => expect(status()).toBe("closed"));
      expect(moneyOf()).toMatchObject({ received: 150_000, remaining: 0 });
    },
    SLOW
  );

  it(
    "leaves no empty row behind on a job handed over: neither on the screen nor in its record",
    async () => {
      priced();
      const before = lines().length;
      show(<WorkOrderPage id={order} />);
      await add();
      await add();
      await leave();
      expect(
        screen.getAllByRole("button", { name: "Satırı kaldır" })
      ).toHaveLength(2);
      await press("Teslim et");
      const dialog = await openDialog("delivery-dialog");
      await pick("Hepsini aldım", dialog);
      await press("Teslim et", dialog);
      await waitFor(() => expect(status()).toBe("closed"));
      await screen.findByText("Teslim edildi");
      expect(lines()).toHaveLength(before);
      for (const table of screen.getAllByRole("table", { hidden: true }))
        for (const row of table.querySelectorAll("tbody tr"))
          expect(row.textContent).toMatch(/\d,\d{2} TL|kullanılmadı|eklenmedi/);
      expect(
        screen.queryByRole("button", { name: "Satırı kaldır", hidden: true })
      ).toBeNull();
    },
    SLOW
  );

  it.each([true, false])(
    "says beside the old invoice that its e-document is cancelled elsewhere, when it has one (%s)",
    async (hasEDocument) => {
      priced();
      const [invoice] = deliver(world, order, { invoice: true }).invoices;
      if (hasEDocument)
        valueOf(
          world.call("billing.invoice.eDocument", {
            invoice,
            number: "GIB2026000000042",
            uuid: null,
          })
        );
      const { version } = rowOf(world.call("workorder.work-order:get", order));
      valueOf(
        world.call("workorder.transition", {
          id: order,
          version,
          transition: "reopen",
        })
      );
      setLabour(world, order, { unitPrice: 15_000_000 });
      show(<WorkOrderPage id={order} />);
      await screen.findByTestId("job-sum");
      await press("Teslim et");
      const dialog = await openDialog("delivery-dialog");
      expect(dialog.textContent).toMatch(/Eski fatura 1\.000,00/);
      const warning = within(dialog).queryByText(
        "Eski faturanın e-belgesi burada iptal edilmez; kesildiği yerde ayrıca iptal edin."
      );
      expect(warning !== null).toBe(hasEDocument);
    },
    SLOW
  );

  it(
    "asks what became of the money when it is cancelled, and brings the job back",
    async () => {
      priced();
      deliver(world, order, {
        invoice: true,
        payment: { amount: 40_000, method: "cash" },
      });
      show(<WorkOrderPage id={order} />);
      await screen.findByRole("button", { name: "Tahsil et" });
      await menu("İptal et");
      const dialog = await openDialog("cancel-job");
      expect(dialog.textContent).toMatch(
        /400,00 TL alındı.*Kesilen fatura da iptal olur/
      );
      await press("İptal et", dialog);
      expect(dialog.textContent).toContain("Birini seçin.");
      await pick("Geri verdim", dialog);
      await press("İptal et", dialog);
      await waitFor(() => expect(status()).toBe("cancelled"));
      const back = await screen.findByRole("button", {
        name: "İptali geri al",
      });
      expect(screen.queryByRole("button", { name: "Tahsil et" })).toBeNull();
      await settle(() => fireEvent.click(back));
      const question = await openDialog("restore-job");
      const [{ number }] = world.read<{ number: string }>(
        "SELECT number FROM commercialdocument_document WHERE type = 'sales_invoice'"
      ) as [{ number: string }];
      within(question).getByText(
        `${number} faturası iptal kalır; gerekirse yeniden kesin.`
      );
      await pick("Bende", question);
      await press("İptali geri al", question);
      await waitFor(() => expect(status()).toBe("closed"));
      expect(moneyOf()).toMatchObject({ received: 40_000, remaining: 60_000 });
    },
    SLOW
  );

  it(
    "says that the invoice stays cancelled though no money was given back",
    async () => {
      priced();
      deliver(world, order, { invoice: true });
      const { version } = rowOf(world.call("workorder.work-order:get", order));
      valueOf(
        world.call("workorder.transition", {
          id: order,
          version,
          transition: "cancel",
        })
      );
      show(<WorkOrderPage id={order} />);
      await screen.findByRole("button", { name: "İptali geri al" });
      await press("İptali geri al");
      const question = await openDialog("restore-job");
      expect(question.textContent).toMatch(/faturası iptal kalır/);
      expect(question.textContent).not.toContain("Para şimdi kimde?");
      await press("İptali geri al", question);
      await waitFor(() => expect(status()).toBe("closed"));
    },
    SLOW
  );

  it(
    "says that a row is incomplete until it is completed or removed",
    async () => {
      const words = "Yarım kalan satırı tamamlayın ya da silin.";
      show(<WorkOrderPage id={order} />);
      for (const end of ["complete", "remove"]) {
        await add();
        await choose("Vida", /Yazdığınız gibi/);
        await press("Teslim et");
        await screen.findByText(words);
        if (end === "complete") {
          await fill(/^Fiyat/, "Fiyat", "20");
          await leave();
          await waitFor(() => expect(lines()).toHaveLength(1));
        } else
          await settle(() =>
            fireEvent.click(
              screen.getByRole("button", { name: "Satırı kaldır" })
            )
          );
        await waitFor(() => expect(screen.queryByText(words)).toBeNull());
      }
    },
    SLOW
  );

  it(
    "asks about a payment over what is left, and takes a wrong one back from Alınan",
    async () => {
      priced();
      deliver(world, order);
      show(<WorkOrderPage id={order} />);
      const collect = async (): Promise<HTMLElement> => {
        await settle(() =>
          fireEvent.click(screen.getByRole("button", { name: "Tahsil et" }))
        );
        await waitFor(() =>
          expect(document.querySelector("dialog[open]")).not.toBeNull()
        );
        return document.querySelector("dialog[open]") as HTMLElement;
      };
      await screen.findByRole("button", { name: "Tahsil et" });
      const dialog = await collect();
      await write(
        within(dialog).getByRole("textbox", { name: /^Tutar/, hidden: true }),
        "10000"
      );
      await press("Tahsil et", dialog);
      await screen.findByText("Kalan 1.000,00 TL, siz 10.000,00 TL yazdınız.");
      const answer = (name: string): Promise<void> =>
        settle(() =>
          fireEvent.click(screen.getByRole("button", { name, hidden: true }))
        );
      // Pressed without reading, the button in hand is the one that puts it right.
      await waitFor(() =>
        expect(document.activeElement?.textContent).toBe("Düzelt")
      );
      await answer("Düzelt");
      expect(moneyOf().received).toBe(0);
      const typed = within(dialog).getByRole<HTMLInputElement>("textbox", {
        name: /^Tutar/,
        hidden: true,
      });
      await waitFor(() => expect(document.activeElement).toBe(typed));
      expect([typed.selectionStart, typed.selectionEnd]).toEqual([
        0,
        typed.value.length,
      ]);
      await press("Tahsil et", dialog);
      await screen.findByText(/^Kalan 1\.000,00 TL/);
      await answer("Fazlasını da aldım");
      await waitFor(() => expect(moneyOf().received).toBe(1_000_000));
      const taken = await screen.findByRole("button", {
        name: /^Alınan ödemeler/,
      });
      await settle(() => fireEvent.click(taken));
      const payments = await openDialog("payments");
      await press("Tahsilatı iptal et", payments);
      const question = await screen.findByText("Tahsilat iptal edilsin mi?");
      await press(
        "Tahsilatı iptal et",
        question.closest("dialog") as HTMLElement
      );
      await waitFor(() =>
        expect(moneyOf()).toMatchObject({ received: 0, remaining: 100_000 })
      );
      await waitFor(() => expect(bar()).toMatch(/Kalan1\.000,00/));
    },
    SLOW
  );

  it(
    "says why an amount below zero is not taken, in a field empty until then too",
    async () => {
      show(<WorkOrderPage id={order} />);
      for (const [id, words] of [
        ["labour-amount", "İşçilik eksi olamaz."],
      ] as const) {
        await write(await screen.findByTestId(id), "-100");
        expect(await screen.findByText(words)).toBeDefined();
        await write(screen.getByTestId(id), "");
        await waitFor(() => expect(screen.queryByText(words)).toBeNull());
      }
    },
    SLOW
  );

  it(
    "shows no other payer's share of a cancelled job",
    async () => {
      priced();
      valueOf(
        world.call("workorder.transition", {
          id: order,
          version: rowOf(world.call("workorder.work-order:get", order)).version,
          transition: "cancel",
        })
      );
      show(<WorkOrderPage id={order} />);
      await screen.findByTestId("job-sum");
      expect(screen.queryByText("Diğer ödeyenin payı")).toBeNull();
      expect(bar()).not.toMatch(/Kalan|Alınan/);
    },
    SLOW
  );

  it(
    "gives back what was taken over it, and renews an invoice that is no longer right",
    async () => {
      priced();
      deliver(world, order, {
        invoice: true,
        payment: { amount: 100_000, method: "cash" },
      });
      valueOf(
        world.call("workorder.transition", {
          id: order,
          version: rowOf(world.call("workorder.work-order:get", order)).version,
          transition: "reopen",
        })
      );
      setLabour(world, order, { unitPrice: 7_000_000 });
      deliver(world, order, { overpaid: "kept" });
      show(<WorkOrderPage id={order} />);
      await screen.findByText(/Kesilen fatura 1\.000,00 TL, iş şimdi 700,00/);
      await settle(() =>
        fireEvent.click(screen.getByRole("button", { name: "Yenisini kes" }))
      );
      await settle(() =>
        fireEvent.click(
          within(
            document.querySelector("dialog[open]") as HTMLElement
          ).getByRole("button", { name: "Yenisini kes", hidden: true })
        )
      );
      await waitFor(() =>
        expect(printed.map(({ output }) => output)).toEqual(["invoice"])
      );
      cleanup();
      show(<WorkOrderPage id={order} />);
      const back = await screen.findByRole("button", { name: "Para geri ver" });
      await settle(() => fireEvent.click(back));
      const dialog = await openDialog("refund-dialog");
      await press("Geri verdim", dialog);
      await waitFor(() => expect(moneyOf().toReturn).toBe(0));
    },
    SLOW
  );
});
