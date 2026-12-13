import { backupRequester } from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it, vi } from "vitest";

describe("the backup's requester", () => {
  it("gives a snapshot the engine's attachment names and passes everything else on", async () => {
    const request = vi.fn(async (message: { type: string }) =>
      message.type === "copy-to"
        ? { manifest: {}, attachments: [] }
        : { ok: request.mock.calls.length < 4, value: ["a.png"] }
    );
    const data = backupRequester({ request } as never);
    expect(await data.request({ type: "manifest" })).toMatchObject({
      ok: true,
    });
    expect(await data.request({ type: "copy-to", path: "/t" })).toEqual({
      manifest: {},
      attachments: ["a.png"],
    });
    expect(await data.request({ type: "copy-to", path: "/t" })).toEqual({
      manifest: {},
      attachments: [],
    });
  });
});
