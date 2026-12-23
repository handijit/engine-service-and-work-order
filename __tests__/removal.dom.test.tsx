import { ProgramRefusalError } from "@handijitcom/app-kit";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  effectLines,
  goingLines,
  holdOf,
  moneyLines,
  RemovalDialog,
} from "../lib/react/pages/removal";
import type { Removal } from "../lib/react/pages/removal";

const call = vi.fn();
const create = vi.fn();
const invoke = vi.fn();
const land = vi.fn();
const navigate = vi.fn();
const said = vi.hoisted(() => ({ error: vi.fn(), success: vi.fn() }));
vi.mock("../lib/react/kit", async () => {
  const { useEffect, useState } = await import("react");
  return {
    sayError: (error: Error) => error.message,
    useService: () => ({
      bridge: { invoke },
      call,
      lower: (key: string) => (key === "object" ? "araç" : "iş emri"),
      program: { backups: { create } },
    }),
    useLoad: (load: () => Promise<unknown>, deps: readonly unknown[]) => {
      const [state, setState] = useState<{ data: unknown; error: unknown }>({
        data: null,
        error: null,
      });
      useEffect(() => {
        load().then(
          (data) => setState({ data, error: null }),
          (error: unknown) => setState({ data: null, error })
        );
      }, deps);
      return state;
    },
  };
});
vi.mock("@handijitcom/app-kit/react", () => ({
  useLanding: () => land,
  useNavigation: () => ({ navigate }),
}));
vi.mock("@handijitcom/ui", () => ({
  Alert: ({ children }: { children: ReactNode }) => <p>{children}</p>,
  ConfirmDialog: (props: {
    title: string;
    description?: string;
    confirmLabel: string;
    children?: ReactNode;
    onConfirm: () => void;
  }) => (
    <div>
      <h2>{props.title}</h2>
      <p>{props.description}</p>
      {props.children}
      <button type="button" onClick={() => props.onConfirm()}>
        {props.confirmLabel}
      </button>
    </div>
  ),
  formatMoney: (kurus: number) => `${String(kurus / 100)} TL`,
  toast: said,
}));

const READING: Removal = {
  name: "Ayşe Yılmaz",
  counts: { workorder_work_order: 2, contract_contract: 3, service_request: 1 },
  objects: [{ id: "o1", name: "34 AYS 01" }],
  photos: 4,
  files: 0,
  documents: [
    {
      type: "sales_invoice",
      count: 1,
      issued: 1,
      totals: [{ currency: "TRY", amount: 240_000 }],
    },
  ],
  payments: { count: 1, totals: [{ currency: "TRY", amount: 240_000 }] },
  accounts: [
    {
      id: "till",
      name: "Nakit kasa",
      currency: "TRY",
      amount: 240_000,
      balance: -10_000,
    },
  ],
  remaining: [{ currency: "TRY", amount: 50_000 }],
  otherCustomers: [],
  stays: [{ reason: "otherDocument", number: "A-7", isNamed: true }],
  blockers: [],
  runningContracts: 1,
  tills: ["till"],
  bins: {},
  token: "t1",
};
const show = (reading: Removal): (() => void) => {
  call.mockImplementation(async (channel: string) =>
    channel === "records.removal.read" ? reading : { name: reading.name }
  );
  const onClose = vi.fn();
  render(<RemovalDialog type="account" id="a1" onClose={onClose} />);
  return onClose;
};
const ran = (): unknown[] =>
  call.mock.calls.filter(([channel]) => channel === "records.removal.run");

beforeEach(() => {
  vi.clearAllMocks();
  create.mockResolvedValue({});
  invoke.mockResolvedValue({});
});

