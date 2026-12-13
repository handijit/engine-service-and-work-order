import { render, screen } from "@testing-library/react";
import {
  createRecordClient,
  createRefLookups,
  SERVICE_RECORD_SCREENS,
  ServiceRecordScreen,
} from "@handijitcom/engine-service-and-work-order/react";
import { ACCOUNT, VEHICLE } from "@handijitcom/engine-service-and-work-order";
import type { RecordDefinition } from "@handijitcom/engine-kit";
import { describe, expect, it, vi } from "vitest";

const ROW = {
  id: "01a26e49-e395-7122-8200-46968eb6c0e1",
  version: 1,
  created_at: "2026-12-13T07:24:25.876Z",
  updated_at: "2026-12-13T07:24:25.876Z",
  deleted_at: null,
};

/** main's bridge, answering the channels a screen asks with one page. */
const bridge = (rows: Record<string, unknown>[]) =>
  vi.fn(async (channel: string, input?: unknown) => {
    if (channel.endsWith(":list"))
      return { rows, nextCursor: null, total: rows.length };
    if (channel.endsWith(":get")) {
      const row = rows.find((one) => one.id === input);
      return row === undefined
        ? {
            ok: false,
            code: "NOT_FOUND",
            message: "Yok.",
            fields: [],
            details: {},
          }
        : { ok: true, row };
    }
    return { ok: true };
  });

describe("the record screens", () => {
  it("lists the accounts through their channels", async () => {
    const invoke = bridge([
      {
        ...ROW,
        name: "Ayşe Yılmaz",
        kind: "individual",
        phone: "+905321234567",
        balance: 0,
      },
    ]);
    render(<ServiceRecordScreen screen="accounts" invoke={invoke} />);
    expect((await screen.findAllByText("Ayşe Yılmaz")).length).toBeGreaterThan(
      0
    );
    expect(invoke).toHaveBeenCalledWith(
      "party-account:list",
      expect.anything()
    );
  });

  it("shows a vehicle screen without child tabs", async () => {
    const invoke = bridge([{ ...ROW, plate: "34 ABC 123", owner: null }]);
    render(<ServiceRecordScreen screen="vehicles" invoke={invoke} />);
    expect((await screen.findAllByText("34 ABC 123")).length).toBeGreaterThan(
      0
    );
    expect(Object.keys(SERVICE_RECORD_SCREENS)).toContain("form-templates");
  });

  it("refuses an action the record does not declare, before sending it", async () => {
    const invoke = bridge([]);
    const client = createRecordClient(
      invoke,
      VEHICLE as unknown as RecordDefinition
    );
    await expect(
      client.importCommit({ fileName: "a.csv", rows: [], mapping: {} })
    ).rejects.toThrow("vehicle has no import-commit channel");
    await client.save({ plate: "34 ABC 123" });
    expect(invoke).toHaveBeenCalledWith("vehicle-profile:save", {
      plate: "34 ABC 123",
    });
    expect(
      createRecordClient(invoke, ACCOUNT as unknown as RecordDefinition)
    ).toBeDefined();
  });

  it("finds the records a reference names, and their names by id", async () => {
    const invoke = bridge([{ ...ROW, name: "Ayşe Yılmaz" }]);
    const { options, refLabels } = createRefLookups(invoke);
    expect(await options("account", "ay")).toEqual([
      { value: ROW.id, label: "Ayşe Yılmaz" },
    ]);
    expect(invoke).toHaveBeenCalledWith("party-account:list", {
      search: "ay",
      limit: 20,
    });
    expect(await refLabels("account", [ROW.id, "missing"])).toEqual(
      new Map([[ROW.id, "Ayşe Yılmaz"]])
    );
    const untitled = createRefLookups(bridge([{ ...ROW }]));
    expect(await untitled.options("account", "")).toEqual([
      { value: ROW.id, label: "" },
    ]);
  });
});
