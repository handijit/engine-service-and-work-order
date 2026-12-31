import { addDays } from "@handijitcom/date";
import { WORK_ORDER_TYPE } from "@handijitcom/domain-work-order";

import { contractSample, packageSample } from "./sample-contracts";
import type { SampleContract, SamplePackage } from "./sample-contracts";

/**
 * Calls one of the engine's operations from a sample script: its value, or its refusal thrown
 * (the whole load is then undone).
 */
type SampleCall = <T = Record<string, unknown>>(
  channel: string,
  input?: unknown
) => T;

/** What a script is told and given: the company's day, its past. */
type SampleContext = {
  /** The company's day of the load; the sample's dates are counted back from it. */
  readonly today: string;
  /**
   * Runs `work` at a moment of the company's past, `day` at `time` (local, "HH:MM", default
   * "09:00"): every date and instant a service takes from the clock (an opening, a transition in
   * the work order's history, a movement, an invoice, a payment, a tyre set's intake, a task's
   * due day) is that moment's (section 10: the sample's dates follow the day it is loaded on);
   * an hour of today still to come is the moment of the load.
   */
  readonly on: (day: string, work: () => void, time?: string) => void;
  /** Whether the program has a module: a script writes only through the modules it has. */
  readonly has: (module: string) => boolean;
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
  /**
   * The part the job changes, by its name in `parts` (a screen job takes a screen); null for a
   * job without a part (software). Left out, any part of the stock in turn.
   */
  readonly part?: string | null;
  /** A device program's job of one object type (a kombi's, a klima's); left out, any object's. */
  readonly objectType?: string;
};

/**
 * A measurement form the sample's past jobs fill (the forms module's): the form by its
 * code (the sector's, published before the sample loads), the work types whose done jobs fill it
 * and the values each such job gives in turn, by field code: a number as read (the script keeps it
 * as the form's `Qty4`), a yes/no, a choice's code, a note. A `null` turn leaves that job without
 * the form. A value outside its band is kept and marked, as on the screen.
 */
type SampleMeasurement = {
  readonly form: string;
  readonly workTypes: readonly string[];
  readonly values: readonly (Readonly<Record<string, unknown>> | null)[];
};

/** A part the catalog carries, once per brand: its name and its sale price in lira. */
type SamplePart = { readonly name: string; readonly lira: number };

/**
 * A material the catalog carries once, of no brand (a klima installation's copper pipe by the
 * metre): its name, its sale price in lira per unit, its unit (`m`; default `adet`) and the
 * stock received (default ten).
 */
type SampleMaterial = SamplePart & {
  readonly unit?: string;
  readonly stock?: number;
};

/** A vehicle's make, model and model year, the sample's cars take in turn. */
type SampleVehicle = {
  readonly make: string;
  readonly model: string;
  readonly year: number;
};

/** A device the sample's customers own: its type (the sector's object type code), brand and model. */
type SampleDevice = {
  readonly type: string;
  readonly brand: string;
  readonly model: string;
  /** Its type's own fields (a klima's unit, capacity and refrigerant), as the device form takes them. */
  readonly custom?: Readonly<Record<string, string | number | boolean | null>>;
};

/** A call the sample keeps open (the request module's): who, the device, what is wrong, how urgent. */
/** A quote of the sample: its customer, subject, options and lines, and its state. */
type SampleQuote = {
  /** The customer's place in `customers`. */
  readonly customer: number;
  readonly subject: string;
  readonly options: readonly {
    readonly name: string;
    readonly lines: readonly {
      readonly description: string;
      readonly kind: "labour" | "part";
      /** Net of VAT, in lira. */
      readonly lira: number;
      readonly quantity?: number;
    }[];
  }[];
  /** A draft, given to the customer, or given and being thought over. */
  readonly state: "draft" | "sent" | "considering";
};

type SampleRequest = {
  readonly name: string;
  readonly phone: string;
  readonly address: string;
  readonly device: string;
  readonly description: string;
  /** The answer of the engine's triage "Aciliyet" (`normal`, `today`, `urgent`). */
  readonly urgency: string;
  /** A sector's own triage answers instead (kombi: `{ gaz_kokusu: true }`). */
  readonly triage?: Readonly<Record<string, string | boolean>>;
};

/**
 * What a workshop's sample is made of (section 10, oto servis: 25 vehicles, 40 past work orders,
 * 4 technicians, 60 part cards, 8 tyre sets). A sector gives its own
 * words and lists; the counts are the document's.
 */
