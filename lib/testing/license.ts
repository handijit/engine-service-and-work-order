import { createHash, generateKeyPairSync, randomUUID, sign } from "node:crypto";

/** The license record the subscription keeps (`@handijitcom/subscription`'s store). */
type TestLicenseRecord = {
  readonly deviceId: string | null;
  readonly license: string | null;
  readonly userId: string | null;
  readonly trialEndedAt: number | null;
  readonly latestSeenAt: number;
};

/** What `testLicense` takes: the program and the trial's numbers its license carries. */
type TestLicenseOptions = {
  /** The program's slug (`oto-servis`), the license's `product`. */
  readonly product: string;
  /** The trial's limits (engine document section 10: oto servis `is_emri` 20, `arac` 30). */
  readonly limits?: Readonly<Record<string, number>>;
  /** The add-ons the license opens; default none. */
  readonly addons?: readonly string[];
  /** The installation's device id; default a fixed test device. */
  readonly deviceId?: string;
  /** The clock in milliseconds; default `Date.now()`. */
  readonly now?: number;
};

/**
 * What a program's local build or the host hands its session and its subscription: the
 * subscription's options (the test key, the stored license, no network) and a secret store in
 * memory for the session.
 */
type TestLicense = {
  readonly subscription: {
    readonly keys: readonly { readonly kid: string; readonly x: string }[];
    readonly deviceId: string;
    readonly store: {
      readonly get: () => TestLicenseRecord;
      readonly set: (patch: Partial<TestLicenseRecord>) => Promise<void>;
    };
    readonly fetch: () => Promise<never>;
    /** The subscription's state says `isLocal`: the trial needs no account (D41). */
    readonly isLocal: true;
  };
  readonly secretStore: {
    readonly isAvailable: () => Promise<boolean>;
    readonly get: (name: string) => Promise<string | null>;
    readonly set: (name: string, value: string) => Promise<void>;
    readonly delete: (name: string) => Promise<void>;
  };
};

const TEST_DEVICE = "engine-service-test-device-0000000000";
const TEST_KID = "local-test";

const segment = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString("base64url");

/**
 * A seven-day trial license of a program, signed by a key made here and never written anywhere,
 * valid offline for 72 hours (FAZ4 section 4: the host and a program's local build run on a
 * license signed by test keys). The device's hash is `@handijitcom/subscription`'s
 * (`hashDeviceId`: SHA-256 of the id), which a test pins.
 */
const testLicense = ({
  product,
  limits = {},
  addons = [],
  deviceId = TEST_DEVICE,
  now = Date.now(),
}: TestLicenseOptions): TestLicense => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const x = publicKey.export({ format: "jwk" }).x as string;
  const iat = Math.floor(now / 1000);
  const head = segment({ alg: "EdDSA", typ: "license+jwt", kid: TEST_KID });
  const body = segment({
    iss: "handijit",
    product,
    plan: "trial",
    device: createHash("sha256").update(deviceId, "utf8").digest("hex"),
    limits,
    addons,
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
  let record: TestLicenseRecord = {
    deviceId,
    license: `${head}.${body}.${signature}`,
    userId: null,
    trialEndedAt: null,
    latestSeenAt: now,
  };
  const secrets = new Map<string, string>();
  return {
    subscription: {
      keys: [{ kid: TEST_KID, x }],
      deviceId,
      store: {
        get: () => record,
        set: async (patch) => {
          record = { ...record, ...patch };
        },
      },
      fetch: () => Promise.reject(new Error("A test license runs offline.")),
      isLocal: true,
    },
    secretStore: {
      isAvailable: async () => true,
      get: async (name) => secrets.get(name) ?? null,
      set: async (name, value) => void secrets.set(name, value),
      delete: async (name) => void secrets.delete(name),
    },
  };
};

export type { TestLicense, TestLicenseOptions, TestLicenseRecord };
export { testLicense };
