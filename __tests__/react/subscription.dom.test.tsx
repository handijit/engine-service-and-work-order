import { act, fireEvent, render, screen } from "@testing-library/react";
import { ServiceShell } from "@handijitcom/engine-service-and-work-order/react";
import type { ServiceBridge } from "@handijitcom/engine-service-and-work-order/react";
import { describe, expect, it, vi } from "vitest";

import { fakeSubscription } from "../support/subscription";

// Shared CI runners are slow to draw a whole shell.
const WAIT = { timeout: 10_000 };

const LAYOUT = {
  name: "Servis Host",
  mark: "SH",
  modules: [],
  addons: [],
  tour: [],
  groups: [
    {
      id: "records",
      label: "Kayıtlar",
      items: [{ id: "accounts", label: "Hesaplar" }],
    },
  ],
};

const bridgeOf = (trial: () => unknown) => {
  const main: Record<string, (input: unknown) => unknown> = {
    "service:layout": () => LAYOUT,
    "service:trial": trial,
    "service:restart": () => true,
    "service:invoke": () => ({ rows: [], nextCursor: null, total: 0 }),
  };
  const invoke = vi.fn(async (channel: string, input?: unknown) =>
    main[channel]?.(input)
  );
  return { invoke } satisfies ServiceBridge;
};

// ORTAK section 11 on the page: the gate, the trial's corner, the read-only strip, the Add-ons
// screen and the restart a bought add-on asks for (FAZ4 section 4).
describe("the shell's subscription", () => {
  it("waits for main, shows the trial, the read-only mode and the add-ons", async () => {
    const subscription = fakeSubscription({ status: "loading" });
    let calls = 0;
    const bridge = bridgeOf(() => {
      calls += 1;
      return [{ key: "is_emri", label: "iş emri", used: calls, max: 20 }];
    });
    render(<ServiceShell bridge={bridge} subscription={subscription} />);
    expect(
      (await screen.findAllByText("Lisans denetleniyor…", {}, WAIT)).length
    ).toBeGreaterThan(0);

    act(() =>
      subscription.publish({
        status: "trial",
        trialEndsAt: Date.now() + 5 * 86_400_000,
        licenseExpiresAt: Date.now() + 86_400_000,
        limits: { is_emri: 20 },
      })
    );
    expect(
      await screen.findByText(/iş emri: \d+ \/ 20/, {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(screen.getAllByText("Eklentiler")[0] as HTMLElement);
    expect(
      (await screen.findAllByRole("heading", { name: "Eklentiler" }, WAIT))
        .length
    ).toBeGreaterThan(0);
    // The bar names the screen, not the program (audit N33).
    expect(document.querySelector(".hd-app-shell__title")?.textContent).toBe(
      "Eklentiler"
    );

    // The trial is over: the strip says so; the counters are read again.
    act(() =>
      subscription.publish({
        status: "trial-expired",
        trialEndedAt: null,
        isSignedIn: false,
      })
    );
    expect(
      await screen.findByText(/Deneme süreniz doldu/, {}, WAIT)
    ).toBeTruthy();
    fireEvent.click(
      await screen.findByText("Aboneliğim var — giriş yap", {}, WAIT)
    );
    expect(bridge.invoke).toHaveBeenCalledWith("auth:sign-in");
    expect(screen.queryByTestId("restart-notice")).toBeNull();

    // A bought add-on's licence arrives: the program asks for a restart.
    act(() => subscription.publish({ addons: ["sms"] }));
    fireEvent.click(await screen.findByText("Yeniden başlat", {}, WAIT));
    expect(bridge.invoke).toHaveBeenCalledWith("service:restart");
  });

  it("opens without the trial's counters when main cannot read them", async () => {
    const bridge = bridgeOf(() => Promise.reject(new Error("yok")));
    render(<ServiceShell bridge={bridge} subscription={fakeSubscription()} />);
    expect(
      await screen.findByTestId("service-accounts", {}, WAIT)
    ).toBeTruthy();
    expect(bridge.invoke).toHaveBeenCalledWith("service:trial");
  });
});
