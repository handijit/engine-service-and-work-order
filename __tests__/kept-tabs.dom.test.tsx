import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { useShellNavigate } from "@handijitcom/app-kit/react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import { ServiceProvider } from "@handijitcom/engine-service-and-work-order/react";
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
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { isFormRoute, screenOf } from "../lib/react/program";
import type { ServiceRoute } from "../lib/react/routes";
import { releaseClock, setClock } from "./support/clock";
import { save, SLOW, valueOf } from "./support/world";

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
  terms: { object: "Araç", "object.plural": "Araçlar" },
  modules: [],
  menu: [
    "today",
    "calls",
    "work-orders",
    "workshop",
    "customers",
    "services",
    "parts",
    "billing",
    "staff",
    "reports",
  ],
  customerTabs: ["customers", "objects", "contracts", "quotes"],
  intake: {
    receives: "work-order",
    title: "Araç kabul",
    codeLabel: "Plaka",
    finishLabel: "Kaydet",
    isVehicle: true,
  },
} as never);

let world: TestWorld;
let go: (route: ServiceRoute) => void;
beforeEach(() => {
  setClock();
  world = createTestWorld();
  save(world, "asset.type", { code: "arac", name: "Araç", meter_unit: "km" });
  save(world, "workorder.type", { code: "B", name: "Bakım" });
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
});
afterEach(() => {
  releaseClock();
  world.close();
});

const settle = async (work: () => void): Promise<void> => {
  await act(async () => {
    work();
    await Promise.resolve();
  });
};
/** Gives the test the frame's own way to a page. */
const Way = ({ children }: { readonly children: ReactNode }): ReactNode => {
  go = useShellNavigate<ServiceRoute>();
  return children;
};
/** The program's frame as it is run: every screen in a tab that stays. */
const open = async (
  initial: ServiceRoute,
  profile = PROFILE
): Promise<void> => {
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
  await settle(() => {
    render(
      <ProgramFrame<ServiceRoute>
        tabs
        isWriteRoute={isFormRoute}
        name="Program"
        glyph={"wrench" as never}
        bridge={bridge as never}
        initial={initial}
        items={
          [
            { id: "today", label: "Bugün", route: { view: "today" } },
            { id: "calls", label: "Çağrılar", route: { view: "calls" } },
            {
              id: "work-orders",
              label: "İş emirleri",
              route: { view: "work-orders" },
            },
            { id: "intake", label: "Araç kabul", route: { view: "intake" } },
          ] as never
        }
        settings={{ id: "settings", route: { view: "settings" }, icon: null }}
        help={[]}
        helpScreenOf={() => "today"}
      >
        {(shown): ReactElement => (
          <ServiceProvider bridge={bridge as never} profile={profile}>
            <Way>{screenOf(shown, profile)}</Way>
          </ServiceProvider>
        )}
      </ProgramFrame>
    );
  });
  await screen.findByRole("navigation", { name: "Açık sekmeler" });
};
/** The names of the open tabs, in their order. */
const openTabs = (): string[] =>
  within(screen.getByRole("navigation", { name: "Açık sekmeler" }))
    .getAllByRole("listitem")
    .map((tab) => tab.textContent ?? "");
const press = async (name: string | RegExp): Promise<void> => {
  // An empty list has its new record's button in its middle too.
  const [button] = await screen.findAllByRole("button", { name });
  await settle(() => fireEvent.click(button as HTMLElement));
};
/** Comes back to an open tab. */
const showTab = (name: RegExp): Promise<void> =>
  settle(() =>
    fireEvent.click(
      within(
        screen.getByRole("navigation", { name: "Açık sekmeler" })
      ).getAllByRole("button", { name })[0] as HTMLElement
    )
  );
const type = async (label: RegExp, value: string): Promise<void> => {
  const field = await screen.findByLabelText(label, {
    selector: "input, textarea",
  });
  await settle(() => fireEvent.change(field, { target: { value } }));
};

