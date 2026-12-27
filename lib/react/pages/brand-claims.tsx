import { findsText } from "@handijitcom/engine-service-and-work-order";
import {
  TableCard,
  WriteFormDialog,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  Select,
  StatusBadge,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  Reference,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import type { Load } from "../kit";

/** A brand's claim of a warranty job (`warranty.brandClaim.list`). */
type Claim = {
  readonly id: string;
  readonly brand: { readonly id: string; readonly name: string };
  readonly workOrder: { readonly id: string; readonly code: string };
  readonly completedOn: string;
  readonly customer: { readonly id: string; readonly name: string };
  readonly device: string;
  readonly amount: number;
  readonly status: string;
};

type Claims = {
  readonly rows: readonly Claim[];
  readonly total: number;
  readonly brands: readonly { readonly id: string; readonly name: string }[];
};

/** A claim's state in the screens' tones (ux/service-and-work-order.md 3, "Marka hakedişi"). */
const CLAIM_STATES: Readonly<
  Record<
    string,
    { label: string; tone: "warning" | "info" | "success" | "danger" }
  >
> = {
  ready: { label: "Bildirime hazır", tone: "warning" },
  reported: { label: "Bildirildi", tone: "info" },
  paid: { label: "Ödendi", tone: "success" },
  rejected: { label: "Reddedildi", tone: "danger" },
};

/** A claim written and not reported yet. */
const READY = { label: "Bildirime hazır", tone: "warning" as const };

/**
 * Kasa ve faturalar > Marka hakedişi: a month's warranty jobs by brand, the brand's list printed
 * and written to Excel for its portal, and the month's ready claims marked reported. The month
 * stands at the title's right (`actions`), in sight with no claim too, and the brand beside it once
 * the month has one to choose; the page's search
 * finds a claim by its customer or its number.
 */
const useBrandClaims = ({
  isRead,
  round,
  search,
  onChanged,
}: {
  readonly isRead: boolean;
  readonly round: number;
  readonly search: string;
  readonly onChanged: () => void;
}): {
  readonly load: Load<Claims>;
  /** The rows shown: the brand's, the search's. */
  readonly rows: readonly Claim[];
  readonly actions: ReactElement;
  readonly view: ReactElement;
} => {
  const { call, print, excel, term } = useService();
  const open = useOpen();
  const [month, setMonth] = useState(() => todayIso().slice(0, 7));
  const [brand, setBrand] = useState<string | null>(null);
  const load = useLoad(
    () =>
      isRead
        ? call<Claims>("warranty.brandClaim.list", { period: month })
        : Promise.resolve(null as unknown as Claims),
    [isRead, month, round]
  );
  const brands = load.data?.brands ?? [];
  const shown = brand ?? brands[0]?.id ?? null;
  const rows = (load.data?.rows ?? []).filter(
    (row) =>
      (shown === null || row.brand.id === shown) &&
      findsText([row.customer.name, row.workOrder.code], search)
  );
  const ready = rows.filter((row) => row.status === "ready");
  const markReported = async (): Promise<void> => {
    try {
      await call("warranty.brandClaim.reported", {
        ids: ready.map((row) => row.id),
      });
      toast.success(
        `${String(ready.length)} iş markaya bildirildi olarak işaretlendi.`
      );
      onChanged();
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  const actions = (
    <div className="hd-service-filters">
      <Input
        aria-label="Ay"
        type="month"
        value={month}
        onChange={(event) => setMonth(event.target.value)}
        size="sm"
      />
      {brands.length > 0 && (
        <Select<string>
          label="Marka"
          options={brands.map((each) => ({
            value: each.id,
            label: each.name,
          }))}
          value={shown}
          onChange={setBrand}
          size="sm"
        />
      )}
    </div>
  );
  const view = (
    <>
      <TableCard
        toolbar={
          <>
            <WriteButton
              isWrite={false}
              type="button"
              variant={UIVariant.SECONDARY}
              disabled={shown === null}
              disabledReason="Bu ay hakedişi olan marka yok."
              onClick={async () => {
                if (shown !== null)
                  await print({
                    output: "brand-claims",
                    record: shown,
                    params: { period: month },
                  });
              }}
            >
              Dökümü yazdır
            </WriteButton>
            <WriteButton
              isWrite={false}
              type="button"
              variant={UIVariant.SECONDARY}
              disabled={shown === null}
              disabledReason="Bu ay hakedişi olan marka yok."
              onClick={async () => {
                if (shown !== null)
                  await excel({
                    output: "brand-claims",
                    record: shown,
                    params: { period: month },
                  });
              }}
            >
              Excel&apos;e aktar
            </WriteButton>
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              disabled={ready.length === 0}
              disabledReason="Bildirime hazır iş yok."
              onClick={() => markReported()}
            >
              Bildirildi olarak işaretle
            </WriteButton>
          </>
        }
      >
        <DataTable<Claim>
          label="Marka hakedişi"
          rows={rows}
          getRowKey={(row) => row.id}
          columns={[
            {
              key: "order",
              label: term("workOrder"),
              isAlwaysVisible: true,
              render: (row) => (
                <Reference
                  text={row.workOrder.code}
                  onOpen={open("work-order", row.workOrder.id)}
                />
              ),
            },
            {
              key: "day",
              label: "Tamamlanma",
              render: (row) => formatDate(row.completedOn),
            },
            {
              key: "customer",
              label: "Müşteri",
              render: (row) => (
                <Reference
                  text={row.customer.name}
                  onOpen={open("customer", row.customer.id)}
                />
              ),
            },
            {
              key: "device",
              label: term("object"),
              render: (row) => row.device || "–",
            },
            {
              key: "amount",
              label: "Tutar (KDV hariç)",
              isMoney: true,
              readOnly: "final",
              isAlwaysVisible: true,
              render: (row) => formatMoney(row.amount),
            },
            {
              key: "status",
              label: "Durum",
              isAlwaysVisible: true,
              render: (row) => {
                const state = CLAIM_STATES[row.status] ?? READY;
                return (
                  <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                );
              },
            },
          ]}
        />
      </TableCard>
    </>
  );
  return { load, rows, actions, view };
};

export { useBrandClaims };

/** A brand of the catalog (`catalog.brand:list`). */
type Brand = { readonly id: string; readonly name: string };

/** A work order's warranty as suggested (`warranty.suggest`). */
type Suggestion = {
  readonly brand: {
    readonly id: string;
    readonly name: string;
    readonly months: number;
  } | null;
  readonly since: string | null;
  readonly endsOn: string | null;
  /** The day is written on the device's card. */
  readonly isWritten: boolean;
  readonly isCovered: boolean;
};

/**
 * Garantili yap (FormDialog 480): the brand whose warranty the job is done under, suggested from
 * the device (its brand and its installation or sale day plus the brand's months).
 */
const WarrantyDialog = ({
  workOrder,
  version,
  onClose,
  onDone,
}: {
  readonly workOrder: string;
  readonly version: number;
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const [brand, setBrand] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const load = useLoad(
    () =>
      Promise.all([
        call<{ rows: readonly Brand[] }>("catalog.brand:list", { limit: 500 }),
        call<Suggestion>("warranty.suggest", { workOrder }),
      ]),
    [workOrder]
  );
  const [brands, suggestion] = load.data ?? [null, null];
  const chosen = brand ?? suggestion?.brand?.id ?? null;
  const hint =
    suggestion !== null && suggestion.isWritten && suggestion.endsOn !== null
      ? suggestion.isCovered
        ? `Garanti ${formatDate(suggestion.endsOn)} gününe kadar sürüyor (cihaz kartında yazılı).`
        : `Garanti ${formatDate(suggestion.endsOn)} günü bitti (cihaz kartında yazılı).`
      : suggestion === null || suggestion.brand === null
        ? "Cihazın markası listede yok; markayı seçin."
        : suggestion.endsOn === null
          ? `${suggestion.brand.name} garantisi ${String(suggestion.brand.months)} aydır; cihazın kurulum ya da satış günü yazılı değil.`
          : suggestion.isCovered
            ? `Garanti ${formatDate(suggestion.endsOn)} gününe kadar sürüyor (${suggestion.brand.name}, ${String(suggestion.brand.months)} ay).`
            : `Garanti ${formatDate(suggestion.endsOn)} günü bitti (${suggestion.brand.name}, ${String(suggestion.brand.months)} ay).`;
  const submit = async (): Promise<void> => {
    if (chosen === null) {
      setError("Bir marka seçin.");
      return;
    }
    setSaving(true);
    try {
      await call("warranty.coverage.set", {
        workOrder,
        version,
        brand: chosen,
      });
      toast.success("Garantili iş olarak işaretlendi.");
      onDone();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Garantili yap"
      submitLabel="Garantili yap"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[load]}
      testId="warranty-set"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Marka"
            isRequired
            {...(load.data === null ? {} : { hint })}
          >
            {(props) => (
              <Select<string>
                id={props.id}
                label="Marka"
                placeholder="Seçin"
                options={(brands?.rows ?? []).map((each) => ({
                  value: each.id,
                  label: each.name,
                }))}
                value={chosen}
                onChange={setBrand}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { WarrantyDialog };
