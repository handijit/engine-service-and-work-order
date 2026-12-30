import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import { defineServiceProgram } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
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
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ServiceProvider } from "../lib/react/kit";
import { IntakeWizard } from "../lib/react/pages/intake";
import { TyreIntakeWizard } from "../lib/react/pages/storage-intake";
import { StorageItemPage } from "../lib/react/pages/storage-item";
import type { ServiceRoute } from "../lib/react/routes";
import { save, SLOW, valueOf as answerOf } from "./support/world";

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

const programOf = (
  receives: "work-order" | "tyre-set",
  isVehicle: boolean
): ServiceProgramProfile =>
  defineServiceProgram({
    sector: "test",
    terms: { object: "Araç" },
    menu: ["today", "intake", "work-orders", "storage", "staff", "reports"],
    intake: {
      title: "Kabul",
      codeLabel: "Plaka",
      codePlaceholder: "34 ABC 123",
      isVehicle,
      finishLabel: "Bitir",
      receives,
    },
    customerTabs: ["customers", "objects"],
    modules: ["safekeeping"],
  });

let world: TestWorld;
/** The photos' channel is cut (the disk, the window). */
let photosFail = false;
/** How long a slow computer takes to find a plate (ms). */
let searchTakes = 0;
beforeEach(() => {
  world = createTestWorld();
  searchTakes = 0;
  (window as unknown as { desktop: object }).desktop = {
    invoke: () => Promise.resolve(null),
    on: () => () => undefined,
    platform: "darwin",
  };
});
afterEach(() => {
  world.close();
});

const settle = async (work: () => void): Promise<void> => {
  await act(async () => {
    work();
    await Promise.resolve();
  });
};

/** The intake in the program's frame, over the world's own channels, with one way out in the menu. */
const show = async (
  receives: "work-order" | "tyre-set",
  code?: string,
  isVehicle = true,
  customer?: string,
  kept?: string
): Promise<{ unmount: () => void }> => {
  let shown: { unmount: () => void } = { unmount: () => undefined };
  const bridge = {
    invoke: async (
      channel: string,
      input: { channel: string; input: unknown }
    ): Promise<unknown> => {
      if (searchTakes > 0 && input?.channel === "intake.start")
        await new Promise((done) => setTimeout(done, searchTakes));
      // A program answers later than it is asked: the list is seen searching first.
      if (input?.channel === "workorder.view.customers")
        await new Promise((done) => setTimeout(done, 5));
      return Promise.resolve(
        channel === "program:invoke"
          ? world.call(input.channel, input.input)
          : channel === "program:info"
            ? { name: "Program", version: "1.0.0", readOnly: false }
            : channel === "encryption:state"
              ? { status: "off" }
              : channel === "outputs:render"
                ? { document: null, error: "Yazıcı yok." }
                : channel === "attachments:photos"
                  ? photosFail
                    ? Promise.reject(new Error("cut"))
                    : { outcomes: [{ status: "added" }] }
                  : []
      );
    },
  };
  const Intake = receives === "tyre-set" ? TyreIntakeWizard : IntakeWizard;
  await settle(() => {
    shown = render(
      <ProgramFrame<ServiceRoute>
        name="Program"
        glyph={"wrench" as never}
        bridge={bridge as never}
        initial={{ view: "intake" }}
        items={
          [
            { id: "reports", label: "Raporlar", route: { view: "reports" } },
          ] as never
        }
        settings={{ id: "settings", route: { view: "settings" }, icon: null }}
        help={[]}
        helpScreenOf={() => "parts"}
      >
        {(route) => (
          <ServiceProvider
            bridge={bridge as never}
            profile={programOf(receives, isVehicle)}
          >
            {kept !== undefined ? (
              <StorageItemPage id={kept} />
            ) : route.view === "intake" ? (
              <Intake
                {...(code === undefined ? {} : { code })}
                {...(customer === undefined ? {} : { customer })}
              />
            ) : (
              <p>{`left to ${route.view}`}</p>
            )}
          </ServiceProvider>
        )}
      </ProgramFrame>
    );
  });
  return shown;
};

