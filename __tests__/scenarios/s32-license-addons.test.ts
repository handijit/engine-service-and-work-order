import { generateKeyPairSync, randomUUID, sign } from "node:crypto";

import { composeSector, defineSector } from "@handijitcom/engine-kit";
import type { AccessCheckLike } from "@handijitcom/engine-kit";
import {
  SERVICE_TRIAL_COUNTERS,
  serviceShell,
  serviceWriteChannels,
} from "@handijitcom/engine-service-and-work-order";
import { MAIN_WRITE_CHANNELS } from "@handijitcom/engine-service-and-work-order/main";
import {
  createFakeMessageAddon,
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import {
  createAddonPredicate,
  hashDeviceId,
  verifyLicense,
} from "@handijitcom/subscription/main";
import { describe, expect, it } from "vitest";

import { createServiceGuard } from "../support/guard";
import {
  refusalOf,
  reportPage,
  rowOf,
  save,
  SLOW,
  valueOf,
} from "../support/world";

const PRODUCT = "oto-servis";
const DEVICE = "s32-device";
const NOW = Date.parse("2026-11-12T09:00:00.000Z");

/** A license signed by a key of the test's own, verified as the program verifies one. */
const licenseOf = (claims: {
  plan: "trial" | "monthly";
  limits?: Record<string, number>;
  addons?: string[];
}) => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const iat = Math.floor(NOW / 1000);
  const head = part({ alg: "EdDSA", typ: "license+jwt", kid: "s32" });
  const body = part({
    iss: "handijit",
    product: PRODUCT,
    plan: claims.plan,
    device: hashDeviceId(DEVICE),
    limits: claims.limits ?? {},
    addons: claims.addons ?? [],
    ...(claims.plan === "trial" ? { trialEndsAt: iat + 7 * 86_400 } : {}),
    iat,
    exp: iat + 72 * 3_600,
    jti: randomUUID(),
  });
  const token = `${head}.${body}.${sign(null, Buffer.from(`${head}.${body}`), privateKey).toString("base64url")}`;
  const verified = verifyLicense(token, {
    keys: [{ kid: "s32", x: publicKey.export({ format: "jwk" }).x as string }],
    product: PRODUCT,
    deviceHash: hashDeviceId(DEVICE),
    now: NOW,
  });
  if (!verified.ok) throw new Error(verified.detail);
  return verified.license;
};

/**
 * The subscription as main's guard reads it (`@handijitcom/subscription`'s `isEntitled`, `check`,
 * `getState().limits`): a trial with the oto servis limits, then none in force, then paid.
 */
const subscription = () => {
  let entitled = true;
  let limits: Record<string, number> = { is_emri: 20, arac: 30 };
  return {
    isEntitled: () => entitled,
    check: (limit?: string, used = 0): AccessCheckLike => {
      if (!entitled)
        return {
          isAllowed: false,
          reason: "not-entitled",
          limit: null,
          max: null,
        };
      const max = limit === undefined ? undefined : limits[limit];
      return max !== undefined && used >= max
        ? {
            isAllowed: false,
            reason: "limit-reached",
            limit: limit ?? null,
            max,
          }
        : { isAllowed: true };
    },
    getState: () => ({ limits }),
    end: () => {
      entitled = false;
      limits = {};
    },
    subscribe: () => {
      entitled = true;
      limits = {};
    },
  };
};

