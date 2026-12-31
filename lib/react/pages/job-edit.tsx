import { WriteButton, WriteFormDialog } from "@handijitcom/app-kit/react";
import { objectIdentity } from "@handijitcom/engine-service-and-work-order";
import {
  Checkbox,
  Combobox,
  Field,
  FormGrid,
  FormGridItem,
  formatMoney,
  Input,
  Select,
  Textarea,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import { sayError, useService, WholeNumberInput } from "../kit";
import type { Page } from "../kit";
import { useSearch } from "../use-search";
import { objectText } from "../views";
import { CustomerField } from "./customer-field";
import { DeviceDialog } from "./devices";
import { FaultCodeField } from "./faults";
import type { JobAbout } from "./job-facts";

type ObjectRow = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
  readonly owner: string;
};

/** The vehicles (devices) to choose from, by plate, serial number or owner. */
const useObjectSearch = () => {
  const { call } = useService();
  const [rows, setRows] = useState<readonly ObjectRow[]>([]);
  const { run, isLoading } = useSearch<Page<ObjectRow>>();
  const search = useCallback(
    (text: string): void =>
      run(
        call<Page<ObjectRow>>("workorder.view.objects", {
          ...(text.trim() === "" ? {} : { search: text.trim() }),
          limit: 30,
        }),
        (page) => setRows(page?.rows ?? [])
      ),
    [call, run]
  );
  useEffect(() => {
    search("");
  }, [search]);
  return { rows, search, isLoading };
};

/** The words of a job, each a field of the window. */
const WORDS = { complaint: "Şikâyet", finding: "Tespit", note: "İş notu" };
type Word = keyof typeof WORDS;

/**
 * "Düzenle": all the job was opened with in one window, whose it is, on what, its kilometres, its
 * type, what was said and found, the program's own fields. Only what was changed is written, in one
 * step the undo takes back whole.
 */
