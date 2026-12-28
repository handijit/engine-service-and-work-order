import { formatQuantity, parseQuantity } from "@handijitcom/app-kit";
import { useVatRateHint } from "@handijitcom/app-kit/program-react";
import { vatText } from "@handijitcom/domain-product";
import type { RecordAction } from "@handijitcom/app-kit/react";
import type { ProductVat } from "@handijitcom/domain-product";
import {
  ContentCard,
  RecordPage,
  TableCard,
  useNavigation,
  WriteFormDialog,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  Pagination,
  ReadOnlyValue,
  Select,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import { textCell } from "@handijitcom/ui/table-cells";
import type { NextStep } from "@handijitcom/ui";
import type { QualityClass } from "@handijitcom/engine-service-and-work-order";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import {
  Reference,
  saveCell,
  sayError,
  useLoad,
  useOpen,
  useService,
  WholeNumberInput,
} from "../kit";
import { useSuppliers } from "./contracts";
import type { Page } from "../kit";
import {
  classLabel,
  supportDaysOf,
  supportDaysText,
  useQualityClasses,
} from "../quality";
import { ServiceRecordDialog } from "../record-dialog";
import { correctionText, stockCell, useStockCount } from "../stock-count";
import type { StockCounting } from "../stock-count";
import type { ServiceRoute } from "../routes";

/** A part as `parts.part.view` answers it. */
type PartView = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly name: string;
  readonly brand: string | null;
  readonly kind: string;
  readonly unit: string;
  readonly tracksStock: boolean;
  readonly salePrice: number | null;
  readonly purchasePrice: number | null;
  /** A stocked part without a purchase price, or whose stock on hand has no cost. */
  readonly costMissing: boolean;
  readonly vat: ProductVat;
  readonly barcode: string | null;
  readonly oem: readonly string[];
  readonly equivalent: readonly string[];
  readonly qualityClass: string | null;
  readonly supportDays: number | null;
  readonly shelf: { readonly id: string; readonly code: string } | null;
  readonly shelfParts: number;
  readonly critical: number | null;
  readonly supplier: { readonly id: string; readonly name: string } | null;
  readonly stock: {
    readonly onHand: number;
    readonly reserved: number;
    readonly onOrder: number;
    readonly available: number;
  };
  readonly belowCritical: boolean;
  readonly tracking: string;
  readonly locations: readonly {
    readonly warehouseId: string;
    readonly warehouse: string;
    readonly locationId: string | null;
    readonly shelf: string;
    readonly onHand: number;
  }[];
};

/** A movement as `parts.part.movements` answers it, with its document to open. */
type PartMovement = {
  readonly id: string;
  readonly date: string;
  readonly kind: string;
  readonly direction: number;
  readonly quantity: number;
  readonly warehouse: string;
  readonly shelf: string | null;
  readonly note: string | null;
  readonly isReversal: boolean;
  /** A stock correction that still stands. */
  readonly isCorrection: boolean;
  readonly document:
    | {
        readonly view: "work-order" | "customer";
        readonly id: string;
        readonly label: string;
      }
    | {
        readonly view: "purchase-order";
        readonly id: string;
        readonly label: string;
        readonly tab: string;
      }
    | null;
};

/** A printable label as `parts.label.render` answers it. */
type LabelDocument = {
  readonly title: string;
  readonly html: string;
  readonly widthMm: number;
  readonly heightMm: number;
};

/** A movement's kind in the shop's words (domain-stock's kinds). */
const MOVEMENT_WORDS: Readonly<Record<string, string>> = {
  opening: "Stok girişi",
  receipt: "Mal kabul",
  issue: "İşe verildi",
  purchase_return: "Tedarikçiye iade",
  sales_return: "İşten iade",
  transfer_out: "Depodan çıkış",
  transfer_in: "Depoya giriş",
  shelf_move: "Raf değişikliği",
  count_surplus: "Sayım farkı (fazla)",
  count_shortage: "Sayım farkı (eksik)",
  scrap: "Fire",
  consumption: "Tüketim",
  custody_out: "Emanete çıkış",
  custody_return: "Emanetten dönüş",
  adjustment_in: "Giriş",
  adjustment_out: "Çıkış",
};

