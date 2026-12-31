import {
  formatQuantity,
  parsePrice,
  parseQuantity,
} from "@handijitcom/app-kit";
import {
  ContentCard,
  ListPage,
  RecordPage,
  TableCard,
  useLanding,
  useNavigation,
  WriteFormDialog,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  OPEN_QUOTE_STATES,
  QUOTE_OPTION_LIMIT,
  QUOTE_STATES,
} from "@handijitcom/engine-service-and-work-order";
import type { RecordAction } from "@handijitcom/app-kit/react";
import type { QuoteState } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ChipGroup,
  Combobox,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatMoney,
  Input,
  MoneyInput,
  ReadOnlyValue,
  Select,
  StatusBadge,
  TotalsList,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type {} from "@handijitcom/ui";
import {
  dateCell,
  moneyCell,
  numberCell,
  textCell,
} from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useEffect, useRef, useState } from "react";

import {
  usePageTab,
  fieldError,
  Reference,
  saveCell,
  sayError,
  useCellSave,
  useLoad,
  useOpen,
  useRows,
  useService,
} from "../kit";
import { useSearch } from "../use-search";
import type { Page } from "../kit";
import type { ServiceRoute } from "../routes";
import { CustomerField } from "./contracts";

/** A quote's line as `sales.quote.get` answers it (`Qty4`, `Price4`, `Pct2`, kuruş). */
type QuoteLine = {
  readonly id: string;
  readonly kind: "labour" | "part";
  readonly product: { readonly id: string; readonly code: string } | null;
  readonly description: string;
  readonly quantity: number;
  readonly unitPrice: number;
  readonly vatRate: number;
  readonly amount: number;
};

type Option = {
  readonly key: string;
  readonly name: string;
  readonly discussed: boolean;
  readonly totals: {
    readonly subtotal: number;
    readonly vatTotal: number;
    readonly grandTotal: number;
  };
  readonly lines: readonly QuoteLine[];
};

type Quote = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly revision: number;
  readonly date: string;
  readonly validUntil: string | null;
  readonly subject: string;
  /** An earlier version's quote: its prices are without the VAT, which comes on top. */
  readonly isVatOnTop: boolean;
  readonly state: QuoteState;
  readonly decisionReason: string | null;
  readonly customer: { readonly id: string; readonly name: string };
  readonly options: readonly Option[];
  readonly grandTotal: number;
  readonly workOrder: { readonly id: string; readonly code: string } | null;
  readonly request: { readonly id: string; readonly code: string } | null;
  readonly revisions: readonly {
    readonly id: string;
    readonly number: string | null;
    readonly revision: number;
    readonly date: string;
    readonly grandTotal: number;
    readonly state: QuoteState;
  }[];
  readonly latest: string;
};

type QuoteRow = {
  readonly id: string;
  readonly version: number;
  readonly number: string | null;
  readonly revision: number;
  readonly date: string;
  readonly validUntil: string | null;
  readonly subject: string;
  readonly customer: { readonly id: string; readonly name: string };
  readonly grandTotal: number;
  readonly state: QuoteState;
};

/** How two revisions differ (`sales.quote.compare`). */
type Comparison = {
  readonly before: { readonly revision: number };
  readonly lines: readonly {
    readonly key: string;
    readonly description: string;
    readonly change: "added" | "removed" | "changed";
    readonly before: {
      readonly quantity: number;
      readonly unitPrice: number;
    } | null;
    readonly after: {
      readonly quantity: number;
      readonly unitPrice: number;
    } | null;
  }[];
  readonly grandTotalDifference: number;
};

const StateBadge = ({
  state,
}: {
  readonly state: QuoteState;
}): ReactElement => (
  <StatusBadge tone={QUOTE_STATES[state].tone}>
    {QUOTE_STATES[state].label}
  </StatusBadge>
);

/** A `Price4` as typed back into a price field ("1.250,50"). */
const priceText = (price: number): string =>
  formatMoney(Math.round(price / 100)).replace(/\s*TL$/, "");

/**
 * Müşteriler ve cihazlar > Teklifler (ListPage, ux/service-and-work-order.md 1.2): the quotes,
 * each chain as its latest revision, the open ones first; "Yeni teklif" beside the title. Drawn
 * by the Müşteriler page with its own title and tabs.
 */
