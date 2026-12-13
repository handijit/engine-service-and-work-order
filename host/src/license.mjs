// A trial license signed by a key made at every start and never written anywhere: the host
// runs offline against its own trust root (FAZ4 section 4, "Host test anahtarlarıyla imzalı
// lisans kullanır").
import { generateKeyPairSync, randomUUID, sign } from "node:crypto";

import { hashDeviceId } from "@handijitcom/subscription/main";

const DEVICE = "engine-service-host-device-0000000000";
const KID = "host-test";

const segment = (value) =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/** The subscription's options of the host: the test key, its license, no network. */
const hostSubscription = (product, now = Date.now()) => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x;
  const iat = Math.floor(now / 1000);
  const head = segment({ alg: "EdDSA", typ: "license+jwt", kid: KID });
  const body = segment({
    iss: "handijit",
    product,
    plan: "trial",
    device: hashDeviceId(DEVICE),
    limits: { is_emri: 20, arac: 30 },
    addons: [],
    trialEndsAt: iat + 7 * 86_400,
    iat,
    exp: iat + 72 * 3_600,
    jti: randomUUID(),
  });
  const signature = sign(
    null,
    Buffer.from(`${head}.${body}`),
    privateKey
  ).toString("base64url");
  let record = {
    deviceId: DEVICE,
    license: `${head}.${body}.${signature}`,
    userId: null,
    trialEndedAt: null,
    latestSeenAt: now,
  };
  const secrets = new Map();
  return {
    keys: [{ kid: KID, x }],
    deviceId: DEVICE,
    store: {
      get: () => record,
      set: async (patch) => {
        record = { ...record, ...patch };
      },
    },
    secretStore: {
      isAvailable: async () => true,
      get: async (name) => secrets.get(name) ?? null,
      set: async (name, value) => void secrets.set(name, value),
      delete: async (name) => void secrets.delete(name),
    },
    fetch: () => Promise.reject(new Error("The host runs offline.")),
  };
};

export { hostSubscription };
