import { WriteFormDialog } from "@handijitcom/app-kit/react";
import {
  ChipGroup,
  Combobox,
  DateField,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  Input,
  ReadOnlyValue,
  ScaledInput,
  Select,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import { useSearch } from "../use-search";
import type { Load, Page } from "../kit";

/** A type's field as the device form draws it (`asset.device.types`). */
type DeviceField = {
  readonly key: string;
  readonly label: string;
  readonly type: string;
  readonly required: boolean;
  readonly hint: string;
  readonly unit: string;
  readonly decimals: number;
  readonly choices: readonly {
    readonly value: string;
    readonly label: string;
  }[];
};

type DeviceType = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly identityLabel: string;
  readonly fields: readonly DeviceField[];
};

/** A device's card (`asset.device.get`). */
type Device = {
  readonly id: string;
  readonly version: number;
  readonly type: DeviceType;
  readonly code: string;
  readonly name: string;
  readonly owner: string | null;
  readonly ownerName: string;
  readonly inServiceOn: string | null;
  readonly note: string;
  readonly custom: Readonly<Record<string, unknown>>;
};

/** A stored number at its decimals ("12,5"), as a field shows and takes it. */
const scaled = (field: DeviceField, value: unknown): string =>
  typeof value === "number"
    ? (value / 10 ** field.decimals).toLocaleString("tr-TR", {
        useGrouping: false,
      })
    : "";

/** The stored number a field's text holds ("12,5" at one decimal is 125); null if it holds none. */
const storedOf = (field: DeviceField, text: string): number | null => {
  const number = Number(text.replace(/\./gu, "").replace(",", "."));
  return text.trim() === "" || !Number.isFinite(number)
    ? null
    : Math.round(number * 10 ** field.decimals);
};

/** A custom value in words: a choice's label, a number with its unit, a day as a day. */
const valueText = (field: DeviceField, value: unknown): string => {
  if (value === undefined || value === null || value === "") return "–";
  if (field.type === "select")
    return (
      field.choices.find((choice) => choice.value === value)?.label ??
      String(value)
    );
  if (field.type === "number") {
    const text = (Number(value) / 10 ** field.decimals).toLocaleString("tr-TR");
    return field.unit === "" ? text : `${text} ${field.unit}`;
  }
  if (field.type === "date") return formatDate(String(value));
  if (field.type === "boolean") return value === true ? "Evet" : "Hayır";
  return String(value);
};

/** The device's own fields on its page's Özet, each as a read-only value. */
const DeviceFields = ({
  device,
}: {
  readonly device: Device;
}): ReactElement => (
  <>
    {device.type.fields.map((field) => (
      <FormGridItem key={field.key} span={4}>
        <ReadOnlyValue
          label={field.label}
          value={valueText(field, device.custom[field.key])}
        />
      </FormGridItem>
    ))}
  </>
);

/**
 * Yeni cihaz / Cihazı düzenle (FormDialog by its field count, at most seven): the customer (a new
 * one only, fixed from the customer's page), the type (Kombi, Klima ünitesi), its serial number,
 * brand and model, and the type's own fields; editing adds the day it went into service.
 */
