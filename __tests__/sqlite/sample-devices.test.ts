import {
  SERVICE_SAMPLE_DATA,
  workshopSampleScript,
} from "@handijitcom/engine-service-and-work-order/sqlite";
import {
  createTestWorld,
  HOST_MODULES,
} from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { save, SLOW, valueOf } from "../support/world";

/** A device program's sample: devices for the vehicles, five calls still to be handled. */
const DEVICE_SAMPLE = workshopSampleScript({
  ...SERVICE_SAMPLE_DATA,
  vehicles: undefined,
  platePrefix: undefined,
  tyres: [{ size: "205/55 R16", brand: "Lassa" }],
  devices: [
    { type: "TV", brand: "Vestel", model: "55U9500" },
    { type: "BUZDOLABI", brand: "Arçelik", model: "570505 EI" },
  ],
  serialPrefix: "SN",
  calls: [
    {
      name: "Selin Demir",
      phone: "0532 700 00 01",
      address: "Moda Cad. 1, Kadıköy",
      device: "Arçelik buzdolabı",
      description: "Soğutmuyor",
      urgency: "urgent",
    },
    {
      name: "Murat Şahin",
      phone: "0532 700 00 02",
      address: "Bahariye Cad. 7",
      device: "Vestel televizyon",
      description: "Görüntü gelmiyor",
      urgency: "normal",
    },
  ],
} as never);

// Section 10: a device program's sample (teknik servis, kombi, telefon) on the engine's script.
describe("sample: a device program's devices and calls", () => {
  it(
    "keeps 25 devices by their serials, no meter and no tyre set, and the open calls",
    () => {
      const world = createTestWorld({
        modules: HOST_MODULES,
        sector: { sample: DEVICE_SAMPLE },
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        // The sector's own type is taken; the other is made by the sample.
        const tv = save(world, "asset.type", {
          code: "TV",
          name: "Televizyon",
        });
        valueOf(world.call("sample.load"));
        const count = (sql: string): number =>
          world.read<{ n: number }>(`SELECT COUNT(*) AS n FROM ${sql}`)[0]
            ?.n as number;
        expect({
          devices: count("asset_object"),
          vehicles: count("vehicle_profile"),
          readings: count("asset_meter_reading"),
          plans: count("asset_plan_rule"),
          tyreSets: count("safekeeping_item"),
          workOrders: count("workorder_work_order"),
          calls: count("service_request WHERE status = 'new'"),
          types: count("asset_type WHERE code IN ('TV', 'BUZDOLABI')"),
        }).toEqual({
          devices: 25,
          vehicles: 0,
          readings: 0,
          plans: 0,
          tyreSets: 0,
          workOrders: 40,
          calls: 2,
          types: 2,
        });
        expect(
          world.read<{ code: string; name: string; type_id: string }>(
            "SELECT code, name, type_id FROM asset_object ORDER BY code LIMIT 2"
          )
        ).toEqual([
          { code: "SN-1000", name: "Vestel 55U9500", type_id: tv.id },
          {
            code: "SN-1001",
            name: "Arçelik 570505 EI",
            type_id: expect.any(String),
          },
        ]);
        // The urgent call heads the queue.
        expect(
          valueOf<{ rows: { callerName: string; grade: string }[] }>(
            world.call("request.queue", { tab: "open" })
          ).rows.map((row) => [row.callerName, row.grade])
        ).toEqual([
          ["Selin Demir (örnek)", "urgent"],
          ["Murat Şahin (örnek)", "low"],
        ]);
        valueOf(world.call("sample.clear"));
        expect(count("asset_object")).toBe(0);
        expect(count("service_request")).toBe(0);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
