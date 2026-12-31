import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  ChipGroup,
  Combobox,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  MoneyInput,
  toast,
} from "@handijitcom/ui";
import { modelKey } from "@handijitcom/engine-service-and-work-order";
import type { QualityClass } from "@handijitcom/engine-service-and-work-order";
import { numberCell, selectCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, useService, WholeNumberInput } from "../kit";
import type { Page } from "../kit";
import { useSearch } from "../use-search";
import { classLabel, supportDaysOf, supportDaysText } from "../quality";
import type { Part, Service } from "./services";
import { priceColumn, toKurus, toPrice4, useServiceSave } from "./services";
import { rateOf, rateText, VAT_PROBLEM, VatField } from "./vat-field";

/**
 * A model price (Model fiyatları, `ux/service-and-work-order.md` section 1.3): a repair priced for
 * one device model, a card of the catalog with the model and its part's quality class
 * (`catalog.service.*`).
 */
type ModelPrice = Service & {
  readonly model: string | null;
  readonly qualityClass: string | null;
  readonly supportDays: number | null;
};

/**
 * Parça ve stok > Model fiyatları: each repair's price by device model, its part's quality class
 * and its support period; a row opens the price to change it (its own page for a price
 * with parts).
 */
const ModelPricesTable = ({
  rows,
  classes,
  onOpen,
  reload,
}: {
  readonly rows: readonly ModelPrice[];
  readonly classes: readonly QualityClass[];
  readonly onOpen: (row: ModelPrice) => void;
  readonly reload: () => void;
}): ReactElement => {
  const save = useServiceSave(reload);
  return (
    <DataTable<ModelPrice>
      label="Model fiyatları"
      // By model, then by repair (a model's prices together); a price for any model last.
      rows={[...rows].sort(
        (a, b) =>
          (a.model ?? "\uffff").localeCompare(b.model ?? "\uffff", "tr") ||
          a.name.localeCompare(b.name, "tr")
      )}
      getRowKey={(row) => row.id}
      onRowActivate={onOpen}
      columns={[
        {
          key: "model",
          label: "Model",
          isAlwaysVisible: true,
          render: (row) => row.model ?? "Bütün modeller",
          edit: textCell({
            maxLength: 80,
            value: (row) => row.model ?? "",
            onSave: (row, model) => save(row, { model: model || null }),
          }),
        },
        {
          key: "name",
          label: "Onarım",
          isAlwaysVisible: true,
          render: (row) => row.name,
        },
        {
          key: "class",
          label: "Kalite sınıfı",
          render: (row) => classLabel(classes, row.qualityClass),
          edit: selectCell({
            options: classes.map((each) => ({
              value: each.code,
              label: each.label,
            })),
            value: (row) => row.qualityClass,
            onSave: (row, qualityClass) => save(row, { qualityClass }),
          }),
        },
        {
          key: "support",
          label: "Destek süresi",
          isNumeric: true,
          render: (row) =>
            supportDaysText(
              supportDaysOf(classes, row.qualityClass, row.supportDays)
            ),
          // Left empty, the class's own period.
          edit: numberCell({
            min: 0,
            max: 36_500,
            suffix: "gün",
            value: (row) =>
              supportDaysOf(classes, row.qualityClass, row.supportDays),
            onSave: (row, supportDays) => save(row, { supportDays }),
          }),
        },
        priceColumn(save),
      ]}
    />
  );
};

/**
 * Model fiyatı ekle / a model price (FormDialog 640): the model, the repair, its part's quality
 * class (chips), the price with VAT, the support period (empty: the class's) and the VAT rate
 * under Diğer bilgiler.
 */
