import { generateKeyPairSync, randomUUID, sign } from "node:crypto";

import { hashDeviceId, verifyLicense } from "@handijitcom/subscription/main";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

// S27 (engine document section 9): S01, S07 and S13 with the internet off and no add-on. The
// three scenarios run here again as they are (their worlds open with no add-on); every network
// call fails for the whole file, so a step that reached out would fail.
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

describe("S27: the license offline", () => {
  it("counts for 72 hours from its issue without the internet, not after", () => {
    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const part = (value: object) =>
      Buffer.from(JSON.stringify(value)).toString("base64url");
    const issued = Date.parse("2026-11-12T09:00:00.000Z");
    const iat = issued / 1000;
    const head = part({ alg: "EdDSA", typ: "license+jwt", kid: "s27" });
    const body = part({
      iss: "handijit",
      product: "oto-servis-takip-programi",
      plan: "monthly",
      device: hashDeviceId("s27"),
      limits: {},
      addons: [],
      iat,
      exp: iat + 72 * 3_600,
      jti: randomUUID(),
    });
    const token = `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
    const at = (hours: number) =>
      verifyLicense(token, {
        keys: [
          { kid: "s27", x: publicKey.export({ format: "jwk" }).x as string },
        ],
        product: "oto-servis-takip-programi",
        deviceHash: hashDeviceId("s27"),
        now: issued + hours * 3_600_000,
        clockToleranceSeconds: 0,
      });
    expect(at(71).ok).toBe(true);
    expect(at(73)).toMatchObject({ ok: false, reason: "expired" });
  });
});