describe("deleting a customer from the screen", () => {
  it("says what goes, what the till loses and what stays", () => {
    expect(
      goingLines(READING, "account", (key) =>
        key === "object" ? "araç" : "iş emri"
      )
    ).toEqual([
      "1 araç: 34\u00a0AYS\u00a001",
      "2 iş emri ve 4 fotoğraf",
      "1 çağrı",
      "1 fatura (toplam 2400 TL)",
      "1 tahsilat (toplam 2400 TL)",
      "Süren bakım sözleşmesi: 1",
      "Sözleşme: 2",
      "Kalan taksitler: 500 TL",
    ]);
    expect(moneyLines(READING)).toEqual([
      "Nakit kasa 2400 TL azalır, bakiyesi -100 TL olur",
    ]);
    // The tills first; one below zero before the removal too is not said to go there.
    const bank = {
      id: "bank",
      name: "Banka",
      currency: "TRY",
      amount: 5000,
      balance: -90_000,
    };
    expect(
      moneyLines({ ...READING, accounts: [bank, ...READING.accounts] })
    ).toEqual([
      "Nakit kasa 2400 TL azalır, bakiyesi -100 TL olur",
      "Banka 50 TL azalır",
    ]);
    expect(effectLines({ ...READING, accounts: [bank], stays: [] })).toEqual(
      []
    );
    expect(effectLines(READING)).toEqual([
      "Bu para kasadaysa ayırın; sayımda fazla görünür.",
      "A-7 numaralı belge kalır: başkasına kesildi, üzerinde bu kaydın adı yazar.",
    ]);
  });

  it("says where a set that holds it is, and opens the set", async () => {
    const blocked: Removal = {
      ...READING,
      blockers: [
        { reason: "kept", table: "safekeeping_item", id: "s1", number: "L-12" },
        { reason: "kept", table: "safekeeping_item", id: "s2", number: "L-13" },
      ],
      bins: { s1: "A-01-03" },
    };
    expect(holdOf(blocked).text).toBe(
      "Rafta teslim edilmemiş takım var: L-12 (A\u201101\u201103 gözünde), L-13. Önce takımı teslim edin."
    );
    show(blocked);
    fireEvent.click(await screen.findByRole("button", { name: "Takımı aç" }));
    expect(navigate).toHaveBeenCalledWith({ view: "storage-item", id: "s1" });
    expect(create).not.toHaveBeenCalled();
    expect(ran()).toEqual([]);
  });

  it("takes a backup, deletes, clears the photos and lands on the list", async () => {
    const onClose = show(READING);
    fireEvent.click(await screen.findByRole("button", { name: "Hepsini sil" }));
    await waitFor(() =>
      expect(land).toHaveBeenCalledWith(
        { view: "customers", tab: "customers" },
        "replace"
      )
    );
    expect(ran()).toEqual([
      ["records.removal.run", { type: "account", id: "a1", token: "t1" }],
    ]);
    expect(create.mock.invocationCallOrder[0]).toBeLessThan(
      invoke.mock.invocationCallOrder[0] ?? 0
    );
    expect(invoke).toHaveBeenCalledWith("attachments:cleanup", {});
    expect(onClose).toHaveBeenCalled();
  });

  it("deletes nothing without a backup", async () => {
    create.mockRejectedValue(new Error("Disk dolu."));
    show(READING);
    fireEvent.click(await screen.findByRole("button", { name: "Hepsini sil" }));
    await waitFor(() =>
      expect(said.error).toHaveBeenCalledWith(
        "Yedek alınamadı, hiçbir şey silinmedi. Disk dolu."
      )
    );
    expect(ran()).toEqual([]);
    expect(land).not.toHaveBeenCalled();
  });

  it("counts again when the records changed meanwhile", async () => {
    show(READING);
    const button = await screen.findByRole("button", { name: "Hepsini sil" });
    call.mockImplementation(async (channel: string) => {
      if (channel === "records.removal.run")
        throw new ProgramRefusalError({
          ok: false,
          code: "CONFLICT",
          message: "Kayıtlar değişti.",
        } as never);
      return { ...READING, photos: 9, token: "t2" };
    });
    fireEvent.click(button);
    expect(await screen.findByText("2 iş emri ve 9 fotoğraf")).toBeTruthy();
    expect(land).not.toHaveBeenCalled();
  });
});
