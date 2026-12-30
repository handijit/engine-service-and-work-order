import { EVERY_DAY } from "@handijitcom/app-kit";
import type { Period } from "@handijitcom/app-kit";
import {
  ChargeDialog,
  ContentCard,
  RecordPage,
  StatementTable,
  useLanding,
  useNavigation,
  useTabState,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import type { StatementRow } from "@handijitcom/app-kit/react";
import {
  ConfirmDialog,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  formatPhone,
  Modal,
  MoneyInput,
  SegmentedControl,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  periodDays,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  usePageTab,
  useService,
} from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";
import { closeUndo, sayWithUndo } from "../undo-notice";
import { phoneText } from "../views";
import { Facts, INVOICE_FIELDS } from "./customers";
import type { Account, StatementLine } from "./customers";

/** A supplier as `parts.supplier.list` and `parts.supplier.view` answer it. */
type Supplier = {
  readonly id: string;
  readonly name: string;
  readonly phone: string;
  /** What we owe them; below zero when it is they who owe. */
  readonly owed: number;
  readonly paid: number;
  readonly lastGoods: string | null;
  /** Nothing was ever bought from it here: its card can go. */
  readonly isUnused: number;
};

type Method = "cash" | "wire_transfer";

/** What we owe, in the page's words. */
const owedText = (owed: number): string =>
  owed === 0
    ? "Borç yok"
    : owed > 0
      ? `${formatMoney(owed)} borcunuz var`
      : `${formatMoney(-owed)} fazla ödediniz`;

/** "Ödedim": what was paid to a supplier, out of the till or the bank. */
const PaidDialog = ({
  supplier,
  onClose,
  onPaid,
}: {
  readonly supplier: Supplier;
  readonly onClose: () => void;
  readonly onPaid: () => void;
}): ReactElement => {
  const { ask, call } = useService();
  const [amount, setAmount] = useState<number | null>(
    supplier.owed > 0 ? supplier.owed : null
  );
  const [method, setMethod] = useState<Method>("cash");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (amount === null || amount <= 0) {
      setError("Ödediğiniz tutarı yazın.");
      return;
    }
    setSaving(true);
    try {
      const paid = await ask<{ id: string }>("parts.supplier.pay", {
        account: supplier.id,
        amount,
        method,
      });
      setSaving(false);
      if (paid === undefined) return;
      sayWithUndo(paid.id, `${formatMoney(amount)} ödeme yazıldı.`, () => {
        closeUndo(paid.id);
        call("parts.supplier.payment.takeBack", { payment: paid.id }).then(
          onPaid,
          (cause: unknown) => toast.error(sayError(cause))
        );
      });
      onPaid();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Ödedim · ${supplier.name}`}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="paid-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Tutar"
            isRequired
            {...(supplier.owed > 0
              ? { hint: `Borcunuz ${formatMoney(supplier.owed)}.` }
              : {})}
          >
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={amount}
                onChange={(value) => {
                  setAmount(value);
                  setError(null);
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <SegmentedControl<Method>
            label="Nereden ödediniz?"
            value={method}
            onChange={setMethod}
            options={[
              { value: "cash", label: "Kasadan" },
              { value: "wire_transfer", label: "Bankadan" },
            ]}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** A payment or goods written by hand, opened from the statement: what it says, and "Sil". */
const EntryCard = ({
  line,
  supplier,
  onClose,
  onDone,
}: {
  readonly line: StatementLine;
  readonly supplier: string;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const isPayment = line.document === "collection";
  const remove = async (): Promise<void> => {
    try {
      if (isPayment)
        await call("parts.supplier.payment.takeBack", {
          payment: line.documentId,
        });
      else
        await call("parts.supplier.bought.takeBack", {
          bought: line.documentId,
        });
      // Deleted, it has no way back: what its writing offered closes.
      closeUndo(line.documentId);
      toast.success(
        isPayment
          ? `${formatMoney(line.debit)} ödeme silindi.`
          : `${formatMoney(line.credit)} borç silindi.`
      );
      onDone();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${line.type} · ${supplier}`}
      testId="supplier-entry"
      footer={
        <WriteButton
          type="button"
          variant={UIVariant.SECONDARY}
          onClick={remove}
        >
          Sil
        </WriteButton>
      }
    >
      <Facts
        of={[
          ["Tutar", formatMoney(line.debit + line.credit)],
          ["Tarih", formatDate(line.date)],
          ["Açıklama", line.description],
        ]}
      />
    </Modal>
  );
};

