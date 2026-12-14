import { addDays } from "@handijitcom/date";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";

/**
 * Calls one of the engine's operations from a sample script: its value, or its refusal thrown
 * (the whole load is then undone).
 */
type SampleCall = <T = Record<string, unknown>>(
  channel: string,
  input?: unknown
) => T;

/** What a script is told and given: the company's day, the sector's stage set, its past. */
type SampleContext = {
  /** The company's day of the load; the sample's dates are counted back from it. */
  readonly today: string;
  /** The first stage set of the sector's work order flows, which a work order type names. */
  readonly stageSet: string;
  /**
   * Runs `work` at a moment of the company's past, `day` at `time` (local, "HH:MM", default
   * "09:00"): every date and instant a service takes from the clock (an opening, a transition in
   * the work order's history, a movement, an invoice, a payment, a tyre set's intake, a task's
   * due day) is that moment's (section 10: the sample's dates follow the day it is loaded on).
   */
  readonly on: (day: string, work: () => void, time?: string) => void;
  /** A commercial document's lines (a purchase order's, for its goods receipt). */
  readonly documentLines: (
    document: string
  ) => readonly { readonly id: string; readonly quantity: number }[];
};

/**
 * A program's sample script (engine document section 10): it writes through the engine's
 * operations, never by SQL, so every rule and hook holds for sample rows too.
 */
type SampleScript = (call: SampleCall, context: SampleContext) => void;

/** A kind of job the sample's work orders take in turn: its work type's code and name. */
type SampleJob = {
  readonly type: string;
  readonly name: string;
  readonly complaint: string;
};

/** A part the catalog carries, once per brand: its name and its sale price in lira. */
type SamplePart = { readonly name: string; readonly lira: number };

/** A vehicle's make, model and model year, the sample's cars take in turn. */
type SampleVehicle = {
  readonly make: string;
  readonly model: string;
  readonly year: number;
};

/**
 * What a workshop's sample is made of (section 10, oto servis: 25 vehicles, 40 past work orders,
 * 3 lifts, 4 technicians, 60 part cards, 6 deferred jobs, 8 tyre sets). A sector gives its own
 * words and lists; the counts are the document's.
 */
type WorkshopSampleData = {
  /**
   * The five kinds of job. A job takes the file's work type of its code; when the file has work
   * types but not that code (a sector's list), the file's types in turn; only a file with none
   * gets the jobs' own types, on the sector's stage set.
   */
  readonly jobs: readonly SampleJob[];
  /** 15 parts × 4 brands: the 60 part cards. */
  readonly parts: readonly SamplePart[];
  readonly partBrands: readonly string[];
  /** The four technicians. */
  readonly technicians: readonly string[];
  /** The 20 individual customers (each owns one car; the fleet owns five). */
  readonly customers: readonly string[];
  readonly fleet: string;
  readonly supplier: string;
  readonly vehicles: readonly SampleVehicle[];
  /** The plates' prefix: `34 ORN` gives `34 ORN 100` to `34 ORN 124`. */
  readonly platePrefix: string;
  /** A tyre set's size and brand, the eight sets take in turn. */
  readonly tyres: readonly { readonly size: string; readonly brand: string }[];
  /** The six jobs the customers deferred, one each (default: a general workshop's). */
  readonly deferred?: readonly string[];
};

/** A general workshop's deferred jobs (section 10: six, each its own). */
const DEFERRED_JOBS: readonly string[] = Object.freeze([
  "Ön fren balatası değişimi",
  "Arka amortisör değişimi",
  "Triger seti değişimi",
  "Klima gazı dolumu",
  "Ön rot ayarı",
  "Silecek süpürgesi değişimi",
]);

type Saved = { row: { id: string; version: number; object?: string } };
type Row = { id: string; version: number; code?: string; payable?: number };

/** Every name a sample row shows is marked as the sample's. */
const MARK = " (örnek)";

/** A count in two digits (`07`). */
const two = (value: number): string => String(value).padStart(2, "0");

/** One piece in the work order's and the stock's quantities (`qty4`). */
const PIECE = 10_000;