type WorkshopSampleData = WorkshopSampleBase & SampleObjects;

/**
 * The 25 objects of a sample: a workshop's vehicles, or a device program's devices (teknik
 * servis, kombi, telefon), which take these in turn, each its type, brand and model, its serial
 * number the prefix and a number (`ORN-1000` to `ORN-1024`), with no meter and no kilometre plan.
 */
type SampleObjects =
  | {
      readonly vehicles: readonly SampleVehicle[];
      /** The plates' prefix: `34 ORN` gives `34 ORN 100` to `34 ORN 124`. */
      readonly platePrefix: string;
      readonly devices?: undefined;
      readonly serialPrefix?: undefined;
    }
  | {
      readonly devices: readonly SampleDevice[];
      readonly serialPrefix: string;
      /** The sector's own number of the `index`th device (a phone's IMEI), in the prefix's place. */
      readonly serialOf?: (index: number) => string;
      readonly vehicles?: undefined;
      readonly platePrefix?: undefined;
    };

/** What every sample has besides its objects. */
type WorkshopSampleBase = {
  /**
   * The five kinds of job. A job takes the file's work type of its code; when the file has work
   * types but not that code (a sector's list), the file's types in turn; only a file with none
   * gets the jobs' own types.
   */
  readonly jobs: readonly SampleJob[];
  /** 15 parts × 4 brands: the 60 part cards. */
  readonly parts: readonly SamplePart[];
  readonly partBrands: readonly string[];
  /** The four technicians. */
  readonly technicians: readonly string[];
  /** Their title on the staff list, the sector's word ("Usta" by default; "Teknisyen"). */
  readonly technicianTitle?: string;
  /** The 20 individual customers (each owns one car; the fleet owns five). */
  readonly customers: readonly string[];
  readonly fleet: string;
  readonly supplier: string;
  /** The calls still to be handled (the request module's, with `request` on), called in today. */
  readonly calls?: readonly SampleRequest[];
  /**
   * The brands of the devices and their warranty months (the warranty module's): a job on a
   * device of the first brand is in hand under its warranty, to be completed and claimed.
   */
  readonly brands?: readonly {
    readonly name: string;
    readonly months: number;
  }[];
  /**
   * Today's field jobs of the first technician (the field module's), each from its call, at
   * nine, eleven, one and three: Gün planı's day and Saha dönüşü's jobs.
   */
  readonly fieldDay?: readonly (SampleRequest & { readonly type: string })[];
  /**
   * The quotes of the sample (the sales module's): each for a customer (its place in
   * `customers`), its subject, its options with their lines, and where it stands.
   */
  readonly quotes?: readonly SampleQuote[];
  /**
   * The place a job in hand is out at (the external service): the second job in work is sent
   * there with its package; left out, none is out.
   */
  readonly external?: {
    readonly destination: string;
    readonly packageNo: string;
  };
  /**
   * A tyre set's size and brand, the eight sets take in turn: the tyre hotel's sample, loaded only
   * when the program has `safekeeping`. Left out or empty, the sample keeps no tyre set.
   */
  readonly tyres?: readonly { readonly size: string; readonly brand: string }[];
  /**
   * Whether each vehicle gets its periodic maintenance plan (default yes, the workshop's
   * Bakımı gelenler); a program without maintenance reminders (a tyre hotel) says no.
   */
  readonly maintenancePlans?: boolean;
  /** What the coming days' appointments are for (default the workshop's periodic maintenance). */
  readonly appointmentNote?: string;
  /** The maintenance contracts (with the `contract` module), made today (kombi servis: three). */
  readonly contracts?: readonly SampleContract[];
  /** The montaj paketleri, made with the catalog (kombi servis: two). */
  readonly packages?: readonly SamplePackage[];
  /** The materials of no brand, stocked with the parts (a package's pipe, cable, bracket). */
  readonly materials?: readonly SampleMaterial[];
  /**
   * The measurement forms the past jobs fill (kombi servis: the yanma
   * ölçümü, the klima's maintenance and its gas refills, two of one unit within the year).
   */
  readonly measurements?: readonly SampleMeasurement[];
};

/**
 * The job of the sample's `index`th work order: the jobs in turn, a device's among its type's own
 * (no klima job on a kombi) when the jobs name their types.
 */
