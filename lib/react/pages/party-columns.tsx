import { formatBalance } from "@handijitcom/app-kit/react";
import { objectIdentity } from "@handijitcom/engine-service-and-work-order";
import {
  formatDate,
  formatMoney,
  formatPhone,
  StatusBadge,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { dateCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";

import { OneLine } from "../row-parts";
import { Reference, useOpen, useService } from "../kit";
import type { useCellSave } from "../kit";
import { isFieldProgram } from "../views";
import type { LastJob, ObjectRow } from "../views";
import { amountText, filledColumns } from "./job-columns";

type Save = ReturnType<typeof useCellSave>;

/** What a list of customers says of each beside their card (`party.accounts.view`). */
type AccountFigures = {
  /** Their plates (their devices' numbers). */
  readonly codes: readonly string[];
  readonly overdue: number;
  readonly lastJob: LastJob | null;
  readonly lastPayment: {
    readonly day: string;
    readonly amount: number;
  } | null;
  readonly turnover: number;
};
/** A row of Müşteriler. */
type AccountRow = AccountFigures & {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly balance: number | null;
};
/** A row of Borçlular (`billing.debtors`). */
type Debtor = AccountFigures & {
  readonly account: string;
  readonly name: string;
  readonly phone: string;
  readonly balance: number;
  readonly oldestOpenDate: string | null;
  readonly dueDate: string | null;
  readonly overdueDays: number;
};

/** The first code, the rest counted: "34 ABC 123 +2"; all of them under the pointer. */
const codesCell = (codes: readonly string[]): ReactElement => (
  <OneLine
    text={
      codes.length > 1
        ? `${codes[0] as string} +${String(codes.length - 1)}`
        : (codes[0] ?? null)
    }
    all={codes.join(", ")}
  />
);

/** "12.12.2026 · 1.200,00 TL": the last money taken. */
const paymentText = (payment: AccountFigures["lastPayment"]): string =>
  payment === null
    ? "–"
    : `${formatDate(payment.day)} · ${formatMoney(payment.amount)}`;

/** An overdue amount, in the colour of a problem. */
const overdueCell = (kurus: number) =>
  kurus === 0 ? (
    "–"
  ) : (
    <StatusBadge tone="danger">{formatMoney(kurus)}</StatusBadge>
  );

/** An object's last job of a program that takes objects in, or goes to them. */
const lastVisitLabel = (isField: boolean): string =>
  isField ? "Son servis" : "Son geliş";

const objectNameLabel = (isVehicle: boolean): string =>
  isVehicle ? "Marka ve model" : "Model";

/** What was last done. */
const lastWorkColumn = <
  Row extends { readonly lastJob: LastJob | null },
>() => ({
  key: "work",
  label: "Son iş",
  isAlwaysVisible: true,
  isFilled: ({ lastJob }: Row) => (lastJob?.work ?? null) !== null,
  render: ({ lastJob }: Row) => (
    <OneLine text={lastJob?.work ?? null} all={lastJob?.workAll ?? null} />
  ),
});

/** The day it was done: after the money, which is read whole at 1280 pixels. */
const lastVisitColumn = <Row extends { readonly lastJob: LastJob | null }>(
  isField: boolean
) => ({
  key: "last",
  label: lastVisitLabel(isField),
  isAlwaysVisible: true,
  isFilled: ({ lastJob }: Row) => lastJob !== null,
  render: ({ lastJob }: Row) =>
    lastJob === null ? "–" : formatDate(lastJob.day),
});

/** Müşteriler: who, how to call them, what they own, owe and last came for. */
const useAccountColumns = (
  rows: readonly AccountRow[],
  save: Save
): DataTableColumn<AccountRow>[] => {
  const { term, profile } = useService();
  const open = useOpen();
  return filledColumns<AccountRow>(rows, [
    {
      key: "name",
      label: "Ad",
      className: "hd-service-name",
      isAlwaysVisible: true,
      render: (row) => (
        <Reference text={row.name} onOpen={open("customer", row.id)} />
      ),
    },
    {
      key: "phone",
      label: "Telefon",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      render: (row) => (row.phone === null ? null : formatPhone(row.phone)),
      edit: textCell({
        type: "tel",
        placeholder: "Telefon ekleyin",
        value: (row) => row.phone ?? "",
        onSave: (row, phone) => save(row, { phone: phone || null }),
      }),
    },
    {
      key: "codes",
      label: term("object.plural"),
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      isFilled: ({ codes }) => codes.length > 0,
      render: ({ codes }) => codesCell(codes),
    },
    {
      key: "balance",
      label: "Kalan borç",
      // "X TL borçlu", "X TL alacaklı" or "–": the state in words, not a bare amount.
      isNumeric: true,
      readOnly: "computed",
      isAlwaysVisible: true,
      render: (row) => formatBalance(row.balance ?? 0),
    },
    {
      key: "overdue",
      label: "Vadesi geçen",
      isNumeric: true,
      readOnly: "computed",
      isAlwaysVisible: true,
      isFilled: ({ overdue }) => overdue > 0,
      render: ({ overdue }) => overdueCell(overdue),
    },
    {
      key: "turnover",
      label: "Toplam ciro",
      isMoney: true,
      readOnly: "computed",
      isAlwaysVisible: true,
      isFilled: ({ turnover }) => turnover > 0,
      render: ({ turnover }) => amountText(turnover),
    },
    lastWorkColumn<AccountRow>(),
    lastVisitColumn<AccountRow>(isFieldProgram(profile)),
    {
      key: "email",
      label: "E-posta",
      isAlwaysVisible: true,
      isFilled: ({ email }) => email !== null,
      render: (row) => row.email,
      edit: textCell({
        type: "email",
        placeholder: "E-posta ekleyin",
        value: (row) => row.email ?? "",
        onSave: (row, email) => save(row, { email: email || null }),
      }),
    },
  ]);
};

/** Borçlular: who owes what, how late, how to reach them and when they last paid. */
const useDebtorColumns = (
  rows: readonly Debtor[]
): DataTableColumn<Debtor>[] => {
  const { term } = useService();
  const open = useOpen();
  return filledColumns<Debtor>(rows, [
    {
      key: "name",
      label: "Müşteri",
      className: "hd-service-name",
      isAlwaysVisible: true,
      render: (row) => (
        <Reference text={row.name} onOpen={open("customer", row.account)} />
      ),
    },
    {
      key: "balance",
      label: "Kalan borç",
      isMoney: true,
      readOnly: "computed",
      isAlwaysVisible: true,
      render: (row) => formatMoney(row.balance),
    },
    {
      key: "overdue",
      label: "Vadesi geçen",
      isNumeric: true,
      readOnly: "computed",
      isAlwaysVisible: true,
      isFilled: ({ overdue }) => overdue > 0,
      render: ({ overdue }) => overdueCell(overdue),
    },
    {
      key: "late",
      label: "Gecikme",
      isNumeric: true,
      readOnly: "computed",
      isAlwaysVisible: true,
      isFilled: ({ overdueDays }) => overdueDays > 0,
      render: ({ overdueDays }) =>
        overdueDays > 0 ? `${String(overdueDays)} gün` : "–",
    },
    {
      key: "phone",
      label: "Telefon",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      isFilled: ({ phone }) => phone !== "",
      render: ({ phone }) => (phone === "" ? "–" : formatPhone(phone)),
    },
    {
      key: "codes",
      label: term("object.plural"),
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      isFilled: ({ codes }) => codes.length > 0,
      render: ({ codes }) => codesCell(codes),
    },
    {
      key: "payment",
      label: "Son ödeme",
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      isFilled: ({ lastPayment }) => lastPayment !== null,
      render: ({ lastPayment }) => paymentText(lastPayment),
    },
    {
      key: "due",
      label: "Vade",
      isAlwaysVisible: true,
      isFilled: ({ dueDate }) => dueDate !== null,
      render: ({ dueDate }) => (dueDate === null ? "–" : formatDate(dueDate)),
    },
    {
      key: "oldest",
      label: "En eski borç",
      isAlwaysVisible: true,
      render: ({ oldestOpenDate }) =>
        oldestOpenDate === null ? "–" : formatDate(oldestOpenDate),
    },
  ]);
};

const dayCell = (day: string | null): string =>
  day === null ? "–" : formatDate(day);

/** Araçlar (Cihazlar): which, whose, its kilometres, what was last done and what is to be renewed. */
const useObjectColumns = ({
  rows,
  save,
  saveOwner,
  isOfOwner = false,
}: {
  readonly rows: readonly ObjectRow[];
  readonly save: Save;
  readonly saveOwner?: Save;
  /** On the owner's own page: whose they are is said by it. */
  readonly isOfOwner?: boolean;
}): DataTableColumn<ObjectRow>[] => {
  const { profile } = useService();
  const open = useOpen();
  const identity = objectIdentity(profile);
  const isField = isFieldProgram(profile);
  const meter = {
    key: "meter",
    label: "Km",
    isNumeric: true,
    isAlwaysVisible: true,
    isFilled: ({ meter: read }: ObjectRow) => read !== null,
    render: ({ meter: read }: ObjectRow) =>
      read?.toLocaleString("tr-TR") ?? "–",
  };
  return filledColumns<ObjectRow>(rows, [
    {
      key: "code",
      label: identity.codeLabel,
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      render: (row) => (
        <Reference text={row.code} onOpen={open("object", row.id)} />
      ),
    },
    {
      key: "name",
      label: objectNameLabel(identity.isVehicle),
      className: "hd-service-name",
      isAlwaysVisible: true,
      // A vehicle's make and model are its card's fields, changed on its page.
      ...(identity.isVehicle
        ? { readOnly: "page" as const }
        : {
            edit: textCell<ObjectRow>({
              placeholder: "Ad yazın",
              value: (row) => row.name,
              onSave: (row, name) => save(row, { name: name || null }),
            }),
          }),
      render: (row) => row.name,
    },
    {
      key: "year",
      label: "Yıl",
      isAlwaysVisible: true,
      isFilled: ({ year }) => year !== null,
      render: ({ year }) => year ?? "–",
    },
    ...(isOfOwner
      ? []
      : [
          {
            key: "owner",
            label: "Sahibi",
            className: "hd-service-name",
            isAlwaysVisible: true,
            render: (row: ObjectRow) => (
              <Reference
                text={row.owner}
                onOpen={open("customer", row.ownerId)}
              />
            ),
          },
        ]),
    // A customer's own page has no owner and phone in it: the kilometres stand beside the year there.
    ...(isOfOwner ? [meter] : []),
    lastWorkColumn<ObjectRow>(),
    {
      key: "amount",
      label: "Son iş tutarı",
      isMoney: true,
      readOnly: "computed" as const,
      isAlwaysVisible: true,
      isFilled: ({ lastJob }: ObjectRow) => (lastJob?.total ?? 0) > 0,
      render: ({ lastJob }: ObjectRow) => amountText(lastJob?.total ?? null),
    },
    {
      key: "remaining",
      label: "Kalan",
      isMoney: true,
      readOnly: "computed" as const,
      isAlwaysVisible: true,
      isFilled: ({ remaining }: ObjectRow) => remaining > 0,
      render: ({ remaining }: ObjectRow) => amountText(remaining),
    },
    lastVisitColumn<ObjectRow>(isField),
    // After the money, which is read whole at 1280 pixels.
    ...(isField
      ? [
          {
            key: "type",
            label: "Tür",
            isAlwaysVisible: true,
            render: (row: ObjectRow) => row.type,
          },
        ]
      : []),
    ...(isOfOwner
      ? []
      : [
          {
            key: "phone",
            label: "Telefon",
            className: "hd-service-nowrap",
            isAlwaysVisible: true,
            render: (row: ObjectRow) =>
              row.phone === "" ? null : formatPhone(row.phone),
            ...(saveOwner === undefined
              ? {}
              : {
                  // The customer's own phone, wherever it is written.
                  edit: textCell<ObjectRow>({
                    type: "tel",
                    placeholder: "Telefon ekleyin",
                    value: (row) => row.phone,
                    canEdit: (row) => row.ownerId !== null,
                    onSave: (row, phone) =>
                      saveOwner(
                        {
                          id: row.ownerId as string,
                          version: row.ownerVersion,
                        },
                        { phone: phone || null }
                      ),
                  }),
                }),
          },
        ]),
    ...(isOfOwner ? [] : [meter]),
    {
      key: "warranty",
      label: "Garanti bitişi",
      isAlwaysVisible: true,
      // A program that goes to its devices types it here.
      isFilled: (row: ObjectRow) => isField || row.warrantyEndsOn !== null,
      render: (row: ObjectRow) => dayCell(row.warrantyEndsOn),
      ...(isField
        ? {
            edit: dateCell<ObjectRow>({
              value: (row) => row.warrantyEndsOn,
              onSave: (row, day) => save(row, { warranty_ends_on: day }),
            }),
          }
        : {}),
    },
    {
      key: "inspection",
      label: "Muayene bitişi",
      isAlwaysVisible: true,
      isFilled: ({ inspectionOn }: ObjectRow) => inspectionOn !== null,
      render: ({ inspectionOn }: ObjectRow) => dayCell(inspectionOn),
    },
    {
      key: "insurance",
      label: "Sigorta bitişi",
      isAlwaysVisible: true,
      isFilled: ({ insuranceOn }: ObjectRow) => insuranceOn !== null,
      render: ({ insuranceOn }: ObjectRow) => dayCell(insuranceOn),
    },
  ]);
};

export type { AccountFigures, AccountRow, Debtor };
export {
  lastVisitLabel,
  objectNameLabel,
  paymentText,
  useAccountColumns,
  useDebtorColumns,
  useObjectColumns,
};