const QuotesTab = ({
  title,
  tabs,
  search,
  onSearch,
  onCounted,
}: {
  readonly title: string;
  readonly tabs: {
    readonly items: readonly {
      id: string;
      label: string;
      count?: number | null;
    }[];
    readonly activeId: string;
    readonly onChange: (id: string) => void;
  };
  /** The page's own search: one box for all of its tabs. */
  readonly search: string;
  readonly onSearch: (text: string) => void;
  /** Tells the page its tab's count after a change (a new quote). */
  readonly onCounted: () => void;
}): ReactElement => {
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const [isNew, setNew] = useState(false);
  const list = useRows<QuoteRow>("sales.quote.list", { search });
  const saveQuote = useCellSave("sales.quote", list.reload);
  const { rows } = list;
  return (
    <>
      <ListPage
        title={title}
        primaryAction={{ label: "Yeni teklif", onClick: () => setNew(true) }}
        tabs={tabs}
        search={{
          value: search,
          onChange: onSearch,
          placeholder: "Teklif no, müşteri ya da konu",
        }}
        isLoading={list.isLoading && list.data === null}
        {...list.foot}
        error={list.error}
        onRetry={list.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => onSearch("")}
        empty={{
          title: "Henüz teklif yok.",
          description:
            "Fiyatı önceden konuşulan işi (montaj, değişim, büyük onarım) teklif olarak hazırlayın; kabul edilince iş kendiliğinden açılır.",
          action: { label: "Yeni teklif", onClick: () => setNew(true) },
        }}
        testId="quotes"
      >
        <DataTable<QuoteRow>
          label="Teklifler"
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "quote", id: row.id })
          }
          columns={[
            {
              key: "number",
              label: "Teklif no",
              isAlwaysVisible: true,
              render: (row) => (
                <Reference
                  text={row.number ?? "Taslak"}
                  onOpen={open("quote", row.id)}
                />
              ),
            },
            {
              key: "customer",
              label: "Müşteri",
              isAlwaysVisible: true,
              render: (row) => (
                <Reference
                  text={row.customer.name}
                  onOpen={open("customer", row.customer.id)}
                />
              ),
            },
            {
              key: "subject",
              label: "Konu",
              render: (row) => row.subject,
              // A quote given to the customer changes only by a new revision.
              edit: textCell({
                placeholder: "Konu yazın",
                maxLength: 500,
                value: (row) => row.subject,
                canEdit: (row) => row.state === "draft",
                onSave: (row, subject) => saveQuote(row, { subject }),
              }),
            },
            {
              key: "date",
              label: "Tarih",
              render: (row) => formatDate(row.date),
            },
            {
              key: "valid",
              label: "Geçerlilik",
              render: (row) =>
                row.validUntil === null ? "–" : formatDate(row.validUntil),
              edit: dateCell({
                value: (row) => row.validUntil,
                canEdit: (row) => row.state === "draft",
                onSave: (row, validUntil) =>
                  validUntil === null
                    ? "Geçerlilik gününü yazın."
                    : saveQuote(row, { validUntil }),
              }),
            },
            {
              key: "total",
              label: "Toplam",
              isMoney: true,
              readOnly: "computed",
              isAlwaysVisible: true,
              render: (row) => formatMoney(row.grandTotal),
            },
            {
              key: "state",
              label: "Durum",
              isAlwaysVisible: true,
              render: (row) => <StateBadge state={row.state} />,
            },
          ]}
        />
      </ListPage>
      {isNew ? (
        <NewQuoteDialog
          onClose={() => setNew(false)}
          onMade={(id) => {
            setNew(false);
            onCounted();
            land({ view: "quote", id });
          }}
        />
      ) : null}
    </>
  );
};