describe("screens that stay open in their tabs", () => {
  it(
    "a saved form is not there any more when its list comes back",
    async () => {
      await open({ view: "work-orders", tab: "types" });
      await press("Hazır iş ekle");
      await screen.findByRole("dialog");
      await type(/^Ad/, "Rot ayarı");
      await type(/^Fiyat/, "750");
      await settle(() =>
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", {
            name: "Kaydet",
          })
        )
      );
      await screen.findByRole("heading", { name: "Rot ayarı" });
      await settle(() => go({ view: "work-orders", tab: "types" }));
      await screen.findByRole("heading", { name: "Hazır işler" });
      expect(screen.queryByRole("dialog")).toBeNull();
    },
    SLOW
  );

  it(
    "a form opened by its route opens each time it is asked for",
    async () => {
      await open({ view: "calls" });
      await screen.findByRole("heading", { name: "Çağrılar" });
      for (const from of ["calls", "today", "today"] as const) {
        await settle(() => go({ view: from }));
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
        await settle(() => go({ view: "calls", isNew: true }));
        await screen.findByRole("dialog");
        await press("Vazgeç");
        await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      }
    },
    SLOW
  );

  it(
    "a deleted record's tab goes back to its list",
    async () => {
      const id = valueOf<string>(
        world.call("catalog.service.save", {
          name: "Rot ayarı",
          price: 75_000,
          vatRate: 2000,
        })
      );
      await open({ view: "today" });
      await settle(() => go({ view: "service", id }));
      await screen.findByRole("heading", { name: "Rot ayarı" });
      await press("Diğer işlemler");
      const item = await screen.findByRole("menuitem", {
        name: "Hazır işi sil",
      });
      await settle(() => fireEvent.click(item));
      await press("Hazır işi sil");
      await screen.findByRole("heading", { name: "Hazır işler" });
      expect(openTabs()).toHaveLength(2);
      expect(openTabs().join()).not.toContain("Rot ayarı");
      // Back goes past it.
      await press(/^Geri/);
      expect(screen.queryByRole("heading", { name: "Rot ayarı" })).toBeNull();
    },
    SLOW
  );

  it(
    "a saved intake makes room for its work order and starts empty the next time",
    async () => {
      await open({ view: "today" });
      await settle(() => go({ view: "intake" }));
      await type(/^Plaka/, "34 KYP 101");
      await type(/^Sahibinin adı/, "Deneme Kişi");
      await press("Kaydet");
      await waitFor(() => expect(openTabs().join()).toContain("34 KYP 101"));
      expect(openTabs()).toHaveLength(2);
      expect(openTabs().join()).not.toContain("Araç kabul");
      await settle(() => go({ view: "intake" }));
      const plate = await screen.findByLabelText<HTMLInputElement>(/^Plaka/, {
        selector: "input",
      });
      expect(plate.value).toBe("");
    },
    SLOW
  );

  it(
    "a notice's button opens its record after its own tab is closed",
    async () => {
      save(world, "party.account", {
        name: "Deneme Kişi",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      await open({ view: "today" });
      await settle(() => go({ view: "customers" }));
      await press(/^Yeni müşteri/);
      await screen.findByRole("dialog");
      await type(/^Ad\b(?! ya da)/, "Deneme Kişi");
      await settle(() =>
        fireEvent.click(
          within(screen.getByRole("dialog")).getByRole("button", {
            name: "Kaydet",
          })
        )
      );
      const notice = await screen.findByRole("button", { name: "Kaydı aç" });
      const strip = within(
        screen.getByRole("navigation", { name: "Açık sekmeler" })
      );
      await settle(() =>
        fireEvent.click(
          strip.getByRole("button", { name: /^Müşteriler.*kapat/iu })
        )
      );
      // The card just saved has no phone: the number is the other one's.
      expect(screen.queryByText(/0532 111 22 33/u)).toBeNull();
      await settle(() => fireEvent.click(notice));
      await screen.findAllByText(/0532 111 22 33/u);
      expect(
        openTabs().filter((tab) => tab.includes("Deneme Kişi"))
      ).toHaveLength(2);
    },
    SLOW
  );

  it(
    "what is typed over a customer's own details stays while another tab is looked at",
    async () => {
      const { id } = save(world, "party.account", {
        name: "Deneme Kişi",
        kind: "individual",
        phone: "0532 111 22 33",
      });
      await open({ view: "today" });
      await settle(() => go({ view: "intake", customer: id }));
      const field = (label: RegExp): Promise<HTMLInputElement> =>
        screen.findByLabelText<HTMLInputElement>(label, { selector: "input" });
      await waitFor(async () =>
        expect((await field(/^Sahibinin adı/)).value).toBe("Deneme Kişi")
      );
      const other = save(world, "party.account", {
        name: "Başka Kişi",
        kind: "individual",
        phone: "0533 444 55 66",
      });
      expect(other.id).not.toBe(id);
      // Somebody else brought it: picked from the names offered.
      await settle(() =>
        (
          screen.getByLabelText(/^Sahibinin adı/, {
            selector: "input",
          }) as HTMLElement
        ).focus()
      );
      await type(/^Sahibinin adı/, "Başka");
      const offered = await screen.findByRole("option", { name: /Başka Kişi/ });
      await settle(() => fireEvent.click(offered));
      expect((await field(/^Sahibinin adı/)).value).toBe("Başka Kişi");
      await settle(() => go({ view: "calls" }));
      await screen.findByRole("heading", { name: "Çağrılar" });
      await showTab(/^Araç kabul/);
      await new Promise((done) => setTimeout(done, 500));
      expect((await field(/^Sahibinin adı/)).value).toBe("Başka Kişi");
      expect((await field(/^Telefon/)).value).toBe("0533 444 55 66");
    },
    SLOW
  );
});

