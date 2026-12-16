import { formatPct, formatQuantity, parseQuantity } from "@handijitcom/app-kit";
import {
  ContentCard,
  RecordPage,
  TableCard,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  Alert,
  DataTable,
  Field,
  FormDialog,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  ReadOnlyValue,
  SegmentedControl,
  Select,
  toast,
} from "@handijitcom/ui";
import type { MenuItem, NextStep } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import { Reference, sayError, useLoad, useOpen, useService } from "../kit";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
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
  readonly vatRate: number;
  readonly barcode: string | null;
  readonly oem: readonly string[];
  readonly equivalent: readonly string[];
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
  readonly locations: readonly {
    readonly warehouse: string;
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

/** The label sizes a part or a shelf label takes (`@handijitcom/barcode`'s, in mm). */
const LABEL_SIZE_OPTIONS = [
  { value: "40x30", label: "40 × 30 mm" },
  { value: "50x30", label: "50 × 30 mm" },
  { value: "60x40", label: "60 × 40 mm" },
  { value: "100x50", label: "100 × 50 mm" },
  { value: "100x100", label: "100 × 100 mm" },
  { value: "100x150", label: "100 × 150 mm" },
];

/** The fields of a part's card in its form (Düzenle). */
const PART_FIELDS = [
  "code",
  "name",
  "brand",
  "unit",
  "purchase_price",
  "sale_price",
  "vat_rate",
  "barcode",
  "oem_code",
  "equivalent_code",
] as const;

/** A price kept in `Price4` (kuruş × 100) as an amount. */
const priceText = (price: number | null): string =>
  price === null ? "–" : formatMoney(Math.round(price / 100));

/** A quantity with the part's unit ("12 adet"). */
const quantityText = (quantity: number, unit: string): string =>
  formatQuantity(quantity as never, 2, unit);

/**
 * A part (RecordPage, ux/oto-servis.md 1.3): its name, part no and brand, its stock (amber below
 * its critical level), "Stok girişi" its next step, its part and shelf labels visible beside it;
 * the tabs Özet, Stok and Hareketler (each movement's document a link, R5).
 */
const PartPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [round, setRound] = useState(0);
  const [dialog, setDialog] = useState<
    "enter" | "part-label" | "shelf-label" | "settings" | "edit" | null
  >(null);
  const load = useLoad(async () => {
    const [part, movements] = await Promise.all([
      call<PartView>("parts.part.view", { product: id }),
      call<Page<PartMovement>>("parts.part.movements", { product: id }),
    ]);
    return { part, movements };
  }, [id, round]);
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const close = useCallback(() => setDialog(null), []);
  const part = load.data?.part ?? null;
  const stocked = part?.tracksStock === true;
  const nextStep: NextStep | undefined = stocked
    ? { label: "Stok girişi", onClick: () => setDialog("enter") }
    : undefined;
  const actions: MenuItem[] = [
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
                  ? `Kritik seviye ${quantityText(part.critical, part.unit)}`
                  : null,
                `Parça no ${part.code}`,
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
                  content: <PartSummary part={part} open={open} />,
                },
                ...(stocked
                  ? [
                      {
                        id: "stock",
                        label: "Stok",
                        frame: "cards" as const,
                        content: <PartStock part={part} />,
                      },
                      {
                        id: "movements",
                        label: "Hareketler",
                        count: load.data?.movements.total ?? 0,
                        content: (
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
                                  MOVEMENT_WORDS[row.kind] ??
                                  (row.direction > 0 ? "Giriş" : "Çıkış"),
                              },
                              {
                                key: "quantity",
                                label: "Miktar",
                                isNumeric: true,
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
                              },
                            ]}
                          />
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
  const { call } = useService();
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
      fields={PART_FIELDS}
      row={row}
      title={part.name}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
};

/** Özet: the card's codes, prices, shelf, critical level and supplier (a link, R5). */
const PartSummary = ({
  part,
  open,
}: {
  readonly part: PartView;
  readonly open: ReturnType<typeof useOpen>;
}): ReactElement => (
  <FormGrid>
    <FormGridItem span={4}>
      <ReadOnlyValue label="Parça no" value={part.code} />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue
        label="OEM no"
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
        label="Alış fiyatı"
        value={priceText(part.purchasePrice)}
      />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue label="Satış fiyatı" value={priceText(part.salePrice)} />
    </FormGridItem>
    <FormGridItem span={4}>
      <ReadOnlyValue label="KDV" value={formatPct(part.vatRate as never)} />
    </FormGridItem>
    {part.tracksStock ? (
      <>
        <FormGridItem span={4}>
          <ReadOnlyValue label="Raf yeri" value={part.shelf?.code ?? "–"} />
        </FormGridItem>
        <FormGridItem span={4}>
          <ReadOnlyValue
            label="Kritik seviye"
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
const PartStock = ({ part }: { readonly part: PartView }): ReactElement => (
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
            label="Rezerve (iş emirlerine ayrılan)"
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
    <FormDialog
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
    </FormDialog>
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
  const [size, setSize] = useState("50x30");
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
          size,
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
    <FormDialog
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
          <Field label="Etiket boyu" isRequired>
            {(props) => (
              <Select<string>
                id={props.id}
                label="Etiket boyu"
                options={LABEL_SIZE_OPTIONS}
                value={size}
                onChange={(value) => setSize(value ?? "50x30")}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Adet" isRequired>
            {(props) => (
              <Input
                {...props}
                inputMode="numeric"
                value={count}
                onChange={(event) => setCount(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </FormDialog>
  );
};

/**
 * Raf etiketi (FormDialog 480): the part's shelf (asked and kept when it has none), this part or
 * every part on the shelf, and the size; printed in the document preview.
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
  const [whole, setWhole] = useState("one");
  const [size, setSize] = useState("100x50");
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
          size,
          whole: whole === "all",
        })
      );
      onClose();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <FormDialog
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
            {part.shelfParts > 1 ? (
              <FormGridItem span={12}>
                <SegmentedControl
                  label="Etiketler"
                  value={whole}
                  onChange={setWhole}
                  options={[
                    { value: "one", label: "Yalnız bu parça" },
                    {
                      value: "all",
                      label: `Raftaki bütün parçalar (${String(part.shelfParts)})`,
                    },
                  ]}
                />
              </FormGridItem>
            ) : null}
          </>
        )}
        <FormGridItem span={12}>
          <Field label="Etiket boyu" isRequired>
            {(props) => (
              <Select<string>
                id={props.id}
                label="Etiket boyu"
                options={LABEL_SIZE_OPTIONS}
                value={size}
                onChange={(value) => setSize(value ?? "100x50")}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </FormDialog>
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
  const [suppliers, setSuppliers] = useState<
    readonly { value: string; label: string }[]
  >([]);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void call<Page<{ id: string; name: string }>>("party.account:list", {
      limit: 200,
    }).then(
      (page) =>
        setSuppliers(
          page.rows.map((row) => ({ value: row.id, label: row.name }))
        ),
      () => setSuppliers([])
    );
  }, [call]);
  const submit = async (): Promise<void> => {
    const level = critical.trim() === "" ? null : parseQuantity(critical);
    if (critical.trim() !== "" && (level === null || level < 0)) {
      setError("Kritik seviyeyi sayı olarak yazın.");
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
    <FormDialog
      isOpen
      onClose={onClose}
      title={`Stok ayarları · ${part.name}`}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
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
            label={`Kritik seviye (${part.unit})`}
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
    </FormDialog>
  );
};

export { PartPage };
