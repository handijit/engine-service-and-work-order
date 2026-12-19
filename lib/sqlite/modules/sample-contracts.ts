import { addDays } from "@handijitcom/date";

import type { SampleCall, SampleContext } from "./sample-script";

/**
 * A maintenance contract of the sample (section 10, kombi servis: three): whose (a customer's
 * index among the twenty, or the fleet), its period fee in lira, how it is paid, how often its
 * objects are visited, how long ago its year began, and whether its latest fee is left unpaid
 * (the list's "Tahakkuk gecikti").
 */
type SampleContract = {
  readonly customer: number | "fleet";
  readonly lira: number;
  readonly paymentTerms: "monthly" | "quarterly" | "semiannual" | "yearly";
  readonly frequency: "yearly" | "semiannual" | "quarterly" | "monthly";
  readonly startedDaysAgo: number;
  readonly leaveUnpaid?: boolean;
};

/**
 * A montaj paketi of the sample (section 10, kombi servis: two): its name, its price with VAT in
 * lira, and the parts its price includes, each a material or a part of the sample's lists by its
 * name and the quantity included.
 */
type SamplePackage = {
  readonly name: string;
  readonly lira: number;
  readonly description: string;
  readonly parts: readonly {
    readonly part: string;
    readonly quantity: number;
  }[];
};

/** Who owns which of the sample's objects: each of the twenty customers, and the fleet. */
type SampleOwners = {
  readonly customers: readonly {
    readonly account: string;
    readonly objects: readonly string[];
  }[];
  readonly fleet: {
    readonly account: string;
    readonly objects: readonly string[];
  };
};

/**
 * The sample's maintenance contracts, made today: each a year from its start, covering its
 * customer's objects, put in force (its visits of the coming 90 days planned with their work
 * orders); its fees since its start charged, and paid but for the latest of a contract left
 * unpaid, now overdue; a contract near its end opens its renewal task.
 */
const contractSample = (
  call: SampleCall,
  {
    today,
    on,
    contracts,
    owners,
  }: {
    readonly today: string;
    readonly on: SampleContext["on"];
    readonly contracts: readonly SampleContract[];
    /** Read when the contracts are made: the objects exist by then. */
    readonly owners: () => SampleOwners;
  }
): void => {
  const made: { id: string; spec: SampleContract; account: string }[] = [];
  on(
    today,
    () => {
      const { customers, fleet } = owners();
      for (const spec of contracts) {
        const owner =
          spec.customer === "fleet"
            ? fleet
            : (customers[spec.customer] as SampleOwners["fleet"]);
        const startsOn = addDays(today, -spec.startedDaysAgo);
        const { id } = call<{ id: string }>("contract.save", {
          account: owner.account,
          kind: "maintenance",
          startsOn,
          endsOn: addDays(startsOn, 364),
          amount: spec.lira * 100,
          paymentTerms: spec.paymentTerms,
          frequency: spec.frequency,
          objects: owner.objects,
          increasePct2: 2500,
          scopeNote:
            "Periyodik bakım ziyaretleri ve arıza çağrılarında işçilik (örnek)",
          outOfScopeNote: "Yedek parça bedelleri",
        });
        const { version } = call<{ version: number }>("contract.get", { id });
        call("contract.activate", { id, version });
        made.push({ id, spec, account: owner.account });
      }
      call("contract.renewal.scan", {});
      call("contract.accrual.run", { period: today.slice(0, 7) });
    },
    "08:00"
  );
  on(
    today,
    () => {
      for (const contract of made) {
        const due = call<{
          accruals: readonly { open: number; dueOn: string }[];
        }>("contract.get", { id: contract.id }).accruals.filter(
          (line) => line.open > 0 && line.dueOn <= today
        );
        const paid =
          contract.spec.leaveUnpaid === true ? due.slice(0, -1) : due;
        const amount = paid.reduce((sum, line) => sum + line.open, 0);
        if (amount > 0)
          call("billing.payment.collect", {
            account: contract.account,
            amount,
            method: "wire_transfer",
          });
      }
    },
    "11:00"
  );
};

/**
 * The sample's montaj paketleri, made with the catalog: each a Hizmet card whose price includes
 * its parts (a material, or the first brand's card of a part) up to their quantities.

 */
const packageSample = (
  call: SampleCall,
  {
    on,
    day,
    packages,
    cardOf,
  }: {
    readonly on: SampleContext["on"];
    readonly day: string;
    readonly packages: readonly SamplePackage[];
    /** A part's card by its name, read when the packages are made (the cards exist by then). */
    readonly cardOf: (name: string) => string;
  }
): void => {
  on(
    day,
    () => {
      for (const pack of packages)
        call("catalog.service.save", {
          name: `${pack.name} (örnek)`,
          price: pack.lira * 10_000,
          vatRate: 2000,
          description: pack.description,
          isPackage: true,
          parts: pack.parts.map((included) => ({
            product: cardOf(included.part),
            quantity: included.quantity * 10_000,
          })),
        });
    },
    "15:00"
  );
};

export type { SampleContract, SamplePackage };
export { contractSample, packageSample };
