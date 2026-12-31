import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { ReadOnlyProvider } from "@handijitcom/app-kit/react";
import { serviceWriteChannels } from "@handijitcom/engine-service-and-work-order";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { FieldReturnExtras } from "../lib/react/pages/field-return-extras";
import { CommissionMonthPage } from "../lib/react/pages/personnel";
import { deliver, save, setLabour, SLOW, valueOf } from "./support/world";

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

/** The channels the screen asked, in order. */
let asked: string[];
let world: TestWorld;
beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse(NOW), toFake: ["Date"] });
  asked = [];
  world = createTestWorld({ now: () => Date.now() });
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

/** A screen over the world's own channels, in the program's frame. */
const show = (screenOf: ReactElement): void => {
  const bridge = {
    invoke: (
      channel: string,
      input: { channel: string; input: unknown }
    ): Promise<unknown> => {
      if (channel === "program:invoke") asked.push(input.channel);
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
      newRecordKey
      bridge={bridge as never}
      initial={{ view: "staff" } as never}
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
              terms: {},
              menu: ["personnel"],
              customerTabs: [],
              modules: ["catalog", "parts", "party", "personnel", "commission"],
            } as never
          }
        >
          {screenOf}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};
const click = async (element: HTMLElement): Promise<void> => {
  await act(async () => {
    fireEvent.click(element);
    await Promise.resolve();
  });
};

describe("the month's prim", () => {
  it(
    "opens a month never computed while the program is read-only, and asks for it once",
    async () => {
      show(
        <ReadOnlyProvider notice={"Salt okunur" as never}>
          <CommissionMonthPage />
        </ReadOnlyProvider>
      );
      expect(
        await screen.findByText(/Bu ay prim doğuran iş yok/u)
      ).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      // Nothing it asks is refused by the license, and nothing makes it ask again.
      await act(() => new Promise((done) => setTimeout(done, 300)));
      const writes = serviceWriteChannels();
      expect(asked.filter((channel) => writes.includes(channel))).toEqual([]);
      expect(
        asked.filter((channel) => channel === "commission.month")
      ).toHaveLength(1);
    },
    SLOW
  );

  it(
    "is one screen: the last month with its people and total, approved where it says it locks",
    async () => {
      // Done in November, looked at in December: the engine's clock never goes back.
      world.close();
      vi.setSystemTime(Date.parse("2026-11-10T09:00:00.000Z"));
      world = createTestWorld({ now: () => Date.now() });
      const usta = save(world, "staff.employee", { name: "Hasan Usta" }).id;
      const rule = save(world, "commission.rule", {
        name: "Yüzde on",
        method: "percent",
        rate: 1000,
      });
      const type = save(world, "workorder.type", {
        code: "ONR",
        name: "Onarım",
      });
      const account = save(world, "party.account", {
        name: "Ayşe Yılmaz",
        kind: "individual",
      });
      const { id } = save(world, "workorder.work-order", {
        type: type.id,
        account: account.id,
      });
      setLabour(world, id, { unitPrice: 10_000_000, employee: usta });
      deliver(world, id);
      vi.setSystemTime(Date.parse(NOW));

      show(<CommissionMonthPage />);
      expect(await screen.findByText("Hasan Usta")).toBeTruthy();
      expect(screen.getByTestId("commission-lock").textContent).toContain(
        "ay kilitlenir"
      );
      expect(screen.queryByRole("button", { name: "İleri" })).toBeNull();
      const total = (): string =>
        screen.getByText("Toplam prim").parentElement?.textContent ?? "";
      // 10% of the labour without its VAT: 1.000,00 with 20% in it.
      expect(total()).toContain("83,33");
      // Looked at, nothing is written and there is nothing to print yet.
      const periods = (): number =>
        world.read("SELECT id FROM commission_period").length;
      expect(periods()).toBe(0);
      const printing = { name: "Prim dökümünü yazdır" };
      expect(screen.queryByRole("button", printing)).toBeNull();

      // Its rule changes meanwhile: refused, and the new prim is shown.
      vi.setSystemTime(Date.parse("2026-12-14T09:05:00.000Z"));
      save(world, "commission.rule", {
        id: rule.id,
        version: rule.version,
        rate: 2000,
      });
      const approve = async (): Promise<void> => {
        await click(screen.getByRole("button", { name: "Primi onayla" }));
        await click(
          within(await screen.findByRole("dialog")).getByRole("button", {
            name: "Primi onayla",
          })
        );
      };
      await approve();
      await vi.waitFor(() => expect(total()).toContain("166,67"));
      expect(periods()).toBe(0);

      await approve();
      expect(await screen.findByRole("button", printing)).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Primi onayla" })).toBeNull();
      expect(screen.getByTestId("commission-lock").textContent).toContain(
        "sonradan değişen iş primi değiştirmez"
      );
      expect(
        valueOf<{ period: { status: string }; totalAmount: number }>(
          world.call("commission.month", { month: "2026-11" })
        )
      ).toMatchObject({ period: { status: "approved" }, totalAmount: 16_667 });
      expect(asked).not.toContain("commission.period.compute");
    },
    SLOW
  );

  it(
    "approves nothing in a month without prim",
    async () => {
      show(<CommissionMonthPage />);
      expect(
        await screen.findByText(/Bu ay prim doğuran iş yok/u)
      ).toBeTruthy();
      expect(
        screen
          .getByRole("button", { name: "Primi onayla" })
          .hasAttribute("disabled")
      ).toBe(true);
    },
    SLOW
  );
});

