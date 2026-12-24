import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MergeDialog, useMergeBack } from "../lib/react/pages/duplicates";

const call = vi.fn();
const takenBack = vi.fn();
const said = vi.hoisted(() => ({
  dismiss: vi.fn(),
  error: vi.fn(),
  success: vi.fn(() => 7),
}));
vi.mock("../lib/react/kit", async () => {
  const { useEffect, useState: useData } = await import("react");
  return {
    sayError: (error: Error) => error.message,
    useService: () => ({ call, lower: () => "araç" }),
    useLoad: (load: () => Promise<unknown>, deps: readonly unknown[]) => {
      const [data, setData] = useData<unknown>(null);
      useEffect(() => void load().then(setData), deps);
      return { data };
    },
  };
});
vi.mock("../lib/react/pages/customer-field", () => ({
  CustomerField: ({ onChange }: { onChange: (id: string) => void }) => (
    <button type="button" onClick={() => onChange("a2")}>
      Veli C.
    </button>
  ),
}));
vi.mock("@handijitcom/app-kit/react", () => ({
  DuplicateNotice: () => null,
  useNavigation: () => ({}),
  WriteFormDialog: (props: { children: ReactNode; onSubmit: () => void }) => (
    <div>
      {props.children}
      <button type="button" onClick={() => props.onSubmit()}>
        Birleştir
      </button>
    </div>
  ),
}));
vi.mock("@handijitcom/app-kit/program-react", () => ({
  useTakenBack: () => takenBack,
}));
vi.mock("@handijitcom/ui", () => ({
  ConfirmDialog: (props: {
    isOpen: boolean;
    description: ReactNode;
    onConfirm: () => void;
  }) =>
    props.isOpen ? (
      <button type="button" onClick={() => props.onConfirm()}>
        {props.description}
      </button>
    ) : null,
  FormGrid: ({ children }: { children: ReactNode }) => children,
  FormGridItem: ({ children }: { children: ReactNode }) => children,
  toast: said,
}));

const Page = () => {
  const [round, setRound] = useState(0);
  const { actions, dialog } = useMergeBack("a1", round, () =>
    setRound((now) => now + 1)
  );
  return (
    <>
      {actions.map(({ id, label, onSelect }) => (
        <button key={id} type="button" onClick={onSelect}>
          {label}
        </button>
      ))}
      {dialog}
    </>
  );
};

let merged: { id: string; name: string } | null;
let refusal: string | null;
beforeEach(() => {
  vi.clearAllMocks();
  merged = { id: "c2", name: "Veli C." };
  refusal = null;
  call.mockImplementation((channel: string) => {
    if (channel === "party.duplicates.merged") return Promise.resolve(merged);
    if (channel === "party.duplicates.find") return Promise.resolve([]);
    if (channel === "party.account:get")
      return Promise.resolve({ version: 1, contact_id: "c2" });
    if (channel === "party.duplicates.merge") return Promise.resolve({});
    if (refusal !== null) return Promise.reject(new Error(refusal));
    merged = null;
    return Promise.resolve({ name: "Veli C." });
  });
});

describe("Birleştirmeyi geri al", () => {
  it("is there while a card is merged, and gone once that one is back", async () => {
    render(<Page />);
    fireEvent.click(await screen.findByText("Birleştirmeyi geri al"));
    fireEvent.click(screen.getByText(/^Veli C\. yeniden açılır/));
    await waitFor(() =>
      expect(screen.queryByText("Birleştirmeyi geri al")).toBeNull()
    );
    expect(call).toHaveBeenCalledWith("party.duplicates.unmerge", {
      merge: "c2",
    });
    expect(said.success).toHaveBeenCalledWith(
      "Birleştirme geri alındı, Veli C. yeniden açıldı."
    );
    expect(takenBack).toHaveBeenCalledOnce();
  });

  it("closes the merge's own message, whose Geri al has nothing left to do", async () => {
    const onMerged = vi.fn();
    const { unmount } = render(
      <MergeDialog
        keep={{ id: "a1", name: "Veli Can", phone: null }}
        onClose={vi.fn()}
        onMerged={onMerged}
      />
    );
    fireEvent.click(screen.getByText("Veli C."));
    fireEvent.click(screen.getByText("Birleştir"));
    await waitFor(() => expect(onMerged).toHaveBeenCalledOnce());
    expect(said.dismiss).not.toHaveBeenCalled();
    unmount();
    render(<Page />);
    fireEvent.click(await screen.findByText("Birleştirmeyi geri al"));
    fireEvent.click(screen.getByText(/^Veli C\. yeniden açılır/));
    await waitFor(() => expect(said.dismiss).toHaveBeenCalledWith(7));
  });

  it("is not there with nothing merged, and says why it is refused", async () => {
    refusal = "Birleştirmeden sonra yeni kayıt yazıldı.";
    const { unmount } = render(<Page />);
    fireEvent.click(await screen.findByText("Birleştirmeyi geri al"));
    fireEvent.click(screen.getByText(/^Veli C\. yeniden açılır/));
    await waitFor(() => expect(said.error).toHaveBeenCalledWith(refusal));
    expect(takenBack).not.toHaveBeenCalled();
    unmount();
    merged = null;
    render(<Page />);
    await waitFor(() => expect(call).toHaveBeenCalledTimes(3));
    expect(screen.queryByText("Birleştirmeyi geri al")).toBeNull();
  });
});