const JobEditDialog = ({
  order,
  head,
  objectName,
  types,
  fields,
  fault,
  received,
  onClose,
  onSaved,
}: JobAbout & {
  readonly objectName: string;
  /** What was taken for the job goes with it to another customer. */
  readonly received: number;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { ask, call, term, lower, profile, has } = useService();
  const identity = objectIdentity(profile);
  const objects = useObjectSearch();
  const saved = {
    account: head.customer.id,
    object: head.object?.id ?? null,
    meter: head.meter === null ? "" : String(head.meter.value),
    type: order.type,
    complaint: order.complaint ?? "",
    finding: order.finding ?? "",
    note: order.note ?? "",
    faultCode: fault?.id ?? null,
  };
  const [typed, setTyped] = useState(saved);
  const [own, setOwn] = useState(fields);
  const [isOwner, setOwner] = useState(true);
  const [isNewDevice, setNewDevice] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const set = (change: Partial<typeof saved>): void =>
    setTyped((now) => ({ ...now, ...change }));
  const isMoved = typed.account !== saved.account;
  // The one chosen is named while it is not among the ones found.
  const [chosen, setChosen] = useState(
    head.object === null
      ? null
      : {
          value: head.object.id,
          label: objectText({ objectCode: head.object.code, objectName }),
          description: "",
        }
  );
  const found = objects.rows.map((row) => ({
    value: row.id,
    label: objectText({ objectCode: row.code, objectName: row.name }),
    description: row.owner,
  }));
  const objectOptions =
    chosen === null || found.some(({ value }) => value === chosen.value)
      ? found
      : [chosen, ...found];

  const submit = async (): Promise<void> => {
    const isChanged = (key: keyof typeof saved): boolean =>
      typed[key] !== saved[key];
    const written = Object.entries(own).filter(
      ([key, value]) => value.trim() !== (fields[key] ?? "")
    );
    const change = {
      ...(isMoved
        ? { account: typed.account, isOwner: typed.object !== null && isOwner }
        : {}),
      ...(isChanged("object") ? { object: typed.object } : {}),
      ...(isChanged("meter")
        ? { meter: typed.meter === "" ? null : Number(typed.meter) }
        : {}),
      ...(isChanged("type") ? { type: typed.type } : {}),
      ...Object.fromEntries(
        (Object.keys(WORDS) as Word[])
          .filter(isChanged)
          .map((key) => [key, typed[key].trim()])
      ),
      ...(isChanged("faultCode") ? { faultCode: typed.faultCode } : {}),
      ...(written.length === 0 ? {} : { fields: Object.fromEntries(written) }),
    };
    if (Object.keys(change).length === 0) {
      onClose();
      return;
    }
    setSaving(true);
    setError(null);
    try {
      // A question answered no (a lower kilometre) leaves the window as it was typed.
      const answer = await ask("workorder.change", {
        workOrder: order.id,
        ...change,
      });
      if (answer !== undefined) {
        toast.success("Değişiklikler kaydedildi.");
        onSaved();
        return;
      }
    } catch (cause) {
      setError(sayError(cause));
    }
    setSaving(false);
  };

  const area = (key: Word): ReactElement => (
    <FormGridItem span={12}>
      <Field label={WORDS[key]}>
        {(props) => (
          <Textarea
            {...props}
            rows={2}
            isAutoSize
            value={typed[key]}
            onChange={(event) => set({ [key]: event.target.value })}
          />
        )}
      </Field>
    </FormGridItem>
  );
  return (
    <>
      <WriteFormDialog
        isOpen
        onClose={onClose}
        title={`${term("workOrder")} bilgileri`}
        submitLabel="Kaydet"
        onSubmit={submit}
        isSubmitting={isSaving}
        error={error}
        size="standard"
        testId="job-edit"
      >
        <FormGrid>
          <FormGridItem span={6}>
            <CustomerField
              value={typed.account}
              selectedName={head.customer.name}
              onChange={(account) => {
                if (account !== null) set({ account });
              }}
            />
          </FormGridItem>
          <FormGridItem span={6}>
            <Field label={term("object")}>
              {(props) => (
                <Combobox<string>
                  {...props}
                  label={term("object")}
                  options={objectOptions}
                  value={typed.object}
                  onChange={(object) => {
                    setChosen(
                      objectOptions.find(({ value }) => value === object) ??
                        null
                    );
                    set({ object });
                  }}
                  onSearch={objects.search}
                  isLoading={objects.isLoading}
                  labels={{
                    placeholder: `${term("object")} seçin`,
                    searchPlaceholder: `${identity.codeLabel} ya da müşteriyle arayın`,
                    emptyMessage: "Bulunamadı.",
                    clearLabel: "Seçimi kaldır",
                  }}
                />
              )}
            </Field>
            {typed.object !== null || identity.isVehicle ? null : (
              <WriteButton
                type="button"
                variant={UIVariant.SECONDARY}
                size={UISize.SMALL}
                onClick={() => setNewDevice(true)}
              >
                {`Yeni ${lower("object")}`}
              </WriteButton>
            )}
          </FormGridItem>
          {isMoved ? (
            <FormGridItem span={12}>
              <p className="hd-service-line__note" data-testid="job-moves">
                {received === 0
                  ? "İşin borcu da yeni müşteriye geçer."
                  : `İşin borcu ve alınan ${formatMoney(received)} da yeni müşteriye geçer.`}
              </p>
              {typed.object === null ? null : (
                <Checkbox
                  label={`${term("object")} da bu müşterinin olsun`}
                  checked={isOwner}
                  onChange={(event) => setOwner(event.target.checked)}
                />
              )}
            </FormGridItem>
          ) : null}
          {head.meterLabel === null ? null : (
            <FormGridItem span={6}>
              <Field label={head.meterLabel}>
                {(props) => (
                  <WholeNumberInput
                    {...props}
                    {...(head.meterUnit === null
                      ? {}
                      : { unit: head.meterUnit })}
                    value={typed.meter}
                    onChange={(meter) => set({ meter })}
                    data-testid="job-meter"
                  />
                )}
              </Field>
            </FormGridItem>
          )}
          <FormGridItem span={6}>
            <Field label="İş türü">
              {(props) => (
                <Select<string>
                  id={props.id}
                  label="İş türü"
                  options={types.map(({ id, name }) => ({
                    value: id,
                    label: name,
                  }))}
                  value={typed.type}
                  onChange={(type) => {
                    if (type !== null) set({ type });
                  }}
                />
              )}
            </Field>
          </FormGridItem>
          {(profile.intake?.fields ?? []).map(({ key, label, placeholder }) => (
            <FormGridItem span={6} key={key}>
              <Field label={label}>
                {(props) => (
                  <Input
                    {...props}
                    autoComplete="off"
                    {...(placeholder === undefined ? {} : { placeholder })}
                    value={own[key] ?? ""}
                    onChange={(event) =>
                      setOwn((now) => ({ ...now, [key]: event.target.value }))
                    }
                  />
                )}
              </Field>
            </FormGridItem>
          ))}
          {area("complaint")}
          {area("finding")}
          {has("faults") ? (
            <FormGridItem span={12}>
              <FaultCodeField
                current={fault}
                value={typed.faultCode}
                onChange={(faultCode) => set({ faultCode })}
              />
            </FormGridItem>
          ) : null}
          {order.note === null ? null : area("note")}
        </FormGrid>
      </WriteFormDialog>
      {isNewDevice ? (
        <DeviceDialog
          account={typed.account}
          onClose={() => setNewDevice(false)}
          onSaved={(object) => {
            setNewDevice(false);
            void call<{ code: string; name: string }>(
              "asset.object:get",
              object
            ).then(({ code, name }) => {
              setChosen({
                value: object,
                label: [code, name].filter(Boolean).join(" · "),
                description: "",
              });
              set({ object });
            });
          }}
        />
      ) : null}
    </>
  );
};

export { JobEditDialog };
