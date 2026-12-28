import { formatQuantity, parseQuantity } from "@handijitcom/app-kit";
import { useVatRateHint } from "@handijitcom/app-kit/program-react";
import {
  ListPage,
  RulesPanel,
  useLanding,
  useNavigation,
  WriteFormDialog,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  DEFAULT_PARTS_TABS,
  purchaseOrderStatus,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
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
import { moneyCell, selectCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  Reference,
  sayError,
  useCellSave,
  useLoad,
  useOpen,
  useRows,
  useService,
} from "../kit";
import type { Load, Page } from "../kit";
import { classLabel, useQualityClasses } from "../quality";
import { ServiceRecordDialog } from "../record-dialog";
import { correctionText, stockCell, useStockCount } from "../stock-count";
import { ListFilter } from "../list-filter";
import { panelOf, panelTabs } from "../panels";
import type { PagePanel } from "../panels";
import { useQualityClassesSection } from "./settings-sections";
import { useSuppliers } from "./contracts";
import { MORE_PART_FIELDS } from "./part";
import type { ServiceRoute } from "../routes";
import { ModelPriceDialog, ModelPricesTable } from "./model-prices";
import type { ModelPrice } from "./model-prices";
import { PackageTable, ServiceDialog, toKurus, toPrice4 } from "./services";
import type { Service } from "./services";

type Product = {
  readonly id: string;
  readonly version: number;
  readonly code: string;
  readonly name: string;
  readonly kind: string;
  readonly unit: string;
  readonly sale_price: number | null;
  readonly purchase_price: number | null;
  /** "Alış fiyatı eksik": no purchase price, or stock on hand entered without one. */
  readonly cost_missing: boolean;
  readonly brand: string | null;
  readonly quality_class: string | null;
  /** What the shop holds of it (`Qty4`); null for a card that keeps no stock. */
  readonly on_hand: number | null;
  /** `serial` and `lot` cards change with their numbers, not by hand. */
  readonly tracking: string;
};

type ToOrder = readonly {
  readonly supplier: string | null;
  readonly lines: readonly {
    readonly line: string;
    readonly workOrder: string;
    readonly workOrderCode: string;
    readonly description: string;
    readonly product: string;
    readonly quantity: number;
  }[];
}[];

type PurchaseOrder = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly date: string;
  readonly delivery_date: string | null;
  readonly account: string | null;
  readonly party_name: string;
  readonly status: string;
  readonly payable: number;
};

type OrderLines = {
  readonly id: string;
  readonly number: string | null;
  readonly lines: readonly {
    readonly id: string;
    readonly code: string | null;
    readonly description: string;
    readonly product: string;
    readonly quantity: number;
    readonly received: number;
    readonly tracking: string;
  }[];
  /** The order's goods receipts (Mal kabul). */
  readonly receipts: readonly {
    readonly id: string;
    readonly number: string | null;
    readonly date: string;
    readonly supplierDocument: string | null;
    readonly quantity: number;
  }[];
};

/**
 * Yeni parça / a part's form (ux/oto-servis.md 1.3): a card is always a part and its stock code
 * (P-000124) is the program's, made on the first save and never changed; the OEM / manufacturer
 * part no is its own field.
 */
const PRODUCT_FIELDS = [
  "name",
  "oem_code",
  "brand",
  "unit",
  "purchase_price",
  "sale_price",
  "min_stock",
  "shelf",
  "supplier",
  "barcode",
  "vat_rate",
  "exemption",
] as const;

type Movement = {
  readonly id: string;
  readonly date: string;
  readonly kind: string;
  readonly direction: number;
  readonly quantity: number;
  readonly product: string;
  readonly productId: string;
  readonly code: string;
  readonly warehouse: string;
  readonly sourceType: string | null;
  readonly isReversal: number;
  readonly workOrder: string | null;
  readonly workOrderId: string | null;
};