// S32 (engine document section 9): the trial's limit → the read-only mode → the subscription →
// working without add-ons → an add-on in the license → it attaches.
describe("S32: the trial, the read-only mode and the add-ons", () => {
  it(
    "stops new records at the limit, keeps reading and backups open, attaches a licensed add-on",
    async () => {
      const world = createTestWorld({ now: () => NOW });
      try {
        const license = subscription();
        const guard = createServiceGuard({
          data: world.data,
          license,
          counters: SERVICE_TRIAL_COUNTERS,
          writes: [...serviceWriteChannels(), ...MAIN_WRITE_CHANNELS],
        });
        // What main does with a page's call: the guard, then the data process.
        const invoke = async (
          channel: string,
          input?: unknown
        ): Promise<unknown> =>
          (await guard.check(channel, input)) ??
          world.call(channel, await guard.limitImport(channel, input));

        // Sample data does not count (section 10).
        valueOf(await invoke("sample.load"));
        expect(await guard.usage()).toEqual([
          { key: "is_emri", label: "iş emri", used: 0, max: 20 },
          { key: "arac", label: "araç", used: 0, max: 30 },
        ]);

        const owner = save(world, "party.account", {
          name: "Deneme Müşteri",
          kind: "individual",
        });
        const type = save(world, "workorder.type", {
          code: "S32",
          name: "Deneme",
          stage_set: "standart",
        });
        const vehicleType = (
          world.read<{ id: string }>(
            "SELECT id FROM asset_type WHERE code = 'vehicle'"
          )[0] as { id: string }
        ).id;
        const device = save(world, "asset.type", {
          code: "DEVICE",
          name: "Cihaz",
        });
        const cars: string[] = [];
        for (let index = 0; index < 29; index += 1)
          cars.push(
            rowOf(
              await invoke("vehicle.profile:save", {
                plate: `34 S ${String(1000 + index)}`,
                owner: owner.id,
              })
            ).object as string
          );
        // The thirtieth vehicle as an object of the vehicle type; another type is not a vehicle.
        rowOf(
          await invoke("asset.object:save", {
            type: vehicleType,
            code: "34 S 2000",
          })
        );
        const vehicleLimit = refusalOf(
          await invoke("vehicle.profile:save", { plate: "34 S 3000" })
        );
        expect(vehicleLimit).toMatchObject({
          code: "LIMIT_REACHED",
          reason: "trialLimit",
        });
        expect(
          refusalOf(
            await invoke("asset.object:save", {
              type: vehicleType,
              code: "34 S 3001",
            })
          ).code
        ).toBe("LIMIT_REACHED");
        rowOf(
          await invoke("asset.object:save", { type: device.id, code: "C-1" })
        );
        // An import commit adds at most what is left; at the limit, nothing.
        expect(
          await guard.limitImport("vehicle.profile:import-commit", {
            fileName: "a.xlsx",
          })
        ).toEqual({ fileName: "a.xlsx", maxCreates: 0 });

        const order = (index: number) =>
          invoke("workorder.work-order:save", {
            type: type.id,
            account: owner.id,
            object: cars[index % cars.length],
          });
        for (let index = 0; index < 20; index += 1) rowOf(await order(index));
        const limit = refusalOf(await order(20));
        expect(limit).toMatchObject({
          code: "LIMIT_REACHED",
          reason: "trialLimit",
        });
        expect(
          refusalOf(
            await invoke("intake.finish", {
              object: cars[0],
              type: type.id,
            })
          ).code
        ).toBe("LIMIT_REACHED");
        // Editing what there is, reading and reports stay open at the limit.
        const first = rowOf(
          await invoke("workorder.work-order:list", { limit: 1 })
            .then((page) => (page as { rows: unknown[] }).rows[0])
            .then((row) => ({ ok: true, row }))
        );
        rowOf(
          await invoke("workorder.work-order:save", {
            id: first.id,
            version: first.version,
            complaint: "Düzenlendi",
          })
        );
        expect(reportPage(world, "R02").total).toBeGreaterThanOrEqual(20);
        expect(await guard.usage()).toEqual([
          { key: "is_emri", label: "iş emri", used: 20, max: 20 },
          { key: "arac", label: "araç", used: 30, max: 30 },
        ]);
        // During the trial an add-on the license names stays closed (D19).
        const trial = licenseOf({
          plan: "trial",
          limits: { is_emri: 20, arac: 30 },
          addons: ["sms"],
        });
        expect(createAddonPredicate(trial, { now: () => NOW })("sms")).toBe(
          false
        );

        // The trial is over: every write is refused, reading, exports and the jobs go on.
        license.end();
        expect(
          refusalOf(
            await invoke("party.account:save", {
              name: "Yeni",
              kind: "individual",
            })
          )
        ).toMatchObject({ code: "NOT_ENTITLED", reason: "readOnly" });
        expect(
          refusalOf(
            await invoke("attachments:add", {
              entity: { type: "x", id: "1" },
            })
          ).code
        ).toBe("NOT_ENTITLED");
        expect(
          (await invoke("party.account:list", {})) as { total: number }
        ).toMatchObject({ total: expect.any(Number) });
        valueOf(await invoke("transfer.export.tables", {}));
        expect(await guard.check("backup:create")).toBeNull();
        world.call("recall.scan", {});
        expect(await guard.usage()).toEqual([]);

        // Subscribed: no limits, no add-ons; the engine's way without them.
        license.subscribe();
        rowOf(await order(21));
        const paid = licenseOf({ plan: "monthly" });
        const sector = defineSector({
          id: "s32",
          label: "S32",
          points: {
            tour: [
              {
                id: "sms-tour",
                addon: "sms",
                module: "recall",
                screen: "recalls",
                title: "Toplu mesaj",
                text: "Hatırlatma listesinden mesaj gönderin.",
              },
            ],
          },
        });
        const compose = (predicate: (addon: string) => boolean) =>
          composeSector({
            engine: serviceShell(HOST_MODULES),
            sector,
            isAddonEnabled: predicate,
          }).points.tour.map((stop) => stop.id);
        expect(
          compose(createAddonPredicate(paid, { now: () => NOW }))
        ).not.toContain("sms-tour");
        const message = createFakeMessageAddon();
        const send = { template: "hazir", to: {}, key: "s32" };
        expect(refusalOf(await invoke("messaging.send", send))).toMatchObject({
          code: "NOT_ENTITLED",
          reason: "addonOff",
        });

        // The add-on in the license: attached at the next start (the restart).
        const bought = licenseOf({ plan: "monthly", addons: ["sms"] });
        expect(
          compose(createAddonPredicate(bought, { now: () => NOW }))
        ).toContain("sms-tour");
        world.restart({ addons: message.on });
        expect(
          ((await invoke("messaging.send", send)) as { code?: string }).code
        ).not.toBe("NOT_ENTITLED");
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