const jobOf = (
  jobs: readonly SampleJob[],
  index: number,
  objectType: string | undefined
): number => {
  const own = jobs
    .map((job, at) => ({ job, at }))
    .filter(
      ({ job }) => job.objectType === undefined || job.objectType === objectType
    );
  return (own[index % own.length] as { at: number }).at;
};

type Saved = { row: { id: string; version: number; object?: string } };
type Row = {
  id: string;
  version: number;
  status?: string;
  code?: string;
  payable?: number;
};

/** Every name a sample row shows is marked as the sample's. */
const MARK = " (örnek)";

/** A count in two digits (`07`). */
const two = (value: number): string => String(value).padStart(2, "0");

/** One piece in the work order's and the stock's quantities (`qty4`). */
const PIECE = 10_000;

/** How far back the sample begins: the cards, the stock and the customers (days). */
const SETUP_DAYS = 150;
/** What the sample shop still owes its supplier (kuruş). */
const SUPPLIER_LEFT = 1_850_000;

/** The customer whose debt from before the program is the sample's devir (850,00 TL). */
const OPENING_CUSTOMER = 4;

/** The delivered order left unpaid on credit (veresiye, now overdue) and the one paid in half. */
const ON_CREDIT = 30;
const PAID_IN_PART = 32;

/** The payment methods the delivered orders are paid by, in turn (a till session is the day's). */
const METHODS = ["card", "wire_transfer", "cash"] as const;

/**
 * A workshop's sample script from its lists (section 10). Its dates lie in the past: the cards,
 * the stock and the customers 150 days back (one with a devir), the 40 work orders over the last
 * four months (34 delivered, invoiced and paid the next day but for one left on credit, now
 * overdue, and one paid in half; the last six still open, owed as their lines), the tyre sets on their
 * bins, an open purchase order and three appointments of the coming days. The
 * maintenance plans are scanned into the reminder list. Every row is the sample's (`data_sample`).
 */