/** The fields of a part's card in its form (Düzenle). */
const PART_FIELDS = [
  "name",
  "brand",
  "unit",
  "purchase_price",
  "sale_price",
  "min_stock",
  "barcode",
  "oem_code",
  "equivalent_code",
  "vat_rate",
  "exemption",
] as const;

/** A part's quality class and its own support days (`profile.qualityClasses`). */
const QUALITY_FIELDS = ["quality_class", "support_days"] as const;

/** The movements a page of Hareketler shows. */
const MOVEMENTS_PAGE = 100;

/** A price kept in `Price4` (kuruş × 100) as an amount. */
const priceText = (price: number | null): string =>
  price === null ? "–" : formatMoney(Math.round(price / 100));

/** A quantity with the part's unit ("12 adet"). */
const quantityText = (quantity: number, unit: string): string =>
  formatQuantity(quantity as never, 2, unit);

/**
 * A part (RecordPage, ux/oto-servis.md 1.3): its name, part no and brand, its stock (amber below
 * its critical level), "Stok girişi" its next step, its part and shelf labels visible beside it;
 * the tabs Özet, Stok and Hareketler (each movement's document a link).
 */
const PartPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term, profile } = useService();
  const classes = useQualityClasses();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [round, setRound] = useState(0);
  const [page, setPage] = useState(1);
  const [dialog, setDialog] = useState<
    "enter" | "part-label" | "shelf-label" | "settings" | "edit" | null
  >(null);
  const load = useLoad(async () => {
    const [part, movements] = await Promise.all([
      call<PartView>("parts.part.view", { product: id }),
      call<Page<PartMovement>>("parts.part.movements", {
        product: id,
        offset: (page - 1) * MOVEMENTS_PAGE,
        limit: MOVEMENTS_PAGE,
      }),
    ]);
    return { part, movements };
  }, [id, round, page]);
  const movementPages = Math.ceil(
    (load.data?.movements.total ?? 0) / MOVEMENTS_PAGE
  );
  const reload = (): void => {
    setDialog(null);
    // A new movement is on the first page.
    setPage(1);
    setRound((value) => value + 1);
  };
  const stock = useStockCount(reload);
  const close = useCallback(() => setDialog(null), []);
  const part = load.data?.part ?? null;
  const stocked = part?.tracksStock === true;
  const nextStep: NextStep | undefined = stocked
    ? { label: "Stok girişi", onClick: () => setDialog("enter") }
    : undefined;
  const actions: RecordAction[] = [
    ...(stocked
      ? [
          {
            id: "part-label",
            label: "Parça etiketi yazdır",
            onSelect: () => setDialog("part-label"),
          },
          {
            id: "shelf-label",
            label: "Raf etiketi yazdır",
            onSelect: () => setDialog("shelf-label"),
          },
          {
            id: "settings",
            label: "Stok ayarları",
            onSelect: () => setDialog("settings"),
          },
        ]
      : []),
    { id: "edit", label: "Düzenle", onSelect: () => setDialog("edit") },
  ];
  const status =
    part === null || !stocked
      ? undefined
      : {
          label: `Stokta ${quantityText(part.stock.onHand, part.unit)}`,
          tone: part.belowCritical
            ? ("warning" as const)
            : ("success" as const),
        };
  return (
    <>
      <RecordPage
        title={part?.name ?? term("part")}
        {...(status === undefined ? {} : { status })}
        {...(part === null
          ? {}
          : {
              // The part no last: "ORN-P05 · …" would read as a coded name (TASARIM §9).
              meta: [
                part.brand,
                part.belowCritical && part.critical !== null
                  ? `En az stok ${quantityText(part.critical, part.unit)}`
                  : null,
                `Stok kodu ${part.code}`,
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: "Parça ve stok",
          onClick: () => navigation.navigate({ view: "parts" }),
        }}
        {...(nextStep === undefined ? {} : { nextStep })}
        actions={actions}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="part"
        tabs={
          part === null
            ? [{ id: "summary", label: "Özet", content: null }]
            : [
                {
                  id: "summary",
                  label: "Özet",
                  content: (
                    <PartSummary
                      part={part}
                      open={open}
                      classes={profile.qualityClasses === true ? classes : null}
                      onEdit={() => setDialog("edit")}
                    />
                  ),
                },
                ...(stocked
                  ? [
                      {
                        id: "stock",
                        label: "Stok",
                        frame: "cards" as const,
                        content: <PartStock part={part} save={stock.save} />,
                      },
                      {
                        id: "movements",
                        label: "Hareketler",
                        count: load.data?.movements.total ?? 0,
                        content: (
                          <>
                            <DataTable<PartMovement>
                              label="Hareketler"
                              rows={load.data?.movements.rows ?? []}
                              getRowKey={(row) => row.id}
                              emptyMessage="Henüz stok hareketi yok. Stok girişi ya da mal kabulle başlar."
                              columns={[
                                {
                                  key: "date",
                                  label: "Tarih",
                                  render: (row) => formatDate(row.date),
                                },
                                {
                                  key: "kind",
                                  label: "Hareket",
                                  isAlwaysVisible: true,
                                  render: (row) =>
                                    row.kind === "stock_correction"
                                      ? correctionText(row.isReversal)
                                      : (MOVEMENT_WORDS[row.kind] ??
                                        (row.direction > 0
                                          ? "Giriş"
                                          : "Çıkış")),
                                },
                                {
                                  key: "quantity",
                                  label: "Miktar",
                                  isNumeric: true,
                                  readOnly: "log",
                                  isAlwaysVisible: true,
                                  render: (row) =>
                                    `${row.direction > 0 ? "+" : "−"}${formatQuantity(row.quantity as never, 2)}`,
                                },
                                {
                                  key: "shelf",
                                  label: "Raf yeri",
                                  render: (row) => row.shelf ?? "–",
                                },
                                {
                                  key: "document",
                                  label: "Belge",
                                  isAlwaysVisible: true,
                                  render: (row) => (
                                    <Reference
                                      text={row.document?.label}
                                      onOpen={
                                        row.document === null
                                          ? undefined
                                          : () =>
                                              navigation.navigate(
                                                row.document as ServiceRoute
                                              )
                                      }
                                    />
                                  ),
                                },
                                {
                                  key: "note",
                                  label: "Not",
                                  render: (row) => row.note ?? "–",
                                  edit: textCell<PartMovement>({
                                    placeholder: "Açıklama ekleyin",
                                    maxLength: 200,
                                    value: (row) => row.note ?? "",
                                    canEdit: (row) => row.isCorrection,
                                    onSave: (row, note) =>
                                      saveCell(async () => {
                                        await call("parts.stock.note", {
                                          movement: row.id,
                                          note,
                                        });
                                        load.reload();
                                      }),
                                  }),
                                },
                                {
                                  key: "takeBack",
                                  srLabel: "Geri al",
                                  isPrintHidden: true,
                                  render: (row) =>
                                    row.isCorrection ? (
                                      <WriteButton
                                        type="button"
                                        variant={UIVariant.SECONDARY}
                                        size={UISize.SMALL}
                                        onClick={() => stock.takeBack(row.id)}
                                      >
                                        Geri al
                                      </WriteButton>
                                    ) : null,
                                },
                              ]}
                            />
                            {movementPages > 1 ? (
                              <Pagination
                                page={page}
                                totalPages={movementPages}
                                label="Hareket sayfaları"
                                onPageChange={setPage}
                              />
                            ) : null}
                          </>
                        ),
                      },
                    ]
                  : []),
              ]
        }
      />
      {part === null ? null : (
        <>
          {dialog === "enter" ? (
            <StockEntryDialog
              part={part}
              onClose={() => setDialog(null)}
              onSaved={reload}
            />
          ) : null}
          {dialog === "part-label" ? (
            <PartLabelDialog part={part} onClose={() => setDialog(null)} />
          ) : null}
          {dialog === "shelf-label" ? (
            <ShelfLabelDialog
              part={part}
              onClose={() => setDialog(null)}
              onShelfSaved={() => setRound((value) => value + 1)}
            />
          ) : null}
          {dialog === "settings" ? (
            <PartSettingsDialog
              part={part}
              onClose={() => setDialog(null)}
              onSaved={reload}
            />
          ) : null}
          {dialog === "edit" ? (
            <EditPartDialog part={part} onClose={close} onSaved={reload} />
          ) : null}
        </>
      )}
    </>
  );
};

/** Düzenle: the part's card in its record form, read first. */
const EditPartDialog = ({
  part,
  onClose,
  onSaved,
}: {
  readonly part: PartView;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement | null => {
  const { call, profile } = useService();
  const vatHint = useVatRateHint(part.vat);
  const [row, setRow] = useState<
    (Record<string, unknown> & { id: string; version: number }) | null
  >(null);
  useEffect(() => {
    void call<Record<string, unknown> & { id: string; version: number }>(
      "catalog.product:get",
      part.id
    ).then(setRow, (cause: unknown) => {
      toast.error(sayError(cause));
      onClose();
    });
  }, [call, part.id, onClose]);
  return row === null ? null : (
    <ServiceRecordDialog
      record="product"
      fields={
        profile.qualityClasses === true
          ? [...PART_FIELDS, ...QUALITY_FIELDS]
          : PART_FIELDS
      }
      more={["vat_rate", "exemption"]}
      hints={{ vat_rate: vatHint }}
      row={row}
      title={part.name}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
};

/** Özet: the card's codes, prices, shelf, critical level and supplier (a link). */
const PartSummary = ({
  part,
  open,
  classes = null,
  onEdit,
}: {
  readonly part: PartView;
  readonly open: ReturnType<typeof useOpen>;
  /** The quality classes of a program that has them (`profile.qualityClasses`); null otherwise. */
  readonly classes?: readonly QualityClass[] | null;
  /** Opens the card's form (Düzenle). */
  readonly onEdit: () => void;
}): ReactElement => (
  <FormGrid>
    {part.costMissing ? (
      <FormGridItem span={12}>
        {(part.purchasePrice ?? 0) === 0 ? (
          <Alert
            tone="warning"
            variant="inline"
            title="Alış fiyatı eksik"
            testId="part-cost-missing"
            action={
              <Button
                type="button"
                variant={UIVariant.SECONDARY}
                size={UISize.SMALL}
                onClick={onEdit}
              >
                Fiyatı gir
              </Button>
            }
          >
            Fiyatı girilmeden yapılan stok girişinin maliyeti bilinmez; kâr
            olduğundan yüksek görünür.
          </Alert>
        ) : (
          <Alert
            tone="warning"
            variant="inline"
            title="Eldeki stok fiyatsız girilmiş"
            testId="part-cost-missing"
          >
            Bu stoğun maliyeti 0 görünüyor; kullanıldığı işin kârı olduğundan
            yüksek çıkar. Bundan sonraki girişler karttaki alış fiyatıyla
            yazılır.
          </Alert>
        )}
      </FormGridItem>
    ) : null}
    <FormGridItem span={4}>
      <ReadOnlyValue label="Stok kodu" value={part.code} />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue
        label="OEM / üretici parça no"
        value={part.oem.length === 0 ? "–" : part.oem.join(", ")}
      />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue
        label="Muadil no"
        value={part.equivalent.length === 0 ? "–" : part.equivalent.join(", ")}
      />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue label="Marka" value={part.brand ?? "–"} />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue label="Birim" value={part.unit} />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue label="Barkod" value={part.barcode ?? "–"} />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue
        label="Alış fiyatı (KDV hariç)"
        value={priceText(part.purchasePrice)}
      />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue label="Satış fiyatı" value={priceText(part.salePrice)} />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue label="KDV" value={vatText(part.vat)} />
    </FormGridItem>
    {classes === null ? null : (
      <>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="Kalite sınıfı"
            value={classLabel(classes, part.qualityClass)}
          />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="Destek süresi"
            value={supportDaysText(
              supportDaysOf(classes, part.qualityClass, part.supportDays)
            )}
          />
        </FormGridItem>
      </>
    )}
    {part.tracksStock ? (
      <>
        <FormGridItem span={4}>
          <ReadOnlyValue label="Raf yeri" value={part.shelf?.code ?? "–"} />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="En az stok"
            value={
              part.critical === null
                ? "–"
                : quantityText(part.critical, part.unit)
            }
          />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="Tedarikçi"
            value={part.supplier?.name ?? "–"}
            onOpen={open("customer", part.supplier?.id)}
          />
        </FormGridItem>
      </>
    ) : null}
  </FormGrid>
);

/** Stok: on hand, reserved for work orders, on order and available; on hand per shelf. */
const PartStock = ({
  part,
  save,
}: {
  readonly part: PartView;
  readonly save: StockCounting["save"];
}): ReactElement => (
  <>
    <ContentCard title="Stok durumu" testId="part-stock">
      <FormGrid>
        <FormGridItem span={3}>
          <ReadOnlyValue
            label="Elde"
            value={quantityText(part.stock.onHand, part.unit)}
          />
        </FormGridItem>
        <FormGridItem span={3}>
          <ReadOnlyValue
            label="Rezerve (işlere ayrılan)"
            value={quantityText(part.stock.reserved, part.unit)}
          />
        </FormGridItem>
        <FormGridItem span={3}>
          <ReadOnlyValue
            label="Siparişte"
            value={quantityText(part.stock.onOrder, part.unit)}
          />
        </FormGridItem>
        <FormGridItem span={3}>
          <ReadOnlyValue
            label="Kullanılabilir"
            value={quantityText(part.stock.available, part.unit)}
          />
        </FormGridItem>
      </FormGrid>
    </ContentCard>
    <TableCard title="Raf yerine göre">
      <DataTable
        label="Raf yerine göre"
        rows={part.locations}
        getRowKey={(row) => `${row.warehouse}:${row.shelf}`}
        emptyMessage="Stokta yok."
        columns={[
          {
            key: "shelf",
            label: "Raf yeri",
            isAlwaysVisible: true,
            render: (row) => (row.shelf === "" ? "Rafsız" : row.shelf),
          },
          { key: "warehouse", label: "Depo", render: (row) => row.warehouse },
          {
            key: "onHand",
            label: "Elde",
            isNumeric: true,
            isAlwaysVisible: true,
            render: (row) => quantityText(row.onHand, part.unit),
            edit: stockCell<PartView["locations"][number]>(
              (row) =>
                part.tracking === "none"
                  ? {
                      product: part.id,
                      seen: row.onHand,
                      unit: part.unit,
                      place: {
                        warehouse: row.warehouseId,
                        location: row.locationId,
                      },
                    }
                  : null,
              save
            ),
          },
        ]}
      />
    </TableCard>
  </>
);

/** Stok girişi (FormDialog 480): the quantity onto a shelf (the part's unless another is named). */
const StockEntryDialog = ({
  part,
  onClose,
  onSaved,
}: {
  readonly part: PartView;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [quantity, setQuantity] = useState("");
  const [shelf, setShelf] = useState(part.shelf?.code ?? "");
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const amount = parseQuantity(quantity);
    if (amount === null || amount <= 0) {
      setError("Giren miktarı yazın.");
      return;
    }
    setSaving(true);
    try {
      await call("parts.stock.enter", {
        product: part.id,
        quantity: amount,
        ...(shelf.trim() === "" ? {} : { shelf: shelf.trim() }),
        ...(note.trim() === "" ? {} : { note: note.trim() }),
      });
      toast.success("Stok girişi yapıldı.");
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
      title={`Stok girişi · ${part.name}`}
      submitLabel="Stoğa ekle"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={quantity !== "" || note !== ""}
      error={error}
      size="compact"
      testId="stock-entry-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label={`Miktar (${part.unit})`} isRequired>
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
        <FormGridItem span={12}>
          <Field
            label="Raf yeri"
            hint="Yeni bir raf yazarsanız açılır ve parçanın rafı olur."
          >
            {(props) => (
              <Input
                {...props}
                value={shelf}
                onChange={(event) => setShelf(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Not">
            {(props) => (
              <Input
                {...props}
                value={note}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Parça etiketi (FormDialog 480): the size and how many; printed in the document preview. */
const PartLabelDialog = ({
  part,
  onClose,
}: {
  readonly part: PartView;
  readonly onClose: () => void;
}): ReactElement => {
  const { call, show } = useService();
  const [count, setCount] = useState("1");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const copies = Number(count.trim());
    if (!Number.isInteger(copies) || copies < 1 || copies > 500) {
      setError("Adet 1 ile 500 arasında bir sayı olmalı.");
      return;
    }
    setSaving(true);
    try {
      show(
        await call<LabelDocument>("parts.label.render", {
          label: "part",
          product: part.id,
          count: copies,
        })
      );
      onClose();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isWrite={false}
      isOpen
      onClose={onClose}
      title={`Parça etiketi · ${part.name}`}
      submitLabel="Yazdır"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="part-label-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <ReadOnlyValue label="Etiket" value="50 × 30 mm" />
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Adet" isRequired>
            {(props) => (
              <WholeNumberInput {...props} value={count} onChange={setCount} />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Raf etiketi (FormDialog 480): the part's shelf (asked and kept when it has none), this part or
 * one label for the shelf (its code, where it is, its group and part count); printed in the document preview.
 */
const ShelfLabelDialog = ({
  part,
  onClose,
  onShelfSaved,
}: {
  readonly part: PartView;
  readonly onClose: () => void;
  readonly onShelfSaved: () => void;
}): ReactElement => {
  const { call, show } = useService();
  const [shelf, setShelf] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (part.shelf === null && shelf.trim() === "") {
      setError("Raf yerini yazın.");
      return;
    }
    setSaving(true);
    try {
      if (part.shelf === null) {
        await call("parts.part.settings", {
          product: part.id,
          shelf: shelf.trim(),
          critical: part.critical,
          supplier: part.supplier?.id ?? null,
        });
        onShelfSaved();
      }
      show(
        await call<LabelDocument>("parts.label.render", {
          label: "shelf",
          product: part.id,
        })
      );
      onClose();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isWrite={false}
      isOpen
      onClose={onClose}
      title={`Raf etiketi · ${part.name}`}
      submitLabel="Yazdır"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      size="compact"
      testId="shelf-label-dialog"
    >
      <FormGrid>
        {part.shelf === null ? (
          <>
            <FormGridItem span={12}>
              <Alert tone="info">
                Parçanın raf yeri yok; yazdığınız raf parçanın rafı olur.
              </Alert>
            </FormGridItem>
            <FormGridItem span={12}>
              <Field label="Raf yeri" isRequired>
                {(props) => (
                  <Input
                    {...props}
                    value={shelf}
                    onChange={(event) => setShelf(event.target.value)}
                  />
                )}
              </Field>
            </FormGridItem>
          </>
        ) : (
          <>
            <FormGridItem span={12}>
              <ReadOnlyValue label="Raf yeri" value={part.shelf.code} />
            </FormGridItem>
          </>
        )}
        <FormGridItem span={12}>
          <ReadOnlyValue label="Etiket" value="100 × 50 mm" />
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Stok ayarları (FormDialog 480): the shelf, the critical level and the supplier. */
const PartSettingsDialog = ({
  part,
  onClose,
  onSaved,
}: {
  readonly part: PartView;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [shelf, setShelf] = useState(part.shelf?.code ?? "");
  const [critical, setCritical] = useState(
    part.critical === null ? "" : formatQuantity(part.critical as never, 2)
  );
  const [supplier, setSupplier] = useState<string | null>(
    part.supplier?.id ?? null
  );
  const { options: suppliers, load: suppliersRead } = useSuppliers();
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const level = critical.trim() === "" ? null : parseQuantity(critical);
    if (critical.trim() !== "" && (level === null || level < 0)) {
      setError("En az stoğu sayı olarak yazın.");
      return;
    }
    setSaving(true);
    try {
      await call("parts.part.settings", {
        product: part.id,
        shelf: shelf.trim() === "" ? null : shelf.trim(),
        critical: level,
        supplier,
      });
      toast.success("Kaydedildi.");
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
      title={`Stok ayarları · ${part.name}`}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[suppliersRead]}
      size="compact"
      testId="part-settings-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Raf yeri">
            {(props) => (
              <Input
                {...props}
                value={shelf}
                onChange={(event) => setShelf(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label={`En az stok (${part.unit})`}
            hint="Stok bunun altına inince parça amber görünür."
          >
            {(props) => (
              <Input
                {...props}
                inputMode="decimal"
                value={critical}
                onChange={(event) => setCritical(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Tedarikçi">
            {(props) => (
              <Select<string>
                id={props.id}
                label="Tedarikçi"
                placeholder="Tedarikçi seçin"
                options={[...suppliers]}
                value={supplier}
                onChange={setSupplier}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { PartPage };
