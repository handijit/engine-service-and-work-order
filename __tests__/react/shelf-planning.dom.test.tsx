import { fireEvent, render, screen, within } from "@testing-library/react";
import {
  operationInvoke,
  Recalls,
  Reschedule,
  Safekeeping,
  TermsProvider,
  WorkshopBoard,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

import { worldBridge } from "../support/screens";
import { save, SLOW, valueOf } from "../support/world";

const WAIT = { timeout: 20_000 };

type Op = (input: Record<string, unknown>) => unknown;
const ok = (value: unknown) => ({ ok: true, value });
const no = (message: string) => ({ ok: false, message });

/** main's bridge over a few operations; the others refused, main's own channels printed. */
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

const type = (label: string | RegExp, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (text: string) => fireEvent.click(screen.getByText(text));

/** The tyre hotel's words (the oto servis sector's). */
const TERMS = { custody: "Lastik takımı", "custody.plural": "Lastik oteli" };
const inSector = (screenElement: ReactElement) => (
  <TermsProvider terms={TERMS}>{screenElement}</TermsProvider>
);

// E06 (S11 from the screen): the bins set up, the first free bin offered, the placement by
// scanning the bin then the label, a wrong label refused at the hand-back, the right one taken.
describe("the tyre hotel's screen", () => {
  it(
    "sets up bins, places by scanning, refuses a wrong label and hands back on the right one",
    async () => {
      const world = createTestWorld({
        now: () => Date.parse("2026-11-12T09:00:00.000Z"),
      });
      try {
        const owner = save(world, "party.account", {
          name: "Zeynep Kaya",
          kind: "individual",
        });
        const receive = (size: string) =>
          valueOf<{ id: string; label: string }>(
            world.call("safekeeping.item.receive", {
              account: owner.id,
              type: "tire_set",
              tire: { size },
            })
          );
        const set = receive("205/55 r16");
        const other = receive("195/65 r15");
        const bridge = worldBridge(world);
        render(
          inSector(
            <Safekeeping bridge={bridge} invoke={operationInvoke(bridge)} />
          )
        );

        // No bin yet: the grid says how to add them; a block of three is added.
        fireEvent.click(await screen.findByText("Raf doluluğu", {}, WAIT));
        expect(
          await screen.findByText(/Henüz raf gözü yok/, {}, WAIT)
        ).toBeTruthy();
        type("Blok", "");
        click("Gözleri ekle");
        expect(
          await screen.findByText(/Blok adını ve 1 ile 200/, {}, WAIT)
        ).toBeTruthy();
        type("Blok", "r1");
        for (const wrong of ["0", "201", "2,5"]) {
          type("Göz sayısı", wrong);
          click("Gözleri ekle");
          expect(
            (await screen.findByTestId("bins-notice", {}, WAIT)).textContent
          ).toMatch(/1 ile 200/);
        }
        type("Göz sayısı", "3");
        click("Gözleri ekle");
        expect(
          await screen.findByText("R1-01 – R1-03 gözleri eklendi.", {}, WAIT)
        ).toBeTruthy();
        expect(await screen.findByText("Blok R1", {}, WAIT)).toBeTruthy();
        const block = screen.getByRole("list", { name: "Blok R1" });
        expect(within(block).getAllByText("Boş")).toHaveLength(3);
        // Two more follow the block's last number.
        type("Göz sayısı", "2");
        click("Gözleri ekle");
        expect(
          await screen.findByText("R1-04 – R1-05 gözleri eklendi.", {}, WAIT)
        ).toBeTruthy();
        click("Listeye dön");

        // The set's shelf tab: the first free bin offered, then placed by scanning.
        fireEvent.click((await screen.findAllByText(set.label, {}, WAIT))[0]!);
        fireEvent.click(
          (
            await screen.findAllByRole("tab", { name: "Raf ve teslim" }, WAIT)
          )[0]!
        );
        expect(
          await screen.findByText("Rafa yerleşmedi.", {}, WAIT)
        ).toBeTruthy();
        expect(
          await screen.findByText(/^Önerilen göz: R1-01/, {}, WAIT)
        ).toBeTruthy();
        type("Raf gözü (okutun)", "X-99");
        type("Lastik takımı etiketi (okutun)", set.label);
        click("Yerleştir");
        const refused = await screen.findByTestId(
          "safekeeping-notice",
          {},
          WAIT
        );
        expect(refused.textContent).toMatch(/X-99/);
        expect(refused.getAttribute("role")).toBe("alert");
        type("Raf gözü (okutun)", "r1-01");
        type("Lastik takımı etiketi (okutun)", set.label);
        click("Yerleştir");
        expect(
          await screen.findByText(
            `${set.label} R1-01 gözüne yerleşti.`,
            {},
            WAIT
          )
        ).toBeTruthy();
        expect(
          await screen.findByText("R1-01 gözünde.", {}, WAIT)
        ).toBeTruthy();

        // The hand-back: the other set's label is refused and nothing is written.
        type("Okutulan etiket", other.label);
        click("Teslim et");
        const wrong = await screen.findByText(/Yanlış/, {}, WAIT);
        expect(wrong.closest("[role=alert]")).not.toBeNull();
        expect(
          world.read<{ status: string }>(
            "SELECT status FROM safekeeping_position WHERE item_id = ?",
            set.id
          )[0]?.status
        ).toBe("stored");
        click("Teslime hazır");
        expect(
          await screen.findByText(/bekleme günü başladı/, {}, WAIT)
        ).toBeTruthy();
        type("Okutulan etiket", set.label);
        type("Teslim alan", "Zeynep Kaya");
        click("Teslim et");
        expect(
          await screen.findByText(
            "Teslim edildi; R1-01 gözü boşaldı.",
            {},
            WAIT
          )
        ).toBeTruthy();

        // A set never shelved frees no bin.
        fireEvent.click(
          (await screen.findAllByText(other.label, {}, WAIT))[0]!
        );
        fireEvent.click(
          (
            await screen.findAllByRole("tab", { name: "Raf ve teslim" }, WAIT)
          )[0]!
        );
        type("Okutulan etiket", other.label);
        click("Teslim et");
        expect(
          await screen.findByText("Teslim edildi.", {}, WAIT)
        ).toBeTruthy();
        expect(screen.queryByText(/göz boşaldı/)).toBeNull();
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it("shows the grid's failure with a retry, and no bins to suggest", async () => {
    let fails = true;
    const bridge = bridgeOf({
      "safekeeping.item:list": () => ({
        ok: true,
        rows: [
          {
            id: "i1",
            version: 1,
            label: "E000001",
            type: "tire_set",
            account: "a1",
            status: "received",
            bin: null,
          },
          {
            id: "i2",
            version: 1,
            label: "E000002",
            type: "tire_set",
            account: "a1",
            status: "released",
            bin: null,
          },
        ],
        total: 2,
      }),
      "safekeeping.occupancy": () =>
        fails
          ? no("Raflar okunamadı.")
          : ok({
              bins: 1,
              occupied: 1,
              free: 0,
              cells: [
                {
                  id: "b1",
                  code: "X1",
                  zone: "",
                  item: { id: "i9", label: "E000009" },
                },
              ],
            }),
      // A label scanned of another item: that one is placed, and the notice names it.
      "safekeeping.place": () => ok({ id: "i9", bin: "X1" }),
      // A suggestion that could not be read offers no bin.
      "safekeeping.position.suggest": () => no("Okunamadı."),
    });
    render(<Safekeeping bridge={bridge} invoke={operationInvoke(bridge)} />);
    fireEvent.click((await screen.findAllByText("E000001", {}, WAIT))[0]!);
    fireEvent.click(
      (await screen.findAllByRole("tab", { name: "Raf ve teslim" }, WAIT))[0]!
    );
    expect(await screen.findByText(/Uygun boş göz yok/, {}, WAIT)).toBeTruthy();
    type("Raf gözü (okutun)", "X1");
    type("Emanet etiketi (okutun)", "E000009");
    click("Yerleştir");
    expect(
      await screen.findByText(
        "E000009 etiketli emanet X1 gözüne yerleşti.",
        {},
        WAIT
      )
    ).toBeTruthy();
    fireEvent.click(screen.getByText("E000002"));
    expect(
      await screen.findByText("Bu emanet artık saklanmıyor.", {}, WAIT)
    ).toBeTruthy();
    expect(screen.queryByText("Teslim et")).toBeNull();
    click("Raf doluluğu");
    expect(
      await screen.findByText(/Raflar okunamadı\./, {}, WAIT)
    ).toBeTruthy();
    fails = false;
    fireEvent.click(screen.getByRole("button", { name: "Yeniden dene" }));
    expect(await screen.findByText("Bloksuz gözler", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("E000009")).toBeTruthy();
  });
});

// E28 and E09: the re-planning is app-kit's page, its fields labelled, its steps in the header.
describe("the re-planning page", () => {
  it("marks an absence and offers the work to the free ones", async () => {
    let rows: unknown[] = [];
    const bridge = bridgeOf({
      "staff.employee:list": () => ({
        ok: true,
        rows: [{ id: "s1", name: "Veli" }],
      }),
      "staff.availability.markAbsent": (input) =>
        input.employee === undefined || input.employee === null
          ? no("Personel seçin.")
          : ok({ affected: [] }),
      "planning.reschedule.suggest": () => ok(rows),
      "planning.assign": () => ok({ plan: "p" }),
    });
    render(<Reschedule bridge={bridge} today="2026-11-12" />);
    const page = screen.getByTestId("reschedule");
    expect(
      within(page).getByRole("heading", { name: "Yeniden planlama" })
    ).toBeTruthy();
    expect(screen.getByText("Personel ve günü seçin")).toBeTruthy();
    // Visible labels, not only accessible names.
    expect(screen.getByText("Gün", { selector: "label" })).toBeTruthy();
    expect(screen.getByText("Personel", { selector: "label" })).toBeTruthy();
    click("Gelemedi");
    const refused = await screen.findByTestId("reschedule-notice", {}, WAIT);
    expect(refused.textContent).toBe("Personel seçin.");
    expect(refused.getAttribute("role")).toBe("alert");
    click("Adayları göster");
    expect(
      await screen.findByText("Bu gün planlı işi yok.", {}, WAIT)
    ).toBeTruthy();
    expect(screen.getByText("Yeniden planlanacak iş yok")).toBeTruthy();
    fireEvent.click(screen.getByLabelText("Personel"));
    fireEvent.click(await screen.findByRole("option", { name: "Veli" }, WAIT));
    type("Gün", "2026-11-13");
    rows = [
      {
        workOrder: { id: "w1", code: "IE000001" },
        startsAt: "2026-11-13T09:00",
        endsAt: "2026-11-13T10:00",
        candidates: [
          { resource: { id: "r2", name: "Ahmet" }, fits: true },
          { resource: { id: "r3", name: "Mehmet" }, fits: false },
        ],
      },
      {
        workOrder: { id: "w2", code: "IE000002" },
        startsAt: "2026-11-13T11:00",
        endsAt: "2026-11-13T12:00",
        candidates: [{ resource: { id: "r3", name: "Mehmet" }, fits: false }],
      },
    ];
    click("Gelemedi");
    expect(
      await screen.findByText("2 iş yeniden planlanacak.", {}, WAIT)
    ).toBeTruthy();
    expect(screen.getByText("09:00–10:00")).toBeTruthy();
    expect(screen.getByText("Bu saatte boş aday yok.")).toBeTruthy();
    expect(screen.queryByText("Mehmet")).toBeNull();
    click("Ahmet");
    expect(
      await screen.findByText("IE000001 Ahmet adına planlandı.", {}, WAIT)
    ).toBeTruthy();
  });
});

// E28: the recall list's own steps sit in its header, the campaign's fields in a dialog.
describe("the recall list", () => {
  it("scans, prints the call list and starts a campaign from the header", async () => {
    let printed = true;
    const bridge = bridgeOf(
      {
        "recall.recall:list": () => ({ ok: true, rows: [], total: 0 }),
        "recall.scan": () => ok({ added: 3 }),
        "recall.campaign.wizard": (input) =>
          input.template === ""
            ? no("Şablon seçin.")
            : ok({ recipients: 7, plan: [1, 2] }),
      },
      {
        "outputs:print": () =>
          printed
            ? { printed: true, error: null }
            : { printed: false, error: "Yazıcı yok." },
      }
    );
    const { unmount } = render(<Recalls bridge={bridge} addons={[]} />);
    const head = await screen.findByTestId("service-recalls", {}, WAIT);
    expect(within(head).getByText("Tara")).toBeTruthy();
    expect(screen.queryByText("Davet kampanyası")).toBeNull();
    click("Tara");
    expect(
      await screen.findByText("3 yeni satır listelendi.", {}, WAIT)
    ).toBeTruthy();
    click("Arama listesini bas");
    expect(
      await screen.findByText("Arama listesi yazıcıya gönderildi.", {}, WAIT)
    ).toBeTruthy();
    printed = false;
    click("Arama listesini bas");
    expect(await screen.findByText("Yazıcı yok.", {}, WAIT)).toBeTruthy();
    bridge.invoke.mockImplementationOnce(async () => {
      throw new Error("Bağlantı yok.");
    });
    click("Arama listesini bas");
    expect(await screen.findByText("Bağlantı yok.", {}, WAIT)).toBeTruthy();
    unmount();

    render(<Recalls bridge={bridge} addons={["sms"]} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Davet kampanyası" }, WAIT)
    );
    expect(screen.getByText("Şablon kodu", { selector: "label" })).toBeTruthy();
    click("Kampanyayı başlat");
    expect(await screen.findByText("Şablon seçin.", {}, WAIT)).toBeTruthy();
    type("Şablon kodu", "BAKIM");
    type("Günlük kapasite", "40");
    click("Kampanyayı başlat");
    expect(
      await screen.findByText("7 kişiye davet 2 güne bölündü.", {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "recall.campaign.wizard",
      input: { filter: {}, template: "BAKIM", dailyCap: 40 },
    });
    fireEvent.click(screen.getByRole("button", { name: "Davet kampanyası" }));
    click("Vazgeç");
    fireEvent.click(screen.getByRole("button", { name: "Davet kampanyası" }));
    fireEvent.click(screen.getByRole("button", { name: "Kapat" }));
  });
});

// E12: the board's columns are the stages the data process gives; a card tells how long it stood.
describe("the workshop board", () => {
  it("draws the stages and the time each card has stood in minutes, hours or days", async () => {
    const bridge = bridgeOf({
      "planning.workshopBoard": () =>
        ok({
          columns: [
            { key: "kabul", label: "Kabul" },
            { key: "onarimda", label: "Onarımda" },
          ],
          cards: [5, 90, 3000].map((minutes, index) => ({
            id: `w${String(index)}`,
            version: 1,
            code: `IE00000${String(index)}`,
            account: "Ayşe",
            object: "34 ABC 12",
            minutes,
            column: index === 0 ? "kabul" : "onarimda",
          })),
        }),
    });
    render(<WorkshopBoard bridge={bridge} />);
    expect(await screen.findByText("Onarımda", {}, WAIT)).toBeTruthy();
    expect(screen.getByText("5 dk")).toBeTruthy();
    expect(screen.getByText("1 sa")).toBeTruthy();
    expect(screen.getByText("2 gün")).toBeTruthy();
    expect(screen.getByText("Aşamaya göre")).toBeTruthy();
  });
});