/** A movement's kind in the shop's words; its direction says in or out otherwise. */
const MOVEMENT_KINDS: Readonly<Record<string, string>> = {
  receipt: "Mal kabul",
  issue: "İşe verildi",
  sale: "Satış",
  return: "İade",
  supplier_return: "Tedarikçiye iade",
  transfer: "Depolar arası",
  count: "Sayım",
  adjustment: "Düzeltme",
  opening: "Açılış",
};

/** Each tab's name; the program's profile says which it has (`partsTabs`). */
const TAB_LABELS: Readonly<Record<string, string>> = {
  products: "Parçalar",
  "model-prices": "Model fiyatları",
  packages: "Montaj paketleri",
  movements: "Stok hareketleri",
  "to-order": "Sipariş edilecekler",
  orders: "Tedarikçi siparişleri",
  receive: "Mal kabul",
};

/** A part's quality class and its own support days (`profile.qualityClasses`). */
const QUALITY_FIELDS = ["quality_class", "support_days"] as const;

/** A price kept in `Price4` (kuruş × 100) as an amount. */
const moneyOfPrice = (price: number | null): string =>
  price === null ? "" : formatMoney(toKurus(price));

/** A price of the card as its cell takes it, and what the cell writes. */
const priceCell = (
  field: "sale_price" | "purchase_price",
  save: ReturnType<typeof useCellSave>
) =>
  moneyCell<Product>({
    minorDigits: 2,
    min: 0,
    placeholder: "–",
    value: (row) => {
      const price = row[field];
      return price === null ? null : toKurus(price);
    },
    onSave: (row, kurus) =>
      save(row, { [field]: kurus === null ? null : toPrice4(kurus) }),
  });

/** Whether the card has no purchase price yet (blank, or 0). */
const hasNoPrice = (row: Product): boolean => (row.purchase_price ?? 0) === 0;

/**
 * Parça ve stok (ListPage): the parts and services, the parts the work orders wait for (ordered
 * from their suppliers in one step), the suppliers' orders and the goods to receive.
 */
