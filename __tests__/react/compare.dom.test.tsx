import { fireEvent, render, screen } from "@testing-library/react";
import {
  Compare,
  ServiceShell,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SUBSCRIBED } from "../support/subscription";

type Answer = (input: unknown) => unknown;

const ORDER = { id: "w1", code: "IE000001" };
const PAIRS = [
  {
    angle: "front",
    label: "Ön",
    before: { id: "d1", title: "on" },
    after: { id: "d2", title: "on teslim" },
  },
  {
    angle: "rear",
    label: "Arka",
    before: { id: "d3", title: "arka" },
    after: null,
  },
  {
    angle: "left",
    label: "Sol",
    before: null,
    after: { id: "d4", title: "sol teslim" },
  },
];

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

const rows = (list: unknown[]) => () => ({
  ok: true,
  rows: list,
  nextCursor: null,
  total: list.length,
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("the before and after screen", () => {
  it("finds a work order by its number, draws each angle's previews and prints them", async () => {
    // The second photo's preview waits until the test lets it go.
    let release = (): void => undefined;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const lists = [
      rows([]),
      rows([{ id: "w2", code: "IE000002" }, ORDER]),
      rows([{ id: "w9", code: "IE000009" }]),
    ];
    const compared = [
      () => ({ ok: true, value: PAIRS }),
      () => ({ ok: false, message: "İş emri bulunamadı." }),
    ];
    const outputs = [
      { printed: true, error: null },
      { printed: false, error: "Yazıcı yanıt vermiyor." },
      { printed: false, error: null },
    ];
    const pdfs = [
      { fileName: "comparison.pdf", error: null },
      { fileName: null, error: null },
    ];
    const bridge = fakeBridge(
      {
        "workorder.work-order:list": () => (lists.shift() as Answer)(null),
        "intake.compare": () => (compared.shift() as Answer)(null),
      },
      {
        "attachments:preview": async (input) => {
          const { documentId } = input as { documentId: string };
          if (documentId === "d2") await held;
          return documentId === "d3"
            ? { image: null, thumbnail: null, error: "Belge bulunamadı." }
            : {
                image: `data:image/png;base64,${documentId}`,
                thumbnail: null,
                error: null,
              };
        },
        "outputs:print": () => outputs.shift(),
        "outputs:pdf": () => pdfs.shift(),
      }
    );
    render(<Compare bridge={bridge} />);
    const show = screen.getByRole("button", { name: "Göster" });
    expect((show as HTMLButtonElement).disabled).toBe(true);
    const number = screen.getByLabelText("İş emri numarası");
    fireEvent.change(number, { target: { value: "ie000404" } });
    fireEvent.click(show);
    expect(
      await screen.findByText("Bu numarayla iş emri bulunamadı.")
    ).toBeTruthy();

    // The number is matched whole, whatever the list's order.
    fireEvent.change(number, { target: { value: " ie000001 " } });
    fireEvent.click(show);
    expect(await screen.findByText("İş emri IE000001")).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "intake.compare",
      input: { workOrder: "w1" },
    });
    expect(await screen.findAllByText("Sonra: yükleniyor…")).toHaveLength(2);
    release();
    expect(await screen.findByAltText("Sonra: on teslim")).toBeTruthy();
    expect((screen.getByAltText("Önce: on") as HTMLImageElement).src).toContain(
      "d1"
    );
    expect(screen.getByText("Önce: görüntülenemiyor")).toBeTruthy();
    expect(screen.getByText("Sonra: fotoğraf yok")).toBeTruthy();
    expect(screen.getByLabelText("Arka")).toBeTruthy();
    expect(await screen.findByAltText("Sonra: sol teslim")).toBeTruthy();
    expect(screen.getByText("Önce: fotoğraf yok")).toBeTruthy();

    const print = screen.getByRole("button", { name: "Yazdır" });
    fireEvent.click(print);
    expect(await screen.findByText("Yazıcıya gönderildi.")).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("outputs:print", {
      output: "comparison",
      record: "w1",
    });
    fireEvent.click(print);
    expect(await screen.findByText("Yazıcı yanıt vermiyor.")).toBeTruthy();
    fireEvent.click(print);
    fireEvent.click(screen.getByRole("button", { name: "PDF olarak kaydet" }));
    expect(await screen.findByText("comparison.pdf kaydedildi.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "PDF olarak kaydet" }));
    await vi.waitFor(() => {
      expect(screen.queryByText("comparison.pdf kaydedildi.")).toBeNull();
    });

    // Another number: the first row when none matches whole; a refusal as its sentence.
    fireEvent.change(number, { target: { value: "IE00000" } });
    fireEvent.click(show);
    expect(await screen.findByText("İş emri bulunamadı.")).toBeTruthy();
  });

  it("opens with a work order's id; one without photos says so, a missing one its sentence", async () => {
    const bridge = fakeBridge({
      "workorder.work-order:get": (id) =>
        id === "w1"
          ? { ok: true, row: ORDER }
          : { ok: false, message: "Kayıt bulunamadı." },
      "intake.compare": () => ({ ok: true, value: [] }),
    });
    const { unmount } = render(<Compare bridge={bridge} workOrder="w1" />);
    expect(
      await screen.findByText("Bu iş emri için açılı fotoğraf yok.")
    ).toBeTruthy();
    expect(
      (screen.getByLabelText("İş emri numarası") as HTMLInputElement).value
    ).toBe("IE000001");
    unmount();
    render(<Compare bridge={bridge} workOrder="w0" />);
    expect(await screen.findByText("Kayıt bulunamadı.")).toBeTruthy();
  });

  it("is a section of the shell's sidebar", async () => {
    const bridge = fakeBridge(
      { "sample.status": () => ({ ok: true, value: { rows: 0 } }) },
      {
        "service:layout": () => ({
          name: "Servis",
          mark: "SV",
          groups: [
            {
              id: "daily",
              label: "Günlük",
              items: [{ id: "compare", label: "Öncesi ve sonrası" }],
            },
          ],
          addons: [],
          tour: [],
        }),
      }
    );
    render(<ServiceShell subscription={SUBSCRIBED} bridge={bridge} />);
    expect(await screen.findByLabelText("İş emri numarası")).toBeTruthy();
  });
});
