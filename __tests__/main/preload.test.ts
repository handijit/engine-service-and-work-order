import {
  exposeServiceBridge,
  SERVICE_BRIDGE_CHANNELS,
} from "@handijitcom/engine-service-and-work-order/preload";
import { contextBridge } from "electron";
import { describe, expect, it } from "vitest";

describe("the preload of a service program", () => {
  it("exposes the session's, the engine's, the updater's and the subscription's channels", () => {
    exposeServiceBridge();
    const [key, api] = (
      contextBridge.exposeInMainWorld as unknown as {
        mock: { calls: [string, { invoke: Record<string, unknown> }][] };
      }
    ).mock.calls[0] as [string, { invoke: Record<string, unknown> }];
    expect(key).toBe("desktop");
    expect(Object.keys(api.invoke)).toEqual(
      expect.arrayContaining([
        "service:invoke",
        "backup:restore",
        "auth:sign-in",
        "update:check",
        "subscription:get-state",
        "core-theme:get",
      ])
    );
    expect(Object.keys(SERVICE_BRIDGE_CHANNELS.events)).toContain(
      "subscription:state-changed"
    );
  });
});