/** How far back the sample begins: the cards, the stock and the customers (days). */
const SETUP_DAYS = 150;

/** The payment methods the delivered orders are paid by, in turn (a till session is the day's). */
const METHODS = ["card", "wire_transfer", "card"] as const;

/**
 * A workshop's sample script from its lists (section 10). Its dates lie in the past: the cards,
 * the stock and the customers 150 days back, the 40 work orders over the last four months (34
 * delivered, invoiced and paid the next day; the last six still open), the tyre sets on their
 * bins, an open purchase order, a complaint and three appointments of the coming days. The
 * maintenance plans are scanned into the reminder list. Every row is the sample's (`data_sample`).
 */
const workshopSampleScript =
  (data: WorkshopSampleData): SampleScript =>
  (call, { today, stageSet, on, documentLines }) => {
    const save = (channel: string, input: object) =>
      call<Saved>(`${channel}:save`, input).row;
    const get = (channel: string, id: string) =>
      call<{ row: Row }>(`${channel}:get`, id).row;
    const start = addDays(today, -SETUP_DAYS);

    let technicians: string[] = [];
    let resources: string[] = [];
    let lifts: string[] = [];
    let cards: string[] = [];
    let labour = "";
    let supplier = "";
    const vehicles: { owner: string; object: string; plate: string }[] = [];
    on(start, () => {
      // Four technicians, each a planning resource, and three lifts.
      technicians = data.technicians.map(
        (name) =>
          save("staff.employee", { name: `${name}${MARK}`, title: "Usta" }).id
      );
      resources = technicians.map(
        (employee, index) =>
          save("planning.resource", {
            name: `${data.technicians[index] as string}${MARK}`,
            kind: "technician",
            employee,
          }).id
      );
      lifts = [1, 2, 3].map(
        (lift) =>
          save("planning.resource", {
            name: `Lift ${String(lift)}${MARK}`,
            kind: "lift",
          }).id
      );

      // The catalog: 60 part cards, the labour and a service.
      cards = data.partBrands.flatMap((brand, round) =>
        data.parts.map(
          ({ name, lira }, index) =>
            save("catalog.product", {
              code: `ORN-P${two(round * data.parts.length + index + 1)}`,
              name: `${name} ${brand}${MARK}`,
              kind: "stock",
              unit: "adet",
              brand,
              sale_price: lira * 10_000,
              purchase_price: lira * 6_000,
              vat_rate: 2000,
            }).id
        )
      );
      labour = save("catalog.product", {
        code: "ORN-ISC",
        name: `Saatlik işçilik${MARK}`,
        kind: "labor",
        unit: "adet",
        sale_price: 1_500_000,
        vat_rate: 2000,
      }).id;
      save("catalog.product", {
        code: "ORN-YIK",
        name: `Yıkama${MARK}`,
        kind: "service",
        unit: "adet",
        sale_price: 250_000,
        vat_rate: 2000,
      });

      // The stock: ten of each card, ordered from the supplier and received.
      supplier = save("party.account", {
        name: `${data.supplier}${MARK}`,
        kind: "supplier",
        phone: "0216 555 40 40",
      }).id;
      const [order] = call<string[]>("parts.purchaseOrder.draft", {
        items: cards.map((product) => ({
          supplier,
          product,
          quantity: 10 * PIECE,
        })),
      }) as [string];
      call("parts.purchaseOrder.issue", {
        id: order,
        version: get("parts.purchase-order", order).version,
      });
      call("parts.receive", {
        order,
        lines: documentLines(order).map((line) => ({
          line: line.id,
          quantity: line.quantity,
        })),
        supplierDocument: "ORN-IRS-1",
      });

      // 20 customers and a fleet with five vehicles: 25 vehicles, each with its maintenance
      // plan. Half the customers prefer a message, the others a call.
      const fleet = save("party.account", {
        name: `${data.fleet}${MARK}`,
        kind: "fleet",
        phone: "0212 444 55 66",
      }).id;
      for (let index = 0; index < 25; index += 1) {
        const owner =
          index < 20
            ? save("party.account", {
                name: `${data.customers[index] as string}${MARK}`,
                kind: "individual",
                phone: `0532 900 00 ${two(index)}`,
                preferred_channel: index % 2 === 0 ? "sms" : "phone",
              }).id
            : fleet;
        const model = data.vehicles[
          index % data.vehicles.length
        ] as SampleVehicle;
        const plate = `${data.platePrefix} ${String(100 + index)}`;
        const car = save("vehicle.profile", {
          plate,
          owner,
          make: model.make,
          model: model.model,
          model_year: model.year,
        });
        const object = car.object as string;
        vehicles.push({ owner, object, plate });
      }
    });

    // The work types: the file's (a sector's list), else the jobs' own.
    const listed = call<{ rows: Row[] }>("workorder.type:list", {
      limit: 1000,
    }).rows;
    const types = data.jobs.map(
      (job, index) =>
        listed.find((type) => type.code === job.type)?.id ??
        (listed.length > 0
          ? (listed[index % listed.length] as Row).id
          : save("workorder.type", {
              code: job.type,
              name: job.name,
              stage_set: stageSet,
            }).id)
    );

    // 40 work orders, one every three days over the last four months, on the five kinds of job,
    // each with its labour and a part from the stock; six keep a job the customer deferred, each
    // its own. Each is opened in the morning, started before noon and done in the afternoon of
    // its day (its history, its board times are those moments, audit N05). The first 34 are
    // invoiced, paid and delivered the next morning and their satisfaction call made three days
    // on; of the last six two are open, two in work and two done, waiting to be delivered.
    const deferredJobs = data.deferred ?? DEFERRED_JOBS;
    const move = (orderId: string, transition: string): void => {
      const { version } = get("workorder.work-order", orderId);
      call("workorder.transition", { id: orderId, version, transition });
    };
    /** Each vehicle's last meter reading, the base of its maintenance plan. */
    const meters = new Map<string, number>();
    for (let index = 0; index < 40; index += 1) {
      const vehicle = vehicles[
        index % vehicles.length
      ] as (typeof vehicles)[number];
      const job = index % data.jobs.length;
      const opened = addDays(today, -(118 - index * 3));
      const meter = 20_000 + (index % vehicles.length) * 3_000 + index * 400;
      meters.set(vehicle.object, meter);
      let order = "";
      on(
        opened,
        () => {
          order = save("workorder.work-order", {
            type: types[job],
            account: vehicle.owner,
            object: vehicle.object,
            complaint: (data.jobs[job] as SampleJob).complaint,
          }).id;
          call("asset.meter.post", {
            object: vehicle.object,
            value: meter,
            at: `${opened}T06:00:00.000Z`,
            source: { type: WORK_ORDER_TYPE, id: order },
          });
          call("workorder.line.add", {
            workOrder: order,
            kind: "labour",
            product: labour,
            quantity: PIECE + (index % 3) * 5_000,
            employee: technicians[index % technicians.length],
          });
          call("workorder.line.add", {
            workOrder: order,
            kind: "part",
            product: cards[(index * 7) % cards.length],
            quantity: PIECE,
          });
          if (index % 7 === 3)
            call("workorder.line.add", {
              workOrder: order,
              kind: "part",
              description: `${deferredJobs[Math.floor(index / 7) % deferredJobs.length] as string} (ertelendi, örnek)`,
              quantity: PIECE,
              unitPrice: 600_000 + (index % 5) * 300_000,
              vatRate: 2000,
              approvalStatus: "deferred",
              deferUrgency: index % 2 === 0 ? "soon" : "watch",
              deferUntil: addDays(today, 10 + index),
            });
        },
        `${two(8 + (index % 2))}:${two((index * 7) % 60)}`
      );
      if (index < 34 || index >= 36)
        on(opened, () => move(order, "start"), "10:30");
      if (index < 34 || index >= 38)
        on(opened, () => move(order, "complete"), "16:15");
      if (index >= 34) continue;
      on(
        addDays(opened, 1),
        () => {
          for (const draft of call<string[]>("billing.invoice.fromWorkOrder", {
            workOrder: order,
          })) {
            call("billing.invoice.issue", {
              invoices: [
                { id: draft, version: get("billing.invoice", draft).version },
              ],
            });
            call("billing.payment.collect", {
              invoice: draft,
              amount: get("billing.invoice", draft).payable,
              method: METHODS[index % METHODS.length],
            });
          }
          move(order, "deliver");
        },
        "10:00"
      );
      on(
        addDays(opened, 4),
        () =>
          call("feedback.score.record", {
            workOrder: order,
            score: index % 4 === 1 ? 4 : 5,
            channel: "phone",
          }),
        "11:00"
      );
    }

    // Each vehicle's maintenance plan (yearly or every 10 000 km from its last service): a few
    // are due in the coming weeks, the rest later in the year (section 10: the reminder list
    // holds what is due, not every plan overdue).
    on(addDays(today, -1), () => {
      vehicles.forEach(({ object }, index) => {
        save("asset.plan", {
          object,
          name: "Periyodik bakım",
          interval_unit: "month",
          interval_every: 12,
          meter_every: 10_000,
          start_on: addDays(today, -372 + index * 9),
          start_meter: meters.get(object) as number,
          reminder_days: 15,
        });
      });
    });

    // Eight tyre sets of four, each on its bin of the tyre hotel's two racks, taken in on days
    // of their own over the last two months.
    let bins: string[] = [];
    on(addDays(today, -62), () => {
      bins = Array.from({ length: 12 }, (_, index) => {
        const rack = index < 6 ? "A" : "B";
        const code = `${rack}-${two((index % 6) + 1)}`;
        call("safekeeping.bin.save", { code, zone: rack, pickOrder: index });
        return code;
      });
    });
    for (let index = 0; index < 8; index += 1)
      on(
        addDays(today, -60 + index * 6),
        () => {
          const vehicle = vehicles[index] as (typeof vehicles)[number];
          const tyre = data.tyres[index % data.tyres.length] as {
            size: string;
            brand: string;
          };
          const kept = call<{ label: string }>("safekeeping.item.receive", {
            account: vehicle.owner,
            object: vehicle.object,
            type: "tire_set",
            pieces: 4,
            tire: {
              size: tyre.size,
              brand: tyre.brand,
              season: index % 2 === 0 ? "summer" : "winter",
            },
          });
          // Placed as the hotel places a set: the bin's label scanned, then the set's (K-12).
          call("safekeeping.place", {
            binScan: bins[index],
            labelScan: kept.label,
          });
        },
        `${two(11 + (index % 5))}:20`
      );

    // An order still on its way, a customer's complaint and the coming days' appointments.
    on(addDays(today, -2), () => {
      const [order] = call<string[]>("parts.purchaseOrder.draft", {
        items: cards.slice(0, 3).map((product) => ({
          supplier,
          product,
          quantity: 4 * PIECE,
        })),
        deliveryDate: addDays(today, 3),
      }) as [string];
      call("parts.purchaseOrder.issue", {
        id: order,
        version: get("parts.purchase-order", order).version,
      });
      const unhappy = vehicles[5] as (typeof vehicles)[number];
      call("feedback.complaint.open", {
        account: unhappy.owner,
        source: "call",
        description: "Bakımdan sonra motor ışığı yandı (örnek).",
      });
    });
    for (let day = 1; day <= 3; day += 1) {
      const vehicle = vehicles[10 + day] as (typeof vehicles)[number];
      save("planning.appointment", {
        starts_at: `${addDays(today, day)}T09:00`,
        ends_at: `${addDays(today, day)}T10:30`,
        resources: [lifts[day % lifts.length], resources[day]],
        account: vehicle.owner,
        object: vehicle.object,
        title: vehicle.plate,
        note: "Periyodik bakım randevusu (örnek)",
      });
    }
    call("recall.scan", {});
  };

