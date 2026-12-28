import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { save, valueOf } from "../support/world";

// A known caller's only device is the call's (kombi servis K1–K3: the job, its measurements).
describe("a call of a known customer", () => {
  it("takes the customer's only device, and none of several", () => {
    const world = createTestWorld({
      now: () => Date.parse("2026-12-18T09:00:00.000Z"),
    });
    try {
      const type = save(world, "asset.type", { code: "kombi", name: "Kombi" });
      const owner = (name: string, phone: string, devices: number) => {
        const account = save(world, "party.account", {
          name,
          kind: "individual",
          phone,
        });
        for (let index = 0; index < devices; index += 1)
          save(world, "asset.object", {
            type: type.id,
            code: `SN-${phone.slice(-2)}-${String(index)}`,
            owner: account.id,
          });
        return account;
      };
      owner("Ayşe Yılmaz", "0532 111 22 01", 1);
      owner("Mehmet Kaya", "0532 111 22 02", 2);
      const objectOf = (phone: string): string | null => {
        const { id } = valueOf<{ id: string }>(
          world.call("request.create", {
            phone,
            name: "Arayan",
            description: "Kombi çalışmıyor",
            accept: ["same_customer"],
          })
        );
        return (
          valueOf<{ object: { id: string } | null }>(
            world.call("request.get", { id })
          ).object?.id ?? null
        );
      };
      expect(objectOf("0532 111 22 01")).not.toBeNull();
      expect(objectOf("0532 111 22 02")).toBeNull();
      expect(objectOf("0532 111 22 03")).toBeNull();
    } finally {
      world.close();
    }
  });
});
