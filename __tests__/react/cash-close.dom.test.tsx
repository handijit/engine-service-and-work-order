import { fireEvent, render, screen } from "@testing-library/react";
import {
  CashClose,
  ServiceShell,
} from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { describe, expect, it, vi } from "vitest";

import { SUBSCRIBED } from "../support/subscription";

const WAIT = { timeout: 5_000 };

const SUMMARY = {
  session: { id: "s1", openedAt: "2026-11-12T08:00:00Z", openingCount: 50_000 },
  account: { name: "Kasa" },
  expected: 60_000,
  totalIn: 10_000,
  totalOut: 0,
};

/** The till's session as the data process keeps it, closed or opened by the screen. */
const tillBridge = ({
  open = false,
  saved = null as string | null,
  refuse = false,
} = {}) => {
  let session: typeof SUMMARY | null = open ? SUMMARY : null;
  const invoke = vi.fn(async (channel: string, input?: unknown) => {
    if (channel === "outputs:pdf") return { fileName: saved, error: null };
    const { channel: op } = input as { channel: string };
    if (op === "billing.cashSession.current")
      return { ok: true, value: session };
    if (op === "billing.cashSession.open") {
      session = SUMMARY;
      return { ok: true, value: {} };
    }
    if (refuse) return { ok: false, message: "Fark için not yazın." };
    session = null;
    return { ok: true, value: {} };
  });
  return { invoke } satisfies ServiceBridge;
};

const amount = (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  fireEvent.change(field, { target: { value } });
  fireEvent.blur(field);
};

describe("the cash close", () => {
  it("opens the till with its count and closes it with the report saved", async () => {
    const bridge = tillBridge({ saved: "kasa.pdf" });
    render(<CashClose bridge={bridge} />);
    await screen.findByText(/Kasa açık değil/, {}, WAIT);
    amount("Açılış sayımı", "500");
    fireEvent.change(screen.getByLabelText("Fark nedeni"), {
      target: { value: "Bozuk para eklendi" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Kasayı aç" }));
    expect(await screen.findByTestId("cash-expected", {}, WAIT)).toBeTruthy();
    expect(await screen.findByText("Kasa açıldı.", {}, WAIT)).toBeTruthy();
    amount("Sayılan", "590");
    fireEvent.change(screen.getByLabelText("Fark notu"), {
      target: { value: "Bozuk para" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Kasayı kapat" }));
    expect(
      await screen.findByText(/tutanak kasa.pdf olarak kaydedildi/, {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "billing.cashSession.open",
      input: { openingCount: 50_000, note: "Bozuk para eklendi" },
    });
    expect(bridge.invoke).toHaveBeenCalledWith("service:invoke", {
      channel: "billing.cashSession.close",
      input: { session: "s1", counted: 59_000, note: "Bozuk para" },
    });
  });

  it("opens without a count, closes without a note or a file and shows a refusal", async () => {
    const plain = tillBridge();
    const { unmount } = render(<CashClose bridge={plain} />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Kasayı aç" }, WAIT)
    );
    await screen.findByTestId("cash-expected", {}, WAIT);
    amount("Sayılan", "600");
    fireEvent.click(screen.getByRole("button", { name: "Kasayı kapat" }));
    expect(await screen.findByText("Kasa kapandı.", {}, WAIT)).toBeTruthy();
    unmount();
    render(<CashClose bridge={tillBridge({ open: true, refuse: true })} />);
    await screen.findByTestId("cash-expected", {}, WAIT);
    amount("Sayılan", "100");
    fireEvent.click(screen.getByRole("button", { name: "Kasayı kapat" }));
    expect(
      await screen.findByText("Fark için not yazın.", {}, WAIT)
    ).toBeTruthy();
  });

  it("says it could not read the till, and reads it again", async () => {
    let refuse = true;
    const bridge: ServiceBridge = {
      invoke: async () =>
        refuse
          ? { ok: false, message: "Kasa okunamadı." }
          : { ok: true, value: null },
    };
    render(<CashClose bridge={bridge} />);
    expect(await screen.findByText(/Kasa okunamadı/, {}, WAIT)).toBeTruthy();
    refuse = false;
    fireEvent.click(screen.getByText("Yeniden dene"));
    expect(await screen.findByText(/Kasa açık değil/, {}, WAIT)).toBeTruthy();
  });

  it("is a screen of the shell", async () => {
    const bridge = tillBridge();
    const layout = {
      name: "Servis Host",
      mark: "SH",
      modules: [],
      addons: [],
      tour: [],
      groups: [
        { id: "daily", items: [{ id: "cash-close", label: "Kasa kapanışı" }] },
      ],
    };
    const shellBridge: ServiceBridge = {
      invoke: async (channel, input) =>
        channel === "service:layout" ? layout : bridge.invoke(channel, input),
    };
    render(<ServiceShell subscription={SUBSCRIBED} bridge={shellBridge} />);
    expect(await screen.findByText(/Kasa açık değil/, {}, WAIT)).toBeTruthy();
  });
});