/** Yeni teklif (FormDialog 480): the customer and what the quote is for; its page opens. */
const NewQuoteDialog = ({
  account: fixed,
  onClose,
  onMade,
}: {
  /** The customer whose page the quote is made on. */
  readonly account?: string;
  readonly onClose: () => void;
  readonly onMade: (id: string) => void;
}): ReactElement => {
  const { call } = useService();
  const [account, setAccount] = useState<string | null>(fixed ?? null);
  const [subject, setSubject] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (account === null) {
      setError(new Error("Müşteriyi seçin."));
      return;
    }
    setSaving(true);
    try {
      const made = await call<{ id: string }>("sales.quote.create", {
        account,
        subject,
      });
      toast.success("Teklif hazırlandı; kalemlerini ekleyin.");
      onMade(made.id);
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Yeni teklif"
      submitLabel="Teklif hazırla"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={subject !== "" || (fixed === undefined && account !== null)}
      error={
        error === null
          ? null
          : error instanceof Error && !("code" in error)
            ? error.message
            : sayError(error)
      }
      testId="quote-new"
    >
      <FormGrid>
        {fixed === undefined ? (
          <FormGridItem span={12}>
            <CustomerField
              value={account}
              onChange={setAccount}
              error={fieldError(error, "account")}
            />
          </FormGridItem>
        ) : null}
        <FormGridItem span={12}>
          <Field
            label="Konu"
            hint="Teklifin başlığı: ne için verildiği (Klima montajı, 2 iç ünite)."
          >
            {(props) => (
              <Input
                {...props}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** A card of the catalog as the line dialog offers it. */
type Card = {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly kind: string;
  readonly sale_price: number | null;
};

/**
 * Kalem ekle / Kalemi düzenle of a quote's option (FormDialog 640): İşçilik or Parça, a card of
 * the list (a Hizmet for İşçilik, a part for Parça; its price fills in) or free words, the quantity
 * and the price. A line is deleted here.
 */
const QuoteLineDialog = ({
  quote,
  option,
  line,
  onClose,
  onSaved,
}: {
  readonly quote: Quote;
  readonly option: string;
  readonly line?: QuoteLine;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, term } = useService();
  const [kind, setKind] = useState<"labour" | "part">(line?.kind ?? "labour");
  const [cards, setCards] = useState<readonly Card[]>([]);
  // What the last card filled in: the next one's words and price take its place, typed ones stay.
  const filled = useRef({
    description: line?.product == null ? "" : line.description,
    price: line?.product == null ? "" : priceText(line.unitPrice),
  });
  const [product, setProduct] = useState<string | null>(
    line?.product?.id ?? null
  );
  const [description, setDescription] = useState(line?.description ?? "");
  const [quantity, setQuantity] = useState(
    line === undefined ? "1" : formatQuantity(line.quantity as never, 2)
  );
  const [price, setPrice] = useState(
    line === undefined ? "" : priceText(line.unitPrice)
  );
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const [isAskingRemove, setAskingRemove] = useState(false);
  const asking = useSearch<Page<Card>>();
  const search = (text: string): void => {
    asking.run(
      call<Page<Card>>("catalog.product:list", {
        ...(text === "" ? {} : { search: text }),
        filters: { kind: kind === "labour" ? ["service"] : ["stock"] },
        limit: 30,
      }),
      (page) => setCards(page?.rows ?? [])
    );
  };
  useEffect(() => search(""), [kind]); // eslint-disable-line react-hooks/exhaustive-deps -- per kind
  /** A card's words and price into the fields; without them, what the last one wrote goes. */
  const fill = (card: Card | undefined): void => {
    const last = filled.current;
    // The server prices a card on a quote without the VAT; a given price is typed over it.
    const isServerPriced = quote.isVatOnTop;
    const next = {
      description: card?.name ?? "",
      price:
        card === undefined || card.sale_price === null || isServerPriced
          ? ""
          : priceText(card.sale_price),
    };
    filled.current = next;
    if (card !== undefined || description === last.description)
      setDescription(next.description);
    if (
      next.price !== "" ||
      price === last.price ||
      (card !== undefined && isServerPriced)
    )
      setPrice(next.price);
  };
  const pick = (picked: string | null): void => {
    setProduct(picked);
    const card = cards.find((each) => each.id === picked);
    if (card !== undefined || picked === null) fill(card);
  };
  const submit = async (): Promise<void> => {
    const qty = parseQuantity(quantity);
    const unitPrice = price.trim() === "" ? undefined : parsePrice(price);
    if (qty === null || qty <= 0 || unitPrice === null) {
      setError(new Error("Miktarı ve fiyatı sayı olarak yazın."));
      return;
    }
    setSaving(true);
    try {
      await call("sales.quote.line.save", {
        id: quote.id,
        version: quote.version,
        option,
        kind,
        quantity: qty,
        ...(line === undefined ? {} : { line: line.id }),
        ...(product === null ? {} : { product }),
        ...(description.trim() === ""
          ? {}
          : { description: description.trim() }),
        ...(unitPrice === undefined ? {} : { unitPrice }),
      });
      toast.success(
        line === undefined ? "Kalem eklendi." : "Kalem değiştirildi."
      );
      onSaved();
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  const remove = async (): Promise<void> => {
    if (line === undefined) return;
    try {
      await call("sales.quote.line.remove", {
        id: quote.id,
        version: quote.version,
        line: line.id,
      });
      toast.success("Kalem silindi.");
      onSaved();
    } catch (cause) {
      setError(cause);
      setAskingRemove(false);
    }
  };
  const general =
    error === null ||
    fieldError(error, "description") !== undefined ||
    fieldError(error, "unitPrice") !== undefined
      ? null
      : error instanceof Error && !("code" in error)
        ? error.message
        : sayError(error);
  const fromList =
    kind === "labour" ? "Hizmet (listeden)" : `${term("product")} (listeden)`;
  return (
    <>
      <WriteFormDialog
        isOpen
        onClose={onClose}
        title={line === undefined ? "Kalem ekle" : "Kalemi düzenle"}
        submitLabel={line === undefined ? "Kalem ekle" : "Kaydet"}
        onSubmit={submit}
        isSubmitting={isSaving}
        isDirty={
          description !== (line?.description ?? "") ||
          price !== (line === undefined ? "" : priceText(line.unitPrice))
        }
        error={general}
        size="standard"
        testId="quote-line"
      >
        <FormGrid>
          <FormGridItem span={12}>
            <Field label="Tür">
              {(props) => (
                <ChipGroup<string>
                  id={props.id}
                  label="Tür"
                  options={[
                    { value: "labour", label: "Hizmet ya da işçilik" },
                    { value: "part", label: term("part") },
                  ]}
                  value={kind}
                  onChange={(value) => {
                    setKind(value === "part" ? "part" : "labour");
                    setProduct(null);
                    fill(undefined);
                  }}
                />
              )}
            </Field>
          </FormGridItem>
          <FormGridItem span={12}>
            <Field
              label={fromList}
              hint="Listede yoksa boş bırakıp açıklamayı yazın."
            >
              {(props) => (
                <Combobox<string>
                  id={props.id}
                  label={fromList}
                  options={[
                    // The line's own card, while the list found has not got it.
                    ...(line?.product == null ||
                    line.product.id !== product ||
                    cards.some((each) => each.id === product)
                      ? []
                      : [
                          {
                            value: line.product.id,
                            label: line.description,
                            description: line.product.code,
                          },
                        ]),
                    ...cards.map((each) => ({
                      value: each.id,
                      label: each.name,
                      description: each.code,
                    })),
                  ]}
                  value={product}
                  onChange={pick}
                  onSearch={search}
                  isLoading={asking.isLoading}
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
          <FormGridItem span={12}>
            <Field
              label="Açıklama"
              isRequired
              error={fieldError(error, "description")}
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
            <Field label="Miktar" isRequired>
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
              label="Fiyat (TL)"
              isRequired
              {...(quote.isVatOnTop && product !== null && price === ""
                ? { hint: "Boş kalırsa listedeki fiyat KDV'siz yazılır." }
                : {})}
              error={fieldError(error, "unitPrice")}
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
          onClose={() => setAskingRemove(false)}
          onConfirm={remove}
          title="Kalem silinsin mi?"
          description={`${line?.description ?? ""} tekliften çıkarılır.`}
          confirmLabel="Kalemi sil"
          variant="destructive"
        />
      </WriteFormDialog>
    </>
  );
};

/** Seçenek ekle / Adını değiştir (FormDialog 480): an option's name; a new one may copy another. */
const OptionDialog = ({
  quote,
  option,
  onClose,
  onSaved,
}: {
  readonly quote: Quote;
  /** The option renamed; none: a new one. */
  readonly option?: Option;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [name, setName] = useState(
    option?.name ?? `Seçenek ${String(quote.options.length + 1)}`
  );
  const [copyOf, setCopyOf] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      if (option === undefined)
        await call("sales.quote.option.add", {
          id: quote.id,
          version: quote.version,
          name,
          ...(copyOf === null ? {} : { copyOf }),
        });
      else
        await call("sales.quote.option.rename", {
          id: quote.id,
          version: quote.version,
          option: option.key,
          name,
        });
      toast.success(
        option === undefined ? "Seçenek eklendi." : "Seçeneğin adı değişti."
      );
      onSaved();
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={option === undefined ? "Seçenek ekle" : "Seçeneğin adını değiştir"}
      submitLabel={option === undefined ? "Seçenek ekle" : "Kaydet"}
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        name !== (option?.name ?? `Seçenek ${String(quote.options.length + 1)}`)
      }
      error={error === null ? null : sayError(error)}
      testId="quote-option"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field
            label="Seçeneğin adı"
            isRequired
            error={fieldError(error, "name")}
          >
            {(props) => (
              <Input
                {...props}
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {option === undefined ? (
          <FormGridItem span={12}>
            <Field
              label="Kalemleri"
              hint="Seçilen seçeneğin kalemleriyle başlar; sonra değiştirilir."
            >
              {(props) => (
                <Select<string>
                  id={props.id}
                  label="Kalemleri"
                  placeholder="Boş başla"
                  options={quote.options.map((each) => ({
                    value: each.key,
                    label: `${each.name} kalemleriyle`,
                  }))}
                  value={copyOf}
                  onChange={setCopyOf}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

/**
 * Reddedildi / Kaybedildi (FormDialog 480): why, from the sector's list (`sales.quote.reasons`)
 * or in the user's words.
 */
const DecideDialog = ({
  quote,
  decision,
  onClose,
  onDone,
}: {
  readonly quote: Quote;
  readonly decision: "rejected" | "lost";
  readonly onClose: () => void;
  readonly onDone: () => void;
}): ReactElement => {
  const { call } = useService();
  const reasons = useLoad(
    () => call<readonly string[]>("sales.quote.reasons", {}),
    []
  );
  const [chip, setChip] = useState<string | null>(null);
  const [other, setOther] = useState("");
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const reason = chip === "other" ? other.trim() : (chip ?? "");
  const submit = async (): Promise<void> => {
    if (reason === "") {
      setError(new Error("Nedeni seçin."));
      return;
    }
    setSaving(true);
    try {
      await call("sales.quote.decide", { id: quote.id, decision, reason });
      toast.success(
        decision === "rejected"
          ? "Teklif reddedildi olarak kaydedildi."
          : "Teklif kaybedildi olarak kaydedildi."
      );
      onDone();
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  const title = decision === "rejected" ? "Reddedildi" : "Kaybedildi";
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      submitLabel={title}
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={chip !== null}
      reads={[reasons]}
      error={
        error === null
          ? null
          : error instanceof Error && !("code" in error)
            ? error.message
            : sayError(error)
      }
      testId="quote-decide"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Neden" isRequired>
            {(props) => (
              <ChipGroup<string>
                id={props.id}
                label="Neden"
                options={[
                  ...(reasons.data ?? []).map((each) => ({
                    value: each,
                    label: each,
                  })),
                  { value: "other", label: "Diğer" },
                ]}
                value={chip}
                onChange={setChip}
              />
            )}
          </Field>
        </FormGridItem>
        {chip === "other" ? (
          <FormGridItem span={12}>
            <Field label="Neden (kendi sözlerinizle)" isRequired>
              {(props) => (
                <Input
                  {...props}
                  value={other}
                  onChange={(event) => setOther(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

type WorkType = {
  readonly id: string;
  readonly name: string;
  readonly active: boolean | number;
};
type Device = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
};

const METHODS = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kart" },
  { value: "wire_transfer", label: "Havale" },
] as const;

/**
 * Kabul edildi (FormDialog 480): the option the customer took, the work type of its job, the
 * device it is for (if any) and a deposit (kapora) taken now. A draft accepted on the spot is
 * given (numbered) first. The job opens with the option's lines.
 */
const AcceptDialog = ({
  quote,
  onClose,
  onDone,
}: {
  readonly quote: Quote;
  readonly onClose: () => void;
  readonly onDone: (workOrder: string) => void;
}): ReactElement => {
  const { call, term } = useService();
  const types = useLoad(
    () =>
      call<Page<WorkType>>("workorder.type:list", { limit: 200 }).then((page) =>
        page.rows.filter((row) => row.active !== false && row.active !== 0)
      ),
    []
  );
  const devices = useLoad(
    () =>
      call<Page<Device>>("workorder.view.objects", {
        owner: quote.customer.id,
        limit: 1000,
      }),
    [quote.customer.id]
  );
  const discussed = quote.options.find((each) => each.discussed);
  const [option, setOption] = useState<string>(
    (discussed ?? (quote.options[0] as Option)).key
  );
  const [type, setType] = useState<string | null>(null);
  const [device, setDevice] = useState<string | null>(null);
  const [deposit, setDeposit] = useState<number | null>(null);
  const [method, setMethod] = useState<string>("cash");
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const chosenType = type ?? types.data?.[0]?.id ?? null;
  const submit = async (): Promise<void> => {
    if (chosenType === null) {
      setError(new Error("İş türünü seçin."));
      return;
    }
    setSaving(true);
    try {
      const done = await call<{ workOrder: { id: string; code: string } }>(
        "sales.quote.accept",
        {
          id: quote.id,
          version: quote.version,
          option,
          type: chosenType,
          ...(device === null ? {} : { object: device }),
          ...(deposit === null || deposit <= 0
            ? {}
            : { deposit: { amount: deposit, method } }),
        }
      );
      toast.success(`Teklif kabul edildi; ${done.workOrder.code} açıldı.`);
      onDone(done.workOrder.id);
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Kabul edildi"
      submitLabel="Kabul et"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={deposit !== null}
      reads={[types, devices]}
      error={
        error === null
          ? null
          : error instanceof Error && !("code" in error)
            ? error.message
            : sayError(error)
      }
      testId="quote-accept"
    >
      <FormGrid>
        {quote.options.length > 1 ? (
          <FormGridItem span={12}>
            <Field label="Kabul edilen seçenek" isRequired>
              {(props) => (
                <ChipGroup<string>
                  id={props.id}
                  label="Kabul edilen seçenek"
                  options={quote.options.map((each) => ({
                    value: each.key,
                    label: `${each.name} · ${formatMoney(each.totals.grandTotal)}`,
                  }))}
                  value={option}
                  onChange={(value) => setOption(value ?? option)}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        <FormGridItem span={6}>
          <Field label="İş türü" isRequired>
            {(props) => (
              <Select<string>
                id={props.id}
                label="İş türü"
                placeholder="Seçin"
                options={(types.data ?? []).map((each) => ({
                  value: each.id,
                  label: each.name,
                }))}
                value={chosenType}
                onChange={setType}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label={term("object")}>
            {(props) => (
              <Select<string>
                id={props.id}
                label={term("object")}
                placeholder="Seçilmedi"
                options={(devices.data?.rows ?? []).map((each) => ({
                  value: each.id,
                  label:
                    each.name === ""
                      ? each.code
                      : `${each.name} · ${each.code}`,
                }))}
                value={device}
                onChange={setDevice}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field
            label="Kapora (TL)"
            hint="Boş bırakılırsa kapora alınmaz; alınan kapora faturadan düşülür."
          >
            {(props) => (
              <MoneyInput
                {...props}
                currency="TL"
                minorDigits={2}
                value={deposit}
                onChange={setDeposit}
              />
            )}
          </Field>
        </FormGridItem>
        {deposit !== null && deposit > 0 ? (
          <FormGridItem span={6}>
            <Field label="Ödeme şekli">
              {(props) => (
                <ChipGroup<string>
                  id={props.id}
                  label="Ödeme şekli"
                  options={METHODS.map((each) => ({
                    value: each.value,
                    label: each.label,
                  }))}
                  value={method}
                  onChange={(value) => setMethod(value ?? "cash")}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** Düzenle (FormDialog 480): a draft's subject and the day it is valid until. */
const EditDialog = ({
  quote,
  onClose,
  onSaved,
}: {
  readonly quote: Quote;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call } = useService();
  const [subject, setSubject] = useState(quote.subject);
  const [validUntil, setValidUntil] = useState(quote.validUntil ?? "");
  const [error, setError] = useState<unknown>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("sales.quote.save", {
        id: quote.id,
        version: quote.version,
        subject,
        ...(validUntil === "" ? {} : { validUntil }),
      });
      toast.success("Teklif kaydedildi.");
      onSaved();
    } catch (cause) {
      setError(cause);
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Teklifi düzenle"
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={
        subject !== quote.subject || validUntil !== (quote.validUntil ?? "")
      }
      error={
        error === null || fieldError(error, "validUntil") !== undefined
          ? null
          : sayError(error)
      }
      testId="quote-edit"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Konu">
            {(props) => (
              <Input
                {...props}
                value={subject}
                onChange={(event) => setSubject(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Geçerlilik" error={fieldError(error, "validUntil")}>
            {(props) => (
              <Input
                {...props}
                type="date"
                value={validUntil}
                onChange={(event) => setValidUntil(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

type QuoteDialog =
  | {
      readonly kind: "line";
      readonly option: string;
      readonly line?: QuoteLine;
    }
  | { readonly kind: "option"; readonly option?: Option }
  | { readonly kind: "decide"; readonly decision: "rejected" | "lost" }
  | { readonly kind: "accept" }
  | { readonly kind: "edit" }
  | { readonly kind: "removeOption"; readonly option: Option };

/**
 * Teklif (RecordPage, ux/service-and-work-order.md 2): a quote's options side by side as cards
 * of lines and totals, its revisions and how the last one differs. A draft changes and is given
 * (Teklifi yazdır: numbered, printed); a given quote is decided (Kabul edildi with its job and
 * deposit, Düşünüyor, Reddedildi, Kaybedildi) or revised.
 */
const QuotePage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, print, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = usePageTab({ view: "quote", id }, initialTab, "lines");
  const [dialog, setDialog] = useState<QuoteDialog | null>(null);
  const [isBusy, setBusy] = useState(false);
  const load = useLoad(() => call<Quote>("sales.quote.get", { id }), [id]);
  const compared = useLoad(
    () =>
      load.data !== null && load.data.revision > 1 && tab === "revisions"
        ? call<Comparison>("sales.quote.compare", { id })
        : Promise.resolve(null),
    [id, load.data?.version, tab]
  );
  const quote = load.data;
  const isDraft = quote?.state === "draft";
  const isOpen =
    quote !== null &&
    (OPEN_QUOTE_STATES as readonly string[]).includes(quote.state);
  const isGiven = quote !== null && quote.number !== null;
  const done = (): void => {
    setDialog(null);
    load.reload();
  };
  const run = async (work: () => Promise<void>): Promise<void> => {
    setBusy(true);
    try {
      await work();
    } catch (cause) {
      toast.error(sayError(cause));
    } finally {
      setBusy(false);
    }
  };
  const give = (): Promise<void> =>
    run(async () => {
      if (quote === null) return;
      await call("sales.quote.give", { id: quote.id, version: quote.version });
      load.reload();
      void print({ output: "quote", record: quote.id });
    });
  const considering = (): Promise<void> =>
    run(async () => {
      await call("sales.quote.decide", { id, decision: "considering" });
      toast.success("Müşteri düşünüyor olarak kaydedildi.");
      load.reload();
    });
  const revise = (): Promise<void> =>
    run(async () => {
      const made = await call<{ id: string }>("sales.quote.revise", { id });
      toast.success("Yeni sürüm açıldı; değişiklikleri yapıp yeniden verin.");
      land({ view: "quote", id: made.id });
    });
  const removeOption = (option: Option): Promise<void> =>
    run(async () => {
      if (quote === null) return;
      await call("sales.quote.option.remove", {
        id: quote.id,
        version: quote.version,
        option: option.key,
      });
      toast.success("Seçenek silindi.");
      done();
    });
  const discussed = (option: Option): Promise<void> =>
    run(async () => {
      await call("sales.quote.option.discussed", { id, option: option.key });
      toast.success(`${option.name} konuşulan seçenek olarak işaretlendi.`);
      load.reload();
    });
  const isLatest = quote !== null && quote.latest === quote.id;
  const nextStep =
    quote === null || !isLatest
      ? undefined
      : isDraft
        ? {
            label: "Teklifi yazdır",
            onClick: () => give(),
            isLoading: isBusy,
          }
        : isOpen
          ? {
              label: "Kabul edildi",
              onClick: () => setDialog({ kind: "accept" }),
            }
          : undefined;
  const actions: RecordAction[] =
    quote === null || !isLatest
      ? []
      : isDraft
        ? [
            {
              id: "edit",
              label: "Düzenle",
              onSelect: () => setDialog({ kind: "edit" }),
            },
            ...(quote.options.length < QUOTE_OPTION_LIMIT
              ? [
                  {
                    id: "option",
                    label: "Seçenek ekle",
                    onSelect: () => setDialog({ kind: "option" }),
                  },
                ]
              : []),
            {
              id: "accept",
              label: "Kabul edildi",
              onSelect: () => setDialog({ kind: "accept" }),
            },
          ]
        : isOpen
          ? [
              ...(quote.state === "considering"
                ? []
                : [
                    {
                      id: "considering",
                      label: "Düşünüyor",
                      onSelect: () => considering(),
                    },
                  ]),
              {
                id: "revise",
                label: "Yeni sürüm",
                onSelect: () => revise(),
              },
              {
                id: "rejected",
                label: "Reddedildi",
                onSelect: () =>
                  setDialog({ kind: "decide", decision: "rejected" }),
              },
              {
                id: "lost",
                label: "Kaybedildi",
                onSelect: () => setDialog({ kind: "decide", decision: "lost" }),
              },
            ]
          : [];
  const secondaryActions: RecordAction[] = isGiven
    ? [
        {
          id: "print",
          label: "Yazdır",
          onSelect: () => print({ output: "quote", record: id }),
        },
      ]
    : [];
  /** A draft's line with one of its values typed in the table. */
  const saveLine = (
    option: Option,
    line: QuoteLine,
    fields: Partial<Pick<QuoteLine, "description" | "quantity" | "unitPrice">>
  ): Promise<string | null> =>
    saveCell(async () => {
      await call("sales.quote.line.save", {
        id,
        version: quote?.version,
        line: line.id,
        option: option.key,
        kind: line.kind,
        ...(line.product === null ? {} : { product: line.product.id }),
        description: line.description,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        ...fields,
      });
      load.reload();
    });
  const optionCard = (option: Option): ReactElement => (
    <TableCard
      key={option.key}
      title={
        quote !== null && quote.options.length > 1 ? option.name : "Kalemler"
      }
      testId={`quote-option-${option.key}`}
      toolbar={
        <>
          {option.discussed ? (
            <StatusBadge tone="info">Konuşulan</StatusBadge>
          ) : null}
          {isDraft ? (
            <Button
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => setDialog({ kind: "line", option: option.key })}
            >
              Kalem ekle
            </Button>
          ) : null}
          {isOpen &&
          !option.discussed &&
          quote !== null &&
          quote.options.length > 1 ? (
            <WriteButton
              type="button"
              variant={UIVariant.SECONDARY}
              onClick={() => discussed(option)}
            >
              Konuşuldu
            </WriteButton>
          ) : null}
          {isDraft && quote !== null && quote.options.length > 1 ? (
            <>
              <Button
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={() => setDialog({ kind: "option", option })}
              >
                Adını değiştir
              </Button>
              <Button
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={() => setDialog({ kind: "removeOption", option })}
              >
                Seçeneği sil
              </Button>
            </>
          ) : null}
        </>
      }
      totals={
        <TotalsList
          items={[
            ...(quote?.isVatOnTop === true
              ? [
                  {
                    term: "Ara toplam",
                    description: formatMoney(option.totals.subtotal),
                  },
                  {
                    term: "KDV",
                    description: formatMoney(option.totals.vatTotal),
                  },
                ]
              : []),
            {
              term: "Toplam",
              description: formatMoney(option.totals.grandTotal),
            },
          ]}
        />
      }
    >
      <DataTable<QuoteLine>
        label={option.name}
        rows={option.lines}
        getRowKey={(row) => row.id}
        {...(isDraft
          ? {
              onRowActivate: (row: QuoteLine) =>
                setDialog({ kind: "line", option: option.key, line: row }),
            }
          : {})}
        emptyMessage={
          isDraft ? "Kalem yok; Kalem ekle ile ekleyin." : "Kalem yok."
        }
        columns={[
          {
            key: "description",
            isWrapped: true,
            className: "hd-service-words",
            label: "Açıklama",
            isAlwaysVisible: true,
            render: (row) => row.description,
            ...(isDraft
              ? {
                  edit: textCell<QuoteLine>({
                    maxLength: 500,
                    value: (row) => row.description,
                    onSave: (row, description) =>
                      description === ""
                        ? "Açıklamayı yazın."
                        : saveLine(option, row, { description }),
                  }),
                }
              : {}),
          },
          {
            key: "kind",
            label: "Tür",
            render: (row) =>
              row.kind === "part"
                ? term("part")
                : row.product === null
                  ? "İşçilik"
                  : "Hizmet",
          },
          {
            key: "quantity",
            label: "Miktar",
            isNumeric: true,
            render: (row) => formatQuantity(row.quantity as never, 2),
            ...(isDraft
              ? {
                  edit: numberCell<QuoteLine>({
                    scaleDigits: 4,
                    min: 1,
                    value: (row) => row.quantity,
                    onSave: (row, quantity) =>
                      quantity === null || quantity <= 0
                        ? "Miktarı yazın."
                        : saveLine(option, row, { quantity }),
                  }),
                }
              : { readOnly: "final" as const }),
          },
          {
            key: "price",
            label: "Fiyat",
            isMoney: true,
            render: (row) => formatMoney(Math.round(row.unitPrice / 100)),
            ...(isDraft
              ? {
                  edit: moneyCell<QuoteLine>({
                    minorDigits: 2,
                    min: 0,
                    value: (row) => Math.round(row.unitPrice / 100),
                    onSave: (row, kurus) =>
                      kurus === null
                        ? "Fiyatı yazın."
                        : saveLine(option, row, { unitPrice: kurus * 100 }),
                  }),
                }
              : { readOnly: "final" as const }),
          },
          {
            key: "amount",
            label: "Tutar",
            isMoney: true,
            readOnly: "computed",
            isAlwaysVisible: true,
            render: (row) => formatMoney(row.amount),
          },
        ]}
      />
    </TableCard>
  );
  return (
    <>
      <RecordPage
        title={
          quote === null
            ? "Teklif"
            : `${quote.number ?? "Taslak teklif"} · ${quote.customer.name}`
        }
        reference={quote?.number ?? "Taslak"}
        {...(quote === null ? {} : { status: QUOTE_STATES[quote.state] })}
        {...(quote === null
          ? {}
          : {
              meta: [
                `Sürüm ${String(quote.revision)}`,
                formatDate(quote.date),
                quote.validUntil === null
                  ? null
                  : `${formatDate(quote.validUntil)} tarihine kadar geçerli`,
                formatMoney(quote.grandTotal),
              ]
                .filter((part) => part !== null)
                .join(" · "),
            })}
        back={{
          label: "Teklifler",
          onClick: () =>
            navigation.navigate({ view: "customers", tab: "quotes" }),
        }}
        {...(nextStep === undefined ? {} : { nextStep })}
        {...(isDraft && isLatest
          ? {
              nextStepHint:
                "Teklifi yazdır teklife numarasını verir; sonra kalemleri yeni sürümle değişir.",
            }
          : {})}
        actions={actions}
        secondaryActions={secondaryActions}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="quote"
        tabs={[
          {
            id: "lines",
            label:
              quote !== null && quote.options.length > 1
                ? "Seçenekler"
                : "Kalemler",
            frame: "cards",
            content:
              quote === null ? null : <>{quote.options.map(optionCard)}</>,
          },
          {
            id: "summary",
            label: "Özet",
            content:
              quote === null ? null : (
                <FormGrid>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Müşteri"
                      value={quote.customer.name}
                      onOpen={open("customer", quote.customer.id)}
                    />
                  </FormGridItem>
                  <FormGridItem span={12}>
                    <ReadOnlyValue
                      label="Konu"
                      value={quote.subject === "" ? "–" : quote.subject}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Tarih"
                      value={formatDate(quote.date)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Geçerlilik"
                      value={
                        quote.validUntil === null
                          ? "–"
                          : formatDate(quote.validUntil)
                      }
                    />
                  </FormGridItem>
                  {quote.request === null ? null : (
                    <FormGridItem span={4}>
                      <ReadOnlyValue
                        label={term("request")}
                        value={quote.request.code}
                        onOpen={open("call", quote.request.id)}
                      />
                    </FormGridItem>
                  )}
                  {quote.workOrder === null ? null : (
                    <FormGridItem span={4}>
                      <ReadOnlyValue
                        label={term("workOrder")}
                        value={quote.workOrder.code}
                        onOpen={open("work-order", quote.workOrder.id)}
                      />
                    </FormGridItem>
                  )}
                  {quote.decisionReason === null ? null : (
                    <FormGridItem span={12}>
                      <ReadOnlyValue
                        label="Karar nedeni"
                        value={quote.decisionReason}
                      />
                    </FormGridItem>
                  )}
                </FormGrid>
              ),
          },
          {
            id: "revisions",
            label: "Sürümler",
            frame: "cards",
            content:
              quote === null ? null : (
                <>
                  <TableCard title="Sürümler">
                    <DataTable
                      label="Sürümler"
                      rows={quote.revisions}
                      getRowKey={(row) => row.id}
                      onRowActivate={(row) =>
                        navigation.navigate({ view: "quote", id: row.id })
                      }
                      columns={[
                        {
                          key: "revision",
                          label: "Sürüm",
                          isAlwaysVisible: true,
                          render: (row) => String(row.revision),
                        },
                        {
                          key: "number",
                          label: "Teklif no",
                          render: (row) => row.number ?? "Taslak",
                        },
                        {
                          key: "date",
                          label: "Tarih",
                          render: (row) => formatDate(row.date),
                        },
                        {
                          key: "total",
                          label: "Toplam",
                          isMoney: true,
                          readOnly: "computed",
                          render: (row) => formatMoney(row.grandTotal),
                        },
                        {
                          key: "state",
                          label: "Durum",
                          isAlwaysVisible: true,
                          render: (row) => <StateBadge state={row.state} />,
                        },
                      ]}
                    />
                  </TableCard>
                  {compared.data === null ? null : (
                    <ContentCard
                      title={`Sürüm ${String(compared.data.before.revision)} ile farkı`}
                    >
                      <DataTable
                        label="Sürüm farkı"
                        rows={compared.data.lines}
                        getRowKey={(row) => row.key}
                        emptyMessage="Kalemler aynı."
                        columns={[
                          {
                            key: "change",
                            label: "Değişiklik",
                            isAlwaysVisible: true,
                            render: (row) =>
                              row.change === "added"
                                ? "Eklendi"
                                : row.change === "removed"
                                  ? "Çıkarıldı"
                                  : "Değişti",
                          },
                          {
                            key: "description",
                            isWrapped: true,
                            className: "hd-service-words",
                            label: "Açıklama",
                            render: (row) => row.description,
                          },
                          {
                            key: "before",
                            label: "Önce",
                            className: "hd-service-nowrap",
                            render: (row) =>
                              row.before === null
                                ? "–"
                                : `${formatQuantity(row.before.quantity as never, 2)} × ${formatMoney(Math.round(row.before.unitPrice / 100))}`,
                          },
                          {
                            key: "after",
                            label: "Sonra",
                            className: "hd-service-nowrap",
                            render: (row) =>
                              row.after === null
                                ? "–"
                                : `${formatQuantity(row.after.quantity as never, 2)} × ${formatMoney(Math.round(row.after.unitPrice / 100))}`,
                          },
                        ]}
                      />
                      <TotalsList
                        items={[
                          {
                            term: "Toplam farkı",
                            description: formatMoney(
                              compared.data.grandTotalDifference
                            ),
                          },
                        ]}
                      />
                    </ContentCard>
                  )}
                </>
              ),
          },
        ]}
      />
      {quote !== null && dialog?.kind === "line" ? (
        <QuoteLineDialog
          quote={quote}
          option={dialog.option}
          {...(dialog.line === undefined ? {} : { line: dialog.line })}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      ) : null}
      {quote !== null && dialog?.kind === "option" ? (
        <OptionDialog
          quote={quote}
          {...(dialog.option === undefined ? {} : { option: dialog.option })}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      ) : null}
      {quote !== null && dialog?.kind === "decide" ? (
        <DecideDialog
          quote={quote}
          decision={dialog.decision}
          onClose={() => setDialog(null)}
          onDone={done}
        />
      ) : null}
      {quote !== null && dialog?.kind === "accept" ? (
        <AcceptDialog
          quote={quote}
          onClose={() => setDialog(null)}
          onDone={(workOrder) => {
            setDialog(null);
            land({ view: "work-order", id: workOrder });
          }}
        />
      ) : null}
      {quote !== null && dialog?.kind === "edit" ? (
        <EditDialog
          quote={quote}
          onClose={() => setDialog(null)}
          onSaved={done}
        />
      ) : null}
      <ConfirmDialog
        isOpen={dialog?.kind === "removeOption"}
        onClose={() => setDialog(null)}
        onConfirm={async () => {
          if (dialog?.kind === "removeOption")
            await removeOption(dialog.option);
        }}
        title="Seçenek silinsin mi?"
        description={
          dialog?.kind === "removeOption"
            ? `${dialog.option.name} ve kalemleri tekliften çıkar.`
            : ""
        }
        confirmLabel="Seçeneği sil"
        variant="destructive"
      />
    </>
  );
};

export { NewQuoteDialog, QuotePage, QuotesTab };