/** The engine's own lists: a general workshop's, for a program that gives none of its own. */
const SERVICE_SAMPLE_DATA: WorkshopSampleData = Object.freeze({
  jobs: [
    {
      type: "ORN-MEKANIK",
      name: `Mekanik onarım${MARK}`,
      complaint: "Motordan ses geliyor",
    },
    {
      type: "ORN-ELEKTRIK",
      name: `Elektrik${MARK}`,
      complaint: "Akü çabuk bitiyor",
    },
    {
      type: "ORN-BAKIM",
      name: `Periyodik bakım${MARK}`,
      complaint: "Bakım zamanı geldi",
    },
    {
      type: "ORN-LASTIK",
      name: `Lastik değişimi${MARK}`,
      complaint: "Kış lastiği takılacak",
    },
    {
      type: "ORN-HASAR",
      name: `Sigortalı hasar${MARK}`,
      complaint: "Ön tampon hasarlı",
    },
  ],
  parts: [
    { name: "Yağ filtresi", lira: 35 },
    { name: "Hava filtresi", lira: 45 },
    { name: "Polen filtresi", lira: 40 },
    { name: "Yakıt filtresi", lira: 60 },
    { name: "Ön fren balatası", lira: 120 },
    { name: "Arka fren balatası", lira: 100 },
    { name: "Fren diski", lira: 180 },
    { name: "Buji", lira: 25 },
    { name: "Triger seti", lira: 650 },
    { name: "V kayışı", lira: 90 },
    { name: "Amortisör", lira: 420 },
    { name: "Rot başı", lira: 85 },
    { name: "Akü 60 Ah", lira: 380 },
    { name: "Silecek süpürgesi", lira: 30 },
    { name: "Far ampulü H7", lira: 15 },
  ],
  partBrands: ["Bosch", "Mann", "Valeo", "Febi"],
  technicians: ["Ahmet Usta", "Cemal Usta", "Rıza Usta", "Serkan Usta"],
  customers: [
    "Ayşe Yılmaz",
    "Mehmet Kaya",
    "Fatma Demir",
    "Ali Şahin",
    "Zeynep Çelik",
    "Mustafa Öztürk",
    "Elif Yılmaz",
    "Hasan Kaya",
    "Emine Demir",
    "Hüseyin Şahin",
    "Hatice Çelik",
    "İbrahim Öztürk",
    "Merve Yılmaz",
    "Osman Kaya",
    "Selin Demir",
    "Murat Şahin",
    "Esra Çelik",
    "Burak Öztürk",
    "Derya Yılmaz",
    "Kemal Kaya",
  ],
  fleet: "Kaya Lojistik",
  supplier: "Yıldız Yedek Parça",
  vehicles: [
    { make: "Renault", model: "Clio", year: 2019 },
    { make: "Fiat", model: "Egea", year: 2021 },
    { make: "Toyota", model: "Corolla", year: 2018 },
    { make: "Volkswagen", model: "Passat", year: 2017 },
    { make: "Ford", model: "Focus", year: 2020 },
    { make: "Hyundai", model: "i20", year: 2022 },
    { make: "Opel", model: "Astra", year: 2016 },
  ],
  platePrefix: "34 ORN",
  tyres: [
    { size: "205/55 R16", brand: "Michelin" },
    { size: "195/65 R15", brand: "Lassa" },
    { size: "225/45 R17", brand: "Continental" },
  ],
});

/**
 * The engine's sample set (section 10's workshop counts, its own general lists), for a program
 * whose sector gives no script of its own (`ServiceSector.sample`). On a file whose sector has
 * installed its work types it uses those and adds none.
 */
const SERVICE_SAMPLE_SCRIPT: SampleScript =
  workshopSampleScript(SERVICE_SAMPLE_DATA);

export type {
  SampleCall,
  SampleContext,
  SampleJob,
  SamplePart,
  SampleScript,
  SampleVehicle,
  WorkshopSampleData,
};
export {
  DEFERRED_JOBS,
  SERVICE_SAMPLE_DATA,
  SERVICE_SAMPLE_SCRIPT,
  workshopSampleScript,
};