/** A field by its label; the list open under it is called the same. */
const FIELD = { selector: "input, textarea" };
const type = (name: RegExp, value: string): Promise<void> =>
  settle(() =>
    fireEvent.change(screen.getByLabelText(name, FIELD), { target: { value } })
  );
const press = (name: string): Promise<void> =>
  settle(() => fireEvent.click(screen.getByRole("button", { name })));
const toMenu = (): Promise<void> =>
  settle(() => fireEvent.click(screen.getByRole("link", { name: "Raporlar" })));
/** The question before what was entered is dropped, or null. */
const question = (): HTMLElement | null =>
  screen.queryByRole("button", { name: "Sil ve çık" });

/** Leaves by the menu, is asked, stays: the step and what it holds are still there. */
const staysAsked = async (heading: string): Promise<void> => {
  await toMenu();
  await waitFor(() => expect(question()).not.toBeNull());
  await settle(() =>
    fireEvent.click(
      within(
        question()?.closest(
          "dialog, [role=alertdialog], [role=dialog]"
        ) as HTMLElement
      ).getByRole("button", { name: "Ekranda kal" })
    )
  );
  await waitFor(() => expect(question()).toBeNull());
  // The screen's own title may carry the step's name too.
  expect(
    screen.getAllByRole("heading", { name: heading }).length
  ).toBeGreaterThan(0);
};
const leavesUnasked = async (view: string): Promise<void> => {
  await screen.findByText(`left to ${view}`);
  expect(question()).toBeNull();
};
const dropPhoto = async (): Promise<void> => {
  const input = document.querySelector("input[type=file]") as HTMLElement;
  fireEvent.change(input, {
    target: { files: [new File(["x"], "on.jpg", { type: "image/jpeg" })] },
  });
  await screen.findByRole("img", { name: "on.jpg" });
};
/** A vehicle not on record yet, and its owner. */
const register = async (): Promise<void> => {
  await type(/^Plaka/, "34kyp101");
  await staysAsked("Kabul");
  expect(screen.getByLabelText<HTMLInputElement>(/^Plaka/, FIELD).value).toBe(
    "34 KYP 101"
  );
  await type(await ownerField(), "Deneme Kişi");
};
const ownerField = async (): Promise<RegExp> => {
  await screen.findByLabelText(/^Sahibinin adı/, FIELD);
  return /^Sahibinin adı/;
};
const valueOf = (label: RegExp): string =>
  screen.getByLabelText<HTMLInputElement>(label, FIELD).value;
/** The rows a field offers for a text, or the latest when it is pressed empty. */
const offered = async (label: RegExp, text: string): Promise<string[]> => {
  const field = screen.getByLabelText(label, FIELD);
  await settle(() => {
    field.focus();
    if (text === "") fireEvent.click(field);
    else fireEvent.change(field, { target: { value: text } });
  });
  return (await screen.findAllByRole("option")).map(
    (row) => row.textContent ?? ""
  );
};
const pick = async (
  label: RegExp,
  text: string,
  row: RegExp
): Promise<void> => {
  await offered(label, text);
  await settle(() =>
    fireEvent.click(screen.getByRole("option", { name: row }))
  );
};
/** Answers the question on the screen. */
const answer = (name: string): Promise<void> =>
  settle(() =>
    fireEvent.click(screen.getByRole("button", { name, hidden: true }))
  );