const DeviceDialog = ({
  device,
  account,
  onClose,
  onSaved,
}: {
  /** The device to change; a new one without it. */
  readonly device?: Device;
  /** The customer a new device is for (from the customer's page). */
  readonly account?: string;
  readonly onClose: () => void;
  readonly onSaved: (id: string) => void;
}): ReactElement => {
  const { call, term } = useService();
  const types = useLoad(
    () => call<readonly DeviceType[]>("asset.device.types", {}),
    []
  );
  const [owner, setOwner] = useState<string | null>(
    device?.owner ?? account ?? null
  );
  const [typeId, setTypeId] = useState<string | null>(device?.type.id ?? null);
  const [code, setCode] = useState(device?.code ?? "");
  const [name, setName] = useState(device?.name ?? "");
  const [inServiceOn, setInServiceOn] = useState(device?.inServiceOn ?? "");
  const [custom, setCustom] = useState<Record<string, string>>(() =>
    device === undefined
      ? {}
      : Object.fromEntries(
          device.type.fields.map((field) => [
            field.key,
            field.type === "number"
              ? scaled(field, device.custom[field.key])
              : String(device.custom[field.key] ?? ""),
          ])
        )
  );
  const [customers, setCustomers] = useState<
    readonly { value: string; label: string }[]
  >([]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const list = types.data ?? [];
  const type =
    list.find((each) => each.id === typeId) ??
    (device === undefined ? list[0] : device.type);
  const asking = useSearch<Page<{ id: string; name: string }>>();
  const searchCustomers = (text: string): void => {
    asking.run(
      call<Page<{ id: string; name: string }>>("party.account:list", {
        ...(text.trim() === "" ? {} : { search: text.trim() }),
        limit: 50,
      }),
      (page) =>
        setCustomers(
          (page?.rows ?? []).map((row) => ({ value: row.id, label: row.name }))
        )
    );
  };
  useEffect(() => {
    if (device === undefined && account === undefined) searchCustomers("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the first list once
  }, []);
  const submit = async (): Promise<void> => {
    if (type === undefined) return;
    const found: Record<string, string> = {};
    if (owner === null) found.owner = "Müşteriyi seçin.";
    if (code.trim() === "") found.code = `${type.identityLabel} yazın.`;
    const values: Record<string, unknown> = {};
    for (const field of type.fields) {
      const text = (custom[field.key] ?? "").trim();
      if (text === "") {
        if (field.required)
          found[field.key] =
            `${field.label} ${field.type === "select" ? "seçin" : "yazın"}.`;
        else values[field.key] = null;
        continue;
      }
      if (field.type === "number") {
        const stored = storedOf(field, text);
        if (stored === null) found[field.key] = "Sayı olarak yazın.";
        else values[field.key] = stored;
      } else values[field.key] = text;
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setSaving(true);
    try {
      const saved = await call<{ id: string }>("asset.device.save", {
        ...(device === undefined
          ? {}
          : { id: device.id, version: device.version }),
        type: type.id,
        owner,
        code: code.trim(),
        name: name.trim(),
        ...(device === undefined
          ? {}
          : { inServiceOn: inServiceOn === "" ? null : inServiceOn }),
        custom: values,
      });
      toast.success(
        device === undefined ? `${term("object")} kaydedildi.` : "Kaydedildi."
      );
      onSaved(saved.id);
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  const title =
    device === undefined
      ? `Yeni ${term("object").toLocaleLowerCase("tr-TR")}`
      : `${term("object")} düzenle`;
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={title}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="device-dialog"
    >
      <FormGrid>
        {device === undefined && account === undefined ? (
          <FormGridItem span={6}>
            <Field
              label="Müşteri"
              isRequired
              {...(errors.owner === undefined ? {} : { error: errors.owner })}
            >
              {(props) => (
                <Combobox<string>
                  id={props.id}
                  label="Müşteri"
                  options={[...customers]}
                  value={owner}
                  onChange={setOwner}
                  onSearch={searchCustomers}
                  isLoading={asking.isLoading}
                  labels={{
                    placeholder: "Müşteri seçin",
                    searchPlaceholder: "Ad ya da telefonla arayın",
                    emptyMessage: "Bulunamadı.",
                    clearLabel: "Seçimi kaldır",
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        {device === undefined && list.length > 1 ? (
          <FormGridItem span={6}>
            <Field label="Tür" isRequired>
              {(props) => (
                <ChipGroup<string>
                  id={props.id}
                  label="Tür"
                  options={list.map((each) => ({
                    value: each.id,
                    label: each.name,
                  }))}
                  value={type?.id ?? null}
                  onChange={(chosen) => {
                    if (chosen !== null) {
                      setTypeId(chosen);
                      setCustom({});
                    }
                  }}
                />
              )}
            </Field>
          </FormGridItem>
        ) : null}
        <FormGridItem span={6}>
          <Field
            label={type?.identityLabel ?? "Seri no"}
            isRequired
            {...(errors.code === undefined ? {} : { error: errors.code })}
          >
            {(props) => (
              <Input
                {...props}
                value={code}
                onChange={(event) => setCode(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={6}>
          <Field label="Marka ve model">
            {(props) => (
              <Input
                {...props}
                value={name}
                placeholder="Bosch Condens 2200i"
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        {device === undefined ? null : (
          <FormGridItem span={6}>
            <Field label="Kurulum tarihi">
              {(props) => (
                <DateField
                  {...props}
                  value={inServiceOn}
                  onChange={(event) => setInServiceOn(event.target.value)}
                />
              )}
            </Field>
          </FormGridItem>
        )}
        {(type?.fields ?? []).map((field) => (
          <FormGridItem key={field.key} span={6}>
            <Field
              label={
                field.unit === ""
                  ? field.label
                  : `${field.label} (${field.unit})`
              }
              isRequired={field.required}
              {...(field.hint === "" ? {} : { hint: field.hint })}
              {...(errors[field.key] === undefined
                ? {}
                : { error: errors[field.key] as string })}
            >
              {(props) =>
                field.type === "select" ? (
                  <Select<string>
                    id={props.id}
                    label={field.label}
                    placeholder="Seçin"
                    options={field.choices.map((choice) => ({
                      value: choice.value,
                      label: choice.label,
                    }))}
                    value={
                      (custom[field.key] ?? "") === ""
                        ? null
                        : (custom[field.key] as string)
                    }
                    onChange={(value) =>
                      setCustom({ ...custom, [field.key]: value ?? "" })
                    }
                  />
                ) : field.type === "number" ? (
                  // A quantity: grouped at rest ("12.000"), plain while typed.
                  <ScaledInput
                    {...props}
                    scaleDigits={field.decimals}
                    value={storedOf(field, custom[field.key] ?? "")}
                    onChange={(next) =>
                      setCustom({
                        ...custom,
                        [field.key]: next === null ? "" : scaled(field, next),
                      })
                    }
                  />
                ) : (
                  <Input
                    {...props}
                    value={custom[field.key] ?? ""}
                    onChange={(event) =>
                      setCustom({ ...custom, [field.key]: event.target.value })
                    }
                  />
                )
              }
            </Field>
          </FormGridItem>
        ))}
      </FormGrid>
    </WriteFormDialog>
  );
};

/** A device's card for its page (`asset.device.get`), reloaded with `round`; none for no id. */
const useDevice = (id: string | null, round: number): Load<Device | null> => {
  const { call } = useService();
  return useLoad(
    () =>
      id === null
        ? Promise.resolve(null)
        : call<Device>("asset.device.get", { id }),
    [id, round]
  );
};

export type { Device, DeviceField, DeviceType };
export { DeviceDialog, DeviceFields, useDevice, valueText };
