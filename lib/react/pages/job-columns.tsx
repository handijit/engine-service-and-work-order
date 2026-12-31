import type { Discount } from "@handijitcom/app-kit";
import { discountText } from "@handijitcom/app-kit";
import {
  discountCell,
  DiscountField,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import { NO_OBJECT_CODE } from "@handijitcom/engine-service-and-work-order";
import {
  Field,
  formatDate,
  formatMoney,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { useState } from "react";
import type { ReactElement } from "react";

import { Reference, sayError, useOpen, useService, wallText } from "../kit";
import { Note, OneLine, Who } from "../row-parts";
import {
  isDiscountOpen,
  isFieldProgram,
  isOpenJob,
  objectLead,
  workOrderStatus,
} from "../views";
import type { WorkOrderRow } from "../views";

/** An amount, or a dash where nothing was asked for or nothing is left. */
const amountText = (kurus: number | null): string =>
  kurus === null || kurus === 0 ? "–" : formatMoney(kurus);

/** The columns some row has something in: an empty one only takes the others' room. */
const filledColumns = <Row,>(
  rows: readonly Row[],
  columns: readonly (DataTableColumn<Row> & {
    /** Whether the row says something here; every row does when it is left out. */
    readonly isFilled?: (row: Row) => boolean;
  })[]
): DataTableColumn<Row>[] =>
  columns.flatMap(({ isFilled, ...column }) =>
    isFilled === undefined || rows.length === 0 || rows.some(isFilled)
      ? [column as DataTableColumn<Row>]
      : []
  );

/**
 * Writes a job's discount: null once it is kept, else why it was not. Money taken over what is left
 * is asked about; closed without an answer, nothing changes.
 */
const useDiscountSave = (
  onSaved: () => void
): ((
  row: WorkOrderRow,
  discount: Discount | null
) => Promise<string | null>) => {
  const { ask } = useService();
  return async (row, discount) => {
    try {
      const done = await ask("workorder.change", {
        workOrder: row.id,
        discount,
      });
      if (done === undefined) return "İskonto değişmedi.";
      onSaved();
      return null;
    } catch (cause) {
      return sayError(cause);
    }
  };
};

/** "İskonto uygula": an amount or a percent off the whole job. */
const DiscountDialog = ({
  row,
  onSave,
  onClose,
}: {
  readonly row: WorkOrderRow;
  readonly onSave: ReturnType<typeof useDiscountSave>;
  readonly onClose: () => void;
}): ReactElement => {
  const [value, setValue] = useState<Discount | null>(row.discount);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`İskonto · ${[row.objectCode, row.customer].filter(Boolean).join(" · ") || row.code}`}
      submitLabel="Uygula"
      isDirty={discountText(value) !== discountText(row.discount)}
      onSubmit={async () => {
        setSaving(true);
        const problem = await onSave(row, value);
        setSaving(false);
        setError(problem);
        if (problem !== null) return;
        toast.success(
          value === null ? "İskonto kaldırıldı." : "İskonto uygulandı."
        );
        onClose();
      }}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="job-discount-dialog"
    >
      <Field label="İskonto" hint="Tutar (250) ya da yüzde (%10) yazın.">
        {(props) => (
          <DiscountField {...props} value={value} onChange={setValue} />
        )}
      </Field>
    </WriteFormDialog>
  );
};

/** What is left out of the columns where the page says it already. */
type JobColumn = "object" | "customer" | "discount";

/**
 * The columns of a list of jobs (KABUK-VE-CIKTI K): whose it is, what was done, its money and its
 * state first, then the day and the kilometres. Under each stands what goes with it: the device
 * under its number, the phone under the name, the type under the work, the job's number under the
 * day it came in; at the customers' the technician is under the day, the number beside the type.
 */
