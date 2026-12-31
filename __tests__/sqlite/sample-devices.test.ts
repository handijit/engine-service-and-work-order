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
const DEVICE_DATA = {
  ...SERVICE_SAMPLE_DATA,
  quotes: [
    {
      customer: 2,
      subject: "Klima montajı",
      options: [
        {
          name: "Tek ünite",
          lines: [
            { description: "Montaj işçiliği", kind: "labour", lira: 2000 },
          ],
        },
        {
          name: "İki ünite",
          lines: [
            { description: "Montaj işçiliği", kind: "labour", lira: 3500 },
            { description: "Bakır boru", kind: "part", lira: 150, quantity: 6 },
          ],
        },
      ],
      state: "considering",
    },
    {
      customer: 4,
      subject: "Bulaşık makinesi değişimi",
      options: [
        {
          name: "Seçenek 1",
          lines: [{ description: "Montaj", kind: "labour", lira: 800 }],
        },
      ],
      state: "draft",
    },
    {
      customer: 6,
      subject: "Televizyon paneli",
      options: [
        {
          name: "Orijinal panel",
          lines: [
            { description: "Panel ve işçilik", kind: "part", lira: 9000 },
          ],
        },
      ],
      state: "sent",
    },
  ],
  external: { destination: "Yetkili servis, Kadıköy", packageNo: "PKT-118" },
  vehicles: undefined,
  platePrefix: undefined,
  tyres: [{ size: "205/55 R16", brand: "Lassa" }],
  // Fewer technicians than the workshop's four: the appointments take them in turn.
  technicians: ["Cemal Yıldırım", "Rıza Koç", "Serkan Ateş"],
  technicianTitle: "Teknisyen",
  devices: [
    { type: "TV", brand: "Vestel", model: "55U9500" },
    { type: "BUZDOLABI", brand: "Arçelik", model: "570505 EI" },
  ],
  serialPrefix: "SN",
  brands: [
    { name: "Vestel", months: 24 },
    { name: "Arçelik", months: 36 },
  ],
  fieldDay: [
    {
      name: "Nur Çakır",
      phone: "0532 700 00 09",
      address: "Moda Cad. 9",
      device: "Arçelik buzdolabı",
      description: "Soğutmuyor",
      urgency: "today",
      type: "YOK",
    },
    {
      name: "Can Tekin",
      phone: "0532 700 00 08",
      address: "Bağdat Cad. 8",
      device: "Siemens fırın",
      description: "Isınmıyor",
      urgency: "normal",
      type: "SAHA",
    },
  ],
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
};
const DEVICE_SAMPLE = workshopSampleScript(DEVICE_DATA as never);

// Section 10: a device program's sample (teknik servis, kombi, telefon) on the engine's script.
describe("sample: a device program's devices and calls", () => {
  it(
    "gives a device its sector's own number from the start, so what is written of it says that one",
    () => {
      const world = createTestWorld({
        modules: HOST_MODULES,
        sector: {
          sample: workshopSampleScript({
            ...DEVICE_DATA,
            serialOf: (index: number) => `KENDI${String(index)}`,
          } as never),
        },
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load"));
        const codes = world
          .read<{ code: string }>("SELECT code FROM asset_object")
          .map(({ code }) => code);
        expect(codes).toContain("KENDI7");
        expect(codes.filter((code) => !code.startsWith("KENDI"))).toEqual([]);
        const told = world
          .read<{ text: string | null }>(
            "SELECT description AS text FROM treasury_movement"
          )
          .map(({ text }) => text ?? "");
        expect(told.some((text) => text.includes("KENDI7"))).toBe(true);
        expect(told.filter((text) => text.includes("SN-"))).toEqual([]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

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
        // A field job of a type the program has takes it; one of a type it lacks, the first job's.
        save(world, "workorder.type", {
          code: "SAHA",
          name: "Saha onarımı",
          flow: "field",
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
          fieldJobs: count("service_request WHERE status = 'converted'"),
          brands: count("service_brand"),
          warrantyJobs: count(
            "workorder_coverage c JOIN workorder_work_order w ON w.id = c.work_order_id WHERE c.coverage_type = 'warranty' AND w.status = 'open'"
          ),
          types: count("asset_type WHERE code IN ('TV', 'BUZDOLABI')"),
          technicians: count("employee_staff WHERE title = 'Teknisyen'"),
          external: count(
            "service_external_job j JOIN workorder_work_order w ON w.id = j.work_order_id WHERE j.status = 'sent' AND w.status = 'at_external_service'"
          ),
        }).toEqual({
          devices: 25,
          vehicles: 0,
          readings: 0,
          plans: 0,
          tyreSets: 0,
          workOrders: 43,
          calls: 2,
          fieldJobs: 2,
          brands: 2,
          warrantyJobs: 1,
          types: 2,
          technicians: 3,
          external: 1,
        });
        // The quotes as their states left them: thought over, a draft, given.
        expect(
          valueOf<{
            rows: { subject: string; state: string; revision: number }[];
          }>(world.call("sales.quote.list", {})).rows.map((row) => [
            row.subject,
            row.state,
          ])
        ).toEqual(
          expect.arrayContaining([
            ["Klima montajı", "considering"],
            ["Bulaşık makinesi değişimi", "draft"],
            ["Televizyon paneli", "sent"],
          ])
        );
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

  it(
    "writes nothing of an hour still to come when it is loaded before the day starts",
    () => {
      // 01:15 in Istanbul: the sample's calls are of 08:00 and later.
      let now = Date.parse("2026-12-13T22:15:00.000Z");
      const world = createTestWorld({
        modules: HOST_MODULES,
        sector: { sample: DEVICE_SAMPLE },
        now: () => now,
      });
      try {
        valueOf(world.call("sample.load"));
        const received = world.read<{ at: string }>(
          "SELECT received_at AS at FROM service_request"
        );
        expect(received).not.toHaveLength(0);
        for (const { at } of received)
          expect(Date.parse(at)).toBeLessThanOrEqual(now + 60_000);
        // An urgent call taken after it waits behind the sample's own.
        now += 5 * 60_000;
        valueOf(
          world.call("request.create", {
            name: "Ayşe Yılmaz",
            description: "Mutfakta gaz kokusu var",
            triage: { urgency: "urgent" },
          })
        );
        expect(
          valueOf<{ rows: { callerName: string }[] }>(
            world.call("request.queue", { tab: "open" })
          )
            .rows.slice(0, 2)
            .map((row) => row.callerName)
        ).toEqual(["Selin Demir (örnek)", "Ayşe Yılmaz"]);
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "keeps a brand with no device of the sample without a warranty job",
    () => {
      const world = createTestWorld({
        modules: HOST_MODULES,
        sector: {
          sample: workshopSampleScript({
            ...DEVICE_DATA,
            brands: [{ name: "Grundig", months: 24 }],
          } as never),
        },
        now: () => Date.parse("2026-12-14T09:00:00.000Z"),
      });
      try {
        valueOf(world.call("sample.load"));
        expect(
          world.read<{ name: string }>("SELECT name FROM service_brand")
        ).toEqual([{ name: "Grundig" }]);
        expect(
          world.read<{ n: number }>(
            "SELECT COUNT(*) AS n FROM workorder_coverage WHERE coverage_type = 'warranty'"
          )
        ).toEqual([{ n: 0 }]);
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