const PartsPage = ({
  tab: initial,
  isLow = false,
}: {
  readonly tab?: string;
  /** The parts running out only, until the filter is taken off. */
  readonly isLow?: boolean;
}): ReactElement => {
  const { call, term, profile } = useService();
  const vatHint = useVatRateHint();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const tabs = profile.partsTabs ?? DEFAULT_PARTS_TABS;
  const [tab, setTab] = useState<string>(initial ?? tabs[0] ?? "products");
  const [search, setSearch] = useState("");
  const [costMissing, setCostMissing] = useState(false);
  const [dialog, setDialog] = useState<
    | { kind: "product" }
    | { kind: "order" }
    | { kind: "receive"; order: PurchaseOrder }
    | { kind: "model-price"; price?: ModelPrice }
    | { kind: "package" }
    | null
  >(null);
  const hasModelPrices = tabs.includes("model-prices");
  const hasPackages = tabs.includes("packages");
  const hasQuality = profile.qualityClasses === true;
  // After the lists: the quality classes' support periods (TASARIM section 2).
  const quality = useQualityClassesSection();
  const panels: readonly PagePanel[] = hasQuality
    ? [
        {
          id: "rules",
          label: "Kurallar",
          content: (
            <RulesPanel
              sections={[
                {
                  id: "quality-classes",
                  label: "Parça kalitesi ve destek",
                  description:
                    "Servisin değiştirdiği parçaya en az 180 gün destek verilir (Satış Sonrası Hizmetler Yönetmeliği md. 10/7); boş bırakılan sınıfa süre yazılmaz.",
                  ...quality,
                },
              ]}
            />
          ),
        },
      ]
    : [];
  const panel = panels.find((each) => each.id === tab);
  const [round, setRound] = useState(0);
  const reload = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  const asked = { search };
  // Parça ve stok lists parts only (ux/oto-servis.md 1.3).
  const products = useRows<Product>(
    "catalog.product:list",
    {
      ...asked,
      filters: {
        kind: ["stock"],
        ...(costMissing ? { "cost-missing": true } : {}),
        ...(isLow ? { "low-stock": true } : {}),
      },
    },
    [round]
  );
  // How many parts lack their cost, whatever is searched: the filter shows while there are any.
  const missing = useLoad(
    () =>
      call<Page<Product>>("catalog.product:list", {
        filters: { kind: ["stock"], "cost-missing": true },
        limit: 1,
      }),
    [round]
  );
  const save = useCellSave("catalog.product", () => {
    products.reload();
    missing.reload();
  });
  const stock = useStockCount(() => setRound((value) => value + 1));
  const missingCount = missing.data?.total ?? 0;
  const showAll = (): void =>
    navigation.replace({ view: "parts", tab: "products" });
  const movements = useRows<Movement>("workorder.view.stockMovements", asked, [
    round,
  ]);
  const toOrder = useLoad(
    () => call<ToOrder>("parts.toOrder.list", {}).catch(() => [] as ToOrder),
    [round]
  );
  const orders = useRows<PurchaseOrder>("parts.purchase-order:list", asked, [
    round,
  ]);
  const classes = useQualityClasses(round);
  // Model fiyatları: the shop's repairs by device model (Hizmet cards with a model).
  const modelPrices = useLoad(
    () =>
      hasModelPrices
        ? call<{ rows: readonly ModelPrice[]; total: number }>(
            "catalog.service.list",
            { ...(search === "" ? {} : { search }), packages: false }
          )
        : Promise.resolve({ rows: [] as readonly ModelPrice[], total: 0 }),
    [search, round, hasModelPrices]
  );
  // Montaj paketleri: the installations with the parts their price includes.
  const packages = useLoad(
    () =>
      hasPackages
        ? call<{ rows: readonly Service[]; total: number }>(
            "catalog.service.list",
            { ...(search === "" ? {} : { search }), packages: true }
          )
        : Promise.resolve({ rows: [] as readonly Service[], total: 0 }),
    [search, round, hasPackages]
  );
  const toOrderLines = (toOrder.data ?? []).flatMap((group) => group.lines);
  const toReceive = orders.rows.filter(
    (row) => row.status === "final" || row.status === "approved"
  );
  const counts: Readonly<Record<string, number | null | undefined>> = {
    products: products.data?.total,
    "model-prices": modelPrices.data?.total,
    packages: packages.data?.total,
    movements: movements.data?.total,
    "to-order": toOrder.data === null ? null : toOrderLines.length,
    orders: orders.data?.total,
    receive: orders.data === null ? null : toReceive.length,
  };
  const current =
    tab === "products"
      ? products
      : tab === "packages"
        ? packages
        : tab === "model-prices"
          ? modelPrices
          : tab === "movements"
            ? movements
            : tab === "to-order"
              ? toOrder
              : orders;
  const isEmpty =
    tab === "products"
      ? products.rows.length === 0
      : tab === "packages"
        ? (packages.data?.rows.length ?? 0) === 0
        : tab === "model-prices"
          ? (modelPrices.data?.rows.length ?? 0) === 0
          : tab === "movements"
            ? movements.rows.length === 0
            : tab === "to-order"
              ? toOrderLines.length === 0
              : tab === "orders"
                ? orders.rows.length === 0
                : toReceive.length === 0;
  const primary =
    tab === "to-order"
      ? {
          label: "Sipariş ver",
          isNew: true,
          onClick: () => setDialog({ kind: "order" }),
        }
      : tab === "packages"
        ? {
            label: "Paket ekle",
            isNew: true,
            onClick: () => setDialog({ kind: "package" }),
          }
        : tab === "model-prices"
          ? {
              label: "Model fiyatı ekle",
              isNew: true,
              onClick: () => setDialog({ kind: "model-price" }),
            }
          : {
              label: `Yeni ${term("part").toLocaleLowerCase("tr-TR")}`,
              onClick: () => setDialog({ kind: "product" }),
            };
  const orderColumns = [
    {
      key: "number",
      label: "No",
      isAlwaysVisible: true,
      render: (row: PurchaseOrder) => row.number ?? "Taslak",
    },
    {
      key: "supplier",
      label: "Tedarikçi",
      render: (row: PurchaseOrder) => (
        <Reference
          text={row.party_name}
          onOpen={open("customer", row.account)}
        />
      ),
    },
    {
      key: "date",
      label: "Tarih",
      render: (row: PurchaseOrder) => formatDate(row.date),
    },
    {
      key: "delivery",
      label: "Teslim günü",
      render: (row: PurchaseOrder) =>
        row.delivery_date === null ? "–" : formatDate(row.delivery_date),
    },
    {
      key: "status",
      label: "Durum",
      render: (row: PurchaseOrder) => {
        const status = purchaseOrderStatus(row.status);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      key: "payable",
      label: "Tutar",
      isMoney: true,
      readOnly: "final" as const,
      render: (row: PurchaseOrder) => formatMoney(row.payable),
    },
  ];
  return (
    <>
      <ListPage
        // The menu item's own name (a tyre hotel's "Ürün ve stok"), else the sector's word.
        title={
          profile.labels?.parts ??
          (term("part.plural") === "Parçalar"
            ? "Parça ve stok"
            : `${term("part.plural")} ve stok`)
        }
        {...(panel === undefined
          ? {
              primaryAction:
                tab === "to-order" && toOrderLines.length === 0
                  ? {
                      label: `Yeni ${term("part").toLocaleLowerCase("tr-TR")}`,
                      onClick: () => setDialog({ kind: "product" }),
                    }
                  : primary,
            }
          : {})}
        tabs={{
          items: [
            ...tabs.map((id) => ({
              id,
              // The first tab is the sector's word for its goods ("Parçalar", "Ürünler").
              label:
                id === "products"
                  ? term("part.plural")
                  : (TAB_LABELS[id] as string),
              count: counts[id] ?? null,
            })),
            ...panelTabs(panels),
          ],
          activeId: tab,
          onChange: (id) => {
            navigation.replace({ view: "parts", tab: id });
          },
        }}
        {...panelOf(panel)}
        {...(tab === "products" && (costMissing || missingCount > 0)
          ? {
              actions: (
                <Button
                  type="button"
                  variant={UIVariant.SECONDARY}
                  onClick={() => setCostMissing(!costMissing)}
                >
                  {costMissing
                    ? "Tümünü göster"
                    : `Alış fiyatı eksik (${String(missingCount)})`}
                </Button>
              ),
            }
          : {})}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "model-prices"
              ? "Model ya da onarım"
              : tab === "packages"
                ? "Paket adı"
                : "Ad, kod ya da tedarikçi",
        }}
        isLoading={current.isLoading && current.data === null}
        {...("foot" in current ? current.foot : {})}
        error={current.error}
        onRetry={current.reload}
        isEmpty={isEmpty}
        isFiltered={
          search !== "" || (tab === "products" && (costMissing || isLow))
        }
        onClearFilter={() => {
          if (isLow) showAll();
          setSearch("");
          setCostMissing(false);
        }}
        empty={
          tab === "packages"
            ? {
                title: "Henüz montaj paketi yok.",
                description:
                  "Montajı fiyatına dahil parçaları ve miktarlarıyla tanımlayın; işte Hizmet listesinden seçilir, fazlası Hizmetler’e ayrı satır olarak eklenir.",
                action: {
                  label: "Paket ekle",
                  onClick: () => setDialog({ kind: "package" }),
                },
              }
            : tab === "model-prices"
              ? {
                  title: "Henüz model fiyatı yok.",
                  description:
                    "Onarımların fiyatını modele ve parça kalitesine göre ekleyin; işte listeden seçerken cihazın modelinin fiyatları önce gelir.",
                  action: {
                    label: "Model fiyatı ekle",
                    onClick: () => setDialog({ kind: "model-price" }),
                  },
                }
              : tab === "movements"
                ? {
                    title: "Stok hareketi yok.",
                    description:
                      "Mal kabul ve işe verilen parçalar burada listelenir.",
                  }
                : tab === "to-order"
                  ? {
                      title: "Sipariş edilecek parça yok.",
                      description: `Stokta olmayan parça ${term("workOrder.dat").toLocaleLowerCase("tr-TR")} yazılınca burada listelenir.`,
                    }
                  : tab === "receive"
                    ? {
                        title: "Gelmesi beklenen sipariş yok.",
                        description:
                          "Verilen siparişler gelince burada teslim alınır.",
                      }
                    : tab === "orders"
                      ? {
                          title: "Tedarikçi siparişi yok.",
                          description:
                            "Sipariş edilecekler sekmesinden sipariş verin.",
                        }
                      : {
                          title: "Henüz parça yok.",
                          description:
                            "Sattığınız parça ve hizmetleri ekleyin; işe listeden eklenir.",
                          action: {
                            label: `Yeni ${term("part").toLocaleLowerCase("tr-TR")}`,
                            onClick: () => setDialog({ kind: "product" }),
                          },
                        }
        }
        testId="parts"
      >
        {tab === "products" && isLow ? (
          <ListFilter group="Stok" label="Azalan parça" onRemove={showAll} />
        ) : null}
        {tab === "packages" ? (
          <PackageTable
            rows={packages.data?.rows ?? []}
            reload={packages.reload}
          />
        ) : tab === "model-prices" ? (
          <ModelPricesTable
            rows={modelPrices.data?.rows ?? []}
            classes={classes}
            reload={modelPrices.reload}
            onOpen={(row) => setDialog({ kind: "model-price", price: row })}
          />
        ) : tab === "products" ? (
          <DataTable<Product>
            label={term("part.plural")}
            rows={products.rows}
            getRowKey={(row) => row.id}
            // A part opens its page (ux/oto-servis.md 1.3), not a dialog.
            onRowActivate={(row) =>
              navigation.navigate({ view: "part", id: row.id })
            }
            columns={[
              {
                key: "code",
                label: "Kod",
                render: (row) => row.code,
                edit: textCell({
                  value: (row) => row.code,
                  onSave: (row, code) =>
                    code === "" ? "Kodu yazın." : save(row, { code }),
                }),
              },
              {
                key: "name",
                label: "Ad",
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "brand",
                label: "Marka",
                render: (row) => row.brand,
                edit: textCell({
                  placeholder: "Marka yazın",
                  value: (row) => row.brand ?? "",
                  onSave: (row, brand) => save(row, { brand: brand || null }),
                }),
              },
              ...(hasQuality
                ? [
                    {
                      key: "quality",
                      label: "Kalite sınıfı",
                      render: (row: Product) =>
                        classLabel(classes, row.quality_class),
                      edit: selectCell<Product, string>({
                        options: classes.map((each) => ({
                          value: each.code,
                          label: each.label,
                        })),
                        value: (row) => row.quality_class,
                        onSave: (row, quality) =>
                          save(row, { quality_class: quality }),
                      }),
                    },
                  ]
                : []),
              {
                key: "stock",
                label: "Stok",
                isNumeric: true,
                render: (row) =>
                  row.on_hand === null
                    ? "–"
                    : formatQuantity(row.on_hand as never, 2, row.unit),
                edit: stockCell<Product>(
                  (row) =>
                    row.on_hand === null || row.tracking !== "none"
                      ? null
                      : {
                          product: row.id,
                          seen: row.on_hand,
                          unit: row.unit,
                        },
                  stock.save
                ),
              },
              {
                key: "price",
                label: "Satış fiyatı",
                // Empty for a part without a price: numeric, not a bare amount.
                isNumeric: true,
                render: (row) => moneyOfPrice(row.sale_price),
                edit: priceCell("sale_price", save),
              },
              ...(costMissing || missingCount > 0
                ? [
                    {
                      key: "cost",
                      label: "Alış fiyatı",
                      isNumeric: true,
                      isAlwaysVisible: true,
                      render: (row: Product) =>
                        hasNoPrice(row)
                          ? ""
                          : row.cost_missing
                            ? `${moneyOfPrice(row.purchase_price)} · eldeki stok fiyatsız`
                            : moneyOfPrice(row.purchase_price),
                      edit: priceCell("purchase_price", save),
                    },
                  ]
                : []),
            ]}
          />
        ) : tab === "movements" ? (
          <DataTable<Movement>
            label="Stok hareketleri"
            rows={movements.rows}
            getRowKey={(row) => row.id}
            columns={[
              {
                key: "date",
                label: "Tarih",
                render: (row) => formatDate(row.date),
              },
              { key: "code", label: "Kod", render: (row) => row.code },
              {
                key: "product",
                label: term("part"),
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.product}
                    onOpen={open("part", row.productId)}
                  />
                ),
              },
              {
                key: "warehouse",
                label: "Depo",
                render: (row) => row.warehouse || "–",
              },
              {
                key: "kind",
                label: "Hareket",
                render: (row) =>
                  row.kind === "stock_correction"
                    ? correctionText(row.isReversal === 1)
                    : (MOVEMENT_KINDS[row.kind] ??
                      (row.direction > 0 ? "Giriş" : "Çıkış")),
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
                key: "source",
                label: "Belge",
                render: (row) =>
                  row.workOrder === null ? (
                    row.sourceType === "commercialdocument.document" ? (
                      "Tedarikçi belgesi"
                    ) : (
                      "–"
                    )
                  ) : (
                    <Reference
                      text={row.workOrder}
                      onOpen={open("work-order", row.workOrderId)}
                    />
                  ),
              },
            ]}
          />
        ) : tab === "to-order" ? (
          <DataTable
            label="Sipariş edilecekler"
            rows={toOrderLines}
            getRowKey={(row) => row.line}
            onRowActivate={() => setDialog({ kind: "order" })}
            columns={[
              {
                key: "order",
                label: term("workOrder"),
                render: (row) => (
                  <Reference
                    text={row.workOrderCode}
                    onOpen={open("work-order", row.workOrder)}
                  />
                ),
              },
              {
                key: "description",
                label: term("part"),
                isAlwaysVisible: true,
                render: (row) => (
                  <Reference
                    text={row.description}
                    onOpen={open("part", row.product)}
                  />
                ),
              },
              {
                key: "quantity",
                label: "Miktar",
                isNumeric: true,
                readOnly: "log",
                render: (row) => formatQuantity(row.quantity as never, 2),
              },
            ]}
          />
        ) : (
          <DataTable<PurchaseOrder>
            label={tab === "receive" ? "Mal kabul" : "Tedarikçi siparişleri"}
            rows={tab === "receive" ? toReceive : orders.rows}
            getRowKey={(row) => row.id}
            // An order opens its page; on Mal kabul, a row is received at once.
            onRowActivate={(row) => {
              if (tab === "orders")
                navigation.navigate({ view: "purchase-order", id: row.id });
              else setDialog({ kind: "receive", order: row });
            }}
            columns={orderColumns}
          />
        )}
      </ListPage>
      {dialog?.kind === "product" ? (
        <ServiceRecordDialog
          record="product"
          fields={
            hasQuality ? [...PRODUCT_FIELDS, ...QUALITY_FIELDS] : PRODUCT_FIELDS
          }
          more={MORE_PART_FIELDS}
          hints={{ vat_rate: vatHint }}
          title={`Yeni ${term("part").toLocaleLowerCase("tr-TR")}`}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {dialog?.kind === "package" ? (
        <ServiceDialog
          isPackage
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            land({ view: "package", id: saved });
          }}
        />
      ) : null}
      {dialog?.kind === "model-price" ? (
        <ModelPriceDialog
          {...(dialog.price === undefined ? {} : { price: dialog.price })}
          classes={classes}
          onClose={() => setDialog(null)}
          onSaved={reload}
        />
      ) : null}
      {dialog?.kind === "order" ? (
        <OrderDialog
          groups={toOrder.data ?? []}
          read={toOrder}
          onClose={() => setDialog(null)}
          onOrdered={() => {
            // The goods to receive next; a program without that tab follows its orders.
            setTab(tabs.includes("receive") ? "receive" : "orders");
            reload();
          }}
        />
      ) : null}
      {dialog?.kind === "receive" ? (
        <ReceiveDialog
          order={dialog.order}
          onClose={() => setDialog(null)}
          onReceived={reload}
        />
      ) : null}
    </>
  );
};

