import { ProgramRefusalError } from "@handijitcom/app-kit";
import { useLanding, useNavigation } from "@handijitcom/app-kit/react";
import { Alert, ConfirmDialog, formatMoney, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { ServiceRoute } from "../routes";

type Amount = { readonly currency: string; readonly amount: number };

/** What would go with a customer or a vehicle (`records.removal.read`). */
type Removal = {
  readonly name: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly objects: readonly { readonly id: string; readonly name: string }[];
  readonly photos: number;
  readonly files: number;
  readonly documents: readonly {
    readonly type: string;
    readonly count: number;
    readonly issued: number;
    readonly totals: readonly Amount[];
  }[];
  readonly payments: {
    readonly count: number;
    readonly totals: readonly Amount[];
  };
  readonly accounts: readonly (Amount & {
    readonly id: string;
    readonly name: string;
    readonly balance: number;
  })[];
  readonly remaining: readonly Amount[];
  readonly otherCustomers: readonly {
    readonly id: string;
    readonly name: string;
    readonly workOrders: number;
  }[];
  readonly stays: readonly (
    | { readonly reason: "role"; readonly role: string }
    | { readonly reason: "otherWork"; readonly name: string }
    | {
        readonly reason: "otherDocument";
        readonly number: string | null;
        readonly isNamed: boolean;
      }
  )[];
  readonly blockers: readonly {
    readonly reason: string;
    readonly table: string;
    readonly id?: string;
    readonly number?: string | null;
  }[];
  readonly runningContracts: number;
  /** Which of `accounts` are tills. */
  readonly tills: readonly string[];
  /** The bin of each set that holds the removal, by the set's id. */
  readonly bins: Readonly<Record<string, string>>;
  readonly token: string;
};

/** The names a list says before "ve N tane daha". */
const NAMES = 5;
const named = (names: readonly string[]): string =>
  names.length <= NAMES
    ? names.join(", ")
    : `${names.slice(0, NAMES).join(", ")} ve ${String(names.length - NAMES)} tane daha`;

/** A plate or a bin's code, never cut at a line's end. */
const unbroken = (code: string): string =>
  code.replaceAll(" ", "\u00a0").replaceAll("-", "\u2011");

/** The program's own money reads as everywhere else ("TL"); another currency by its code. */
const moneyIn = (amount: number, currency: string): string =>
  currency === "TRY" ? formatMoney(amount) : formatMoney(amount, currency);
const moneyOf = (totals: readonly Amount[]): string =>
  totals.map(({ amount, currency }) => moneyIn(amount, currency)).join(" + ");
const withTotal = (text: string, totals: readonly Amount[]): string =>
  totals.length === 0 ? text : `${text} (toplam ${moneyOf(totals)})`;

/** The document types a removal counts, inside a sentence. */
const DOCUMENTS: Readonly<Record<string, string>> = {
  sales_invoice: "fatura",
  sales_return: "iade faturası",
  proforma: "proforma fatura",
  quote: "teklif",
};
/** The documents the law has kept (an issued invoice). */
const KEPT_BY_LAW: ReadonlySet<string> = new Set([
  "sales_invoice",
  "sales_return",
]);

/** The other duties a card stays for. */
const ROLES: Readonly<Record<string, string>> = {
  supplier: "tedarikçi",
  vendor: "dış servis",
  brand: "marka",
  staff: "personel",
  payer: "ödemeyi üstlenen",
};

/** What goes, a line an item, in the program's words (`lower`). */
const goingLines = (
  removal: Removal,
  type: "account" | "object",
  lower: (key: string) => string
): readonly string[] => {
  const count = (table: string): number => removal.counts[table] ?? 0;
  const some = (number: number, word: string): readonly string[] =>
    number === 0 ? [] : [`${String(number)} ${word}`];
  const work = [
    ...some(count("workorder_work_order"), lower("workOrder")),
    ...some(removal.photos, "fotoğraf"),
    ...some(removal.files, "belge dosyası"),
  ];
  const contracts = count("contract_contract");
  return [
    ...(type === "account" && removal.objects.length > 0
      ? [
          `${String(removal.objects.length)} ${lower("object")}: ${named(removal.objects.map(({ name }) => unbroken(name)))}`,
        ]
      : []),
    ...(work.length === 0
      ? []
      : [work.join(", ").replace(/, (?=[^,]*$)/u, " ve ")]),
    ...some(count("service_request"), "çağrı"),
    ...some(count("scheduling_appointment"), "randevu ve plan"),
    ...some(count("safekeeping_item"), "teslim edilmiş takım kaydı"),
    ...removal.documents.map((each) =>
      withTotal(
        `${String(each.count)} ${DOCUMENTS[each.type] ?? "belge"}`,
        each.totals
      )
    ),
    ...some(removal.payments.count, "tahsilat").map((text) =>
      withTotal(text, removal.payments.totals)
    ),
    ...(removal.runningContracts === 0
      ? []
      : [`Süren bakım sözleşmesi: ${String(removal.runningContracts)}`]),
    ...(contracts === removal.runningContracts
      ? []
      : [`Sözleşme: ${String(contracts - removal.runningContracts)}`]),
    ...removal.remaining.map((each) => `Kalan taksitler: ${moneyOf([each])}`),
    ...removal.otherCustomers.map(
      ({ name, workOrders }) =>
        `${name} adına yapılan ${String(workOrders)} ${lower("workOrder")}`
    ),
  ];
};

/** What each till and account has less, the tills first; one it takes below zero says so. */
const moneyLines = ({ accounts, tills }: Removal): readonly string[] =>
  accounts
    .toSorted(
      (a, b) => Number(tills.includes(b.id)) - Number(tills.includes(a.id))
    )
    .map(({ name, amount, balance, currency }) => {
      const change =
        amount < 0
          ? `${name} ${moneyIn(-amount, currency)} artar`
          : `${name} ${moneyIn(amount, currency)} azalır`;
      return balance < 0 && balance + amount >= 0
        ? `${change}, bakiyesi ${moneyIn(balance, currency)} olur`
        : change;
    });

/** What the user has to know besides: the money in the till, and what stays with its reason. */
const effectLines = (removal: Removal): readonly string[] => [
  ...(removal.accounts.some(
    ({ id, amount }) => amount > 0 && removal.tills.includes(id)
  )
    ? ["Bu para kasadaysa ayırın; sayımda fazla görünür."]
    : []),
  ...removal.stays.map((stay) =>
    stay.reason === "role"
      ? `Kartı ${ROLES[stay.role] ?? "başka"} kaydı olarak kalır.`
      : stay.reason === "otherWork"
        ? `${stay.name} kalır: başka müşterinin de işi var.`
        : `${stay.number ?? "Numarasız"} numaralı belge kalır: başkasına kesildi${stay.isNamed ? ", üzerinde bu kaydın adı yazar" : ""}.`
  ),
];

/** The first thing that holds a removal: what it is and the screen that settles it. */
const holdOf = ({
  blockers,
  bins,
}: Pick<Removal, "blockers" | "bins">): {
  readonly text: string;
  readonly label: string;
  readonly route: ServiceRoute | null;
} => {
  const kept = blockers.filter(({ reason }) => reason === "kept");
  if (kept.length > 0)
    return {
      text: `Rafta teslim edilmemiş takım var: ${named(
        kept.map(({ id, number }) => {
          const bin = bins[String(id)];
          return bin === undefined
            ? String(number)
            : `${String(number)} (${unbroken(bin)} gözünde)`;
        })
      )}. Önce takımı teslim edin.`,
      label: "Takımı aç",
      route: { view: "storage-item", id: String(kept[0]?.id) },
    };
  const [first] = blockers;
  if (first?.reason === "sharedDocument")
    return {
      text: `${first.number ?? "Bir"} numaralı faturada kalan bir iş de var. Önce o faturayı iptal edin.`,
      label: "Faturayı aç",
      route: first.id === undefined ? null : { view: "invoice", id: first.id },
    };
  return {
    text:
      first?.reason === "cheque"
        ? "Bu kaydın portföyden çıkmış bir çeki ya da senedi var."
        : "Bu kayda bağlı, silinemeyen başka kayıtlar var.",
    label: "Tamam",
    route: null,
  };
};

/**
 * "… silinsin mi?" (ORTAK §7): what goes with a customer or a vehicle, counted and summed before
 * anything is done; "Hepsini sil" takes a backup first and deletes nothing without one. What holds the
 * removal is said instead, with the screen that settles it.
 */
const RemovalDialog = ({
  type,
  id,
  onClose,
}: {
  readonly type: "account" | "object";
  readonly id: string;
  readonly onClose: () => void;
}): ReactElement => {
  const { bridge, call, lower, program } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const [round, setRound] = useState(0);
  const load = useLoad(
    () => call<Removal>("records.removal.read", { type, id }),
    [type, id, round]
  );
  const removal = load.data;
  if (load.error !== null)
    return (
      <ConfirmDialog
        isOpen
        title="Kayıtlar okunamadı"
        description={sayError(load.error)}
        confirmLabel="Yeniden dene"
        variant="neutral"
        onClose={onClose}
        onConfirm={() => setRound((value) => value + 1)}
        testId="removal"
      />
    );
  if (removal === null)
    return (
      <ConfirmDialog
        isOpen
        title="Silinecekler sayılıyor…"
        confirmLabel="Tamam"
        variant="neutral"
        onClose={onClose}
        onConfirm={onClose}
        testId="removal"
      />
    );
  if (removal.blockers.length > 0) {
    const hold = holdOf(removal);
    return (
      <ConfirmDialog
        isOpen
        title={`${removal.name} silinemez`}
        description={hold.text}
        confirmLabel={hold.label}
        variant="warning"
        onClose={onClose}
        onConfirm={() => {
          onClose();
          if (hold.route !== null) navigation.navigate(hold.route);
        }}
        testId="removal"
      />
    );
  }
  const run = async (): Promise<void> => {
    try {
      await program.backups.create();
    } catch (error) {
      toast.error(`Yedek alınamadı, hiçbir şey silinmedi. ${sayError(error)}`);
      return;
    }
    try {
      await call("records.removal.run", { type, id, token: removal.token });
    } catch (error) {
      toast.error(sayError(error));
      // Changed since it was read: counted again, asked again.
      if (error instanceof ProgramRefusalError && error.code === "CONFLICT")
        setRound((value) => value + 1);
      return;
    }
    // Its photos leave the folder too; what could not be taken now goes with the next removal.
    await bridge.invoke("attachments:cleanup", {}).catch(() => undefined);
    toast.success(`${removal.name} silindi.`);
    onClose();
    land(
      {
        view: "customers",
        tab: type === "account" ? "customers" : "objects",
      },
      "replace"
    );
  };
  const goes = goingLines(removal, type, lower);
  const money = moneyLines(removal);
  const effects = effectLines(removal);
  const hasIssued = removal.documents.some(
    (each) => each.issued > 0 && KEPT_BY_LAW.has(each.type)
  );
  return (
    <ConfirmDialog
      isOpen
      title={`${removal.name} silinsin mi?`}
      description={
        goes.length === 0
          ? "Bağlı başka kayıt yok. Silinen kayıt geri getirilemez."
          : `Bu ${type === "account" ? "müşteriyle" : "kayıtla"} birlikte şunlar da silinir ve geri getirilemez:`
      }
      confirmLabel={goes.length === 0 ? "Sil" : "Hepsini sil"}
      variant="destructive"
      onClose={onClose}
      onConfirm={run}
      testId="removal"
    >
      <div className="hd-service-removal">
        {goes.length === 0 ? null : (
          <ul>
            {goes.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        )}
        {money.length === 0 ? null : (
          <>
            <p>Kasa ve hesaplar:</p>
            <ul>
              {money.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          </>
        )}
        {effects.map((line) => (
          <p key={line}>{line}</p>
        ))}
        <p>
          Stok değişmez: kullanılan {lower("part.plural")} rafa geri dönmez.
          Silmeden önce yedek alınır. Eski yedeklerde bu kayıtlar durur.
        </p>
        {hasIssued ? (
          <Alert tone="warning">
            Kesilmiş faturaların yasal saklama süresi vardır. Silmeden önce
            yazdırın ya da mali müşavirinize danışın.
          </Alert>
        ) : null}
      </div>
    </ConfirmDialog>
  );
};

export type { Removal };
export { effectLines, goingLines, holdOf, moneyLines, RemovalDialog };
