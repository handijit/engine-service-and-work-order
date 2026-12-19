import { operationCall } from "@handijitcom/engine-service-and-work-order/main";
import { describe, expect, it } from "vitest";

describe("main's operation call (`operationCall`, the sector's install)", () => {
  it("answers a value, a record answer as it is, and throws a refusal with its code", async () => {
    const call = operationCall(async (message) => {
      if (message.channel === "a") return { ok: true, value: 1 };
      if (message.channel === "b") return { rows: [], total: 0 };
      if (message.channel === "c")
        return {
          ok: false,
          code: "CONFLICT",
          message: "Var.",
          fields: [{ field: "code", message: "Var." }],
          details: { reason: "taken" },
        };
      return { ok: false };
    });
    expect(await call("a")).toBe(1);
    expect(await call("b", {})).toEqual({ rows: [], total: 0 });
    await expect(call("c")).rejects.toMatchObject({
      code: "CONFLICT",
      message: "Var.",
      fields: [{ field: "code", message: "Var." }],
      details: { reason: "taken" },
    });
    await expect(call("d")).rejects.toMatchObject({
      code: "INVALID",
      message: "d",
    });
  });
});