/**
 * A supplier (RecordPage): what we owe it, "Ödedim", its statement (the goods received, what was
 * written by hand, what was paid) and its card.
 */
const SupplierPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, print, excel } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const land = useLanding<ServiceRoute>();
  const [tab, setTab] = usePageTab(
    { view: "supplier", id },
    initialTab,
    "account"
  );
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<
    "paid" | "bought" | "edit" | "remove" | null
  >(null);
  /** The payment or the debt its statement row was opened with. */
  const [entry, setEntry] = useState<StatementLine | null>(null);
  const [range, setRange] = useTabState<Period>("range", EVERY_DAY);
  const load = useLoad(async () => {
    const [supplier, card] = await Promise.all([
      call<Supplier>("parts.supplier.view", { account: id }),
      call<Account>("party.account:get", id),
    ]);
    return { supplier, card };
  }, [id, round]);
  const statement = useLoad(
    () =>
      call<{ opening: number; rows: StatementLine[] }>("billing.statement", {
        account: id,
        ...periodDays(range),
      }),
    [id, round, range.from, range.to]
  );
  const supplier = load.data?.supplier ?? null;
  const card = load.data?.card ?? null;
  const owed = supplier?.owed ?? 0;
  const lines = statement.data?.rows ?? [];
  const reload = (): void => {
    setDialog(null);
    setEntry(null);
    setRound((value) => value + 1);
  };
  const isTakenBack = (line: StatementLine): boolean =>
    lines.some(
      (other) => other.id !== line.id && other.documentId === line.documentId
    );
  const opens = (line: StatementLine): (() => void) | undefined => {
    switch (line.document) {
      case "goods":
        return open("purchase-order", line.documentId);
      case "part":
        return open("part", line.documentId);
      case "workOrder":
        return open("work-order", line.documentId);
      case "bought":
      case "collection":
        return isTakenBack(line) ? undefined : () => setEntry(line);
      // What it owes as a customer stands on its customer's page.
      default:
        return open("customer", id);
    }
  };
  const rowOf = (line: StatementLine): StatementRow => {
    const onOpen = opens(line);
    return {
      id: line.id,
      date: line.date,
      type: line.type,
      document: {
        label: line.no,
        ...(onOpen === undefined ? {} : { onOpen }),
      },
      description: line.description,
      debit: line.debit,
      credit: line.credit,
      balance: line.balance,
    };
  };
  const buy = { label: "Borç yaz", onClick: () => setDialog("bought") };
  const pay = { label: "Ödedim", onClick: () => setDialog("paid") };
  const beside = owed > 0 ? buy : pay;
  return (
    <>
      <RecordPage
        title={supplier?.name ?? "Tedarikçi"}
        {...(supplier === null
          ? {}
          : {
              status: {
                label: owedText(owed),
                tone:
                  owed === 0
                    ? ("success" as const)
                    : owed > 0
                      ? ("warning" as const)
                      : ("info" as const),
              },
              meta: [
                "Tedarikçi",
                supplier.phone === "" ? "" : formatPhone(supplier.phone),
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: "Tedarikçiler",
          onClick: () =>
            navigation.navigate({ view: "parts", tab: "suppliers" }),
        }}
        nextStep={owed > 0 ? pay : buy}
        actions={[
          {
            id: "beside",
            label: beside.label,
            isWrite: true,
            onSelect: beside.onClick,
          },
          { id: "edit", label: "Düzenle", onSelect: () => setDialog("edit") },
          ...(supplier?.isUnused === 1
            ? [
                {
                  id: "remove",
                  label: "Tedarikçiyi sil",
                  isDanger: true,
                  isWrite: true,
                  onSelect: () => setDialog("remove"),
                },
              ]
            : []),
        ]}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="supplier"
        tabs={[
          {
            id: "account",
            label: "Hesap",
            frame: "cards",
            content: (
              <StatementTable
                title="Hesap dökümü"
                isSupplier
                rows={lines.map(rowOf)}
                opening={statement.data?.opening ?? 0}
                range={range}
                onRangeChange={setRange}
                onPrint={(chosen) =>
                  print({
                    output: "supplier-statement",
                    record: id,
                    params: periodDays(chosen),
                  })
                }
                onExport={(chosen) =>
                  excel({
                    output: "supplier-statement",
                    record: id,
                    params: periodDays(chosen),
                  })
                }
                isLoading={statement.isLoading}
                error={statement.error}
                onRetry={statement.reload}
                testId="supplier-statement"
              />
            ),
          },
          {
            id: "info",
            label: "Bilgiler",
            frame: "cards",
            content:
              card === null ? null : (
                <ContentCard title="Bilgiler">
                  <Facts
                    of={[
                      ["Ad", card.name],
                      ["Telefon", phoneText(card.phone)],
                      ["E-posta", card.email ?? ""],
                      ["Vergi ya da kimlik no", card.tax_number ?? ""],
                      ["Vergi dairesi", card.tax_office ?? ""],
                      [
                        "Adres",
                        [card.address, card.district, card.city]
                          .filter(Boolean)
                          .join(", "),
                      ],
                    ]}
                  />
                </ContentCard>
              ),
          },
        ]}
      />
      {dialog === "paid" && supplier !== null ? (
        <PaidDialog
          supplier={supplier}
          onClose={() => setDialog(null)}
          onPaid={reload}
        />
      ) : null}
      {dialog === "bought" && supplier !== null ? (
        <ChargeDialog
          party={supplier.name}
          today={todayIso()}
          onClose={() => setDialog(null)}
          onSave={async (written) => {
            await call("parts.supplier.bought", { account: id, ...written });
            toast.success(
              `Bu tedarikçiye ${formatMoney(written.amount)} borcunuz yazıldı.`
            );
            reload();
          }}
        />
      ) : null}
      {dialog === "edit" && card !== null ? (
        <ServiceRecordDialog
          record="account"
          fields={SUPPLIER_FIELDS}
          more={MORE_SUPPLIER_FIELDS}
          row={card}
          title="Tedarikçiyi düzenle"
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {dialog === "remove" && card !== null ? (
        <ConfirmDialog
          isOpen
          title="Tedarikçi silinsin mi?"
          description={`${card.name} listeden kalkar.`}
          confirmLabel="Tedarikçiyi sil"
          variant="destructive"
          onClose={() => setDialog(null)}
          onConfirm={async () => {
            setDialog(null);
            try {
              await call("party.account:remove", {
                id,
                version: card.version,
              });
              toast.success("Tedarikçi silindi.");
              land({ view: "parts", tab: "suppliers" }, "replace");
            } catch (cause) {
              toast.error(sayError(cause));
            }
          }}
        />
      ) : null}
      {entry === null || supplier === null ? null : (
        <EntryCard
          line={entry}
          supplier={supplier.name}
          onClose={() => setEntry(null)}
          onDone={reload}
        />
      )}
    </>
  );
};

/** e-Fatura is asked of who is invoiced, never of a supplier. */
const MORE_SUPPLIER_FIELDS = [
  "email",
  ...INVOICE_FIELDS.filter((field) => field !== "e_invoice"),
];
const SUPPLIER_FIELDS = ["name", "phone", ...MORE_SUPPLIER_FIELDS];

export type { Supplier };
export { owedText, SUPPLIER_FIELDS, SupplierPage };
