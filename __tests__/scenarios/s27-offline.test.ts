import { afterAll, beforeAll, expect, vi } from "vitest";

// S27 (engine document section 9): S01, S07 and S13 with the internet off. The three scenarios
// run here again as they are; every network call fails for the whole file, so a step that
// reached out would fail. The license works offline after its activation (`@handijitcom/license`).
const offline = vi.fn(() => {
  throw new Error("İnternet yok.");
});
beforeAll(() => {
  vi.stubGlobal("fetch", offline);
});
afterAll(() => {
  expect(offline).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
});

await import("./s01-full.test");
await import("./s07-part-wait.test");
await import("./s13-payer-split.test");
