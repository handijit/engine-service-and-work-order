import { TableCard, WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Button,
  Combobox,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  ReadOnlyValue,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import { numberCell, selectCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { sayError, useCellSave, useLoad, useService } from "../kit";
import { PanelAdd } from "../panels";
import { useSearch } from "../use-search";
import type { Load, Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";

/** A fault code of no one brand, as its cell's list names it. */
const ALL_BRANDS = "all";

/** A fault code as `catalog.faultCode.search` answers it. */
type Fault = {
  readonly id: string;
  readonly code: string;
  readonly description: string;
  readonly causes: readonly string[];
  readonly brand: { readonly id: string; readonly name: string } | null;
};

type Brand = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  /** Its warranty in months (the `warranty` module's). */
  readonly warranty_months: number;
};

type FaultRow = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly description: string;
  readonly brand: string | null;
};

/**
 * A fault code in words, its meaning first and the code after it as the manual names it
 * ("İlk çalıştırmada ateşleme olmadı. (Vaillant, kod F.28)"), never a coded name.
 */
const faultText = (fault: Fault): string =>
  `${fault.description} (${[fault.brand?.name, `kod ${fault.code}`]
    .filter(Boolean)
    .join(", ")})`;

/**
 * Müşteriler › Markalar (the `faults` and `warranty` modules): the brands, each with its warranty in
 * months (with `warranty`), and their fault codes the technician picks on the job (with `faults`),
 * each code with what it means and the causes to check.
 */
const FaultCodesSection = (): ReactElement => {
  const { call, has } = useService();
  const hasFaults = has("faults");
  const hasWarranty = has("warranty");
  const [round, setRound] = useState(0);
  const [brandDialog, setBrandDialog] = useState<{ row?: Brand } | null>(null);
  const [faultDialog, setFaultDialog] = useState<{ row?: FaultRow } | null>(
    null
  );
  const brands = useLoad(
    () => call<Page<Brand>>("catalog.brand:list", { limit: 500 }),
    [round]
  );
  const faults = useLoad(
    () =>
      hasFaults
        ? call<Page<FaultRow>>("catalog.fault-code:list", { limit: 1000 })
        : Promise.resolve({ rows: [], total: 0 } as Page<FaultRow>),
    [round]
  );
  const brandName = (brand: string | null): string =>
    brand === null
      ? "Bütün markalar"
      : (brands.data?.rows.find((each) => each.id === brand)?.name ?? "–");
  const saveBrand = useCellSave("catalog.brand", brands.reload);
  const saveFault = useCellSave("catalog.fault-code", faults.reload);
  const saved = (): void => {
    setBrandDialog(null);
    setFaultDialog(null);
    setRound((value) => value + 1);
  };
  return (
    <div className="hd-service-cards">
      <PanelAdd label="Yeni marka" onAdd={() => setBrandDialog({})} />
      <TableCard>
        <DataTable<Brand>
          label="Markalar"
          rows={brands.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setBrandDialog({ row })}
          emptyMessage="Henüz marka yok."
          columns={[
            {
              key: "name",
              label: "Marka",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            ...(hasWarranty
              ? [
                  {
                    key: "warranty",
                    label: "Garanti",
                    isNumeric: true,
                    render: (row: Brand) => `${String(row.warranty_months)} ay`,
                    edit: numberCell<Brand>({
                      min: 0,
                      max: 240,
                      suffix: "ay",
                      value: (row) => row.warranty_months,
                      onSave: (row, months) =>
                        months === null
                          ? "Süreyi yazın."
                          : saveBrand(row, { warranty_months: months }),
                    }),
                  },
                ]
              : []),
            ...(hasFaults
              ? [
                  {
                    key: "codes",
                    label: "Arıza kodu",
                    isNumeric: true,
                    readOnly: "computed" as const,
                    render: (row: Brand) =>
                      String(
                        (faults.data?.rows ?? []).filter(
                          (fault) => fault.brand === row.id
                        ).length
                      ),
                  },
                ]
              : []),
          ]}
        />
      </TableCard>
      {hasFaults ? (
        <TableCard
          title="Arıza kodları"
          toolbar={
            <Button
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => setFaultDialog({})}
            >
              Yeni arıza kodu
            </Button>
          }
        >
          <DataTable<FaultRow>
            label="Arıza kodları"
            rows={faults.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => setFaultDialog({ row })}
            emptyMessage="Henüz arıza kodu yok."
            columns={[
              {
                key: "brand",
                label: "Marka",
                render: (row) => brandName(row.brand),
                edit: selectCell({
                  options: [
                    { value: ALL_BRANDS, label: "Bütün markalar" },
                    ...(brands.data?.rows ?? []).map((each) => ({
                      value: each.id,
                      label: each.name,
                    })),
                  ],
                  value: (row) => row.brand ?? ALL_BRANDS,
                  onSave: (row, brand) =>
                    saveFault(row, {
                      brand: brand === ALL_BRANDS ? null : brand,
                    }),
                }),
              },
              {
                key: "code",
                label: "Kod",
                isAlwaysVisible: true,
                render: (row) => row.code,
              },
              {
                key: "description",
                isWrapped: true,
                className: "hd-service-words",
                label: "Açıklama",
                render: (row) => row.description,
                edit: textCell({
                  value: (row) => row.description,
                  onSave: (row, description) => saveFault(row, { description }),
                }),
              },
            ]}
          />
        </TableCard>
      ) : null}
      {brandDialog === null ? null : (
        <ServiceRecordDialog
          record="brand"
          fields={hasWarranty ? ["name", "warranty_months"] : ["name"]}
          // Without the warranty module a brand keeps the legal two years (6502 m.56).
          initial={{ warranty_months: 24 }}

          {...(brandDialog.row === undefined ? {} : { row: brandDialog.row })}
          title={
            brandDialog.row === undefined ? "Yeni marka" : brandDialog.row.name
          }
          onClose={() => setBrandDialog(null)}
          onSaved={saved}
        />
      )}
      {faultDialog === null ? null : (
        <ServiceRecordDialog
          record="fault_code"
          fields={["brand", "code", "description", "causes"]}
          {...(faultDialog.row === undefined ? {} : { row: faultDialog.row })}
          title={
            faultDialog.row === undefined
              ? "Yeni arıza kodu"
              : `Arıza kodu · ${faultDialog.row.code}`
          }
          onClose={() => setFaultDialog(null)}
          onSaved={saved}
        />
      )}
    </div>
  );
};

/**
 * A work order's Arıza kodu (the `faults` module) on its card, in one line: the code the technician
 * found and what it means, "Arıza kodu seç" to choose it from the library.
 */
const WorkOrderFault = ({
  workOrder,
  isLocked,
}: {
  readonly workOrder: string;
  readonly isLocked: boolean;
}): ReactElement => {
  const { call } = useService();
  const [round, setRound] = useState(0);
  const [isChoosing, setChoosing] = useState(false);
  const load = useLoad(
    () =>
      call<{ faultCode: Fault | null }>("workorder.fault.get", { workOrder }),
    [workOrder, round]
  );
  const fault = load.data?.faultCode ?? null;
  return (
    <>
      <FormGridItem span={isLocked ? 12 : 6}>
        <ReadOnlyValue
          label="Arıza kodu"
          value={
            fault === null
              ? "Seçilmedi."
              : fault.causes.length === 0
                ? faultText(fault)
                : `${faultText(fault)} Olası nedenler: ${fault.causes.join(", ")}.`
          }
        />
      </FormGridItem>
      {isLocked ? null : (
        <FormGridItem span={6}>
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() => setChoosing(true)}
          >
            Arıza kodu seç
          </Button>
        </FormGridItem>
      )}
      {isChoosing ? (
        <FaultCodeDialog
          workOrder={workOrder}
          current={fault}
          read={load}
          onClose={() => setChoosing(false)}
          onSaved={() => {
            setChoosing(false);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

/** Arıza kodu seç (FormDialog 480): the library searched by brand, code or words. */
const FaultCodeDialog = ({
  workOrder,
  current,
  read,
  onClose,
  onSaved,
}: {
  readonly workOrder: string;
  readonly current: Fault | null;
  /** The read `current` comes of. */
  readonly read: Load<unknown>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  // The job's own code until another is chosen or it is cleared.
  const [pick, setPick] = useState<{ readonly id: string | null }>();
  const chosen = pick === undefined ? (current?.id ?? null) : pick.id;
  const [results, setResults] = useState<readonly Fault[]>([]);
  const found =
    current === null || results.some((fault) => fault.id === current.id)
      ? results
      : [current, ...results];
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const asking = useSearch<readonly Fault[]>();
  const search = (text: string): void => {
    asking.run(
      call<readonly Fault[]>("catalog.faultCode.search", {
        search: text,
        limit: 50,
      }),
      (rows) => setResults(rows ?? [])
    );
  };
  const picked = found.find((fault) => fault.id === chosen) ?? null;
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("workorder.fault.set", { workOrder, faultCode: chosen });
      toast.success(
        chosen === null ? "Arıza kodu kaldırıldı." : "Arıza kodu kaydedildi."
      );
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Arıza kodu seç"
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[read]}
      testId="fault-code-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Arıza kodu"
            {...(picked === null || picked.causes.length === 0
              ? {}
              : { hint: `Olası nedenler: ${picked.causes.join(", ")}.` })}
          >
            {(props) => (
              <Combobox<string>
                id={props.id}
                label="Arıza kodu"
                options={found.map((fault) => ({
                  value: fault.id,
                  label: fault.description,
                  description: [fault.brand?.name, `kod ${fault.code}`]
                    .filter(Boolean)
                    .join(", "),
                }))}
                value={chosen}
                onChange={(id) => setPick({ id })}
                onSearch={search}
                isLoading={asking.isLoading}
                labels={{
                  placeholder: "Marka, kod ya da arızayı yazın",
                  searchPlaceholder: "Marka, kod ya da arıza",
                  emptyMessage: "Bulunamadı.",
                  clearLabel: "Seçimi kaldır",
                }}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { FaultCodesSection, WorkOrderFault };
