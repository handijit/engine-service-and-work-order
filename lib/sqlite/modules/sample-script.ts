import { addDays } from "@handijitcom/date";

/**
 * Calls one of the engine's operations from a sample script: its value, or its refusal thrown
 * (the whole load is then undone).
 */
type SampleCall = <T = Record<string, unknown>>(
  channel: string,
  input?: unknown
) => T;

/** What a script is told: the company's day (its dates follow it) and the sector's stage set. */
type SampleContext = {
  readonly today: string;
  /** The first stage set of the sector's work order flows, which a work order type names. */
  readonly stageSet: string;
};

/**
 * A program's sample script (engine document section 10): it writes through the engine's
 * operations, never by SQL, so every rule and hook holds for sample rows too.
 */
type SampleScript = (call: SampleCall, context: SampleContext) => void;

type Saved = { row: { id: string; version: number; object?: string } };

const FIRST_NAMES = [
  "Ayşe",
  "Mehmet",
  "Fatma",
  "Ali",
  "Zeynep",
  "Mustafa",
  "Elif",
  "Hasan",
  "Emine",
  "Hüseyin",
  "Hatice",
  "İbrahim",
  "Merve",
  "Osman",
  "Selin",
  "Murat",
  "Esra",
  "Burak",
  "Derya",
  "Kemal",
];
const SURNAMES = ["Yılmaz", "Kaya", "Demir", "Şahin", "Çelik", "Öztürk"];
const PARTS = [
  ["Yağ filtresi", 35],
  ["Hava filtresi", 45],
  ["Polen filtresi", 40],
  ["Yakıt filtresi", 60],
  ["Ön fren balatası", 120],
  ["Arka fren balatası", 100],
  ["Fren diski", 180],
  ["Buji", 25],
  ["Triger seti", 650],
  ["V kayışı", 90],
  ["Amortisör", 420],
  ["Rot başı", 85],
  ["Akü 60 Ah", 380],
  ["Silecek süpürgesi", 30],
  ["Far ampulü H7", 15],
] as const;
const PART_BRANDS = ["Bosch", "Mann", "Valeo", "Febi"];
const JOBS = [
  ["MEKANIK", "Mekanik onarım", "Motordan ses geliyor"],
  ["ELEKTRIK", "Elektrik", "Akü çabuk bitiyor"],
  ["BAKIM", "Periyodik bakım", "Bakım zamanı geldi"],
  ["LASTIK", "Lastik değişimi", "Kış lastiği takılacak"],
  ["HASAR", "Sigortalı hasar", "Ön tampon hasarlı"],
] as const;

/** A count in two digits (`07`). */
const two = (value: number): string => String(value).padStart(2, "0");

/**
 * The engine's sample set, the workshop's (FAZ4 section 1, oto servis: 25 vehicles, 40 work
 * orders, 3 lifts, 4 technicians, 60 part cards, 6 deferred jobs, 8 tyre sets), each name marked
 * "(örnek)". A sector gives its own through `ServiceSector.sample`; the oto servis program passes
 * this one. The work orders are done on the day it is loaded (dates follow the company's day);
 * every row is marked sample data and counts toward no trial counter.
 */