describe("a form looked away from", () => {
  /** Every box of the open form and what is in it. */
  const boxes = (): (HTMLInputElement | HTMLTextAreaElement)[] => [
    ...(
      screen.queryByRole("dialog") ?? screen.getByRole("main")
    ).querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
      "input:not([type=checkbox]):not([type=radio]):not([type=file]), textarea"
    ),
  ];
  const written = (): string[] => boxes().map(({ value }) => value);

  it.each<[string, ServiceRoute, string | RegExp]>([
    ["customers", { view: "customers" }, /^Yeni müşteri/],
    ["ready works", { view: "work-orders", tab: "types" }, /^Hazır iş ekle/],
    ["calls", { view: "calls" }, /^Yeni çağrı/],
    [
      "appointments",
      { view: "workshop", tab: "appointments" },
      /^Yeni randevu/,
    ],
    ["contracts", { view: "customers", tab: "contracts" }, /^Yeni sözleşme/],
    ["quotes", { view: "customers", tab: "quotes" }, /^Yeni teklif/],
    ["staff", { view: "staff" }, /^Yeni personel/],
    ["parts", { view: "parts", tab: "parts" }, /^Yeni parça/],
  ])(
    "has all that was typed in it: %s",
    async (_name, route, button) => {
      await open({ view: "today" });
      await settle(() => go(route));
      await press(button);
      await screen.findByRole("dialog");
      for (const box of boxes())
        if (["text", "textarea"].includes(box.type) && !box.readOnly)
          await settle(() =>
            fireEvent.change(box, { target: { value: "12" } })
          );
      const before = written();
      expect(before).toContain("12");
      const tab = openTabs().length - 1;
      await settle(() => go({ view: "reports" }));
      await screen.findByRole("heading", { name: "Raporlar" });
      await settle(() =>
        fireEvent.click(
          within(
            within(
              screen.getByRole("navigation", { name: "Açık sekmeler" })
            ).getAllByRole("listitem")[tab] as HTMLElement
          ).getAllByRole("button")[0] as HTMLElement
        )
      );
      await screen.findByRole("dialog");
      await settle(() => new Promise((done) => setTimeout(done, 500)) as never);
      expect(written()).toEqual(before);
    },
    SLOW
  );
});

