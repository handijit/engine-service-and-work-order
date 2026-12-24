import { Combobox, Field } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { useService } from "../kit";
import type { Page } from "../kit";
import { useSearch } from "../use-search";

/** The customers to choose from, searched by name or phone as the user types. */
const useCustomerSearch = (): {
  readonly options: readonly { value: string; label: string }[];
  readonly search: (text: string) => void;
  readonly isLoading: boolean;
} => {
  const { call } = useService();
  const [options, setOptions] = useState<
    readonly { value: string; label: string }[]
  >([]);
  const asking = useSearch<Page<{ id: string; name: string }>>();
  const search = (text: string): void => {
    asking.run(
      call<Page<{ id: string; name: string }>>("party.account:list", {
        ...(text.trim() === "" ? {} : { search: text.trim() }),
        limit: 50,
      }),
      (page) =>
        setOptions(
          (page?.rows ?? []).map((row) => ({ value: row.id, label: row.name }))
        )
    );
  };
  useEffect(() => {
    search("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first list once
  }, []);
  return { options, search, isLoading: asking.isLoading };
};

/** Müşteri, chosen by typing a name or a phone. */
const CustomerField = ({
  label = "Müşteri",
  value,
  selectedName,
  onChange,
  exclude,
  error,
}: {
  readonly label?: string;
  /** The chosen one's name, shown while it is not among the names found. */
  readonly selectedName?: string | undefined;
  readonly value: string | null;
  readonly onChange: (value: string | null) => void;
  /** A customer not offered (the one another is merged into). */
  readonly exclude?: string;
  readonly error?: string | null | undefined;
}): ReactElement => {
  const customers = useCustomerSearch();
  const offered = customers.options.filter(
    (option) => option.value !== exclude
  );
  const options =
    value === null ||
    selectedName === undefined ||
    offered.some((option) => option.value === value)
      ? offered
      : [{ value, label: selectedName }, ...offered];
  return (
    <Field label={label} isRequired error={error ?? undefined}>
      {(props) => (
        <Combobox<string>
          id={props.id}
          label={label}
          options={options}
          value={value}
          onChange={onChange}
          onSearch={customers.search}
          isLoading={customers.isLoading}
          labels={{
            placeholder: "Müşteri seçin",
            searchPlaceholder: "Ad ya da telefonla arayın",
            emptyMessage: "Bulunamadı.",
            clearLabel: "Seçimi kaldır",
          }}
        />
      )}
    </Field>
  );
};

export { CustomerField };