const SERVICE_SAMPLE_SCRIPT: SampleScript = (call, { today, stageSet }) => {
  const save = (channel: string, input: object) =>
    call<Saved>(`${channel}:save`, input).row;

  // Four technicians, each a planning resource, and three lifts.
  const technicians = [
    "Ahmet Usta",
    "Cemal Usta",
    "Rıza Usta",
    "Serkan Usta",
  ].map((name) => {
    const card = save("staff.employee", {
      name: `${name} (örnek)`,
      title: "Usta",
    });
    save("planning.resource", {
      name: `${name} (örnek)`,
      kind: "technician",
      employee: card.id,
    });
    return card.id;
  });
  for (const lift of [1, 2, 3])
    save("planning.resource", {
      name: `Lift ${String(lift)} (örnek)`,
      kind: "lift",
    });

  // The catalog: 60 part cards, the labour and a service.
  for (let index = 0; index < 60; index += 1) {
    const [name, lira] = PARTS[index % PARTS.length] as (typeof PARTS)[number];
    const brand = PART_BRANDS[Math.floor(index / PARTS.length)] as string;
    save("catalog.product", {
      code: `ORN-P${two(index + 1)}`,
      name: `${name} ${brand} (örnek)`,
      kind: "stock",
      unit: "adet",
      brand,
      sale_price: lira * 10_000,
      purchase_price: lira * 6_000,
      vat_rate: 2000,
    });
  }
  const labour = save("catalog.product", {
    code: "ORN-ISC",
    name: "Saatlik işçilik (örnek)",
    kind: "labor",
    unit: "adet",
    sale_price: 1_500_000,
    vat_rate: 2000,
  });
  save("catalog.product", {
    code: "ORN-YIK",
    name: "Yıkama (örnek)",
    kind: "service",
    unit: "adet",
    sale_price: 250_000,
    vat_rate: 2000,
  });

  // 20 customers and a fleet with five vehicles: 25 vehicles, each with its maintenance plan.
  const fleet = save("party.account", {
    name: "Kaya Lojistik (örnek)",
    kind: "fleet",
    phone: "0212 444 55 66",
  });
  const vehicles: { owner: string; object: string }[] = [];
  for (let index = 0; index < 25; index += 1) {
    const owner =
      index < 20
        ? save("party.account", {
            name: `${FIRST_NAMES[index] as string} ${SURNAMES[index % SURNAMES.length] as string} (örnek)`,
            kind: "individual",
            phone: `0532 900 00 ${two(index)}`,
          }).id
        : fleet.id;
    const car = save("vehicle.profile", {
      plate: `34 ORN ${String(100 + index)}`,
      owner,
    });
    const object = car.object as string;
    vehicles.push({ owner, object });
    save("asset.plan", {
      object,
      name: "Periyodik bakım",
      interval_unit: "month",
      interval_every: 12,
      meter_every: 10_000,
      start_on: addDays(today, -340 + index * 7),
      start_meter: 10_000 * (index % 5),
      reminder_days: 15,
    });
  }

  // 40 work orders on the five kinds of job: 34 done and delivered, 6 still open, each with
  // its labour and a part; six of them keep a job the customer deferred.
  const types = JOBS.map(
    ([code, name]) =>
      save("workorder.type", { code: `ORN-${code}`, name, stage_set: stageSet })
        .id
  );
  const move = (orderId: string, transition: string): void => {
    const { version } = call<Saved>("workorder.work-order:get", orderId).row;
    call("workorder.transition", { id: orderId, version, transition });
  };
  for (let index = 0; index < 40; index += 1) {
    const vehicle = vehicles[
      index % vehicles.length
    ] as (typeof vehicles)[number];
    const job = index % JOBS.length;
    const order = save("workorder.work-order", {
      type: types[job],
      account: vehicle.owner,
      object: vehicle.object,
      complaint: (JOBS[job] as (typeof JOBS)[number])[2],
    });
    call("workorder.line.add", {
      workOrder: order.id,
      kind: "labour",
      product: labour.id,
      quantity: 10_000 + (index % 3) * 5_000,
      employee: technicians[index % technicians.length],
    });
    const [part, lira] = PARTS[index % PARTS.length] as (typeof PARTS)[number];
    call("workorder.line.add", {
      workOrder: order.id,
      kind: "part",
      description: `${part} (örnek)`,
      quantity: 10_000,
      unitPrice: lira * 10_000,
      vatRate: 2000,
    });
    if (index % 7 === 3)
      call("workorder.line.add", {
        workOrder: order.id,
        kind: "part",
        description: "Ön fren balatası değişimi (ertelendi, örnek)",
        quantity: 10_000,
        unitPrice: 1_200_000,
        vatRate: 2000,
        approvalStatus: "deferred",
        deferUrgency: index % 2 === 0 ? "soon" : "watch",
        deferUntil: addDays(today, 10 + index),
      });
    if (index >= 34) continue;
    move(order.id, "start");
    move(order.id, "complete");
    move(order.id, "deliver");
  }

  // Eight tyre sets kept in the tyre hotel.
  for (let index = 0; index < 8; index += 1) {
    const vehicle = vehicles[index] as (typeof vehicles)[number];
    call("safekeeping.item.receive", {
      account: vehicle.owner,
      type: "tire_set",
      tire: {
        size: index % 2 === 0 ? "205/55 R16" : "195/65 R15",
        brand: index % 3 === 0 ? "Michelin" : "Lassa",
        season: index % 2 === 0 ? "summer" : "winter",
      },
    });
  }
};

export type { SampleCall, SampleContext, SampleScript };
export { SERVICE_SAMPLE_SCRIPT };
