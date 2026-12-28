import {
  ContentCard,
  LeaveQuestion,
  WriteFormDialog,
  WriteButton,
} from "@handijitcom/app-kit/react";
import {
  COVERAGE_TYPE_OPTIONS,
  objectIdentity,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  Checkbox,
  Combobox,
  Field,
  FormGrid,
  formatMoney,
  Input,
  ReadOnlyValue,
  SegmentedControl,
  Select,
  Textarea,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";

import { sayError, useOpen, useService, WholeNumberInput } from "../kit";
import type { Page } from "../kit";
import { useSearch } from "../use-search";
import { CustomerField } from "./customer-field";
import { DeviceDialog } from "./devices";
import { VehicleHistoryDialog } from "./vehicle-history";
import { useTyped } from "./use-typed";
import type { Typed } from "./use-typed";
import type { JobWork } from "./work-order-lines";

/** The job's own words and choices, as the page reads them. */
type JobOrder = {
  readonly id: string;
  readonly type: string;
  readonly status: string;
  readonly complaint: string | null;
  readonly finding: string | null;
  /** What an earlier version left on the job; a field only where there is one. */
  readonly note: string | null;
  readonly coverage_type: string;
};

/** Whose job it is and on what (`workorder.head`). */
type JobHead = {
  readonly customer: { readonly id: string; readonly name: string };
  readonly object: {
    readonly id: string;
    readonly code: string;
    readonly name: string;
  } | null;
  /** The kilometres written on this job; an object without a meter (a phone) has no label. */
  readonly meter: { readonly value: number; readonly day: string } | null;
  readonly meterLabel: string | null;
  readonly meterUnit: string | null;
};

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

const MONEY_OF_VAT = [
  { value: "in", label: "KDV dahil" },
  { value: "out", label: "KDV hariç" },
];

/**
 * The top of the job: whose it is, which vehicle, its kilometres, its type, whether its prices have
 * their VAT in them, what was said and found. Each is put right where it stands and saved as it is
 * left; a job that is over only its kilometres and its words.
 */
const JobCard = ({
  order,
  head,
  objectName,
  types,
  fields,
  work,
  isLocked,
  children,
}: {
  readonly order: JobOrder;
  readonly head: JobHead;
  readonly objectName: string;
  readonly types: readonly { readonly id: string; readonly name: string }[];
  /** The program's own intake fields' values (a phone's screen lock). */
  readonly fields: Readonly<Record<string, string>>;
  readonly work: JobWork;
  /** The job is over or cancelled: whose it is and its prices are only read. */
  readonly isLocked: boolean;
  /** What a module adds to the card, in its grid. */
  readonly children?: ReactNode;
}): ReactElement => {
  const { ask, call, term, lower, profile } = useService();
  const open = useOpen();
  const { write } = work;
  const objects = useObjectSearch();
  const isCancelled = order.status === "cancelled";
  const identity = objectIdentity(profile);
  /** Writes one change of the job; a question the user answers no leaves it as it was. */
  const change = (input: Readonly<Record<string, unknown>>) =>
    write(() => ask("workorder.change", { workOrder: order.id, ...input }));
  const [moving, setMoving] = useState<string | null>(null);
  const [isHistory, setHistory] = useState(false);
  const [isNewDevice, setNewDevice] = useState(false);
  const meter = useTyped<string>(
    head.meter === null ? "" : String(head.meter.value),
    (text) => change({ meter: text === "" ? null : Number(text) })
  );
  const type = useTyped<string>(order.type, (id) => change({ type: id }));
  const complaint = useTyped<string>(order.complaint ?? "", (text) =>
    change({ complaint: text.trim() })
  );
  const finding = useTyped<string>(order.finding ?? "", (text) =>
    change({ finding: text.trim() })
  );
  const note = useTyped<string>(order.note ?? "", (text) =>
    change({ note: text.trim() })
  );
  const say = async (saving: Promise<string | null>): Promise<void> => {
    const problem = await saving;
    if (problem !== null) toast.error(problem);
  };
  const object = head.object;
  const objectOptions = objects.rows.map((row) => ({
    value: row.id,
    label: [row.code, row.name].filter(Boolean).join(" · "),
    description: row.owner,
  }));
  const area = (label: string, typed: Typed<string>) =>
    isCancelled ? (
      <ReadOnlyValue label={label} value={typed.value || "Yazılmadı."} />
    ) : (
      <Field label={label} {...typed.field}>
        {(props) => (
          <Textarea
            {...props}
            rows={2}
            value={typed.value}
            onChange={(event) => typed.change(event.target.value)}
            onBlur={typed.leave}
          />
        )}
      </Field>
    );
  return (
    <ContentCard
      title={`${term("object")} ve iş`}
      {...(object === null
        ? identity.isVehicle || isLocked
          ? {}
          : {
              actions: (
                <WriteButton
                  type="button"
                  variant={UIVariant.SECONDARY}
                  size={UISize.SMALL}
                  onClick={() => setNewDevice(true)}
                >
                  {`Yeni ${lower("object")}`}
                </WriteButton>
              ),
            }
        : {
            actions: (
              <Button
                type="button"
                variant={UIVariant.SECONDARY}
                size={UISize.SMALL}
                onClick={() => setHistory(true)}
              >
                {`${term("object")} geçmişi`}
              </Button>
            ),
          })}
      testId="job-card"
    >
      <div className="hd-service-job">
        <div>
          {isLocked ? (
            <ReadOnlyValue
              label="Müşteri"
              value={head.customer.name}
              onOpen={open("customer", head.customer.id)}
            />
          ) : (
            <CustomerField
              value={head.customer.id}
              selectedName={head.customer.name}
              onChange={(id) => {
                if (id !== null && id !== head.customer.id) setMoving(id);
              }}
            />
          )}
        </div>
        <div>
          {isLocked ? (
            <ReadOnlyValue
              label={term("object")}
              value={
                [object?.code, objectName].filter(Boolean).join(" · ") || "–"
              }
              onOpen={open("object", object?.id)}
            />
          ) : (
            <Field label={term("object")}>
              {(props) => (
                <Combobox<string>
                  {...props}
                  label={term("object")}
                  options={
                    object === null ||
                    objectOptions.some(({ value }) => value === object.id)
                      ? objectOptions
                      : [
                          {
                            value: object.id,
                            label: [object.code, objectName]
                              .filter(Boolean)
                              .join(" · "),
                            description: "",
                          },
                          ...objectOptions,
                        ]
                  }
                  value={object?.id ?? null}
                  onChange={(id) => void say(change({ object: id }))}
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
          )}
        </div>
        {head.meterLabel === null ? null : (
          <div>
            {isCancelled ? (
              <ReadOnlyValue
                label={head.meterLabel}
                value={
                  head.meter === null
                    ? "–"
                    : `${head.meter.value.toLocaleString("tr-TR")} ${head.meterUnit ?? ""}`
                }
              />
            ) : (
              <Field label={head.meterLabel} {...meter.field}>
                {(props) => (
                  <WholeNumberInput
                    {...props}
                    {...(head.meterUnit === null
                      ? {}
                      : { unit: head.meterUnit })}
                    value={meter.value}
                    onChange={meter.change}
                    onBlur={meter.leave}
                    data-testid="job-meter"
                  />
                )}
              </Field>
            )}
          </div>
        )}
        <div>
          {isLocked ? (
            <ReadOnlyValue
              label="İş türü"
              value={types.find(({ id }) => id === order.type)?.name ?? "–"}
            />
          ) : (
            <Field label="İş türü" {...type.field}>
              {(props) => (
                <Select<string>
                  id={props.id}
                  label="İş türü"
                  options={types.map(({ id, name }) => ({
                    value: id,
                    label: name,
                  }))}
                  value={type.value}
                  onChange={(id) => {
                    if (id !== null) type.pick(id);
                  }}
                />
              )}
            </Field>
          )}
        </div>
        <div>
          {isLocked ? (
            <ReadOnlyValue
              label="Fiyatlar"
              value={
                work.data?.isVatIncluded === false ? "KDV hariç" : "KDV dahil"
              }
            />
          ) : (
            <Field label="Fiyatlar">
              {(props) => (
                <SegmentedControl<string>
                  id={props.id}
                  label="Fiyatlar"
                  options={MONEY_OF_VAT}
                  value={work.data?.isVatIncluded === false ? "out" : "in"}
                  onChange={(value) =>
                    void say(change({ vatIncluded: value === "in" }))
                  }
                  testId="job-vat"
                />
              )}
            </Field>
          )}
        </div>
        {order.coverage_type === "paid" ? null : (
          <div>
            <ReadOnlyValue
              label="Ödeme şekli"
              value={
                COVERAGE_TYPE_OPTIONS.find(
                  ({ value }) => value === order.coverage_type
                )?.label
              }
            />
          </div>
        )}
        {(profile.intake?.fields ?? []).map((each) => (
          <div key={each.key}>
            <IntakeFieldValue
              label={each.label}
              placeholder={each.placeholder}
              saved={fields[each.key] ?? ""}
              isLocked={isCancelled}
              onSave={(value) =>
                write(() =>
                  call("workorder.fields.save", {
                    workOrder: order.id,
                    fields: { ...fields, [each.key]: value },
                  })
                )
              }
            />
          </div>
        ))}
      </div>
      <div className="hd-service-job hd-service-job--words">
        {area("Şikâyet", complaint)}
        {area("Tespit", finding)}
        {order.note === null ? null : area("İş notu", note)}
      </div>
      {children === null ? null : <FormGrid>{children}</FormGrid>}
      <LeaveQuestion
        isDirty={
          meter.isDirty ||
          type.isDirty ||
          complaint.isDirty ||
          finding.isDirty ||
          note.isDirty
        }
      />
      {moving === null ? null : (
        <MoveJobDialog
          account={moving}
          object={object}
          received={work.data?.money.received ?? 0}
          job={lower("workOrder")}
          onClose={() => setMoving(null)}
          onSubmit={async (isOwner) => {
            const problem = await change({ account: moving, isOwner });
            if (problem === null) setMoving(null);
            return problem;
          }}
        />
      )}
      {isNewDevice ? (
        <DeviceDialog
          account={head.customer.id}
          onClose={() => setNewDevice(false)}
          onSaved={(id) => {
            setNewDevice(false);
            void say(change({ object: id }));
          }}
        />
      ) : null}
      {isHistory && object !== null ? (
        <VehicleHistoryDialog
          object={object.id}
          title={`${object.code} · ${term("object")} geçmişi`}
          current={order.id}
          onClose={() => setHistory(false)}
        />
      ) : null}
    </ContentCard>
  );
};

/** One of the program's own intake fields, saved as it is left. */
const IntakeFieldValue = ({
  label,
  placeholder,
  saved,
  isLocked,
  onSave,
}: {
  readonly label: string;
  readonly placeholder: string | undefined;
  readonly saved: string;
  readonly isLocked: boolean;
  readonly onSave: (value: string) => Promise<string | null>;
}): ReactElement => {
  const typed = useTyped<string>(saved, onSave);
  if (isLocked) return <ReadOnlyValue label={label} value={saved || "–"} />;
  return (
    <Field label={label} {...typed.field}>
      {(props) => (
        <Input
          {...props}
          autoComplete="off"
          {...(placeholder === undefined ? {} : { placeholder })}
          value={typed.value}
          onChange={(event) => typed.change(event.target.value)}
          onBlur={typed.leave}
        />
      )}
    </Field>
  );
};

/** Another customer picked on the job: does the vehicle go with it? */
const MoveJobDialog = ({
  account,
  object,
  received,
  job,
  onClose,
  onSubmit,
}: {
  readonly account: string;
  readonly object: { readonly code: string } | null;
  /** What was taken for the job goes with it. */
  readonly received: number;
  readonly job: string;
  readonly onClose: () => void;
  readonly onSubmit: (isOwner: boolean) => Promise<string | null>;
}): ReactElement => {
  const { call } = useService();
  const [name, setName] = useState("");
  const [isOwner, setOwner] = useState(true);
  const [isSaving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    call<{ name: string }>("party.account:get", account).then(
      (row) => setName(row.name),
      (cause: unknown) => setError(sayError(cause))
    );
  }, [account, call]);
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title={`Bu ${job} ${name} adına yazılsın mı?`}
      description={
        received === 0
          ? "Borcu da ona geçer."
          : `Borcu ve alınan ${formatMoney(received)} da ona geçer.`
      }
      submitLabel="Müşteriyi değiştir"
      cancelLabel="Vazgeç"
      isSubmitting={isSaving}
      error={error}
      size="compact"
      onSubmit={async () => {
        setSaving(true);
        setError(await onSubmit(object !== null && isOwner));
        setSaving(false);
      }}
      testId="move-job"
    >
      {object === null ? null : (
        <Checkbox
          label={`${object.code} de bu müşterinin olsun`}
          checked={isOwner}
          onChange={(event) => setOwner(event.target.checked)}
        />
      )}
    </WriteFormDialog>
  );
};

export type { JobHead, JobOrder };
export { JobCard };