const useJobColumns = ({
  rows,
  without = [],
  onDiscount,
}: {
  readonly rows: readonly WorkOrderRow[];
  readonly without?: readonly JobColumn[];
  /** Keeps a discount typed in its cell. */
  readonly onDiscount: ReturnType<typeof useDiscountSave>;
}): DataTableColumn<WorkOrderRow>[] => {
  const { term, profile } = useService();
  const open = useOpen();
  const isField = isFieldProgram(profile);
  const columns = [
    {
      key: "object",
      label: term("object"),
      className: "hd-service-nowrap",
      isAlwaysVisible: true,
      // The record of this list is the job: its plate opens it too, not the vehicle.
      // A long serial number has its device under it, not beside it.
      render: (row: WorkOrderRow) => (
        <>
          <Reference
            text={objectLead(row.objectCode, row.objectName) || row.code}
            onOpen={open("work-order", row.id)}
          />
          {row.objectCode === "" || row.objectName === "" ? null : (
            <Note>
              {row.objectCode === NO_OBJECT_CODE
                ? row.objectCode
                : row.objectName}
            </Note>
          )}
        </>
      ),
    },
    {
      key: "customer",
      label: "Müşteri",
      className: "hd-service-who",
      isAlwaysVisible: true,
      render: (row: WorkOrderRow) => (
        <Who
          name={
            <Reference
              text={row.customer}
              onOpen={open("customer", row.customerId)}
            />
          }
          phone={row.phone}
        />
      ),
    },
    {
      key: "work",
      label: "Yapılan iş",
      isAlwaysVisible: true,
      // What kind of job it is stands under what was done; nothing done yet, it is all there is.
      render: (row: WorkOrderRow) =>
        row.work === null ? (
          <>
            {row.typeName}
            <Note>{isField ? row.code : ""}</Note>
          </>
        ) : (
          <>
            <OneLine
              text={row.work}
              all={row.workAll}
              isRoomy={without.includes("customer")}
            />
            <Note>
              {isField ? `${row.code} · ${row.typeName}` : row.typeName}
            </Note>
          </>
        ),
    },
    {
      key: "total",
      label: "Tutar",
      isMoney: true,
      readOnly: "computed" as const,
      isAlwaysVisible: true,
      render: (row: WorkOrderRow) => amountText(row.total),
    },
    {
      key: "discount",
      label: "İskonto",
      isNumeric: true,
      isAlwaysVisible: true,
      // With none in the list a first one is written from the row's ⋯.
      isFilled: (row: WorkOrderRow) => discountText(row.discount) !== "",
      render: (row: WorkOrderRow) => discountText(row.discount) || "–",
      edit: discountCell<WorkOrderRow>({
        value: (row) => row.discount,
        canEdit: isDiscountOpen,
        onSave: onDiscount,
        placeholder: "250 ya da %10",
      }),
    },
    {
      key: "paid",
      label: "Ödenen",
      isMoney: true,
      readOnly: "computed" as const,
      isAlwaysVisible: true,
      isFilled: (row: WorkOrderRow) => (row.paid ?? 0) !== 0,
      render: (row: WorkOrderRow) => amountText(row.paid),
    },
    {
      key: "remaining",
      label: "Kalan",
      isMoney: true,
      readOnly: "computed" as const,
      isAlwaysVisible: true,
      render: (row: WorkOrderRow) => amountText(row.remaining),
    },
    {
      key: "status",
      label: "Durum",
      isAlwaysVisible: true,
      render: (row: WorkOrderRow) => {
        const status = workOrderStatus(row.status, term, row.flow);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    ...(isField
      ? [
          {
            key: "planned",
            label: `Gün ve ${term("resource").toLocaleLowerCase("tr-TR")}`,
            className: "hd-service-nowrap",
            isAlwaysVisible: true,
            render: (row: WorkOrderRow) => (
              <>
                {row.plannedStart !== null
                  ? wallText(row.plannedStart)
                  : isOpenJob(row.status)
                    ? "Planlanmadı"
                    : formatDate(row.openedOn)}
                <Note>{row.staff}</Note>
              </>
            ),
          },
        ]
      : [
          {
            key: "opened",
            label: "Geliş",
            className: "hd-service-nowrap",
            isAlwaysVisible: true,
            render: (row: WorkOrderRow) => (
              <>
                {formatDate(row.openedOn)}
                <Note>{row.code}</Note>
              </>
            ),
          },
        ]),
    {
      key: "meter",
      label: "Km",
      isNumeric: true,
      isAlwaysVisible: true,
      isFilled: (row: WorkOrderRow) => row.meter !== null,
      render: (row: WorkOrderRow) =>
        row.meter === null ? "–" : row.meter.toLocaleString("tr-TR"),
    },
  ];
  return filledColumns(
    rows,
    columns.filter(({ key }) => !without.includes(key as JobColumn))
  );
};

/** "40 iş · 142.300,00 TL · kalan 21.480,00 TL": the sentence under a list of jobs. */
const jobTotalsText = (totals: {
  readonly count: number;
  readonly total: number;
  readonly remaining: number;
}): string =>
  [
    `${totals.count.toLocaleString("tr-TR")} iş`,
    totals.total === 0 ? null : formatMoney(totals.total),
    totals.remaining === 0 ? null : `kalan ${formatMoney(totals.remaining)}`,
  ]
    .filter((part) => part !== null)
    .join(" · ");

export {
  amountText,
  DiscountDialog,
  filledColumns,
  jobTotalsText,
  useDiscountSave,
  useJobColumns,
};
