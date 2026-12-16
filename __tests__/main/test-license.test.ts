import { operationCall } from "@handijitcom/engine-service-and-work-order/main";
import { testLicense } from "@handijitcom/engine-service-and-work-order/testing";
import { hashDeviceId, verifyLicense } from "@handijitcom/subscription/main";
import { describe, expect, it } from "vitest";

describe("the test license of /testing (the host's and a local build's)", () => {
  it("is a trial license the subscription verifies, on the device it names", async () => {
    const now = Date.parse("2026-12-13T09:00:00.000Z");
    const local = testLicense({
      product: "oto-servis",
      limits: { is_emri: 20, arac: 30 },
      addons: ["sms"],
      deviceId: "oto-servis-test-device",
      now,
    });
    const { subscription } = local;
    const verified = verifyLicense(subscription.store.get().license as string, {
      keys: subscription.keys,
      product: "oto-servis",
      deviceHash: hashDeviceId("oto-servis-test-device"),
      now,
    });
    expect(verified.ok).toBe(true);
    // D41: the host's trial needs no account.
    expect(local.subscription.isLocal).toBe(true);
    expect(verified).toMatchObject({
      license: {
        claims: {
          plan: "trial",
          limits: { is_emri: 20, arac: 30 },
          addons: ["sms"],
        },
      },
    });
    await subscription.store.set({ userId: "u1" });
    expect(subscription.store.get()).toMatchObject({
      deviceId: "oto-servis-test-device",
      userId: "u1",
      latestSeenAt: now,
    });
    await expect(subscription.fetch()).rejects.toThrow("offline");
    const secrets = local.secretStore;
    expect(await secrets.isAvailable()).toBe(true);
    await secrets.set("session", "x");
    expect(await secrets.get("session")).toBe("x");
    await secrets.delete("session");
    expect(await secrets.get("session")).toBeNull();
  });

  it("defaults to a test device, no limits and no add-on, signed now", () => {
    const { subscription } = testLicense({ product: "engine-service-host" });
    const verified = verifyLicense(subscription.store.get().license as string, {
      keys: subscription.keys,
      product: "engine-service-host",
      deviceHash: hashDeviceId(subscription.deviceId),
      now: Date.now(),
    });
    expect(verified).toMatchObject({
      ok: true,
      license: { claims: { limits: {}, addons: [] } },
    });
  });
});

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
      details: { reason: "taken" },
    });
    await expect(call("d")).rejects.toMatchObject({
      code: "INVALID",
      message: "d",
    });
  });
});