const workshopSampleScript =
  (data: WorkshopSampleData): SampleScript =>
  (call, { today, on, has, documentLines }) => {
    const save = (channel: string, input: object) =>
      call<Saved>(`${channel}:save`, input).row;
    const get = (channel: string, id: string) =>
      call<{ row: Row }>(`${channel}:get`, id).row;
    const start = addDays(today, -SETUP_DAYS);
    /** A device type's id by its code: the sector's installed one, else made here. */
    const typeIds = new Map<string, string>();
    const objectType = (code: string): string => {
      const known = typeIds.get(code);
      if (known !== undefined) return known;
      const listed = call<{ rows: Row[] }>("asset.type:list", {
        limit: 1000,
      }).rows.find((type) => type.code === code);
      const found = listed?.id ?? save("asset.type", { code, name: code }).id;
      typeIds.set(code, found);
      return found;
    };

    let technicians: string[] = [];
    let resources: string[] = [];
    let cards: string[] = [];
    let materials: string[] = [];
    const named = new Map<string, string>();
    let supplier = "";
    // The 25 objects: vehicles by their plates, or a device program's devices by their serials.
    const vehicles: {
      owner: string;
      object: string;
      plate: string;
      device?: SampleDevice;
      /** A device's object type code (its jobs are its type's). */
      type?: string;
    }[] = [];
    const isDevices = data.devices !== undefined;
    on(start, () => {
      // Four technicians, each an usta in the plan (7.0: the plan books staff only).
      technicians = data.technicians.map(
        (name) =>
          save("staff.employee", {
            name: `${name}${MARK}`,
            title: data.technicianTitle ?? "Usta",
            hired_on: start,
          }).id
      );
      // Each one's monthly net salary from the month they joined (Personel).
      if (has("personnel"))
        technicians.forEach((staff, index) =>
          call("personnel.pay.set", {
            staff,
            validFrom: start.slice(0, 7),
            amount: (SALARIES[index % SALARIES.length] as number) * 100,
          })
        );
      resources = technicians.map(
        (employee, index) =>
          save("planning.resource", {
            name: `${data.technicians[index] as string}${MARK}`,
            employee,
          }).id
      );

      // The catalog: 60 part cards (a card is a part; labour is a line of its own: ux/oto-servis.md
      // 1.3, 1.6).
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
              // The part page's codes (8.1): a barcode and the maker's OEM no.
              barcode: `8690000${String(round * data.parts.length + index + 1).padStart(6, "0")}`,
              oem_code: `OE${String((round * data.parts.length + index + 1) * 7919).padStart(7, "0")}`,
            }).id
        )
      );
      // The materials of no brand, each once.
      const materialList = data.materials ?? [];
      materials = materialList.map(
        ({ name, lira, unit }, index) =>
          save("catalog.product", {
            code: `ORN-M${two(index + 1)}`,
            name: `${name}${MARK}`,
            kind: "stock",
            unit: unit ?? "adet",
            sale_price: lira * 10_000,
            purchase_price: lira * 6_000,
          }).id
      );
      // The stock: ten of each card (a material its own), ordered from the supplier and received.
      supplier = save("party.account", {
        name: `${data.supplier}${MARK}`,
        kind: "supplier",
        phone: "0216 555 40 40",
      }).id;
      const [order] = call<string[]>("parts.purchaseOrder.draft", {
        items: [
          ...cards.map((product) => ({
            supplier,
            product,
            quantity: 10 * PIECE,
          })),
          ...materialList.map((material, index) => ({
            supplier,
            product: materials[index] as string,
            quantity: (material.stock ?? 10) * PIECE,
          })),
        ],
      }) as [string];
      call("parts.purchaseOrder.issue", {
        id: order,
        version: get("parts.purchase-order", order).version,
      });
      // Each card's shelf (ten to a shelf; the goods come in onto it), its supplier and its
      // critical level; every ninth is below it (amber on its page).
      // A card by its name, as a package names its parts: a material, or the first brand's part
      // (the first brand's cards come first).
      data.parts.forEach(({ name }, index) =>
        named.set(name, cards[index] as string)
      );
      materialList.forEach(({ name }, index) =>
        named.set(name, materials[index] as string)
      );
      [...cards, ...materials].forEach((product, index) =>
        call("parts.part.settings", {
          product,
          shelf: `A-${two(Math.floor(index / 10) + 1)}`,
          critical: (index % 9 === 0 ? 15 : 2) * PIECE,
          supplier,
        })
      );
      call("parts.receive", {
        order,
        lines: documentLines(order).map((line) => ({
          line: line.id,
          quantity: line.quantity,
        })),
        supplierDocument: "ORN-IRS-1",
      });
      // Bought with the money the shop began with; the last of it is still owed.
      const { owed } = call<{ owed: number }>("parts.supplier.view", {
        account: supplier,
      });
      const paid = owed - SUPPLIER_LEFT;
      if (paid > 0 && has("billing")) {
        call("billing.cash.record", {
          direction: "in",
          amount: paid,
          description: `Açılış parası${MARK}`,
          date: start,
          method: "wire_transfer",
        });
        call("parts.supplier.pay", {
          account: supplier,
          amount: paid,
          method: "wire_transfer",
        });
      }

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
                // One customer came with a debt from before the program (Devir, ORTAK §17).
                ...(index === OPENING_CUSTOMER
                  ? { opening_balance: 85_000 }
                  : {}),
              }).id
            : fleet;
        if (data.devices !== undefined) {
          const device = data.devices[
            index % data.devices.length
          ] as SampleDevice;
          const card = {
            type: objectType(device.type),
            code:
              data.serialOf?.(index) ??
              `${data.serialPrefix}-${String(1000 + index)}`,
            name: `${device.brand} ${device.model}`,
            owner,
          };
          // Installed or sold a month to two years and more ago: some still under warranty.
          const since = addDays(today, -(30 + index * 31));
          // A device with its type's own fields is saved as the device form saves it.
          const object =
            device.custom === undefined
              ? save("asset.object", { ...card, in_service_on: since }).id
              : call<{ id: string }>("asset.device.save", {
                  ...card,
                  inServiceOn: since,
                  custom: device.custom,
                }).id;

          vehicles.push({
            owner,
            object,
            plate: `${device.brand} ${device.model}`,
            device,
            type: device.type,
          });
          continue;
        }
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
            }).id)
    );

    /** The works done often (Hazır işler), one a kind of job: a job takes its own from the list. */
    let services: string[] = [];
    on(
      addDays(today, -118),
      () => {
        // Two jobs of one name are one service.
        const names = [...new Set(data.jobs.map((job) => job.name))];
        const saved = names.map((name) =>
          call<string>("catalog.service.save", {
            name: `${name}${MARK}`,
            price: 15_000_000,
          })
        );
        services = data.jobs.map(
          (job) => saved[names.indexOf(job.name)] as string
        );
      },
      "07:00"
    );

    // 40 work orders, one every three days over the last four months, on the five kinds of job,
    // each with its service (every fourth one with a labour of its own words) and a part from the stock. Each is opened in the morning of its day; the
    // first 34 are delivered, paid and invoiced the next morning in one step (Teslim et); of the
    // last six, still in the shop, two wait for a part.
    const move = (orderId: string, transition: string): void => {
      const { version } = get("workorder.work-order", orderId);
      call("workorder.transition", { id: orderId, version, transition });
    };
    /** Each vehicle's last meter reading, the base of its maintenance plan. */
    const meters = new Map<string, number>();
    /**
     * The part a job changes on an object: a device's own (the part brand that is its model, else
     * its brand; another brand's when none is), the job's part by name when it names one; any card
     * in turn otherwise.
     */
    const partOf = (
      index: number,
      job: SampleJob,
      device: SampleDevice | undefined
    ): string | null => {
      if (job.part === null) return null;
      const round = [device?.model, device?.brand]
        .map((name) => data.partBrands.indexOf(name ?? ""))
        .find((at) => at >= 0);
      const own =
        round === undefined
          ? cards
          : cards.slice(
              round * data.parts.length,
              (round + 1) * data.parts.length
            );
      const named =
        job.part === undefined
          ? -1
          : data.parts.findIndex((part) => part.name === job.part);
      return named >= 0
        ? (own[named] as string)
        : (own[(index * 7) % own.length] as string);
    };
    /** The work orders by their place in the 40 (an external job takes one in work). */
    const orderIds: string[] = [];
    // The measurement forms the done jobs fill, each spec's values in turn (its own count).
    // (A work order needs the forms module: wherever the sample makes jobs, forms is on.)
    const measured = data.measurements ?? [];
    const turns = measured.map(() => 0);
    /** A measured job's form, filled with its spec's next turn (a number kept as `Qty4`). */
    const measure = (order: string, workType: string): void => {
      const templates = call<{ id: string; code: string }[]>(
        "forms.measurement.templates",
        {}
      );
      measured.forEach((spec, at) => {
        if (!spec.workTypes.includes(workType)) return;
        const values = spec.values[
          (turns[at] as number) % spec.values.length
        ] as Readonly<Record<string, unknown>> | null;
        turns[at] = (turns[at] as number) + 1;
        const template = templates.find((each) => each.code === spec.form);
        if (values === null || template === undefined) return;
        call("forms.measurement.save", {
          workOrder: order,
          template: template.id,
          values: Object.fromEntries(
            Object.entries(values).map(([code, value]) => [
              code,
              typeof value === "number" ? Math.round(value * PIECE) : value,
            ])
          ),
        });
      });
    };
    for (let index = 0; index < 40; index += 1) {
      const vehicle = vehicles[
        index % vehicles.length
      ] as (typeof vehicles)[number];
      const job = jobOf(data.jobs, index, vehicle.type);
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
          orderIds[index] = order;
          if (!isDevices)
            call("asset.meter.post", {
              object: vehicle.object,
              value: meter,
              at: `${opened}T06:00:00.000Z`,
              source: { type: WORK_ORDER_TYPE, id: order },
            });
          // One job, its fee (ux/oto-servis.md 1.6): 1.500, 2.250 or 3.000 TL.
          const fee = 15_000_000 + (index % 3) * 7_500_000;
          const isWritten = index % 4 === 3;
          call("workorder.labour.save", {
            workOrder: order,
            ...(isWritten
              ? { unitPrice: fee, workDone: (data.jobs[job] as SampleJob).name }
              : {}),
            employee: technicians[index % technicians.length],
          });
          if (!isWritten)
            call("workorder.line.addService", {
              workOrder: order,
              service: services[job] as string,
              price: fee,
            });
          const part = partOf(
            index,
            data.jobs[job] as SampleJob,
            vehicle.device
          );
          if (part !== null)
            call("workorder.line.add", {
              workOrder: order,
              kind: "part",
              product: part,
              quantity: PIECE,
            });
        },
        `${two(8 + (index % 2))}:${two((index * 7) % 60)}`
      );
      if (index >= 36 && get("workorder.work-order", order).status === "open")
        on(opened, () => move(order, "start"), "10:30");
      if (index >= 38)
        on(
          opened,
          () =>
            call("workorder.partsWaiting.set", {
              workOrder: order,
              waiting: true,
            }),
          "16:15"
        );
      // A done job's measurements, taken before it is delivered.
      if (index < 34 && measured.length > 0)
        on(
          opened,
          () => measure(order, (data.jobs[job] as SampleJob).type),
          "16:00"
        );
      if (index >= 34) continue;
      on(
        addDays(opened, 1),
        () => {
          const {
            version,
            money: { remaining: due },
          } = call<{ version: number; money: { remaining: number } }>(
            "workorder.delivery",
            { workOrder: order }
          );
          // ORTAK §17: one job left on credit (veresiye, its payment day long gone today), one
          // paid in part.
          call("workorder.deliver", {
            workOrder: order,
            version,
            invoice: true,
            ...(index === ON_CREDIT
              ? { dueOn: addDays(opened, 10) }
              : {
                  payment: {
                    amount: index === PAID_IN_PART ? Math.round(due / 2) : due,
                    method: METHODS[index % METHODS.length],
                  },
                }),
          });
        },
        "10:00"
      );
    }

    // Each vehicle's maintenance plan (yearly or every 10 000 km from its last service): a few
    // are due in the coming weeks, the rest later in the year (section 10: the reminder list
    // holds what is due, not every plan overdue).
    on(addDays(today, -1), () => {
      // A device's plan is its type's (a kombi's yearly maintenance, a klima's season), counted
      // from staggered days a year back, so a few are due in the coming weeks.
      if (isDevices) {
        vehicles.forEach(({ object }, index) => {
          call("asset.device.plan.start", {
            object,
            startOn: addDays(today, -372 + index * 9),
          });
        });
        return;
      }
      if (data.maintenancePlans === false) return;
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
    // of their own over the last two months: only a program with the tyre hotel (`safekeeping`)
    // and a sector that gives the sets keeps them.
    const tyres = has("safekeeping") && !isDevices ? (data.tyres ?? []) : [];
    let bins: string[] = [];
    if (tyres.length > 0)
      on(addDays(today, -62), () => {
        bins = Array.from({ length: 12 }, (_, index) => {
          const rack = index < 6 ? "A" : "B";
          const code = `${rack}-${two((index % 6) + 1)}`;
          call("safekeeping.bin.save", { code, zone: rack, pickOrder: index });
          return code;
        });
      });
    for (let index = 0; tyres.length > 0 && index < 8; index += 1)
      on(
        addDays(today, -60 + index * 6),
        () => {
          const vehicle = vehicles[index] as (typeof vehicles)[number];
          const tyre = tyres[index % tyres.length] as {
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
          // Placed as the hotel places a set: the bin's label scanned, then the set's.
          call("safekeeping.place", {
            binScan: bins[index],
            labelScan: kept.label,
          });
        },
        `${two(11 + (index % 5))}:20`
      );

    // An order still on its way and the coming days' appointments.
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
    });
    for (let day = 1; day <= 3; day += 1) {
      const vehicle = vehicles[10 + day] as (typeof vehicles)[number];
      save("planning.appointment", {
        starts_at: `${addDays(today, day)}T09:00`,
        ends_at: `${addDays(today, day)}T10:30`,
        // The ustas in turn: a shop of two has them too.
        resources: [resources[day % resources.length]],
        account: vehicle.owner,
        object: vehicle.object,
        title:
          data.appointmentNote ??
          (isDevices ? "Servis (örnek)" : "Periyodik bakım (örnek)"),
      });
    }
    // The calls of the day still to be handled, a few hours apart (the queue's waiting differs).
    if (has("request"))
      (data.calls ?? []).forEach((each, index) =>
        on(
          today,
          () => {
            call("request.create", {
              phone: each.phone,
              name: `${each.name}${MARK}`,
              address: each.address,
              device: each.device,
              description: each.description,
              triage: each.triage ?? { urgency: each.urgency },
            });
          },
          `${two(8 + index)}:${two((index * 13) % 60)}`
        )
      );
    // The brands, and a job on the first brand's device in hand under its warranty (none when
    // the sample has no device of that brand).
    const sampleBrands = data.brands ?? [];
    if (has("warranty") && sampleBrands.length > 0)
      on(addDays(today, -1), () => {
        const brands = sampleBrands.map(
          (brand) =>
            save("catalog.brand", {
              name: brand.name,
              warranty_months: brand.months,
            }).id
        );
        const first = (sampleBrands[0] as { name: string }).name;
        const device = vehicles.find((each) => each.plate.startsWith(first));
        if (device === undefined) return;
        const job = jobOf(data.jobs, 0, device.type);
        const order = save("workorder.work-order", {
          type: types[job],
          account: device.owner,
          object: device.object,
          complaint: (data.jobs[job] as SampleJob).complaint,
        });
        call("warranty.coverage.set", {
          workOrder: order.id,
          version: order.version,
          brand: brands[0],
        });
        call("workorder.labour.save", {
          workOrder: order.id,
          unitPrice: 9_000_000,
          workDone: "Garanti kapsamında onarım",
        });
      });
    // A job in work out at an outside service with its package, expected back in five days.
    if (data.external !== undefined) {
      const out = data.external;
      on(
        addDays(today, -2),
        () =>
          call("workorder.external.send", {
            workOrder: orderIds[37],
            destination: out.destination,
            expectedOn: addDays(today, 5),
            packageNo: out.packageNo,
          }),
        "11:00"
      );
    }
    // The quotes: each for its customer, its options and lines, given or not.
    if (has("sales"))
      (data.quotes ?? []).forEach((quote, index) =>
        on(
          addDays(today, -(index + 1)),
          () => {
            const account = (
              vehicles[quote.customer] as (typeof vehicles)[number]
            ).owner;
            const { id } = call<{ id: string }>("sales.quote.create", {
              account,
              subject: quote.subject,
            });
            const version = (): number =>
              call<{ version: number }>("sales.quote.get", { id }).version;
            quote.options.forEach((option, place) => {
              const key = `s${String(place + 1)}`;
              if (place === 0)
                call("sales.quote.option.rename", {
                  id,
                  version: version(),
                  option: key,
                  name: option.name,
                });
              else
                call("sales.quote.option.add", {
                  id,
                  version: version(),
                  name: option.name,
                });
              for (const line of option.lines)
                call("sales.quote.line.save", {
                  id,
                  version: version(),
                  option: key,
                  kind: line.kind,
                  description: line.description,
                  quantity: (line.quantity ?? 1) * PIECE,
                  // Price4: a lira is 10 000.
                  unitPrice: line.lira * 10_000,
                });
            });
            if (quote.state === "draft") return;
            call("sales.quote.give", { id, version: version() });
            if (quote.state === "considering")
              call("sales.quote.decide", { id, decision: "considering" });
          },
          "15:00"
        )
      );
    // Today's field jobs of the first technician, each from its call.
    if (has("field") && has("request"))
      (data.fieldDay ?? []).forEach((each, index) =>
        on(
          today,
          () => {
            const created = call<{ id: string }>("request.create", {
              phone: each.phone,
              name: `${each.name}${MARK}`,
              address: each.address,
              device: each.device,
              description: each.description,
              triage: { urgency: each.urgency },
            });
            const { workOrder } = call<{ workOrder: { id: string } }>(
              "request.convert",
              {
                id: created.id,
                version: 1,
                type:
                  listed.find((type) => type.code === each.type)?.id ??
                  types[0],
                plan: {
                  resource: resources[0],
                  startsAt: `${today}T${two(9 + index * 2)}:00`,
                  durationMin: 60,
                },
              }
            );
            // The fee was agreed on the phone when the call was taken.
            call("workorder.labour.save", {
              workOrder: workOrder.id,
              unitPrice: 6_000_000,
            });
          },
          "07:30"
        )
      );
    if (has("personnel"))
      staffSample(call, {
        today,
        start,
        on,
        technicians,
        hasCommission: has("commission"),
      });
    if (has("contract") && data.contracts !== undefined)
      contractSample(call, {
        today,
        on,
        contracts: data.contracts,
        owners: () => ({
          customers: vehicles.slice(0, 20).map(({ owner, object }) => ({
            account: owner,
            objects: [object],
          })),
          fleet: {
            account: (vehicles[20] as (typeof vehicles)[number]).owner,
            objects: vehicles.slice(20).map(({ object }) => object),
          },
        }),
      });
    if (data.packages !== undefined)
      packageSample(call, {
        on,
        day: start,
        packages: data.packages,
        cardOf: (name) => named.get(name) as string,
      });
    // The reminders of a program that keeps them.
    if (has("recall")) call("recall.scan", {});
  };