/**
 * Sipariş ver (FormDialog 640): each waiting part with its supplier (the card's, else chosen);
 * one order per supplier is drafted and sent at once.
 */
const OrderDialog = ({
  groups,
  read,
  onClose,
  onOrdered,
}: {
  readonly groups: ToOrder;
  /** The read `groups` comes of. */
  readonly read: Load<unknown>;
  readonly onClose: () => void;
  readonly onOrdered: () => void;
}): ReactElement => {
  const { call } = useService();
  const open = useOpen();
  const { options: suppliers, load: suppliersRead } = useSuppliers();
  // Picked here; a line nobody touched goes to its card's supplier.
  const [picked, setPicked] = useState<Readonly<Record<string, string | null>>>(
    {}
  );
  const chosen: Readonly<Record<string, string | null>> = {
    ...Object.fromEntries(
      groups.flatMap((group) =>
        group.lines.map((line) => [line.line, group.supplier])
      )
    ),
    ...picked,
  };
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const lines = groups.flatMap((group) => group.lines);
  const submit = async (): Promise<void> => {
    const items = lines.flatMap((line) => {
      const supplier = chosen[line.line];
      return supplier === null || supplier === undefined
        ? []
        : [{ supplier, line: line.line }];
    });
    if (items.length === 0) {
      setError("Parçalara tedarikçi seçin.");
      return;
    }
    setSaving(true);
    try {
      const drafts = await call<string[]>("parts.purchaseOrder.draft", {
        items,
      });
      for (const draft of drafts) {
        const row = await call<PurchaseOrder>(
          "parts.purchase-order:get",
          draft
        );
        await call("parts.purchaseOrder.issue", {
          id: row.id,
          version: row.version,
        });
      }
      toast.success(`${String(drafts.length)} tedarikçiye sipariş verildi.`);
      onOrdered();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Sipariş ver"
      submitLabel="Sipariş ver"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      reads={[read, suppliersRead]}
      size="standard"
      testId="order-dialog"
    >
      <FormGrid>
        {lines.map((line) => (
          <FormGridItem span={12} key={line.line}>
            <Field
              label={
                <>
                  {line.workOrderCode} ·{" "}
                  <Reference
                    text={line.description}
                    onOpen={open("part", line.product)}
                  />{" "}
                  · {formatQuantity(line.quantity as never, 2)}
                </>
              }
            >
              {(props) => (
                <Select<string>
                  id={props.id}
                  label="Tedarikçi"
                  placeholder="Tedarikçi seçin"
                  options={[...suppliers]}
                  value={chosen[line.line] ?? null}
                  onChange={(value) =>
                    setPicked({ ...picked, [line.line]: value })
                  }
                />
              )}
            </Field>
          </FormGridItem>
        ))}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Mal kabul (FormDialog 640): the quantities that came (all by default), and serials if tracked. */
const ReceiveDialog = ({
  order,
  onClose,
  onReceived,
}: {
  readonly order: PurchaseOrder;
  readonly onClose: () => void;
  readonly onReceived: () => void;
}): ReactElement => {
  const { call, print, excel } = useService();
  const open = useOpen();
  const read = useLoad(
    () => call<OrderLines>("parts.purchaseOrder.lines", { id: order.id }),
    [order.id]
  );
  const lines = read.data?.lines ?? [];
  // What came, as typed; a line nobody touched came whole.
  const [typed, setTyped] = useState<Readonly<Record<string, string>>>({});
  const quantityOf = (line: OrderLines["lines"][number]): string =>
    typed[line.id] ??
    formatQuantity(Math.max(0, line.quantity - line.received) as never, 2);
  const [serials, setSerials] = useState<Readonly<Record<string, string>>>({});
  const [document, setDocument] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    const items = lines.flatMap((line) => {
      const quantity = parseQuantity(quantityOf(line));
      if (quantity === null || quantity <= 0) return [];
      const extra = (serials[line.id] ?? "").trim();
      return [
        {
          line: line.id,
          quantity,
          ...(line.tracking === "serial"
            ? { serials: extra.split(/[\s,]+/).filter(Boolean) }
            : {}),
          ...(line.tracking === "lot" && extra !== "" ? { lot: extra } : {}),
        },
      ];
    });
    if (items.length === 0) {
      setError("Gelen miktarı yazın.");
      return;
    }
    setSaving(true);
    try {
      await call("parts.receive", {
        order: order.id,
        lines: items,
        ...(document.trim() === ""
          ? {}
          : { supplierDocument: document.trim() }),
      });
      toast.success("Mal kabul yapıldı; bekleyen işlere ayrıldı.");
      onReceived();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Mal kabul · ${order.number ?? ""}`}
      description={order.party_name}
      submitLabel="Teslim al"
      onSubmit={submit}
      isSubmitting={isSaving}
      reads={[read]}
      error={error}
      size="standard"
      testId="receive-dialog"
    >
      <FormGrid>
        {lines.map((line) => (
          <FormGridItem span={12} key={line.id}>
            <Field
              label={
                <>
                  <Reference
                    text={line.description}
                    onOpen={open("part", line.product)}
                  />{" "}
                  (gelen miktar)
                </>
              }
            >
              {(props) => (
                <Input
                  {...props}
                  inputMode="decimal"
                  value={quantityOf(line)}
                  onChange={(event) =>
                    setTyped({
                      ...typed,
                      [line.id]: event.target.value,
                    })
                  }
                />
              )}
            </Field>
            {line.tracking === "none" ? null : (
              <Field
                label={
                  line.tracking === "serial" ? "Seri numaraları" : "Parti no"
                }
              >
                {(props) => (
                  <Input
                    {...props}
                    value={serials[line.id] ?? ""}
                    onChange={(event) =>
                      setSerials({ ...serials, [line.id]: event.target.value })
                    }
                  />
                )}
              </Field>
            )}
          </FormGridItem>
        ))}
        <FormGridItem span={12}>
          <WriteButton
            isWrite={false}
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() =>
              print({ output: "purchase-order", record: order.id })
            }
          >
            Siparişi yazdır
          </WriteButton>{" "}
          <WriteButton
            isWrite={false}
            type="button"
            variant={UIVariant.SECONDARY}
            onClick={() =>
              excel({ output: "purchase-order", record: order.id })
            }
          >
            Excel'e aktar
          </WriteButton>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Tedarikçinin irsaliye ya da fatura no">
            {(props) => (
              <Input
                {...props}
                value={document}
                onChange={(event) => setDocument(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export type { OrderLines, PurchaseOrder };
export { PartsPage, ReceiveDialog };
