import { parseQuantity } from "@handijitcom/app-kit";
import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  Button,
  Combobox,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  MoneyInput,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { Fragment, useEffect, useState } from "react";

import { sayError, useService } from "../kit";
import type { Page } from "../kit";
import { useSearch } from "../use-search";
import { toKurus, toPrice4 } from "./services";
import { SupplierField } from "./supplier-field";

type Card = {
  readonly id: string;
  readonly name: string;
  readonly code: string;
  readonly purchase_price: number | null;
  readonly tracking: string;
};

/** A part that came, as it is typed. */
type Row = {
  readonly key: number;
  readonly card: Card | null;
  readonly quantity: string;
  /** What one costs without VAT, in kuruş. */
  readonly price: number | null;
  /** The serial numbers, or the lot, of a part followed by them. */
  readonly extra: string;
};

const emptyRow = (key: number): Row => ({
  key,
  card: null,
  quantity: "1",
  price: null,
  extra: "",
});

/** The part that came, found as its name is typed; one of no card is opened at once. */
const CardField = ({
  id,
  card,
  onChange,
  "aria-invalid": isInvalid,
}: {
  readonly id: string;
  readonly card: Card | null;
  readonly onChange: (card: Card | null) => void;
  readonly "aria-invalid": boolean;
}): ReactElement => {
  const { call, head, lower, term } = useService();
  const [found, setFound] = useState<readonly Card[]>([]);
  const asking = useSearch<Page<Card>>();
  const search = (text: string): void =>
    asking.run(
      call<Page<Card>>("catalog.product:list", {
        ...(text.trim() === "" ? {} : { search: text.trim() }),
        filters: { kind: ["stock"] },
        limit: 30,
      }),
      (page) => setFound(page?.rows ?? [])
    );
  useEffect(() => search(""), []); // eslint-disable-line react-hooks/exhaustive-deps -- the first list once
  const cards =
    card === null || found.some((each) => each.id === card.id)
      ? found
      : [card, ...found];
  const create = async (name: string): Promise<void> => {
    try {
      onChange(
        await call<Card>("catalog.product:save", { name, kind: "stock" })
      );
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  return (
    <Combobox<string>
      id={id}
      aria-invalid={isInvalid}
      label={term("part")}
      options={cards.map((each) => ({
        value: each.id,
        label: each.name,
        description: each.code,
      }))}
      value={card?.id ?? null}
      onChange={(value) =>
        onChange(cards.find((each) => each.id === value) ?? null)
      }
      onSearch={search}
      isLoading={asking.isLoading}
      onCreate={(text) => void create(text)}
      labels={{
        placeholder: `${head("part.gen")} adını yazın`,
        emptyMessage: "Bulunamadı.",
        create: (text) => `Yeni ${lower("part")}: ${text}`,
      }}
    />
  );
};

/**
 * Gelen parçayı yaz (FormDialog 640): goods that came without an order: whom they came from, each
 * part, how many and what one cost. The stock goes up and the supplier is owed as for an order.
 */
const UnorderedGoodsDialog = ({
  onClose,
  onSaved,
}: {
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, lower, term } = useService();
  const [supplier, setSupplier] = useState<string | null>(null);
  const [rows, setRows] = useState<readonly Row[]>([emptyRow(0)]);
  const [document, setDocument] = useState("");
  const [isAsked, setAsked] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const change = (key: number, patch: Partial<Row>): void =>
    setRows((all) =>
      all.map((row) => (row.key === key ? { ...row, ...patch } : row))
    );
  const quantityOf = (row: Row): number => parseQuantity(row.quantity) ?? 0;
  // A row nobody filled is none; the first one is always asked.
  const written = rows.filter((row, index) => index === 0 || row.card !== null);
  const submit = async (): Promise<void> => {
    setAsked(true);
    if (
      supplier === null ||
      written.some((row) => row.card === null || quantityOf(row) <= 0)
    )
      return;
    setSaving(true);
    try {
      await call("parts.receiveUnordered", {
        supplier,
        lines: written.map((row) => {
          const { id, tracking } = row.card as Card;
          const extra = row.extra.trim();
          return {
            product: id,
            quantity: quantityOf(row),
            unitPrice: toPrice4(row.price ?? 0),
            ...(tracking === "serial"
              ? { serials: extra.split(/[\s,]+/).filter(Boolean) }
              : {}),
            ...(tracking === "lot" && extra !== "" ? { lot: extra } : {}),
          };
        }),
        ...(document.trim() === ""
          ? {}
          : { supplierDocument: document.trim() }),
      });
      toast.success(`Gelen ${lower("part.plural")} stoğa eklendi.`);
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
      title={`Gelen ${lower("part.acc")} yaz`}
      submitLabel="Stoğa ekle"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={supplier !== null || rows.some((row) => row.card !== null)}
      error={error}
      size="standard"
      testId="unordered-goods"
    >
      <FormGrid>
        <FormGridItem span={6}>
          <Field
            label="Kimden aldınız?"
            isRequired
            error={
              isAsked && supplier === null
                ? "Tedarikçinin adını yazın."
                : undefined
            }
          >
            {(props) => (
              <SupplierField
                id={props.id}
                aria-invalid={props["aria-invalid"] === true}
                value={supplier}
                onChange={setSupplier}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="İrsaliye ya da fatura no">
            {(props) => (
              <Input
                {...props}
                value={document}
                onChange={(event) => setDocument(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {rows.map((row, index) => (
          <Fragment key={row.key}>
            <FormGridItem span={6}>
              <Field
                label={term("part")}
                isRequired={index === 0}
                error={
                  isAsked && index === 0 && row.card === null
                    ? `Gelen ${lower("part.acc")} seçin ya da adını yazın.`
                    : undefined
                }
              >
                {(props) => (
                  <CardField
                    id={props.id}
                    aria-invalid={props["aria-invalid"] === true}
                    card={row.card}
                    onChange={(card) =>
                      change(row.key, {
                        card,
                        price:
                          card === null || (card.purchase_price ?? 0) === 0
                            ? null
                            : toKurus(card.purchase_price as number),
                      })
                    }
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={3}>
              <Field
                label="Adet"
                error={
                  isAsked && row.card !== null && quantityOf(row) <= 0
                    ? "Kaç tane geldi?"
                    : undefined
                }
              >
                {(props) => (
                  <Input
                    {...props}
                    inputMode="decimal"
                    value={row.quantity}
                    onChange={(event) =>
                      change(row.key, { quantity: event.target.value })
                    }
                  />
                )}
              </Field>
            </FormGridItem>
            <FormGridItem span={3}>
              <Field label="Tanesi (KDV hariç)">
                {(props) => (
                  <MoneyInput
                    {...props}
                    minorDigits={2}
                    currency="TL"
                    value={row.price}
                    onChange={(price) => change(row.key, { price })}
                  />
                )}
              </Field>
            </FormGridItem>
            {(row.card?.tracking ?? "none") === "none" ? null : (
              <FormGridItem span={12}>
                <Field
                  label={
                    row.card?.tracking === "serial"
                      ? "Seri numaraları"
                      : "Parti no"
                  }
                >
                  {(props) => (
                    <Input
                      {...props}
                      value={row.extra}
                      onChange={(event) =>
                        change(row.key, { extra: event.target.value })
                      }
                    />
                  )}
                </Field>
              </FormGridItem>
            )}
          </Fragment>
        ))}
        <FormGridItem span={12}>
          <Button
            type="button"
            variant={UIVariant.SECONDARY}
            size={UISize.SMALL}
            onClick={() =>
              setRows((all) => [...all, emptyRow((all.at(-1) as Row).key + 1)])
            }
          >
            {`Bir ${lower("part")} daha`}
          </Button>
        </FormGridItem>
        <FormGridItem span={12}>
          <p className="hd-service-line__note">
            Yazdığınız tutar KDV’siyle birlikte tedarikçiye borcunuza yazılır.
            Fiyat yazmazsanız yalnız stok artar.
          </p>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { UnorderedGoodsDialog };