/** The sample's monthly net salaries in lira, one per technician in turn. */
const SALARIES = [32_000, 28_000, 26_000, 22_000] as const;

/** The first day of a month `count` months after the month of `day` (before it when negative). */
const monthStart = (day: string, count: number): string => {
  const [year, month] = day.split("-").map(Number) as [number, number];
  const date = new Date(Date.UTC(year, month - 1 + count, 1));
  return date.toISOString().slice(0, 10);
};

/**
 * The staff's accounts (Personel, 7.0): every past month an advance in cash mid-month, the
 * business's meals for one of them and the salaries paid by transfer on the month's last day;
 * with the prim, the usta primi of the month before last approved today, so it is still owed, and
 * last month's computed and waiting for its approval (Ayın primini hesapla); this month an advance
 * and an usta's own job expense, still to be settled.
 */
const staffSample = (
  call: SampleCall,
  {
    today,
    start,
    on,
    technicians,
    hasCommission,
  }: {
    readonly today: string;
    readonly start: string;
    readonly on: SampleContext["on"];
    readonly technicians: readonly string[];
    readonly hasCommission: boolean;
  }
): void => {
  // The staff in turn: a shop of two has its third's entries on its first.
  const [first, second, third] = [0, 1, 2].map(
    (index) => technicians[index % technicians.length] as string
  ) as [string, string, string];
  const thisMonth = monthStart(today, 0);
  // The salaries are paid from what the bank held before.
  on(start, () =>
    call("billing.cash.record", {
      direction: "in",
      amount: 50_000_000,
      description: "Bankadaki para (örnek)",
      date: start,
      method: "wire_transfer",
    })
  );
  for (
    let month = monthStart(start, 0);
    month < thisMonth;
    month = monthStart(month, 1)
  ) {
    const last = addDays(monthStart(month, 1), -1);
    // The month they joined in pays its salary only (they joined after the 15th or before).
    if (month > start) {
      on(addDays(month, 14), () =>
        call("personnel.payment.record", {
          staff: first,
          kind: "advance",
          amount: 50_000,
          date: addDays(month, 14),
          method: "cash",
        })
      );
      on(addDays(month, 19), () =>
        call("personnel.expense.record", {
          staff: second,
          paidBy: "business",
          expenseType: "meal",
          amount: 20_000,
          date: addDays(month, 19),
          method: "cash",
        })
      );
    }
    on(
      last,
      () => {
        for (const staff of technicians) {
          // What is left at the month's end (the salary less the advance) is paid in full.
          const left = call<{ figures: { remaining: number } }>(
            "personnel.person",
            { staff, month: month.slice(0, 7) }
          ).figures.remaining;
          call("personnel.payment.record", {
            staff,
            kind: "salary_payment",
            amount: left,
            date: last,
            method: "transfer",
          });
        }
      },
      "17:00"
    );
  }
  // The prim of the month before last, approved today, and last month's, computed and waiting
  // for its approval (by the rules the user made: the sample makes none, ux/oto-servis.md 1.6);
  // this month's advance: still to be settled at the month's end.
  if (hasCommission)
    on(today, () => {
      const lastMonth = monthStart(today, -1);
      const approved = call<{ period: { id: string; version: number } }>(
        "commission.period.compute",
        { startsOn: monthStart(today, -2), endsOn: addDays(lastMonth, -1) }
      );
      call("commission.period.approve", {
        id: approved.period.id,
        version: approved.period.version,
      });
      call("commission.period.compute", {
        startsOn: lastMonth,
        endsOn: addDays(thisMonth, -1),
      });
    });
  on(today, () =>
    call("personnel.payment.record", {
      staff: first,
      kind: "advance",
      amount: 30_000,
      date: today,
      method: "cash",
    })
  );
  on(today, () =>
    call("personnel.expense.record", {
      staff: third,
      paidBy: "staff",
      expenseType: "job",
      amount: 40_000,
      date: today,
      description: `Hırdavat${MARK}`,
    })
  );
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
  SampleMeasurement,
  SamplePart,
  SampleScript,
  SampleDevice,
  SampleMaterial,
  SampleRequest,
  SampleVehicle,
  WorkshopSampleData,
};
export { SERVICE_SAMPLE_DATA, SERVICE_SAMPLE_SCRIPT, workshopSampleScript };
