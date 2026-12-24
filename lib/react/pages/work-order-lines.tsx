import {
  LeaveQuestion,
  TableCard,
  WriteButton,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  formatPct,
  formatQuantity,
  parsePct,
  parsePrice,
  parseQuantity,
} from "@handijitcom/app-kit";
import { lineApprovalStatus } from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Button,
  Checkbox,
  Combobox,
  ConfirmDialog,
  DataTable,
  Field,
  formatMoney,
  Input,
  ReadOnlyValue,
  SegmentedControl,
  Select,
  StatusBadge,
  Textarea,
  toast,
  TotalsList,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { grossKurusOf, LINE_PRICE_LABELS } from "../line-price";
import {
  classLabel,
  supportDaysOf,
  supportDaysText,
  useQualityClasses,
} from "../quality";
import {
  DecimalField,
  fieldError,
  Reference,
  sayError,
  useOpen,
  useService,
} from "../kit";
import { useSearch } from "../use-search";
import type { Page } from "../kit";
import type { Line } from "./work-order-dialogs";

/**
 * The lines of a work order (ux/oto-servis.md 1.6): the list, the row under it that adds a line
 * (Enter adds it and the row is empty for the next) and changes one, and the totals.
 */

/** What a line's kind is called; an older file's Hizmet line reads as İşçilik. */
const LINE_KINDS: Readonly<Record<string, string>> = {
  labour: "İşçilik",
  part: "Parça",
  service: "İşçilik",
  surcharge: "Ek ücret",
  external_service: "Dış servis",
};

/** The kinds a counter adds; the external service is a transition's. */
const KINDS = [
  { value: "labour", label: "İşçilik" },
  { value: "part", label: "Parça" },
];

/** The list's last row: what was typed, kept as the line's own text. */
const FREE = "free";

type LineFormProps = {
  readonly workOrder: string;
  /** The work order's object as named ("Apple iPhone 13"): its model's prices come first. */
  readonly device?: string;
  /** The line to change; none: a new one. */
  readonly line?: Line;
  /** A new line's kind (Saha dönüşü's Parça opens a part line); default İşçilik. */
  readonly kind?: "labour" | "part";
  /** What was done, in words ("Balata değişimi eklendi."). */
  readonly onSaved: (said: string) => void;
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

/** The price a line's row shows: a labour line's whole fee (one job), a part's price of one. */
const linePrice = (line: Line): string =>
  priceText(
    isLabourLine(line)
      ? Math.round((line.unitPrice * line.quantity) / 10_000)
      : line.unitPrice
  );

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
 * A line's fields. İşçilik: the service from the list or the work as typed, the usta, the fee (the
 * line is one job: quantity 1, the fee its price). Parça: the part from the list or its name as
 * typed, the quantity, the unit price; a part of a card that keeps stock has "Stoktan düş", its
 * only trace. A part the shop does not hold changes no state: the row only says so.
 */