describe("Ölçüm on a device with two forms", () => {
  const form = (code: string, name: string, label: string): string => {
    const { id, version } = valueOf<{ id: string; version: number }>(
      world.call("forms.template.fields.save", {
        code,
        name,
        kind: "measurement",
        objectType: "vehicle",
        fields: [
          {
            code: "deger",
            label,
            kind: "measurement",
            unit: "mm",
            decimals: 0,
            lower: 10_000,
            upper: 200_000,
          },
        ],
      })
    );
    valueOf(world.call("forms.template.publish", { id, version }));
    return id;
  };
  const jobOf = (): string => {
    const account = save(world, "party.account", {
      name: "Ayşe Yılmaz",
      kind: "individual",
    });
    const type = save(world, "workorder.type", { code: "ONR", name: "Onarım" });
    return save(world, "workorder.work-order", {
      type: type.id,
      account: account.id,
      object: save(world, "vehicle.profile", {
        plate: "34 GG 100",
        owner: account.id,
      }).object,
    }).id;
  };
  const kept = (): number =>
    Number(
      (
        world.read(
          "SELECT COUNT(*) AS n FROM dynamicform_response WHERE deleted_at IS NULL"
        )[0] as { n: number }
      ).n
    );
  const choose = async (name: string): Promise<void> => {
    await click(screen.getByRole("combobox", { name: /Form/u }));
    await click(await screen.findByRole("option", { name }));
  };
  const field = (name: RegExp): HTMLInputElement =>
    screen.getByRole("textbox", { name });

  it(
    "chooses the form in the window, and loses nothing typed in the other",
    async () => {
      form("FREN", "Fren ölçümü", "Balata");
      form("LASTIK", "Lastik ölçümü", "Diş");
      const job = jobOf();
      const onMeasured = vi.fn();
      show(<FieldReturnExtras workOrder={job} onMeasured={onMeasured} />);
      await click(await screen.findByRole("button", { name: "Ölçüm" }));
      // The measurement's own window, not one that asks for the form first.
      expect(
        screen.getByRole("button", { name: "Ölçümü kaydet" })
      ).toBeTruthy();
      const first = field(/Balata|Diş/u);
      const isBrake =
        first.labels?.[0]?.textContent?.includes("Balata") === true;
      const [other, own] = isBrake
        ? ["Lastik ölçümü", "Fren ölçümü"]
        : ["Fren ölçümü", "Lastik ölçümü"];
      fireEvent.change(first, { target: { value: "5" } });
      await choose(other as string);
      expect(field(/Balata|Diş/u).value).toBe("");
      fireEvent.change(field(/Balata|Diş/u), { target: { value: "7" } });
      await choose(own as string);
      expect(field(/Balata|Diş/u).value).toBe("5");
      await click(screen.getByRole("button", { name: "Ölçümü kaydet" }));
      // The other form is typed in too: it opens with it, and is saved in turn.
      await vi.waitFor(() => expect(field(/Balata|Diş/u).value).toBe("7"));
      expect(kept()).toBe(1);
      await click(screen.getByRole("button", { name: "Ölçümü kaydet" }));
      await vi.waitFor(() => expect(kept()).toBe(2));
      // The day's return is told of the job measured.
      await vi.waitFor(() => expect(onMeasured).toHaveBeenCalledWith(job));
      await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    },
    SLOW
  );

  it(
    "has no form field with one form",
    async () => {
      form("FREN", "Fren ölçümü", "Balata");
      const job = jobOf();
      show(<FieldReturnExtras workOrder={job} onMeasured={vi.fn()} />);
      await click(await screen.findByRole("button", { name: "Ölçüm" }));
      expect(field(/Balata/u)).toBeTruthy();
      expect(screen.queryByRole("combobox", { name: /Form/u })).toBeNull();
    },
    SLOW
  );
});
