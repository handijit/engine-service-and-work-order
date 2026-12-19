import {
  serviceChannels,
  serviceWriteChannels,
} from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

// ORTAK section 11: in read-only mode main's license guard refuses exactly these channels.
describe("the write channels the license guard refuses in read-only mode", () => {
  it("name a record's writes and the writing operations, never a read", () => {
    const writes = serviceWriteChannels();
    const all = new Set(serviceChannels());
    expect(writes.filter((channel) => !all.has(channel))).toEqual([]);
    expect(new Set(writes).size).toBe(writes.length);
    expect(writes).toEqual(
      expect.arrayContaining([
        "party.account:save",
        "party.account:remove",
        "party.account:restore",
        "party.account:import-commit",
        "sample.load",
        "sample.clear",
      ])
    );
    for (const read of [
      "party.account:list",
      "party.account:get",
      "party.account:export",
      "dashboard.report.list",
      "dashboard.report.page",
      "sample.status",
    ])
      expect(writes).not.toContain(read);
  });
});
