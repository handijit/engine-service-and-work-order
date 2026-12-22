import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  formatPct,
  formatQuantity,
  parsePct,
  parsePrice,
  parseQuantity,
} from "@handijitcom/app-kit";
import {
  Alert,
  Button,
  Checkbox,
  ChipGroup,
  Combobox,
  ConfirmDialog,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  ReadOnlyValue,
  SegmentedControl,
  Select,
  Textarea,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { IntakeField } from "@handijitcom/engine-service-and-work-order";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { grossKurusOf, LINE_PRICE_LABELS } from "../line-price";
import {
  classLabel,
  supportDaysOf,
  supportDaysText,
  useQualityClasses,
} from "../quality";
import {
  fieldError,
  sayError,
  todayIso,
  useService,
  WholeNumberInput,
} from "../kit";
import { useSearch } from "../use-search";
import type { Page } from "../kit";
import { CollectFor } from "./account";

/** A work order line as `workorder.line.list` answers it. */
type Line = {
  readonly id: string;
  readonly version: number;
  readonly kind: string;
  readonly description: string;
  readonly itemId: string | null;
  /** The part's card (its page); null for labour and free text. */
  readonly productId: string | null;
  /** Set on a part line of a card that keeps stock. */
  readonly warehouseId: string | null;
  /** "Stoktan düş" (ux/oto-servis.md 1.4). */
  readonly deductStock: boolean;
  readonly employeeId: string | null;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly vatRate: number;
  readonly approvalStatus: string;
  readonly net: number;
  /** What its montaj paketi includes of a part line (`Qty4`); null for a line of none. */
  readonly included?: number | null;
};

/** A stocked part line's stock as `parts.line.stockOptions` answers it. */
type StockOptions = {
  readonly tracking: "none" | "serial" | "lot";
  readonly warehouse: string;
  readonly serialNo: string | null;
  readonly warehouses: readonly {
    id: string;
    name: string;
    available: number;
  }[];
  readonly serials: readonly { serialNo: string; location: string | null }[];
  readonly sources: readonly {
    lot: string | null;
    expiresOn: string | null;
    location: string | null;
    quantity: number;
  }[];
  readonly missing: number;
};

/**
 * The kinds a counter adds (ux/oto-servis.md 1.6): İşçilik and Parça; the external service is a
 * transition's. A Hizmet line of an older file reads as İşçilik (engine 10 migrates it).
 */
const KINDS = [
  { value: "labour", label: "İşçilik" },
  { value: "part", label: "Parça" },
] as const;

/** The card kinds that keep no stock (domain-product's `STOCKLESS_KINDS`). */
const STOCKLESS = new Set(["service", "labor"]);

/**
 * A service of Hizmetler as Kalem ekle offers it (`catalog.service.list`, ux/oto-servis.md 1.11).
 */
type ServiceOption = {
  readonly id: string;
  readonly name: string;
  readonly workTypeName: string | null;
  /** With VAT (`Price4`). */
  readonly price: number;
  readonly vatRate: number;
  readonly description: string;
  /** A montaj paketi: its parts come at no price, what is used beyond them is charged. */
  readonly isPackage: boolean;
  readonly parts: readonly {
    readonly name: string;
    readonly quantity: number;
  }[];
  /** A model price's device model and its part's quality class (Model fiyatları). */
  readonly model?: string | null;
  readonly qualityClass?: string | null;
  readonly supportDays?: number | null;
};

/** A price with VAT as a line's net price (`Price4`): the line adds its VAT. */
const netPrice = (gross: number, vatRate: number): number =>
  Math.round((gross * 10_000) / (10_000 + vatRate));

/**
 * A labour line, a Hizmet line of an older file among them (read as İşçilik, ux/oto-servis.md
 * 1.6).
 */
const isLabourLine = (line: Line): boolean =>
  line.kind === "labour" || line.kind === "service";

/** An amount typed as people write it ("1.250,50") as kuruş × 100 (`Price4`). */
const priceText = (price: number): string =>
  formatMoney(Math.round(price / 100)).replace(/\s*TL$/, "");

type Product = {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  /** domain-product's kind: a service and labour keep no stock. */
  readonly kind: string;
  /** What the shop holds (`Qty4`); null for a card that keeps no stock. */
  readonly on_hand: number | null;
  readonly sale_price: number | null;
  readonly vat_rate: number | null;
};

/**
 * Kalem ekle / Kalemi düzenle (FormDialog 640), ux/oto-servis.md 1.6: İşçilik asks for the işçilik
 * ücreti, the usta who did it and "Yapılan işler" (the line is one job: quantity 1, the fee its
 * price; the usta's prim computes from it); Parça for the part from the list or none, its
 * description, quantity, unit price and VAT (the list's when left empty); a part of a card that
 * keeps stock has "Stoktan düş" (ux/oto-servis.md 1.4, on for a new line), its only trace. Adding a
 * part the shop does not hold changes no state: the dialog only says so (ux/oto-servis.md 1.7). A
 * line already added is changed here, or deleted.
 */
const LineDialog = ({
  workOrder,
  device,
  line,
  kind: newKind = "labour",
  onClose,
  onSaved,
}: {
  readonly workOrder: string;
  /** The work order's object as named ("Apple iPhone 13"): its model's prices come first. */
  readonly device?: string;
  /** The line to change; none: a new one. */
  readonly line?: Line;
  /** A new line's kind (Saha dönüşü's Parça opens a part line); default İşçilik. */
  readonly kind?: "labour" | "part";
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, term, profile, lower } = useService();
  // A phone repair's model prices (Model fiyatları): each one a repair of one model and class.
  const isModelPriced = profile.qualityClasses === true;
  const classes = useQualityClasses();
  const [kind, setKind] = useState<string>(
    line === undefined
      ? newKind
      : line.kind === "service"
        ? "labour"
        : line.kind
  );

  const isLabour = kind === "labour";
  const [product, setProduct] = useState<string | null>(line?.itemId ?? null);
  const [products, setProducts] = useState<readonly Product[]>([]);
  // The picked card, kept apart from the list a later search replaces.
  const [card, setCard] = useState<Product | null>(null);
  const [deductStock, setDeductStock] = useState(line?.deductStock ?? true);
  const [staff, setStaff] = useState<
    readonly { value: string; label: string }[]
  >([]);
  const [employee, setEmployee] = useState<string | null>(
    line?.employeeId ?? null
  );
  const [description, setDescription] = useState(line?.description ?? "");
  const [quantity, setQuantity] = useState(
    line === undefined ? "1" : formatQuantity(line.quantity as never, 2)
  );
  // A labour line's fee is its whole amount (one job); a part's price is a unit's.
  const [price, setPrice] = useState(
    line === undefined
      ? ""
      : isLabourLine(line)
        ? priceText(Math.round((line.unitPrice * line.quantity) / 10_000))
        : priceText(line.unitPrice)
  );
  const [vat, setVat] = useState(
    line === undefined
      ? "20"
      : formatPct(line.vatRate as never).replace("%", "")
  );
  const [error, setError] = useState<unknown>(null);
  // ux/oto-servis.md 1.11: the service picked for a new labour line (its values fill the line; the
  // line's own edits never change the service), and the text typed when none was picked (a free
  // line).
  const [services, setServices] = useState<readonly ServiceOption[]>([]);
  const [service, setService] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const serviceSearch = useSearch<Page<ServiceOption>>();
  const loadServices = (text: string): void => {
    serviceSearch.run(
      call<Page<ServiceOption>>("catalog.service.list", {
        ...(text === "" ? {} : { search: text }),
        ...(device === undefined || device === "" ? {} : { device }),
      }),
      (page) => setServices(page?.rows ?? [])
    );
  };
  const searchServices = (text: string): void => {
    setTyped(text);
    loadServices(text);
  };

  useEffect(() => {
    if (line === undefined) loadServices("");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once
  const pickService = (picked: string | null): void => {
    setService(picked);
    const chosen = services.find((each) => each.id === picked);
    if (chosen === undefined) return;
    setPrice(priceText(netPrice(chosen.price, chosen.vatRate)));
    setVat(formatPct(chosen.vatRate as never).replace("%", ""));
    setDescription(
      chosen.description.trim() === "" ? chosen.name : chosen.description
    );
    setMissing({});
  };
  const pickedService = services.find((each) => each.id === service);
  // The price with its VAT under the price (a line's price is without it; a Hizmet's with it).
  const gross = grossKurusOf(price, vat);
  const withVatHint =
    gross === null ? undefined : `KDV dahil ${formatMoney(gross)}`;
  // A labour line's own missing fields, said under them before anything is saved.
  const [missing, setMissing] = useState<Readonly<Record<string, string>>>({});
  const [isSaving, setSaving] = useState(false);
  const [isAskingRemove, setAskingRemove] = useState(false);
  // A stocked part's warehouse and serial (`parts.line.stockOptions`).
  const [stock, setStock] = useState<StockOptions | null>(null);
  const [warehouse, setWarehouse] = useState<string | null>(null);
  const [serial, setSerial] = useState<string | null>(null);
  useEffect(() => {
    if (
      line === undefined ||
      line.kind !== "part" ||
      line.itemId === null ||
      !line.deductStock
    )
      return;
    void call<StockOptions>("parts.line.stockOptions", { line: line.id }).then(
      (found) => {
        setStock(found);
        setWarehouse(found.warehouse);
        setSerial(found.serialNo);
      },
      () => setStock(null)
    );
  }, [call, line]);
  const productSearch = useSearch<Page<Product>>();
  const search = (text: string): void => {
    productSearch.run(
      call<Page<Product>>("catalog.product:list", {
        ...(text === "" ? {} : { search: text }),
        filters: { kind: ["stock"] },
        limit: 30,
      }),
      (page) => setProducts(page?.rows ?? [])
    );
  };
  useEffect(() => search(""), []); // eslint-disable-line react-hooks/exhaustive-deps -- once
  useEffect(() => {
    void call<Page<{ id: string; name: string }>>("staff.employee:list", {
      limit: 200,
    }).then(
      (page) =>
        setStaff(page.rows.map((row) => ({ value: row.id, label: row.name }))),
      () => setStaff([])
    );
  }, [call]);
  const chosen = products.find((each) => each.id === product);
  /** A part line of a card that keeps stock: the only lines "Stoktan düş" is shown on. */
  const isStockedPart =
    line === undefined
      ? kind === "part" && card !== null && !STOCKLESS.has(card.kind)
      : line.kind === "part" &&
        line.itemId !== null &&
        line.warehouseId !== null;
  const deducts = !isStockedPart || deductStock;
  // ux/oto-servis.md 1.7: a new part line asks for more than the shop holds (the dialog says so,
  // nothing else).
  const wanted = parseQuantity(quantity);
  const isShort =
    card !== null &&
    card.on_hand !== null &&
    wanted !== null &&
    card.on_hand < wanted;
  const pick = (id: string | null): void => {
    setProduct(id);
    const card = products.find((each) => each.id === id);
    setCard(card ?? null);
    if (card === undefined) return;
    // A card from the list is a part: the line is a part line (its stock follows).
    setKind("part");
    if (description.trim() === "") setDescription(card.name);
    if (card.sale_price !== null) setPrice(priceText(card.sale_price));
    if (card.vat_rate !== null)
      setVat(formatPct(card.vat_rate as never).replace("%", ""));
  };
  const problem = (field: string): string | undefined =>
    missing[field] ?? fieldError(error, field);
  /** The line's own fields, then its warehouse and its serial when they changed. */
  const saveLine = async (
    current: Line,
    fields: Readonly<Record<string, unknown>>
  ): Promise<void> => {
    const versionOf = async (): Promise<number> =>
      (
        (
          await call<{ lines: readonly Line[] }>("workorder.line.list", {
            workOrder,
          })
        ).lines.find((each) => each.id === current.id) as Line
      ).version;
    // Off, the line's warehouse and serial are the stock's business no more.
    const isMoved =
      deducts &&
      stock !== null &&
      warehouse !== null &&
      warehouse !== stock.warehouse;
    const isSerialChanged =
      deducts && stock !== null && serial !== stock.serialNo;
    // A serial belongs to its warehouse: it is let go before the line moves.
    if (isMoved && stock.serialNo !== null)
      await call("parts.serial.assign", {
        line: current.id,
        version: current.version,
        serialNo: null,
      });
    await call("workorder.line.update", {
      id: current.id,
      version: await versionOf(),
      ...fields,
      ...(isMoved ? { warehouse } : {}),
    });
    if (isSerialChanged || (isMoved && serial !== null))
      await call("parts.serial.assign", {
        line: current.id,
        version: await versionOf(),
        serialNo: serial,
      });
  };
  const submit = async (): Promise<void> => {
    // A free labour line: what was typed in the service search is what was done.
    const done =
      isLabour && service === null && description.trim() === ""
        ? typed.trim()
        : description.trim();
    const qty = isLabour ? 10_000 : parseQuantity(quantity);
    const unitPrice = price.trim() === "" ? undefined : parsePrice(price);
    const vatRate = vat.trim() === "" ? undefined : parsePct(vat);
    if (isLabour && (done === "" || unitPrice === undefined)) {
      setError(null);
      setMissing({
        ...(done === "" ? { description: "Yapılan işleri yazın." } : {}),
        ...(unitPrice === undefined
          ? { unitPrice: "İşçilik ücretini yazın." }
          : {}),
      });
      return;
    }
    if (qty === null || qty <= 0 || unitPrice === null || vatRate === null) {
      setError(
        new Error(
          isLabour
            ? "İşçilik ücretini ve KDV oranını sayı olarak yazın."
            : "Miktarı, fiyatı ve KDV oranını sayı olarak yazın."
        )
      );
      return;
    }
    setMissing({});
    setSaving(true);
    try {
      const text = done;
      if (line === undefined && isLabour && service !== null) {
        const added = await call<{ skipped: string[]; short: string[] }>(
          "workorder.line.addService",
          {
            workOrder,
            service,
            description: text,
            ...(unitPrice === undefined ? {} : { unitPrice }),
            ...(vatRate === undefined ? {} : { vatRate }),
            ...(employee === null ? {} : { employee }),
          }
        );
        toast.success(
          isModelPriced
            ? "Kalem eklendi."
            : pickedService?.isPackage === true
              ? "Paket eklendi."
              : "Hizmet eklendi."
        );
        if (added.skipped.length > 0)
          toast.info(
            `Artık listede olmayan parça eklenmedi: ${added.skipped.join(", ")}.`
          );
        if (added.short.length > 0)
          toast.info(
            `Stokta olmayan parça: ${added.short.join(", ")}; sipariş edilecekler listesine eklendi. İşin durumu değişmez.`
          );
        onSaved();
        return;
      }
      if (line === undefined)
        await call("workorder.line.add", {
          workOrder,
          kind,
          quantity: qty,
          ...(product === null || isLabour ? {} : { product }),
          ...(employee === null || !isLabour ? {} : { employee }),
          ...(text === "" ? {} : { description: text }),
          ...(unitPrice === undefined ? {} : { unitPrice }),
          ...(vatRate === undefined ? {} : { vatRate }),
          ...(isStockedPart ? { deductStock } : {}),
        });
      else
        await saveLine(line, {
          description: text,
          quantity: qty,
          ...(unitPrice === undefined ? {} : { unitPrice }),
          ...(vatRate === undefined ? {} : { vatRate }),
          employee,
          ...(isStockedPart && deductStock !== line.deductStock
            ? { deductStock }
            : {}),
        });
      toast.success(
        line === undefined ? "Kalem eklendi." : "Kalem değiştirildi."
      );
      // ux/oto-servis.md 1.7: a part the shop does not hold changes no state; the user is only
      // told.
      if (line === undefined && isStockedPart && deductStock && isShort)
        toast.info(
          "Bu parça stokta yok; sipariş edilecekler listesine eklendi. İşi bekletmek için Parça bekliyor'a basın."
        );
      onSaved();
    } catch (cause) {
      setError(cause);
    } finally {
      setSaving(false);
    }
  };
  const remove = async (): Promise<void> => {
    if (line === undefined) return;
    try {
      const removed = await call<{ along: number }>("workorder.line.remove", {
        id: line.id,
        version: line.version,
      });
      // A package's line takes its parts' lines, a part line its surcharge.
      toast.success(
        removed.along === 0
          ? "Kalem silindi."
          : `Kalem ve bağlı ${String(removed.along)} kalem silindi.`
      );
      onSaved();
    } catch (cause) {
      setError(cause);
      setAskingRemove(false);
    }
  };
  const generalError =
    error === null
      ? null
      : (problem("description") ??
            problem("unitPrice") ??
            problem("vatRate")) === undefined
        ? error instanceof Error && !("code" in error)
          ? error.message
          : sayError(error)
        : null;
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={line === undefined ? "Kalem ekle" : "Kalemi düzenle"}
      submitLabel={line === undefined ? "Kalem ekle" : "Kaydet"}
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        description !== (line?.description ?? "") ||
        price !== (line === undefined ? "" : priceText(line.unitPrice)) ||
        warehouse !== (stock?.warehouse ?? null) ||
        serial !== (stock?.serialNo ?? null) ||
        deductStock !== (line?.deductStock ?? true)
      }
      error={generalError}
      size="standard"
      testId="line-dialog"
    >
      <FormGrid>
        {line === undefined ? (
          <FormGridItem span={12}>
            <Field label="Tür">
              {(props) => (
                <ChipGroup<string>
                  id={props.id}
                  label="Tür"
                  options={KINDS.map((each) => ({
                    value: each.value,
                    label: each.label,
                  }))}
                  value={kind}
                  onChange={(value) => {
                    setKind(value ?? "labour");
                    setMissing({});
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        ) : (
          <FormGridItem span={6}>
            <ReadOnlyValue
              label="Tür"
              value={
                isLabourLine(line)
                  ? "İşçilik"
                  : (KINDS.find((each) => each.value === line.kind)?.label ??
                    "Dış servis")
              }
            />
          </FormGridItem>
        )}
        {line === undefined && !isLabour ? (
          <FormGridItem span={12}>
            <Field
              label={`${term("product")} (listeden)`}
              hint="Listede yoksa boş bırakıp açıklamayı yazın."
            >
              {(props) => (
                <Combobox<string>
                  id={props.id}
                  label={`${term("product")} (listeden)`}
                  options={products.map((each) => ({
                    value: each.id,
                    label: each.name,
                    description: each.code,
                  }))}
                  value={product}
                  onChange={pick}
                  onSearch={search}
                  isLoading={productSearch.isLoading}
                  isClearable
                  labels={{
                    placeholder: "Listeden seçin",
                    searchPlaceholder: "Ad ya da kodla arayın",
                    emptyMessage: "Bulunamadı.",
                    clearLabel: "Seçimi kaldır",
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        {isLabour ? (
          <>
            {line === undefined ? (
              <FormGridItem span={12}>
                <Field
                  label={
                    isModelPriced
                      ? "Model fiyatı (listeden)"
                      : "Hizmet (listeden)"
                  }
                  hint={
                    pickedService === undefined
                      ? "Listede yoksa yazdığınız metin yapılan iş olur; ücreti siz yazarsınız."
                      : pickedService.parts.length === 0
                        ? isModelPriced &&
                          (pickedService.qualityClass ?? null) !== null
                          ? `${classLabel(classes, pickedService.qualityClass)} parça, destek süresi ${supportDaysText(
                              supportDaysOf(
                                classes,
                                pickedService.qualityClass,
                                pickedService.supportDays
                              )
                            )}. Değerler model fiyatından geldi; bu kalemde değiştirebilirsiniz.`
                          : "Değerler hizmetten geldi; bu kalemde değiştirebilirsiniz."
                        : `${pickedService.isPackage ? "Pakete dahil parçalar (ücretsiz eklenir)" : "Ayrıca eklenecek parçalar"}: ${pickedService.parts
                            .map(
                              (part) =>
                                `${part.name} × ${formatQuantity(part.quantity as never, 2)}`
                            )
                            .join(
                              ", "
                            )}${pickedService.isPackage ? ". Fazlası “Paket aşımı” ek ücreti olur." : ""}`
                  }
                >
                  {(props) => (
                    <Combobox<string>
                      id={props.id}
                      label={
                        isModelPriced
                          ? "Model fiyatı (listeden)"
                          : "Hizmet (listeden)"
                      }
                      options={services.map((each) => ({
                        value: each.id,
                        label:
                          isModelPriced && (each.model ?? null) !== null
                            ? `${each.name} · ${each.model as string}`
                            : each.name,
                        description: isModelPriced
                          ? [
                              (each.qualityClass ?? null) === null
                                ? null
                                : classLabel(classes, each.qualityClass),
                              formatMoney(Math.round(each.price / 100)),
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          : each.isPackage
                            ? `Montaj paketi · ${formatMoney(Math.round(each.price / 100))}`
                            : (each.workTypeName ??
                              formatMoney(Math.round(each.price / 100))),
                      }))}
                      value={service}
                      onChange={pickService}
                      onSearch={searchServices}
                      isLoading={serviceSearch.isLoading}
                      isClearable
                      labels={{
                        placeholder: isModelPriced
                          ? "Model fiyatı seçin ya da onarımı yazın"
                          : "Hizmet seçin ya da yazın",
                        searchPlaceholder: isModelPriced
                          ? "Model ya da onarımla arayın"
                          : "Hizmet adıyla arayın",
                        emptyMessage: isModelPriced
                          ? "Model fiyatı yok; yazdığınız metinle devam edin."
                          : "Hizmet yok; yazdığınız metinle devam edin.",
                        clearLabel: "Seçimi kaldır",
                      }}
                    />
                  )}
                </Field>
              </FormGridItem>
            ) : null}
            <FormGridItem span={6}>
              <Field
                label={LINE_PRICE_LABELS.labour}
                error={problem("unitPrice")}
                hint={withVatHint}
                isRequired
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={price}
                    onChange={(event) => setPrice(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={6}>
              <Field label={term("resource")}>
                {(props) => (
                  <Select<string>
                    id={props.id}
                    label={term("resource")}
                    placeholder="Seçilmedi"
                    options={staff.map((each) => ({
                      value: each.value,
                      label: each.label,
                    }))}
                    value={employee}
                    onChange={setEmployee}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={12}>
              <Field
                label="Yapılan işler"
                error={problem("description")}
                isRequired
              >
                {(props) => (
                  <Textarea
                    {...props}
                    rows={3}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={4}>
              <Field label="KDV oranı (%)" error={problem("vatRate")}>
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={vat}
                    onChange={(event) => setVat(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        ) : (
          <>
            <FormGridItem span={12}>
              <Field
                label="Açıklama"
                error={problem("description")}
                isRequired={chosen === undefined}
              >
                {(props) => (
                  <Input
                    {...props}
                    value={description}
                    onChange={(event) => setDescription(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={4}>
              <Field
                label="Miktar"
                error={problem("quantity")}
                {...(line?.included === null || line?.included === undefined
                  ? {}
                  : {
                      hint: `Pakete dahil: ${formatQuantity(line.included as never, 2)}; fazlası ek ücret olur.`,
                    })}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={quantity}
                    onChange={(event) => setQuantity(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={4}>
              <Field
                label={LINE_PRICE_LABELS.unit}
                error={problem("unitPrice")}
                hint={withVatHint}
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    placeholder="Listedeki fiyat"
                    value={price}
                    onChange={(event) => setPrice(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={4}>
              <Field label="KDV oranı (%)" error={problem("vatRate")}>
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={vat}
                    onChange={(event) => setVat(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        )}
        {line === undefined && isStockedPart && deductStock && isShort ? (
          <FormGridItem span={12}>
            <Alert tone="info">
              Bu parça stokta yok; eklenince sipariş edilecekler listesine
              girer. İşin durumu değişmez.
            </Alert>
          </FormGridItem>
        ) : null}
        {isStockedPart ? (
          <FormGridItem span={12}>
            <Checkbox
              label="Stoktan düş"
              checked={deductStock}
              onChange={(event) => setDeductStock(event.target.checked)}
              testId="line-deduct-stock"
            />
          </FormGridItem>
        ) : null}
        {stock === null || !deducts ? null : (
          <>
            <FormGridItem span={6}>
              <Field label="Depo">
                {(props) => (
                  <Select<string>
                    id={props.id}
                    label="Depo"
                    options={stock.warehouses.map((each) => ({
                      value: each.id,
                      label: `${each.name} · ${formatQuantity(each.available as never, 2)} var`,
                    }))}
                    value={warehouse}
                    onChange={setWarehouse}
                  />
                )}
              </Field>
            </FormGridItem>
            {stock.tracking === "serial" ? (
              <FormGridItem span={6}>
                <Field label="Seri no">
                  {(props) => (
                    <Select<string>
                      id={props.id}
                      label="Seri no"
                      placeholder={
                        stock.serials.length === 0 && stock.serialNo === null
                          ? "Bu depoda seri yok"
                          : "Seri seçin"
                      }
                      options={[
                        ...(stock.serialNo === null
                          ? []
                          : [{ value: stock.serialNo, label: stock.serialNo }]),
                        ...stock.serials.map((each) => ({
                          value: each.serialNo,
                          label:
                            each.location === null
                              ? each.serialNo
                              : `${each.serialNo} · ${each.location}`,
                        })),
                      ]}
                      value={serial}
                      onChange={setSerial}
                    />
                  )}
                </Field>
              </FormGridItem>
            ) : (
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label="Nereden"
                  value={
                    stock.missing > 0
                      ? `${formatQuantity(stock.missing as never, 2)} eksik; sipariş edilecekler listesinde`
                      : stock.sources
                          .map((each) =>
                            [
                              each.lot === null ? null : `Parti ${each.lot}`,
                              each.location,
                            ]
                              .filter(Boolean)
                              .join(" · ")
                          )
                          .filter((text) => text !== "")
                          .join(", ") || "Depodan"
                  }
                />
              </FormGridItem>
            )}
          </>
        )}
        {line === undefined ? null : (
          <FormGridItem span={12}>
            <Button
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => setAskingRemove(true)}
            >
              Kalemi sil
            </Button>
          </FormGridItem>
        )}
      </FormGrid>
      <ConfirmDialog
        isOpen={isAskingRemove}
        title="Kalem silinsin mi?"
        description={`${line?.description ?? ""} ${lower("workOrder.abl")} çıkarılır.`}
        confirmLabel="Kalemi sil"
        variant="destructive"
        onClose={() => setAskingRemove(false)}
        onConfirm={remove}
      />
    </WriteFormDialog>
  );
};

/**
 * Onaya gönder (FormDialog 480): the lines the customer has not answered, asked without a code
 * (no "Nasıl soruldu", ux/oto-servis.md 1.6); the answer is entered with Onayı kaydet. Under the
 * program's threshold the lines are approved without asking (the answer says so).
 */
const ApprovalRequestDialog = ({
  workOrder,
  lines,
  isOpenOrder,
  version,
  onClose,
  onSent,
}: {
  readonly workOrder: string;
  readonly lines: readonly Line[];
  /** Not started yet: the job starts as the customer is asked. */
  readonly isOpenOrder: boolean;
  readonly version: number;
  readonly onClose: () => void;
  readonly onSent: () => void;
}): ReactElement => {
  const { call } = useService();
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const total = lines.reduce((sum, line) => sum + line.net, 0);
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      if (isOpenOrder)
        await call("workorder.transition", {
          id: workOrder,
          version,
          transition: "start",
        });
      const sent = await call<{ code: string | null; autoApproved?: boolean }>(
        "approval.request",
        {
          workOrder,
          lines: lines.map((line) => line.id),
          mode: "codeless",
          channel: "phone",
        }
      );
      toast.success(
        sent.autoApproved === true
          ? "Tutar onay sınırının altında; kalemler onaylandı."
          : sent.code === null
            ? "Onay istendi. Müşterinin yanıtını Onayı kaydet ile girin."
            : `Onay kodu ${sent.code} gönderildi.`
      );
      onSent();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Müşteriye onaya gönder"
      description={`${String(lines.length)} kalem, ${formatMoney(total)} (KDV hariç).`}
      submitLabel="Onaya gönder"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="approval-request"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <ul className="hd-service-lines">
            {lines.map((line) => (
              <li key={line.id}>
                {line.description} · {formatMoney(line.net)}
              </li>
            ))}
          </ul>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** A request as `approval.get` answers it. */
type Request = {
  readonly id: string;
  readonly mode: "code" | "codeless";
  readonly channel: string;
  readonly lines: readonly {
    readonly lineId: string;
    readonly label: string;
    readonly amount: number;
  }[];
};

const OUTCOMES = [
  { value: "approved", label: "Onay" },
  { value: "rejected", label: "Ret" },
  { value: "deferred", label: "Ertele" },
] as const;

/**
 * Onayı kaydet (FormDialog 640): the customer's answer line by line (approved by default), who
 * answered and, for a coded request, the code; a deferred line keeps its day for the reminder.
 */
const ApprovalAnswerDialog = ({
  request,
  customer,
  onClose,
  onSaved,
}: {
  readonly request: Request;
  /** Who usually answers: the customer (changed when someone else does). */
  readonly customer: string;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [outcomes, setOutcomes] = useState<Readonly<Record<string, string>>>(
    () =>
      Object.fromEntries(request.lines.map((line) => [line.lineId, "approved"]))
  );
  const [responder, setResponder] = useState(customer);
  const [code, setCode] = useState("");
  const [until, setUntil] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isDeferring = Object.values(outcomes).includes("deferred");
  const submit = async (): Promise<void> => {
    if (responder.trim() === "") {
      setError("Yanıt verenin adını yazın.");
      return;
    }
    if (request.mode === "code" && code.trim() === "") {
      setError("Müşterinin söylediği onay kodunu yazın.");
      return;
    }
    if (isDeferring && until === "") {
      setError("Ertelenen kalemlerin ne zaman yapılacağını seçin.");
      return;
    }
    setSaving(true);
    try {
      const answer = await call<{ status: string; message?: string }>(
        "approval.answer",
        {
          request: request.id,
          replyChannel: request.channel,
          ...(responder.trim() === "" ? {} : { responder: responder.trim() }),
          ...(request.mode === "code" ? { code: code.trim() } : {}),
          lines: request.lines.map((line) => {
            const outcome = outcomes[line.lineId] ?? "approved";
            return {
              line: line.lineId,
              outcome,
              ...(outcome === "deferred" ? { urgency: "soon", until } : {}),
            };
          }),
        }
      );
      if (answer.status === "wrong-code") {
        setError(answer.message ?? "Kod yanlış. Müşteriye yeniden sorun.");
        setSaving(false);
        return;
      }
      toast.success("Müşterinin yanıtı kaydedildi.");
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
      title="Müşterinin yanıtı"
      submitLabel="Yanıtı kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="standard"
      testId="approval-answer"
    >
      <FormGrid>
        {request.lines.map((line) => (
          <FormGridItem span={12} key={line.lineId}>
            <Field label={`${line.label} · ${formatMoney(line.amount)}`}>
              {(props) => (
                <ChipGroup<string>
                  id={props.id}
                  label={line.label}
                  options={OUTCOMES.map((each) => ({
                    value: each.value,
                    label: each.label,
                  }))}
                  value={outcomes[line.lineId] ?? "approved"}
                  onChange={(value) =>
                    setOutcomes({
                      ...outcomes,
                      [line.lineId]: value ?? "approved",
                    })
                  }
                />
              )}
            </Field>
          </FormGridItem>
        ))}
        {isDeferring ? (
          <FormGridItem span={6}>
            <Field label="Ertelenenler ne zaman yapılacak" isRequired>
              {(props) => (
                <DateField
                  {...props}
                  min={todayIso()}
                  value={until}
                  onChange={(event) => setUntil(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        <FormGridItem span={6}>
          <Field label="Yanıt veren" isRequired>
            {(props) => (
              <Input
                {...props}
                value={responder}
                onChange={(event) => setResponder(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {request.mode === "code" ? (
          <FormGridItem span={6}>
            <Field label="Onay kodu" isRequired>
              {(props) => (
                <Input
                  {...props}
                  inputMode="numeric"
                  value={code}
                  onChange={(event) => setCode(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** What is unpaid of the work at the delivery (`intake.delivery.find`). */
type Due = { readonly due: number };

/**
 * Teslim et (FormDialog 480): the label scanned or typed (a wrong one is refused, nothing is
 * written), who takes it; the delivery slip is printed. When the work has an unpaid part
 * (ORTAK §17) it says so, "Bu işin X TL'si ödenmedi.", and asks: "Şimdi tahsil et" (Tahsil et,
 * then the delivery) or "Veresiye bırak" with its required payment day (vade).
 */
const DeliveryDialog = ({
  workOrder,
  version,
  code,
  customer,
  onClose,
  onDelivered,
}: {
  readonly workOrder: string;
  readonly version: number;
  readonly code: string;
  readonly customer: string;
  readonly onClose: () => void;
  readonly onDelivered: () => void;
}): ReactElement => {
  const { call, term, lower, printAll } = useService();
  const [scan, setScan] = useState("");
  const [handedTo, setHandedTo] = useState("");
  const [due, setDue] = useState(0);
  const [choice, setChoice] = useState<"collect" | "credit">("collect");
  const [dueOn, setDueOn] = useState("");
  const [isCollecting, setCollecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dueError, setDueError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void call<Due | null>("intake.delivery.find", { number: code }).then(
      (found) => setDue(found?.due ?? 0),
      () => setDue(0)
    );
  }, [call, code]);
  const deliver = async (credit: boolean): Promise<void> => {
    const done = await call<{
      status: string;
      prints: { output: string; record: string }[];
    }>("intake.delivery.complete", {
      workOrder,
      version,
      scan: scan.trim(),
      ...(handedTo.trim() === "" ? {} : { handedTo: handedTo.trim() }),
      ...(credit ? { dueOn } : {}),
    });
    await printAll(done.prints);
    toast.success(
      done.status === "closed"
        ? `Teslim edildi, ${lower("workOrder")} kapandı.`
        : "Teslim edildi."
    );
    onDelivered();
  };
  const submit = async (): Promise<void> => {
    if (scan.trim() === "") {
      setError("Etiketi okutun ya da numarayı yazın.");
      return;
    }
    const isCredit = due > 0 && choice === "credit";
    if (isCredit && dueOn === "") {
      setDueError("Veresiye bırakmak için ödeme tarihini seçin.");
      return;
    }
    setSaving(true);
    try {
      // The label first: a wrong one is refused before any money is taken.
      const checked = await call<{ match: boolean }>("intake.delivery.verify", {
        workOrder,
        scan: scan.trim(),
      });
      if (!checked.match) {
        setError(
          `Okutulan etiket bu ${lower("workOrder.gen")} değil; doğru etiketi okutun.`
        );
        setSaving(false);
        return;
      }
      if (due > 0 && choice === "collect") {
        setCollecting(true);
        setSaving(false);
        return;
      }
      await deliver(isCredit);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  if (isCollecting)
    return (
      <CollectFor
        target={{ workOrder }}
        suggested={due}
        title={`Tahsil et · ${customer}`}
        onClose={() => setCollecting(false)}
        onCollected={() =>
          void deliver(false).catch((cause: unknown) => {
            setError(sayError(cause));
            setCollecting(false);
          })
        }
      />
    );
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Teslim et"
      description={`Etiketi okutun ya da ${lower("workOrder")} numarasını (${code}) yazın.`}
      submitLabel={
        due > 0 && choice === "collect" ? "Tahsil et ve teslim et" : "Teslim et"
      }
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="delivery-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Etiket"
            isRequired
            hint={`${term("workOrder")}, ${lower("object")} ya da raf etiketi`}
          >
            {(props) => (
              <Input
                {...props}
                autoFocus
                autoComplete="off"
                value={scan}
                onChange={(event) => setScan(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Teslim alan">
            {(props) => (
              <Input
                {...props}
                value={handedTo}
                onChange={(event) => setHandedTo(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {due > 0 ? (
          <>
            <FormGridItem span={12}>
              <Alert tone="warning" testId="delivery-due">
                {`Bu işin ${formatMoney(due)}'si ödenmedi.`}
              </Alert>
            </FormGridItem>
            <FormGridItem span={12}>
              <SegmentedControl
                label="Ödenmeyen tutar"
                value={choice}
                onChange={(value) => setChoice(value as "collect" | "credit")}
                options={[
                  { value: "collect", label: "Şimdi tahsil et" },
                  { value: "credit", label: "Veresiye bırak" },
                ]}
              />
            </FormGridItem>
            {choice === "credit" ? (
              <FormGridItem span={12}>
                <Field
                  label="Ödeme tarihi"
                  isRequired
                  {...(dueError === null ? {} : { error: dueError })}
                >
                  {(props) => (
                    <DateField
                      {...props}
                      min={todayIso()}
                      value={dueOn}
                      onChange={(event) => {
                        setDueOn(event.target.value);
                        setDueError(null);
                      }}
                    />
                  )}
                </Field>
              </FormGridItem>
            ) : null}
          </>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

type Free = {
  readonly resource: { readonly id: string; readonly name: string };
  readonly freeAt: string;
};

/** "2026-12-14T14:30" as "14.12.2026 14:30". */
const wallText = (wall: string): string => {
  const [day = "", time = ""] = wall.split("T");
  return `${day.split("-").reverse().join(".")} ${time}`;
};

/**
 * Planla (FormDialog 640): the usta the job goes to and when (7.0: the plan books staff only); the
 * usta with the fewest open jobs is offered, from the time they come free.
 */
/**
 * A wall time on its hour ("2026-12-18T09:40" → "2026-12-18T10:00"): İş planla works in whole
 * hours on hour slots (ux/oto-servis.md 1.6); a time past the hour moves to the next one.
 */
const onTheHour = (wall: string): string => {
  const found = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})/.exec(wall);
  if (found === null) return wall;
  const [, day, hour, minute] = found as unknown as [
    string,
    string,
    string,
    string,
  ];
  if (minute === "00") return `${day}T${hour}:00`;
  const next = new Date(`${day}T${hour}:00:00Z`);
  next.setUTCHours(next.getUTCHours() + 1);
  return `${next.toISOString().slice(0, 13)}:00`;
};

const PlanDialog = ({
  workOrder,
  onClose,
  onPlanned,
}: {
  readonly workOrder: string;
  readonly onClose: () => void;
  readonly onPlanned: () => void;
}): ReactElement => {
  const { call, term } = useService();
  const [technicians, setTechnicians] = useState<readonly Free[] | null>(null);
  const [technician, setTechnician] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState("");
  const [hours, setHours] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const usta = term("resource");
  // ux/oto-servis.md 1.11: the hours of the services its labour lines came from, offered.
  useEffect(() => {
    void call<number | null>("workorder.serviceHours", { workOrder }).then(
      (found) => {
        if (found !== null && found > 0) setHours(String(found));
      },
      () => undefined
    );
  }, [call, workOrder]);
  useEffect(() => {
    void call<{ technicians: Free[] }>("planning.suggestResource", {
      workOrder,
    }).then(
      (found) => {
        setTechnicians(found.technicians);
        setTechnician(found.technicians[0]?.resource.id ?? null);
        setStartsAt(onTheHour(found.technicians[0]?.freeAt ?? ""));
      },
      (cause: unknown) => {
        setTechnicians([]);
        setError(sayError(cause));
      }
    );
  }, [call, workOrder]);
  const submit = async (): Promise<void> => {
    const wholeHours = Number(hours.trim());
    if (technician === null) {
      setError(`Bir ${usta.toLocaleLowerCase("tr-TR")} seçin.`);
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(startsAt)) {
      setError("Başlangıç gününü ve saatini seçin.");
      return;
    }
    if (!Number.isInteger(wholeHours) || wholeHours < 1 || wholeHours > 24) {
      setError("Süreyi tam saat olarak yazın (1, 2, 3…).");
      return;
    }
    setSaving(true);
    try {
      await call("planning.assign", {
        workOrder,
        resources: [technician],
        startsAt,
        durationMin: wholeHours * 60,
      });
      toast.success(`İş planlandı: ${wallText(startsAt)}.`);
      onPlanned();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="İşi planla"
      submitLabel="Planla"
      onSubmit={submit}
      isSubmitting={isSaving}
      isSubmitDisabled={technicians === null || technicians.length === 0}
      submitDisabledReason={
        technicians === null
          ? "Boş zamanlar okunuyor."
          : `Planlanacak ${usta.toLocaleLowerCase("tr-TR")} yok; Personel sayfasından ekleyin.`
      }
      error={error}
      size="standard"
      testId="plan-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label={usta}>
            {(props) => (
              <Select<string>
                id={props.id}
                label={usta}
                placeholder="Seçilmedi"
                options={(technicians ?? []).map((row) => ({
                  value: row.resource.id,
                  label: `${row.resource.name} · ${wallText(row.freeAt)} boş`,
                }))}
                value={technician}
                onChange={(value) => {
                  setTechnician(value);
                  const free = technicians?.find(
                    (row) => row.resource.id === value
                  );
                  if (free !== undefined) setStartsAt(onTheHour(free.freeAt));
                }}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Başlangıç">
            {(props) => (
              <Input
                {...props}
                type="datetime-local"
                step={3600}
                value={startsAt}
                onChange={(event) => setStartsAt(onTheHour(event.target.value))}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Süre (saat)" hint="Tam saat: 1, 2, 3…">
            {(props) => (
              <WholeNumberInput {...props} value={hours} onChange={setHours} />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Özeti düzenle (FormDialog 640): what the customer said, what was found and what was done.
 */
const SummaryDialog = ({
  order,
  fields = [],
  values = {},
  onClose,
  onSaved,
}: {
  readonly order: {
    readonly id: string;
    readonly version: number;
    readonly complaint: string | null;
    readonly finding: string | null;
    readonly work_done: string | null;
  };
  /** The program's own intake fields (a phone's screen lock) and their values. */
  readonly fields?: readonly IntakeField[];
  readonly values?: Readonly<Record<string, string>>;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [complaint, setComplaint] = useState(order.complaint ?? "");
  const [finding, setFinding] = useState(order.finding ?? "");
  const [workDone, setWorkDone] = useState(order.work_done ?? "");
  const [extra, setExtra] = useState<Readonly<Record<string, string>>>(values);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const isExtraDirty = fields.some(
    (each) => (extra[each.key] ?? "") !== (values[each.key] ?? "")
  );
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("workorder.work-order:save", {
        id: order.id,
        version: order.version,
        complaint: complaint.trim() === "" ? null : complaint.trim(),
        finding: finding.trim() === "" ? null : finding.trim(),
        work_done: workDone.trim() === "" ? null : workDone.trim(),
      });
      if (isExtraDirty)
        await call("workorder.fields.save", {
          workOrder: order.id,
          fields: Object.fromEntries(
            fields.map((each) => [each.key, extra[each.key] ?? ""])
          ),
        });
      toast.success("Kaydedildi.");
      onSaved();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  const area = (label: string, value: string, set: (value: string) => void) => (
    <FormGridItem span={12}>
      <Field label={label}>
        {(props) => (
          <Textarea
            {...props}
            rows={3}
            value={value}
            onChange={(event) => set(event.target.value)}
          />
        )}
      </Field>
    </FormGridItem>
  );
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Şikâyet ve yapılan iş"
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        complaint !== (order.complaint ?? "") ||
        finding !== (order.finding ?? "") ||
        workDone !== (order.work_done ?? "") ||
        isExtraDirty
      }
      error={error}
      size="standard"
      testId="summary-dialog"
    >
      <FormGrid>
        {area("Şikâyet", complaint, setComplaint)}
        {fields.map((each) => (
          <FormGridItem key={each.key} span={6}>
            <Field label={each.label}>
              {(props) => (
                <Input
                  {...props}
                  autoComplete="off"
                  {...(each.placeholder === undefined
                    ? {}
                    : { placeholder: each.placeholder })}
                  value={extra[each.key] ?? ""}
                  onChange={(event) =>
                    setExtra({ ...extra, [each.key]: event.target.value })
                  }
                />
              )}
            </Field>
          </FormGridItem>
        ))}
        {area("Tespit", finding, setFinding)}
        {area("Yapılan işlem", workDone, setWorkDone)}
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { Line, Request };
export {
  ApprovalAnswerDialog,
  ApprovalRequestDialog,
  DeliveryDialog,
  LineDialog,
  PlanDialog,
  SummaryDialog,
};
