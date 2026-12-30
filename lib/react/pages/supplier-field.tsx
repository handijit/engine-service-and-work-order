import type { FieldRenderer } from "@handijitcom/app-kit/records";
import { Combobox, toast } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, useService } from "../kit";
import type { Page } from "../kit";
import { useSearch } from "../use-search";

type Choice = { readonly value: string; readonly label: string };
type Found = Page<{ readonly id: string; readonly name: string }>;

/**
 * Tedarikçi: whom the shop buys from, found as its name is typed; a name of none is opened as a
 * supplier's card at once.
 */
const SupplierField = ({
  id,
  value,
  selectedName,
  onChange,
  "aria-invalid": isInvalid = false,
}: {
  /** The control's id, from its `Field`. */
  readonly id: string;
  readonly value: string | null;
  /** The chosen one's name, shown while it is not among the names found. */
  readonly selectedName?: string | undefined;
  readonly onChange: (value: string | null) => void;
  readonly "aria-invalid"?: boolean | undefined;
}): ReactElement => {
  const { call } = useService();
  const [found, setFound] = useState<readonly Choice[]>([]);
  const [opened, setOpened] = useState<readonly Choice[]>([]);
  const asking = useSearch<Found>();
  const search = (text: string): void => {
    asking.run(
      call<Found>("parts.supplier.list", { search: text.trim(), limit: 50 }),
      (page) =>
        setFound(
          (page?.rows ?? []).map((row) => ({ value: row.id, label: row.name }))
        )
    );
  };
  useEffect(() => {
    search("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first list once
  }, []);
  const create = async (name: string): Promise<void> => {
    try {
      const card = await call<{ id: string; name: string }>(
        "parts.supplier.open",
        { name }
      );
      setOpened((all) => [...all, { value: card.id, label: card.name }]);
      onChange(card.id);
    } catch (cause) {
      toast.error(sayError(cause));
    }
  };
  // The chosen one is among the rows whatever is searched for.
  const chosen =
    value === null || found.some((each) => each.value === value)
      ? undefined
      : (opened.find((each) => each.value === value) ??
        (selectedName === undefined
          ? undefined
          : { value, label: selectedName }));
  return (
    <Combobox<string>
      id={id}
      aria-invalid={isInvalid}
      label="Tedarikçi"
      options={[...(chosen === undefined ? [] : [chosen]), ...found]}
      value={value}
      onChange={onChange}
      onSearch={search}
      isLoading={asking.isLoading}
      onCreate={(text) => void create(text)}
      isClearable
      labels={{
        placeholder: "Tedarikçinin adını yazın",
        emptyMessage: "Bulunamadı.",
        clearLabel: "Seçimi kaldır",
        create: (text) => `Yeni tedarikçi: ${text}`,
      }}
    />
  );
};

/** The `supplier` field of a record's form. */
const SUPPLIER_EDITOR: Readonly<Record<string, FieldRenderer>> = {
  supplier: ({ control, value, display, onChange }) => (
    <SupplierField
      id={control.id}
      value={typeof value === "string" ? value : null}
      selectedName={display}
      onChange={onChange}
    />
  ),
};

export { SUPPLIER_EDITOR, SupplierField };
