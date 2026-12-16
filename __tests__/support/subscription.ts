import type { SubscriptionState } from "@handijitcom/subscription";
import type { SubscriptionClient } from "@handijitcom/subscription/react";
import { vi } from "vitest";

/** A subscription's state for a page's test: subscribed by default, with what a test changes. */
const stateOf = (
  patch: Partial<Record<string, unknown>> = {}
): SubscriptionState =>
  ({
    status: "subscribed",
    plan: "monthly",
    endsAt: null,
    licenseExpiresAt: Date.parse("2030-01-01T00:00:00.000Z"),
    revision: 1,
    isSignedIn: true,
    isLocal: false,
    isOffline: false,
    isRefreshing: false,
    checkedAt: null,
    limits: {},
    addons: [],
    plans: { status: "idle", items: [] },
    catalog: { status: "idle", items: [] },
    addonKeys: {},
    purchase: null,
    ...patch,
  }) as SubscriptionState;

/** A fake of the page's subscription client: its state set by the test, the actions spied. */
type FakeSubscription = SubscriptionClient & {
  /** Publishes a new state (the next revision) to the listeners. */
  readonly publish: (patch: Partial<Record<string, unknown>>) => void;
};

const fakeSubscription = (
  patch?: Partial<Record<string, unknown>>
): FakeSubscription => {
  let state: SubscriptionState = stateOf(patch);
  const listeners = new Set<(next: SubscriptionState) => void>();
  const current = async () => state;
  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    refresh: current,
    loadPlans: current,
    loadCatalog: current,
    purchase: vi.fn(async () => true),
    buyAddon: vi.fn(async () => ({ ok: true as const, isOpened: false })),
    cancelPurchase: current,
    manage: vi.fn(async () => true),
    setAddonKey: vi.fn(async () => ({ ok: true as const })),
    clearAddonKey: vi.fn(async () => ({ ok: true as const })),
    publish: (next) => {
      state = stateOf({ ...next, revision: state.revision + 1 });
      for (const listener of [...listeners]) listener(state);
    },
  };
};

/** A subscribed program's client: every existing screen test opens writable. */
const SUBSCRIBED: SubscriptionClient = fakeSubscription();

export type { FakeSubscription };
export { fakeSubscription, stateOf, SUBSCRIBED };