const count = (table: string): number =>
  world.read<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`)[0]?.n ?? 0;

describe("leaving an intake", () => {
  it(
    "asks on a vehicle's one screen while it holds something, and not once it is done",
    async () => {
      // The only work type: the wizard chooses it.
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
      });
      await show("work-order");
      await register();
      await type(/^Şikâyet$/, "Fren sesi");
      await dropPhoto();
      await staysAsked("Kabul");
      expect(
        screen.getByLabelText<HTMLInputElement>(/^Şikâyet$/, FIELD).value
      ).toBe("Fren sesi");
      screen.getByRole("img", { name: "on.jpg" });
      // No summary: the button opens the work order and its page.
      await press("Bitir");
      await leavesUnasked("work-order");
    },
    SLOW
  );

  it(
    "opens one work order and one customer when the photos are cut and it is accepted again",
    async () => {
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
      });
      photosFail = true;
      await show("work-order");
      await register();
      await dropPhoto();
      await press("Bitir");
      await screen.findByText(/Fotoğraflar eklenemedi/);
      photosFail = false;
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(count("workorder_work_order")).toBe(1);
      expect(count("party_account")).toBe(1);
      expect(count("asset_object")).toBe(1);
    },
    SLOW
  );

  it(
    "asks about kilometres under the last visit's and stays to correct them",
    async () => {
      save(world, "workorder.type", { code: "B", name: "Bakım" });
      const { object } = save(world, "vehicle.profile", {
        plate: "34 ABC 123",
        owner: save(world, "party.account", {
          name: "Mert Kaya",
          kind: "individual",
        }).id,
      });
      world.call("asset.meter.post", { object, value: 185_000 });
      await show("work-order", "34 ABC 123");
      await type(/^Kilometre/, "18500");
      await press("Bitir");
      const words =
        "Önceki gelişte 185.000 km. Yazdığınız 18.500 km. Doğru mu?";
      await screen.findByText(words);
      await answer("Düzelt");
      await screen.findByText("Kaydedilmedi. Düzeltip yeniden deneyin.");
      await waitFor(() =>
        expect(document.activeElement).toBe(
          screen.getByLabelText(/^Kilometre/, FIELD)
        )
      );
      expect(count("workorder_work_order")).toBe(0);
      await press("Bitir");
      await screen.findByText(words);
      await answer("Evet, doğru");
      await leavesUnasked("work-order");
      expect(count("workorder_work_order")).toBe(1);
    },
    SLOW
  );

  it(
    "says what is missing of a new vehicle and registers nothing",
    async () => {
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
      });
      await show("work-order");
      await type(/^Plaka/, "34 KYP 103");
      await press("Bitir");
      // Once at the button, once on the customer's own field.
      await screen.findByText("Müşterinin adını ya da telefonunu yazın.");
      await screen.findByText("Ad ya da telefon yazın.");
      expect(count("asset_object")).toBe(0);
    },
    SLOW
  );

  it(
    "asks on a tyre set's one screen, its fields changed after it was taken in too",
    async () => {
      await show("tyre-set");
      await register();
      await type(/^Ebat/, "205/55 R16");
      await staysAsked("Kabul");
      expect(
        screen.getByLabelText<HTMLInputElement>(/^Ebat/, FIELD).value
      ).toBe("205/55 R16");
      // Taken in, its photos cut: what is changed since is asked about too.
      photosFail = true;
      await dropPhoto();
      await press("Bitir");
      await screen.findByText(/Fotoğraflar eklenemedi/);
      await type(/^Ebat/, "195/65 R15");
      await staysAsked("Kabul");
      photosFail = false;
      await press("Bitir");
      await leavesUnasked("storage-item");
      expect(count("safekeeping_item")).toBe(1);
    },
    SLOW
  );

  it(
    "takes in a job of a past day that is already handed over",
    async () => {
      save(world, "workorder.type", {
        code: "B",
        name: "Bakım",
      });
      await show("work-order");
      expect(screen.queryByTestId("past-over")).toBeNull();
      await register();
      await type(/^Kabul tarihi/, "2026-12-01");
      await settle(() =>
        fireEvent.click(screen.getByLabelText("Bu iş teslim edildi"))
      );
      await type(/^Teslim tarihi/, "2026-12-03");
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(
        world.read("SELECT received_on, delivered_on FROM service_past_job")
      ).toEqual([{ received_on: "2026-12-01", delivered_on: "2026-12-03" }]);
    },
    SLOW
  );

  it(
    "marks the work type still missing and opens nothing",
    async () => {
      for (const [code, name] of [
        ["B", "Bakım"],
        ["F", "Fren"],
      ])
        save(world, "workorder.type", { code, name });
      await show("work-order");
      await register();
      await press("Bitir");
      await waitFor(() => {
        const field = screen.getByRole("combobox", { name: /^İş türü/ });
        expect(field.getAttribute("aria-invalid")).toBe("true");
        expect(document.activeElement).toBe(field);
      });
      expect(count("workorder_work_order")).toBe(0);
    },
    SLOW
  );

  it.each(["work-order", "tyre-set"] as const)(
    "shows the intake's day among the fields, today in it, and hides nothing (%s)",
    async (kind) => {
      await show(kind);
      const received = screen.getByLabelText<HTMLInputElement>(
        /^Kabul tarihi/,
        FIELD
      );
      expect(received.closest(".hd-service-cells")).not.toBeNull();
      expect(received.value).not.toBe("");
      expect(screen.queryByText("Diğer bilgiler")).toBeNull();
    },
    SLOW
  );

  it(
    "marks the size a tyre set is still missing",
    async () => {
      await show("tyre-set");
      await type(/^Plaka/, "34 KYP 104");
      await type(await ownerField(), "Deneme Kişi");
      await press("Bitir");
      await waitFor(() => {
        const size = screen.getByLabelText(/^Ebat/, FIELD);
        expect(size.getAttribute("aria-invalid")).toBe("true");
        expect(document.activeElement).toBe(size);
      });
      expect(count("asset_object")).toBe(0);
    },
    SLOW
  );

  it(
    "takes a typed IMEI for the first type of the setting, whatever the names' order",
    async () => {
      for (const [code, name] of [
        ["TELEFON", "Telefon"],
        ["TABLET", "Tablet"],
      ])
        save(world, "asset.type", { code, name });
      world.call("core.settings.save", {
        key: "asset.imeiTypes",
        value: ["TELEFON", "TABLET"],
      });
      await show("work-order", undefined, false);
      await type(/^Plaka/, "356938035643809");
      const device = await screen.findByRole("combobox", {
        name: /^(?!İş).*türü/,
      });
      await waitFor(() => expect(device.textContent).toContain("Telefon"));
    },
    SLOW
  );

  it(
    "asks nothing of an intake opened with its code until something is entered",
    async () => {
      await show("work-order", "34 KYP 102");
      await toMenu();
      await leavesUnasked("reports");
    },
    SLOW
  );
});

describe("an intake started from a customer's page", () => {
  const owner = (): string =>
    save(world, "party.account", {
      name: "Mert Kaya",
      kind: "individual",
      phone: "0532 111 22 33",
    }).id;
  const own = (plate: string, customer: string): string =>
    save(world, "vehicle.profile", { plate, owner: customer }).object as string;
  const jobs = (): unknown =>
    world.read(
      "SELECT customer_account_id AS account, object_id AS object FROM workorder_work_order"
    );
  beforeEach(() => {
    save(world, "workorder.type", { code: "B", name: "Bakım" });
  });

  it(
    "holds their only vehicle, and is left without a question",
    async () => {
      const customer = owner();
      const object = own("34 ABC 123", customer);
      await show("work-order", undefined, true, customer);
      await screen.findByText(/34 ABC 123 kayıtlı/);
      expect([valueOf(/^Plaka/), valueOf(/^Sahibinin adı/)]).toEqual([
        "34 ABC 123",
        "Mert Kaya",
      ]);
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(jobs()).toEqual([{ account: customer, object }]);
    },
    SLOW
  );

  it(
    "asks which of several came, or takes a new one of theirs",
    async () => {
      const customer = owner();
      own("34 ABC 123", customer);
      own("34 DEF 456", customer);
      await show("work-order", undefined, true, customer);
      const chooser = await screen.findByRole("combobox", { name: /^Araç/ });
      await press("Bitir");
      await screen.findByText("Araç seçin.");
      await settle(() => fireEvent.click(chooser));
      expect(
        screen.getAllByRole("option").map((each) => each.textContent)
      ).toEqual(["34 ABC 123", "34 DEF 456", "Yeni araç"]);
      await settle(() =>
        fireEvent.click(screen.getByRole("option", { name: "Yeni araç" }))
      );
      expect(
        (
          await screen.findByLabelText<HTMLInputElement>(
            /^Sahibinin adı/,
            FIELD
          )
        ).value
      ).toBe("Mert Kaya");
      await type(/^Plaka/, "34 YEN 789");
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(jobs()).toMatchObject([{ account: customer }]);
      expect(count("party_account")).toBe(1);
      expect(count("asset_object")).toBe(3);
    },
    SLOW
  );

  it(
    "holds who they are when nothing of theirs is on record",
    async () => {
      const customer = owner();
      await show("work-order", undefined, true, customer);
      expect(
        (await screen.findByLabelText<HTMLInputElement>(/^Telefon/, FIELD))
          .value
      ).toBe("0532 111 22 33");
      await toMenu();
      await leavesUnasked("reports");
    },
    SLOW
  );
});

describe("a kept set's plate put right", () => {
  const keep = (): string => {
    const owner = save(world, "party.account", {
      name: "Selim Taşkın",
      kind: "individual",
      phone: "0533 444 55 66",
    }).id;
    const { object } = save(world, "vehicle.profile", {
      plate: "41 LST 901",
      make: "Volkswagen",
      owner,
    });
    const set = answerOf<{ id: string }>(
      world.call("safekeeping.item.receive", {
        object,
        account: owner,
        type: "tire_set",
        tire: { size: "205/55 R16", brand: "Michelin", season: "winter" },
      })
    );
    const other = save(world, "party.account", {
      name: "Derya Ak",
      kind: "individual",
    }).id;
    save(world, "vehicle.profile", {
      plate: "34 DRY 34",
      make: "Fiat",
      owner: other,
    });
    return set.id;
  };
  const correct = async (plate: string): Promise<void> => {
    await show("tyre-set", undefined, true, undefined, keep());
    const more = await screen.findByRole("button", { name: "Diğer işlemler" });
    await settle(() => fireEvent.click(more));
    const edit = await screen.findByRole("menuitem", { name: "Düzenle" });
    await settle(() => fireEvent.click(edit));
    await waitFor(() => expect(valueOf(/^Sahibinin adı/)).toBe("Selim Taşkın"));
    await type(/^Plaka/, plate);
  };

  it(
    "keeps the owner when the new plate is not on record",
    async () => {
      await correct("41lst902");
      await new Promise((done) => setTimeout(done, 400));
      expect(valueOf(/^Sahibinin adı/)).toBe("Selim Taşkın");
      expect(valueOf(/^Telefon/)).toBe("0533 444 55 66");
      expect(valueOf(/^Araç markası/)).toBe("Volkswagen");
      await press("Kaydet");
      await screen.findByText("41 LST 902");
      expect(count("party_account")).toBe(2);
      expect(
        world.read(
          "SELECT a.name FROM safekeeping_item i JOIN party_account a ON a.id = i.account_id"
        )
      ).toEqual([{ name: "Selim Taşkın" }]);
    },
    SLOW
  );

  it(
    "takes the owner of the plate it finds",
    async () => {
      await correct("34dry34");
      await waitFor(() => expect(valueOf(/^Sahibinin adı/)).toBe("Derya Ak"));
      expect(valueOf(/^Telefon/)).toBe("");
      expect(valueOf(/^Araç markası/)).toBe("Fiat");
    },
    SLOW
  );
});

describe("the known in the intake's own fields", () => {
  type Person = { id: string; name: string };
  const person = (name: string, phone?: string): Person =>
    save(world, "party.account", {
      name,
      kind: "individual",
      ...(phone === undefined ? {} : { phone }),
    }) as unknown as Person;
  const vehicle = (plate: string, owner: string, more: object = {}): string =>
    save(world, "vehicle.profile", { plate, owner, ...more }).object as string;
  const jobs = (): unknown =>
    world.read(
      "SELECT customer_account_id AS account, object_id AS object FROM workorder_work_order"
    );
  const ownerOf = (object: string): unknown =>
    world.read<{ party: string }>(
      "SELECT party_id AS party FROM asset_ownership WHERE object_id = ? AND role = 'owner' AND to_date IS NULL AND deleted_at IS NULL",
      object
    )[0]?.party;
  beforeEach(() => {
    save(world, "workorder.type", { code: "B", name: "Bakım" });
  });

  it(
    "fills the vehicle and its owner in from the plate picked, and takes the choice back",
    async () => {
      const mert = person("Mert Kaya", "0532 111 22 33");
      const object = vehicle("34 ABC 123", mert.id, {
        make: "Fiat",
        model: "Egea",
      });
      world.call("asset.meter.post", { object, value: 48_250 });
      await show("work-order");
      expect(await offered(/^Plaka/, "")).toEqual([
        "34 ABC 123Fiat Egea · Mert Kaya",
      ]);
      await pick(/^Plaka/, "34 A", /34 ABC 123/);
      await screen.findByText(/34 ABC 123 kayıtlı · .*48\.250 km/);
      const texts = (): string[] =>
        [/^Plaka/, /^Sahibinin adı/, /^Telefon/, /^Marka/, /^Model/].map(
          valueOf
        );
      expect(texts()).toEqual([
        "34 ABC 123",
        "Mert Kaya",
        "0532 111 22 33",
        "Fiat",
        "Egea",
      ]);
      // The last reading is only said.
      expect(valueOf(/^Kilometre/)).toBe("");
      await settle(() =>
        fireEvent.click(
          screen.getByRole("button", { name: "Plaka: seçimi kaldır" })
        )
      );
      expect(texts()).toEqual(["", "", "", "", ""]);
      expect(screen.queryByText(/kayıtlı/)).toBeNull();
      await pick(/^Plaka/, "abc", /34 ABC 123/);
      await waitFor(() => expect(valueOf(/^Model/)).toBe("Egea"));
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(jobs()).toEqual([{ account: mert.id, object }]);
      expect(count("party_account")).toBe(1);
    },
    SLOW
  );

  it(
    "takes in a known plate with the keyboard alone",
    async () => {
      const mert = person("Mert Kaya");
      const object = vehicle("34 ABC 123", mert.id);
      await show("work-order");
      const plate = screen.getByLabelText(/^Plaka/, FIELD);
      await offered(/^Plaka/, "34 AB");
      await settle(() => fireEvent.keyDown(plate, { key: "ArrowDown" }));
      await settle(() => fireEvent.keyDown(plate, { key: "Enter" }));
      await waitFor(() => expect(valueOf(/^Sahibinin adı/)).toBe("Mert Kaya"));
      expect(count("workorder_work_order")).toBe(0);
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(jobs()).toEqual([{ account: mert.id, object }]);
    },
    SLOW
  );

  it(
    "tells two customers of one name apart, and brings the only vehicle of the one picked",
    async () => {
      person("Ali Can", "0532 111 22 33");
      const other = person("Ali Can", "0533 444 55 66");
      const object = vehicle("34 ABC 123", other.id);
      await show("work-order");
      expect(await offered(/^Sahibinin adı/, "ali")).toEqual([
        "Ali Can0532 111 22 33",
        "Ali Can0533 444 55 66 · 34 ABC 123",
      ]);
      await pick(/^Sahibinin adı/, "ali c", /0533 444 55 66/);
      await waitFor(() => expect(valueOf(/^Plaka/)).toBe("34 ABC 123"));
      expect(valueOf(/^Telefon/)).toBe("0533 444 55 66");
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(jobs()).toEqual([{ account: other.id, object }]);
      expect(count("party_account")).toBe(2);
    },
    SLOW
  );

  it(
    "never changes whose a vehicle is without being told",
    async () => {
      const mert = person("Mert Kaya");
      const object = vehicle("34 ABC 123", mert.id);
      for (const [no, words] of [
        "Hayır, yalnız bu işi o verdi",
        "Evet, sahibi değişti",
      ].entries()) {
        const { unmount } = await show("work-order");
        // Typed by hand before the plate: it is not written over.
        await type(/^Sahibinin adı/, `Veli Can ${String(no)}`);
        await type(/^Plaka/, "34 ABC 123");
        await screen.findByText("34 ABC 123 Mert Kaya adına kayıtlı.");
        expect(valueOf(/^Sahibinin adı/)).toBe(`Veli Can ${String(no)}`);
        await press("Bitir");
        await screen.findByText(
          `34 ABC 123 Mert Kaya adına kayıtlı. Sahibi değişti mi, artık Veli Can ${String(no)} mi?`
        );
        expect(count("workorder_work_order")).toBe(no);
        await answer(words);
        await leavesUnasked("work-order");
        const [veli] = world.read<Person>(
          "SELECT id FROM party_account WHERE name = ?",
          `Veli Can ${String(no)}`
        );
        expect(ownerOf(object)).toBe(no === 0 ? mert.id : veli?.id);
        expect(
          world.read(
            "SELECT 1 AS n FROM workorder_work_order WHERE customer_account_id = ?",
            veli?.id ?? ""
          )
        ).toHaveLength(1);
        unmount();
      }
    },
    SLOW
  );

  it(
    "asks before another number takes the place of the one on a card",
    async () => {
      const mert = person("Mert Kaya", "0532 111 22 33");
      vehicle("34 ABC 123", mert.id);
      await show("work-order", "34 ABC 123");
      await waitFor(() => expect(valueOf(/^Telefon/)).toBe("0532 111 22 33"));
      await type(/^Telefon/, "0532 111 22 44");
      await press("Bitir");
      await screen.findByText(/kayıtlı telefon 0532 111 22 33/);
      await answer("Evet, değiştir");
      await leavesUnasked("work-order");
      expect(
        world.read("SELECT phone_e164 AS phone FROM party_contact")
      ).toEqual([{ phone: "+905321112244" }]);
    },
    SLOW
  );

  it(
    "never holds the keys back while a plate is looked for, and fills only what is empty",
    async () => {
      const owner = person("Mehmet Yılmaz", "0532 111 22 33");
      const object = vehicle("34 TIB 45", owner.id, {
        make: "Fiat",
        model: "Egea",
      });
      searchTakes = 500;
      await show("work-order");
      const plate = screen.getByLabelText<HTMLInputElement>(/^Plaka/, FIELD);
      const name = screen.getByLabelText<HTMLInputElement>(
        /^Sahibinin adı/,
        FIELD
      );
      await settle(() => plate.focus());
      await type(/^Plaka/, "34tib 45");
      // The key goes on by itself: a prevented one answers false.
      expect(fireEvent.keyDown(plate, { key: "Tab" })).toBe(true);
      await settle(() => name.focus());
      for (const text of ["me", "mehmet", "mehmet yılmaz"]) {
        await type(/^Sahibinin adı/, text);
        await settle(() => undefined);
      }
      await waitFor(() => expect(valueOf(/^Marka/)).toBe("Fiat"), {
        timeout: 5000,
      });
      expect(document.activeElement).toBe(name);
      expect([valueOf(/^Plaka/), valueOf(/^Sahibinin adı/)]).toEqual([
        "34 TIB 45",
        "mehmet yılmaz",
      ]);
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(jobs()).toEqual([{ account: owner.id, object }]);
      expect(count("party_account")).toBe(1);
    },
    SLOW
  );

  it(
    "doubts a plate that is none once it is left, takes a foreign one without a word",
    async () => {
      const words = "Plakayı kontrol edin.";
      await show("work-order");
      const plate = screen.getByLabelText(/^Plaka/, FIELD);
      const leave = async (text: string): Promise<void> => {
        await settle(() => plate.focus());
        await type(/^Plaka/, text);
        expect(screen.queryByText(words)).toBeNull();
        await settle(() => plate.blur());
      };
      await leave("34TIB45ME");
      screen.getByText(words);
      await leave("34 TIB 45");
      expect(screen.queryByText(words)).toBeNull();
      await leave("B-AB 1234");
      expect(screen.queryByText(words)).toBeNull();
      // Doubted, and taken in all the same.
      await leave("34TIB45ME");
      await type(/^Sahibinin adı/, "Veli Can");
      await press("Bitir");
      await leavesUnasked("work-order");
      expect(count("asset_object")).toBe(1);
    },
    SLOW
  );

  it(
    "takes one phone for one person, both names in the question",
    async () => {
      const { id } = person("Mert Kaya", "0532 111 22 33");
      await show("work-order");
      await type(/^Plaka/, "34 YEN 789");
      await type(/^Sahibinin adı/, "Mert K.");
      await type(/^Telefon/, "0532 111 22 33");
      await press("Bitir");
      await screen.findByText(
        "Bu numara Mert Kaya adına kayıtlı, siz Mert K. yazdınız. Aynı kişi mi?"
      );
      const yes = screen.getByRole("button", {
        name: "Evet, aynı kişi",
        hidden: true,
      });
      expect(yes.hasAttribute("data-ui-autofocus")).toBe(true);
      await settle(() => fireEvent.click(yes));
      await leavesUnasked("work-order");
      expect(jobs()).toMatchObject([{ account: id }]);
      expect(count("party_account")).toBe(1);
    },
    SLOW
  );

  it(
    "asks before half a plate opens a new vehicle, and goes back to its box",
    async () => {
      vehicle("34 TIB 45", person("Mert Kaya").id, {});
      await show("work-order");
      await type(/^Plaka/, "tib");
      await type(/^Sahibinin adı/, "Veli Can");
      await press("Bitir");
      await screen.findByText(/^34 TIB 45 kayıtlı/);
      const fix = screen.getByRole("button", { name: "Düzelt", hidden: true });
      expect(fix.hasAttribute("data-ui-autofocus")).toBe(true);
      await settle(() => fireEvent.click(fix));
      const plate = screen.getByLabelText(/^Plaka/, FIELD);
      await waitFor(() => expect(document.activeElement).toBe(plate));
      expect(count("asset_object")).toBe(1);
      // Nor is the owner typed beside it left behind.
      expect(count("party_account")).toBe(1);
      await press("Bitir");
      await screen.findByText(/^34 TIB 45 kayıtlı/);
      await answer("Evet, yine de");
      await leavesUnasked("work-order");
      expect(count("asset_object")).toBe(2);
    },
    SLOW
  );

  it(
    "offers the makes, the models of the make and says when nobody is found",
    async () => {
      const mert = person("Mert Kaya");
      vehicle("34 ABC 123", mert.id, { make: "Fiat", model: "Egea" });
      vehicle("34 ABC 124", mert.id, { make: "Renault", model: "Clio" });
      await show("work-order");
      await pick(/^Marka/, "ren", /Renault/);
      expect(await offered(/^Model/, "")).toEqual(["Clio"]);
      expect(await offered(/^Sahibinin adı/, "Zeki")).toEqual([
        "Yeni müşteri: Zeki",
      ]);
    },
    SLOW
  );
});
