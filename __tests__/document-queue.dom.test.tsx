import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { QueuedPreview } from "../lib/react/document-queue";
import type { OutputItem } from "../lib/react/document-queue";

const actions = {
  onPrint: vi.fn(),
  onSavePdf: vi.fn(),
  loadPreview: vi.fn(),
};
vi.mock("@handijitcom/app-kit/program-react", () => ({
  useDocumentActions: () => actions,
}));
// app-kit's window is its own to test: here only what this package hands it.
vi.mock("@handijitcom/app-kit/react", () => ({
  DocumentPreview: (props: {
    document: { html: string };
    notice?: ReactNode;
    onClose: () => void;
    onPrint: (request: object) => Promise<unknown>;
    onSavePdf: (request: object) => Promise<unknown>;
  }) => (
    <div>
      <p data-testid="paper">{props.document.html}</p>
      {props.notice}
      <button type="button" onClick={() => void props.onPrint({})}>
        Yazdır
      </button>
      <button type="button" onClick={() => void props.onSavePdf({})}>
        PDF kaydet
      </button>
      <button type="button" onClick={props.onClose}>
        Kapat
      </button>
    </div>
  ),
}));

const ITEM: OutputItem = { output: "intake-slip", record: "job-1" };
const document = { title: "Kabul fişi", html: "first", widthMm: 210 };

const OLD = "release|given|1";
let answer: {
  slips: { slip: string; issuedOn: string }[];
  current: string | null;
  isChanged: boolean;
};
const call = vi.fn();
const renderItem = vi.fn();
const onClose = vi.fn();
const kept = (): unknown[] =>
  call.mock.calls
    .filter(([channel]) => channel === "outputs.keep")
    .map(([, input]) => input as unknown);

beforeEach(() => {
  vi.clearAllMocks();
  answer = { slips: [], current: OLD, isChanged: false };
  call.mockImplementation((channel: string) =>
    Promise.resolve(channel === "outputs.slips" ? answer : {})
  );
  renderItem.mockImplementation((item: OutputItem) =>
    Promise.resolve({ ...document, html: String(item.params?.slip) })
  );
  actions.onPrint.mockResolvedValue({ printed: true });
  actions.onSavePdf.mockResolvedValue({ fileName: "a.pdf" });
});

const show = async (item: OutputItem | null = ITEM): Promise<void> => {
  render(
    <QueuedPreview
      queued={{ id: 1, document, item }}
      onClose={onClose}
      render={renderItem}
      call={call as never}
    />
  );
  if (item !== null)
    await waitFor(() =>
      expect(call).toHaveBeenCalledWith("outputs.slips", expect.anything())
    );
};
const press = (name: string): void => {
  fireEvent.click(screen.getByRole("button", { name }));
};

describe("a slip in the preview", () => {
  it("is not kept by looking at it, by a print given up or by a PDF not saved", async () => {
    actions.onPrint.mockResolvedValue({ printed: false });
    actions.onSavePdf.mockResolvedValue({ fileName: null });
    await show();
    press("Yazdır");
    press("PDF kaydet");
    await waitFor(() => expect(actions.onSavePdf).toHaveBeenCalled());
    press("Kapat");
    expect(onClose).toHaveBeenCalled();
    expect(kept()).toEqual([]);
  });

  it.each([
    ["Yazdır", "print"],
    ["PDF kaydet", "pdf"],
  ])("is kept once out: %s", async (name, by) => {
    await show();
    press(name);
    await waitFor(() => expect(kept()).toEqual([{ items: [ITEM], by }]));
  });

  it("of a corrected job gives way to a new one, kept only when printed", async () => {
    answer = {
      slips: [{ slip: OLD, issuedOn: "2026-12-20" }],
      current: OLD,
      isChanged: true,
    };
    await show();
    fireEvent.click(
      await screen.findByRole("button", {
        name: "Güncel bilgilerle yeni fiş kes",
      })
    );
    await waitFor(() =>
      expect(screen.getByTestId("paper").textContent).toBe("new")
    );
    expect(kept()).toEqual([]);
    press("Yazdır");
    await waitFor(() =>
      expect(kept()).toEqual([
        { items: [{ ...ITEM, params: { slip: "new" } }], by: "print" },
      ])
    );
  });

  it("given before is printed again as it was, and stays the one in sight", async () => {
    answer = {
      slips: [
        { slip: "release|given|2", issuedOn: "2026-12-24" },
        { slip: OLD, issuedOn: "2026-12-20" },
      ],
      current: "release|given|2",
      isChanged: false,
    };
    await show();
    fireEvent.click(await screen.findByRole("combobox", { name: "Fiş" }));
    fireEvent.click(
      within(await screen.findByRole("listbox")).getByText(/20 Ara|20\.12/)
    );
    await waitFor(() =>
      expect(screen.getByTestId("paper").textContent).toBe(OLD)
    );
    press("Yazdır");
    await waitFor(() => expect(kept()).toHaveLength(1));
    press("Yazdır");
    await waitFor(() => expect(kept()).toHaveLength(2));
    expect(kept()).toEqual(
      Array.from({ length: 2 }, () => ({
        items: [{ ...ITEM, params: { slip: OLD } }],
        by: "print",
      }))
    );
  });

  it("a ready document has nothing to keep", async () => {
    await show(null);
    press("Yazdır");
    await waitFor(() => expect(actions.onPrint).toHaveBeenCalled());
    expect(call).not.toHaveBeenCalled();
  });
});