const useLineForm = ({
  workOrder,
  device,
  line,
  kind: newKind = "labour",
  onSaved,
}: LineFormProps) => {
  const { call, term, profile } = useService();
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
  const [price, setPrice] = useState(line === undefined ? "" : linePrice(line));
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
  /** What is written stands for itself: no service, no card of the list. */
  const [isFree, setFree] = useState(false);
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
    if (takeFree(picked)) return;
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
  /** The row that keeps what was typed as the line's own text, or the choice taken back. */
  const takeFree = (picked: string | null): boolean => {
    const isText = picked === FREE;
    setFree(isText);
    setMissing({});
    setError(null);
    if (picked === null || isText) {
      setService(null);
      setProduct(null);
      setCard(null);
      setDescription(isText ? typed.trim() : "");
    }
    return isText;
  };
  const pickedService = services.find((each) => each.id === service);
  // The price with its VAT under the price (a line's price is without it; a Hizmet's with it).
  const gross = grossKurusOf(price, vat);
  const withVatHint =
    gross === null ? undefined : `KDV dahil ${formatMoney(gross)}`;
  // A labour line's own missing fields, said under them before anything is saved.
  const [missing, setMissing] = useState<Readonly<Record<string, string>>>({});
  const [isSaving, setSaving] = useState(false);
  // Enter pressed twice adds one line: the second press comes before the button is drawn busy.
  const isBusy = useRef(false);
  // The first field, and the one that is typed once something is picked.
  const start = useRef<HTMLButtonElement>(null);
  const amount = useRef<HTMLInputElement>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    if (turn > 0) start.current?.focus();
  }, [turn]);
  const picked = isFree ? FREE : isLabour ? service : product;
  useEffect(() => {
    if (picked === null && line === undefined) return;
    amount.current?.focus();
    amount.current?.select();
  }, [picked, line]);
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
  const loadProducts = (text: string): void => {
    productSearch.run(
      call<Page<Product>>("catalog.product:list", {
        ...(text === "" ? {} : { search: text }),
        filters: { kind: ["stock"] },
        limit: 30,
      }),
      (page) => setProducts(page?.rows ?? [])
    );
  };
  const search = (text: string): void => {
    setTyped(text);
    loadProducts(text);
  };
  useEffect(() => {
    if (line === undefined) loadProducts("");
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once
  useEffect(() => {
    void call<Page<{ id: string; name: string }>>("staff.employee:list", {
      limit: 200,
    }).then(
      (page) =>
        setStaff(page.rows.map((row) => ({ value: row.id, label: row.name }))),
      () => setStaff([])
    );
  }, [call]);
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
    if (takeFree(id)) return;
    setProduct(id);
    const card = products.find((each) => each.id === id);
    setCard(card ?? null);
    if (card === undefined) return;
    setDescription(card.name);
    setPrice(card.sale_price === null ? "" : priceText(card.sale_price));
    if (card.vat_rate !== null)
      setVat(formatPct(card.vat_rate as never).replace("%", ""));
  };
  /** İşçilik or Parça: what was picked for the other is let go. */
  const changeKind = (next: string): void => {
    setKind(next);
    takeFree(null);
    setTyped("");
    setPrice("");
    setVat("20");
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
  /** Empties the row for the next line; its kind and its usta stay. */
  const clear = (): void => {
    setFree(false);
    setProduct(null);
    setCard(null);
    setService(null);
    setTyped("");
    setDescription("");
    setQuantity("1");
    setPrice("");
    setVat("20");
    setDeductStock(true);
    setError(null);
    setMissing({});
    setTurn((value) => value + 1);
    // The whole list again; what is left on the shelf changed with the line.
    if (isLabour) loadServices("");
    else loadProducts("");
  };
  const submit = async (): Promise<void> => {
    if (isBusy.current) return;
    const done = description.trim();
    const qty = isLabour ? 10_000 : parseQuantity(quantity);
    const unitPrice = price.trim() === "" ? undefined : parsePrice(price);
    const vatRate = vat.trim() === "" ? undefined : parsePct(vat);
    if (done === "" || (isLabour && unitPrice === undefined)) {
      setError(null);
      setMissing({
        ...(done === ""
          ? {
              description: isLabour
                ? "Listeden seçin ya da yapılan işi yazın."
                : "Listeden seçin ya da parçanın adını yazın.",
            }
          : {}),
        ...(isLabour && unitPrice === undefined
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
    isBusy.current = true;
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
        if (added.skipped.length > 0)
          toast.info(
            `Artık listede olmayan parça eklenmedi: ${added.skipped.join(", ")}.`
          );
        if (added.short.length > 0)
          toast.info(
            `Stokta olmayan parça: ${added.short.join(", ")}; sipariş edilecekler listesine eklendi. İşin durumu değişmez.`
          );
        clear();
        onSaved(`${text} eklendi.`);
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
      if (line === undefined) clear();
      onSaved(`${text} ${line === undefined ? "eklendi" : "değiştirildi"}.`);
    } catch (cause) {
      setError(cause);
    } finally {
      isBusy.current = false;
      setSaving(false);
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

  const textLabel = isLabour ? "Yapılan işler" : "Açıklama";
  const text = (
    <Field label={textLabel} error={problem("description")} isRequired>
      {(props) =>
        isLabour ? (
          <Textarea
            {...props}
            rows={2}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        ) : (
          <Input
            {...props}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        )
      }
    </Field>
  );
  const listed = isLabour
    ? services.map((each) => ({
        value: each.id,
        label:
          isModelPriced && (each.model ?? null) !== null
            ? `${each.name} · ${each.model as string}`
            : each.name,
        description: [
          isModelPriced && (each.qualityClass ?? null) !== null
            ? classLabel(classes, each.qualityClass)
            : each.isPackage
              ? "Montaj paketi"
              : each.workTypeName,
          formatMoney(Math.round(each.price / 100)),
        ]
          .filter(Boolean)
          .join(" · "),
      }))
    : products.map((each) => ({
        value: each.id,
        label: each.name,
        description: each.code,
      }));
  const own = isFree ? description : typed.trim();
  const options =
    own === ""
      ? listed
      : [
          ...listed,
          { value: FREE, label: own, description: "Yazdığınız gibi eklenir" },
        ];
  const listLabel = !isLabour
    ? "Parça ya da açıklama"
    : isModelPriced
      ? "Model fiyatı ya da onarım"
      : "Hizmet ya da yapılan iş";
  /** Under the row: what comes with the pick, and what the shelf holds of it. */
  const note =
    pickedService !== undefined && isLabour
      ? pickedService.parts.length > 0
        ? `${pickedService.isPackage ? "Pakete dahil parçalar (ücretsiz eklenir)" : "Ayrıca eklenecek parçalar"}: ${pickedService.parts
            .map(
              (part) =>
                `${part.name} × ${formatQuantity(part.quantity as never, 2)}`
            )
            .join(
              ", "
            )}${pickedService.isPackage ? ". Fazlası “Paket aşımı” ek ücreti olur." : ""}`
        : isModelPriced && (pickedService.qualityClass ?? null) !== null
          ? `${classLabel(classes, pickedService.qualityClass)} parça, destek süresi ${supportDaysText(
              supportDaysOf(
                classes,
                pickedService.qualityClass,
                pickedService.supportDays
              )
            )}`
          : null
      : card !== null && card.on_hand !== null && !isShort
        ? `Stokta ${formatQuantity(card.on_hand as never, 2)} var${deductStock ? ", eklenince stoktan düşer" : ""}`
        : (line?.included ?? null) === null
          ? null
          : `Pakete dahil: ${formatQuantity(line?.included as never, 2)}; fazlası ek ücret olur`;
  /** The row's fields, `action` (Ekle, Kaydet) at its end. */
  const fields = (action?: ReactNode): ReactElement => (
    <>
      <div className="hd-service-line">
        {line === undefined ? (
          <div className="hd-service-line__kind">
            <Field label="Tür">
              {(props) => (
                <SegmentedControl<string>
                  id={props.id}
                  label="Tür"
                  options={KINDS}
                  value={kind}
                  onChange={changeKind}
                />
              )}
            </Field>
          </div>
        ) : null}
        <div className="hd-service-line__text">
          {line === undefined ? (
            <Field label={listLabel} error={problem("description")} isRequired>
              {(props) => (
                <Combobox<string>
                  // Each kind has its own list and its own typed text.
                  key={kind}
                  {...props}
                  ref={start}
                  label={listLabel}
                  options={options}
                  value={picked}
                  onChange={isLabour ? pickService : pick}
                  onSearch={isLabour ? searchServices : search}
                  isLoading={
                    isLabour ? serviceSearch.isLoading : productSearch.isLoading
                  }
                  isClearable
                  labels={{
                    placeholder: "Listeden seçin ya da yazın",
                    searchPlaceholder: isLabour
                      ? isModelPriced
                        ? "Model ya da onarımla arayın"
                        : "Hizmet adıyla arayın"
                      : "Ad ya da kodla arayın",
                    emptyMessage: "Listede kayıt yok; yazarak ekleyin.",
                    clearLabel: "Seçimi kaldır",
                  }}
                />
              )}
            </Field>
          ) : (
            text
          )}
        </div>
        {isLabour ? (
          <div className="hd-service-line__staff">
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
          </div>
        ) : (
          <div className="hd-service-line__number">
            <Field label="Miktar" error={problem("quantity")}>
              {(props) => (
                <Input
                  {...props}
                  ref={amount}
                  inputMode="decimal"
                  value={quantity}
                  onChange={(event) => setQuantity(event.target.value)}
                />
              )}
            </Field>
          </div>
        )}
        <div className="hd-service-line__price">
          <Field
            label={isLabour ? LINE_PRICE_LABELS.labour : LINE_PRICE_LABELS.unit}
            error={problem("unitPrice")}
            hint={withVatHint}
            isRequired={isLabour}
          >
            {(props) => (
              <Input
                {...props}
                {...(isLabour ? { ref: amount } : {})}
                inputMode="decimal"
                {...(product === null
                  ? {}
                  : { placeholder: "Listedeki fiyat" })}
                value={price}
                onChange={(event) => setPrice(event.target.value)}
              />
            )}
          </Field>
        </div>
        <div className="hd-service-line__number">
          <DecimalField
            label="KDV (%)"
            error={problem("vatRate")}
            value={vat}
            onChange={setVat}
          />
        </div>
        {action === undefined ? null : (
          <div className="hd-service-line__action">{action}</div>
        )}
      </div>
      {line === undefined && isLabour && service !== null ? text : null}
      {isStockedPart ? (
        <div className="hd-service-line">
          <Checkbox
            label="Stoktan düş"
            checked={deductStock}
            onChange={(event) => setDeductStock(event.target.checked)}
            testId="line-deduct-stock"
          />
          {stock === null || !deducts ? null : (
            <>
              <div className="hd-service-line__staff">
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
              </div>
              <div className="hd-service-line__staff">
                {stock.tracking === "serial" ? (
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
                            : [
                                {
                                  value: stock.serialNo,
                                  label: stock.serialNo,
                                },
                              ]),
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
                ) : (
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
                            .filter((from) => from !== "")
                            .join(", ") || "Depodan"
                    }
                  />
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
      {line === undefined && isStockedPart && deductStock && isShort ? (
        <Alert tone="info">
          Bu parça stokta yok; eklenince sipariş edilecekler listesine girer.
          İşin durumu değişmez; bekletmek için Parça bekliyor&apos;a basın.
        </Alert>
      ) : null}
      {note === null ? null : <p className="hd-service-line__note">{note}</p>}
    </>
  );
  return {
    fields,
    submit,
    isSaving,
    error: generalError,
    isDirty:
      line === undefined
        ? picked !== null || price !== ""
        : description !== line.description ||
          quantity !== formatQuantity(line.quantity as never, 2) ||
          price !== linePrice(line) ||
          employee !== line.employeeId ||
          (stock !== null &&
            (warehouse !== stock.warehouse || serial !== stock.serialNo)) ||
          deductStock !== line.deductStock,
    focus: () => start.current?.focus(),
  };
};

/** The row under the list: adds a line, or changes the one given. */
const LineRow = ({
  onCancel,
  isAsked = false,
  ...props
}: LineFormProps & {
  /** Leaves a line as it is (while one is changed). */
  readonly onCancel?: () => void;
  /** The page's next step asked for a line: the row takes the focus. */
  readonly isAsked?: boolean;
}): ReactElement => {
  const form = useLineForm(props);
  const { focus } = form;
  useEffect(() => {
    if (isAsked) focus();
  }, [isAsked]); // eslint-disable-line react-hooks/exhaustive-deps -- once it is asked
  return (
    <form
      className="hd-service-line-row"
      aria-label={props.line === undefined ? "Yeni kalem" : "Kalemi düzenle"}
      data-testid="line-row"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        void form.submit();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) onCancel?.();
      }}
    >
      {form.fields(
        <>
          {onCancel === undefined ? null : (
            <Button
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={onCancel}
            >
              Vazgeç
            </Button>
          )}
          {/* The page's one primary button is the job's next step, in its header. */}
          <WriteButton
            type="submit"
            variant={UIVariant.SECONDARY}
            isLoading={form.isSaving}
          >
            {props.line === undefined ? "Ekle" : "Kaydet"}
          </WriteButton>
        </>
      )}
      {form.error === null ? null : <Alert tone="danger">{form.error}</Alert>}
      <LeaveQuestion isDirty={form.isDirty && !form.isSaving} />
    </form>
  );
};

/** The same fields in a dialog, on a page that is not the work order's (Saha dönüşü). */
const LineDialog = ({
  onClose,
  ...props
}: Omit<LineFormProps, "onSaved"> & {
  readonly onClose: () => void;
}): ReactElement => {
  const form = useLineForm({
    ...props,
    onSaved: (said) => {
      toast.success(said);
      onClose();
    },
  });
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Kalem ekle"
      submitLabel="Kalem ekle"
      onSubmit={form.submit}
      isSubmitting={form.isSaving}
      isDirty={form.isDirty}
      error={form.error}
      size="standard"
      testId="line-dialog"
    >
      {form.fields()}
    </WriteFormDialog>
  );
};

type Totals = {
  readonly net: number;
  readonly vat: number;
  readonly gross: number;
  readonly pendingNet: number;
};

/** Kalemler: the lines, the row that adds or changes one, the totals. */
const WorkOrderLines = ({
  workOrder,
  device,
  lines,
  total,
  hasApproval,
  isLocked,
  isAsked,
  toolbar,
  onChanged,
}: {
  readonly workOrder: string;
  readonly device?: string;
  readonly lines: readonly Line[];
  readonly total: Totals;
  readonly hasApproval: boolean;
  /** The order is over: its lines are only read. */
  readonly isLocked: boolean;
  readonly isAsked: boolean;
  readonly toolbar?: ReactNode;
  readonly onChanged: () => void;
}): ReactElement => {
  const { call, term, lower } = useService();
  const open = useOpen();
  const [changed, setChanged] = useState<string | null>(null);
  const [removed, setRemoved] = useState<Line | null>(null);
  // What was just written, read to a screen reader; to the eye the line itself stands in the list
  // (a notice would cover the totals the user looks at).
  const [said, setSaid] = useState("");
  const saved = (words: string): void => {
    setSaid(words);
    setChanged(null);
    onChanged();
  };
  const [staff, setStaff] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    void call<Page<{ id: string; name: string }>>("staff.employee:list", {
      limit: 200,
    }).then(
      (page) => setStaff(new Map(page.rows.map((row) => [row.id, row.name]))),
      () => undefined
    );
  }, [call]);
  const line = isLocked ? undefined : lines.find((each) => each.id === changed);
  const remove = async (gone: Line): Promise<void> => {
    try {
      const { along } = await call<{ along: number }>("workorder.line.remove", {
        id: gone.id,
        version: gone.version,
      });
      // A package's line takes its parts' lines, a part line its surcharge.
      toast.success(
        along === 0
          ? "Kalem silindi."
          : `Kalem ve bağlı ${String(along)} kalem silindi.`
      );
    } catch (cause) {
      toast.error(sayError(cause));
    }
    setRemoved(null);
    setChanged(null);
    onChanged();
  };
  const columns: DataTableColumn<Line>[] = [
    {
      key: "kind",
      label: "Tür",
      render: (each) => LINE_KINDS[each.kind] ?? "Kalem",
    },
    {
      key: "description",
      label: "Açıklama",
      isAlwaysVisible: true,
      // A part's name opens its page (TASARIM §6); the row itself is changed under the list.
      render: (each) => (
        <Reference
          text={each.description}
          onOpen={open("part", each.kind === "part" ? each.productId : null)}
        />
      ),
    },
    {
      key: "staff",
      label: term("resource"),
      render: (each) => staff.get(each.employeeId ?? "") ?? "–",
    },
    {
      key: "quantity",
      label: "Miktar",
      isNumeric: true,
      render: (each) => formatQuantity(each.quantity as never, 2),
    },
    {
      key: "price",
      label: "Birim fiyat",
      isMoney: true,
      render: (each) => formatMoney(Math.round(each.unitPrice / 100)),
    },
    ...(hasApproval
      ? [
          {
            key: "approval",
            label: "Onay",
            render: (each: Line) => {
              const status = lineApprovalStatus(each.approvalStatus);
              return (
                <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
              );
            },
          },
        ]
      : []),
    {
      key: "net",
      label: LINE_PRICE_LABELS.amount,
      isMoney: true,
      isAlwaysVisible: true,
      render: (each) => formatMoney(each.net),
    },
    ...(isLocked
      ? []
      : [
          {
            key: "remove",
            srLabel: "İşlem",
            isAlwaysVisible: true,
            render: (each: Line) => (
              <div className="hd-service-actions hd-service-nowrap">
                <WriteButton
                  type="button"
                  size={UISize.SMALL}
                  variant={UIVariant.GHOST}
                  aria-label={`Sil: ${each.description}`}
                  onClick={() => setRemoved(each)}
                >
                  Sil
                </WriteButton>
              </div>
            ),
          },
        ]),
  ];
  const props = {
    workOrder,
    ...(device === undefined || device === "" ? {} : { device }),
  };
  return (
    <TableCard
      {...(toolbar === undefined ? {} : { toolbar })}
      totals={
        <TotalsList
          items={[
            { term: "Ara toplam", description: formatMoney(total.net) },
            { term: "KDV", description: formatMoney(total.vat) },
            { term: "Genel toplam", description: formatMoney(total.gross) },
            ...(total.pendingNet > 0
              ? [
                  {
                    term: "Onay bekleyen (toplama girmez)",
                    description: formatMoney(total.pendingNet),
                  },
                ]
              : []),
          ]}
        />
      }
    >
      <DataTable<Line>
        label="Kalemler"
        columns={columns}
        rows={lines}
        getRowKey={(each) => each.id}
        {...(isLocked
          ? {}
          : { onRowActivate: (each: Line) => setChanged(each.id) })}
        emptyMessage="Henüz kalem yok."
      />
      {isLocked ? null : line === undefined ? (
        <LineRow {...props} isAsked={isAsked} onSaved={saved} />
      ) : (
        <LineRow
          key={line.id}
          {...props}
          line={line}
          onCancel={() => setChanged(null)}
          onSaved={saved}
        />
      )}
      <p className="hd-visually-hidden" role="status">
        {said}
      </p>
      <ConfirmDialog
        isOpen={removed !== null}
        title="Kalem silinsin mi?"
        description={`${removed?.description ?? ""} ${lower("workOrder.abl")} çıkarılır.`}
        confirmLabel="Kalemi sil"
        variant="destructive"
        onClose={() => setRemoved(null)}
        onConfirm={() => {
          if (removed !== null) void remove(removed);
        }}
      />
    </TableCard>
  );
};

export type { Totals };
export { LineDialog, WorkOrderLines };