const ModelPriceDialog = ({
  price,
  classes,
  others,
  onClose,
  onSaved,
}: {
  readonly price?: ModelPrice;
  /** The prices already kept: the same model, repair and class is one price. */
  readonly others: readonly ModelPrice[];
  readonly classes: readonly QualityClass[];
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, term, lower } = useService();
  const [model, setModel] = useState(price?.model ?? "");
  const [name, setName] = useState(price?.name ?? "");
  const [picked, setPicked] = useState<{ readonly code: string | null }>();
  const qualityClass =
    picked === undefined
      ? (price?.qualityClass ?? classes[0]?.code ?? null)
      : picked.code;
  const [amount, setAmount] = useState<number | null>(
    price === undefined ? null : toKurus(price.price)
  );
  const [vat, setVat] = useState(rateText(price?.vatRate));
  const [days, setDays] = useState(
    price?.supportDays === null || price?.supportDays === undefined
      ? ""
      : String(price.supportDays)
  );
  const [exemption, setExemption] = useState(price?.exemption ?? null);
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const own = price?.parts.find((part) => !part.isGone);
  const [part, setPart] = useState<string | null>(own?.product ?? null);
  const [found, setFound] = useState<readonly Part[]>([]);
  const partSearch = useSearch<Page<Part>>();
  const searchParts = (text: string): void =>
    partSearch.run(
      call<Page<Part>>("catalog.product:list", {
        ...(text === "" ? {} : { search: text }),
        filters: { kind: ["stock"] },
        limit: 30,
      }),
      (page) => {
        if (page !== null) setFound(page.rows);
      }
    );
  useEffect(() => searchParts(""), []); // eslint-disable-line react-hooks/exhaustive-deps -- once
  const same = others.find(
    (each) =>
      each.id !== price?.id &&
      modelKey(each.name) === modelKey(name) &&
      modelKey(each.model ?? "") === modelKey(model) &&
      each.qualityClass === qualityClass
  );
  const isPartChanged = part !== (own?.product ?? null);
  const classDays =
    classes.find((each) => each.code === qualityClass)?.supportDays ?? null;
  const submit = async (): Promise<void> => {
    const vatRate = rateOf(vat);
    const found = {
      ...(model.trim() === ""
        ? { model: "Modeli yazın (ör. iPhone 13)." }
        : {}),
      ...(name.trim() === ""
        ? { name: "Onarımı yazın (ör. Ekran değişimi)." }
        : same === undefined
          ? {}
          : {
              name: `Bu onarımın fiyatı kayıtlı: ${formatMoney(toKurus(same.price))}. Listede satırına basıp değiştirin.`,
            }),
      ...(amount === null ? { price: "Fiyatı yazın." } : {}),
      ...(vatRate === undefined ? { vat: VAT_PROBLEM } : {}),
    };
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      await call<string>("catalog.service.save", {
        ...(price === undefined
          ? {}
          : { id: price.id, version: price.version }),
        name: name.trim(),
        model: model.trim(),
        qualityClass,
        supportDays: days.trim() === "" ? null : Number(days.trim()),
        price: toPrice4(amount as number),
        vatRate,
        exemption,
        // A price keeps what the card had besides (its work type, hours, parts and words).
        ...(price === undefined
          ? {}
          : {
              workType: price.workType,
              workHours: price.workHours,
              description: price.description,
            }),
        // Its part comes along in the price: it leaves the stock and asks for no money of its own.
        ...(isPartChanged
          ? {
              isPackage: true,
              parts: part === null ? [] : [{ product: part, quantity: 10_000 }],
            }
          : {}),
      });
      toast.success("Model fiyatı kaydedildi.");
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
      title={
        price === undefined
          ? "Model fiyatı ekle"
          : [price.name, price.model].filter(Boolean).join(" · ")
      }
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        model !== (price?.model ?? "") ||
        name !== (price?.name ?? "") ||
        isPartChanged ||
        (price === undefined
          ? amount !== null
          : amount !== toKurus(price.price))
      }
      error={error}
      size="standard"
      testId="model-price-dialog"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field label="Model" error={errors.model} isRequired>
            {(props) => (
              <Input
                {...props}
                autoComplete="off"
                placeholder="iPhone 13"
                value={model}
                onChange={(event) => setModel(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Onarım" error={errors.name} isRequired>
            {(props) => (
              <Input
                {...props}
                autoComplete="off"
                placeholder="Ekran değişimi"
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Kalite sınıfı">
            {(props) => (
              <ChipGroup
                id={props.id}
                label="Kalite sınıfı"
                options={classes.map((each) => ({
                  value: each.code,
                  label: each.label,
                }))}
                value={qualityClass}
                onChange={(code) => {
                  // Pressing the chosen one again takes nothing away.
                  if (code !== null) setPicked({ code });
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Fiyat" error={errors.price} isRequired>
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={amount}
                onChange={setAmount}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Destek süresi (gün)"
            hint={
              classDays === null
                ? "Boş bırakılırsa destek süresi yazılmaz."
                : `Boş bırakılırsa sınıfın süresi: ${String(classDays)} gün.`
            }
          >
            {(props) => (
              <WholeNumberInput {...props} value={days} onChange={setDays} />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label={`Stoktan düşecek ${lower("part")}`}
            hint={`Fiyata dahildir; bu fiyat işe eklenince ${lower("part")} da gelir ve stoktan düşer.`}
          >
            {(props) => (
              <Combobox<string>
                id={props.id}
                label={`Stoktan düşecek ${lower("part")}`}
                options={[
                  ...(own === undefined ||
                  found.some(({ id }) => id === own.product)
                    ? []
                    : [{ id: own.product, code: own.code, name: own.name }]),
                  ...found,
                ].map((each) => ({
                  value: each.id,
                  label: each.name,
                  description: each.code,
                }))}
                value={part}
                onChange={setPart}
                onSearch={searchParts}
                isLoading={partSearch.isLoading}
                labels={{
                  placeholder: `${term("part")} seçin`,
                  searchPlaceholder: "Ad ya da kodla arayın",
                  emptyMessage: "Bulunamadı.",
                  clearLabel: "Seçimi kaldır",
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <VatField
            value={vat}
            onChange={setVat}
            exemption={exemption}
            onExemption={setExemption}
            taken={price?.vat}
            error={errors.vat}
          />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { ModelPrice };
export { ModelPriceDialog, ModelPricesTable };