describe("a ready text changed before it is sent", () => {
  it(
    "stays as it was changed while another tab is looked at",
    async () => {
      world.close();
      world = createTestWorld({
        now: () => Date.parse("2026-11-12T08:00:00.000Z"),
        sector: {
          settings: {
            "safekeeping.kind": "tire_set",
            "recall.seasons": [{ season: "winter", startsOn: "11-15" }],
          },
        },
      });
      const owner = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
        phone: "0532 111 22 33",
      }).id;
      valueOf(
        world.call("safekeeping.item.receive", {
          object: save(world, "vehicle.profile", {
            plate: "34 ABC 123",
            owner,
          }).object,
          account: owner,
          type: "tire_set",
          tire: { size: "205/55 R16", brand: "Lassa", season: "winter" },
        })
      );
      valueOf(world.call("recall.scan", {}));
      await open(
        { view: "today" },
        {
          ...PROFILE,
          modules: ["safekeeping"],
          menu: [...PROFILE.menu, "storage"],
        }
      );
      await settle(() => go({ view: "storage", tab: "season" }));
      await press(/^Diğer işlemler/);
      const item = await screen.findByRole("menuitem", { name: "Davet metni" });
      await settle(() => fireEvent.click(item));
      const box = async (): Promise<HTMLTextAreaElement> =>
        within(await screen.findByRole("dialog")).getByRole("textbox");
      await settle(() => undefined);
      const field = await box();
      await settle(() =>
        fireEvent.change(field, { target: { value: "Yarın bekleriz" } })
      );
      await settle(() => go({ view: "reports" }));
      await screen.findByRole("heading", { name: "Raporlar" });
      await settle(() =>
        fireEvent.click(
          within(
            within(
              screen.getByRole("navigation", { name: "Açık sekmeler" })
            ).getAllByRole("listitem")[1] as HTMLElement
          ).getAllByRole("button")[0] as HTMLElement
        )
      );
      await settle(() => new Promise((done) => setTimeout(done, 500)) as never);
      expect((await box()).value).toBe("Yarın bekleriz");
    },
    SLOW
  );
});

/**
 * A page's reads and effects run again each time its tab comes on view: what one writes in a box
 * would write over the user. A read writes nothing; an effect that reads writes only what no box
 * of the page changes.
 */
it("no read of a page writes in its form, but once", () => {
  const root = resolve(import.meta.dirname, "../lib/react");
  const bodiesOf = (text: string, hook: string): string[] =>
    [...text.matchAll(new RegExp(`\\b${hook}(?:<[^(]*>)?\\(`, "g"))].map(
      ({ index }) => {
        let depth = 0;
        let end = index;
        do {
          end += text.slice(end).search(/[()]/) + 1;
          depth += text[end - 1] === "(" ? 1 : -1;
        } while (depth > 0);
        return text.slice(index, end);
      }
    );
  const writing = readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".tsx"))
    .flatMap((file) => {
      const text = readFileSync(join(root, file), "utf8");
      const reads = bodiesOf(text, "useLoad").filter((body) =>
        /\b(?:set|pick|fill|change|reset)[A-Z]?\w*\(/.test(body)
      );
      const effects = bodiesOf(text, "useEffect").filter(
        (body) =>
          /\.then\(|\bawait\b/.test(body) &&
          [...body.matchAll(/\bset[A-Z]\w*/g)].some(([setter]) =>
            new RegExp(
              `\\bon(?:Change|Input)=\\{(?:[^{}]|\\{[^{}]*\\})*\\b${setter}\\b`
            ).test(text)
          )
      );
      return [...reads, ...effects]
        .filter((body) => !body.includes(".current"))
        .map((body) => `${file}: ${body.slice(0, 80)}`);
    });
  expect(writing).toEqual([]);
});
