import {
  createRecordClient,
  ImportWizard,
  recordTerms,
} from "@handijitcom/app-kit/records";
import type { ImportSheet, RecordInvoke } from "@handijitcom/app-kit/records";
import {
  Page as PageFrame,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  BackupSettings,
  SUBSCRIPTION_SECTION,
  SubscriptionSettings,
} from "@handijitcom/app-kit/program-react";
import { SERVICE_RECORDS } from "@handijitcom/engine-service-and-work-order";
import type { RecordDefinition } from "@handijitcom/engine-kit";
import {
  Button,
  ConfirmDialog,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatPhone,
  Input,
  SegmentedControl,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";

type SectionId =
  | "company"
  | typeof SUBSCRIPTION_SECTION
  | "staff"
  | "work-types"
  | "backup"
  | "import"
  | "sample";

type Company = {
  readonly version: number;
  readonly name: string;
  readonly legal_name: string | null;
  readonly tax_office: string | null;
  readonly tax_number: string | null;
  readonly address: string | null;
  readonly phone: string | null;
  readonly email: string | null;
};

const COMPANY_FIELDS: readonly (readonly [keyof Company & string, string])[] = [
  ["name", "Firma adı"],
  ["legal_name", "Ünvan"],
  ["tax_office", "Vergi dairesi"],
  ["tax_number", "Vergi no"],
  ["phone", "Telefon"],
  ["email", "E-posta"],
  ["address", "Adres"],
];

/** Ayarlar > Firma: the company that heads every printout. */
const CompanySection = ({
  company,
  onChange,
}: {
  readonly company: Readonly<Record<string, string>>;
  readonly onChange: (values: Readonly<Record<string, string>>) => void;
}): ReactElement => (
  <FormGrid>
    {COMPANY_FIELDS.map(([field, label]) => (
      <FormGridItem key={field} span={field === "address" ? 12 : 6}>
        <Field label={label} isRequired={field === "name"}>
          {(props) => (
            <Input
              {...props}
              {...(field === "phone" ? { type: "tel" } : {})}
              value={company[field] ?? ""}
              onChange={(event) =>
                onChange({ ...company, [field]: event.target.value })
              }
            />
          )}
        </Field>
      </FormGridItem>
    ))}
  </FormGrid>
);

type Employee = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly title: string | null;
  readonly phone: string | null;
};
type Resource = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly kind: string;
};
type WorkType = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly code: string;
};

const RESOURCE_KINDS: Readonly<Record<string, string>> = {
  technician: "Usta",
  team: "Ekip",
  vehicle: "Araç",
  lift: "Lift",
};

/** Ayarlar > Personel ve lift: the staff and the lifts the plan books. */
const StaffSection = (): ReactElement => {
  const { call, term } = useService();
  const [dialog, setDialog] = useState<
    | { kind: "employee"; row?: Employee }
    | { kind: "resource"; row?: Resource }
    | null
  >(null);
  const [round, setRound] = useState(0);
  const staff = useLoad(
    () => call<Page<Employee>>("staff.employee:list", { limit: 200 }),
    [round]
  );
  const resources = useLoad(
    () => call<Page<Resource>>("planning.resource:list", { limit: 200 }),
    [round]
  );
  const saved = (): void => {
    setDialog(null);
    setRound((value) => value + 1);
  };
  return (
    <>
      <SettingsGroup title={term("employee.plural")}>
        <DataTable<Employee>
          label={term("employee.plural")}
          rows={staff.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setDialog({ kind: "employee", row })}
          emptyMessage="Henüz personel yok."
          columns={[
            {
              key: "name",
              label: "Ad soyad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "title",
              label: "Görevi",
              render: (row) => row.title ?? "–",
            },
            {
              key: "phone",
              label: "Telefon",
              render: (row) =>
                row.phone === null ? "–" : formatPhone(row.phone),
            },
          ]}
        />
        <Button
          variant={UIVariant.SECONDARY}
          onClick={() => setDialog({ kind: "employee" })}
        >
          Personel ekle
        </Button>
      </SettingsGroup>
      <SettingsGroup title={term("resource.plural")}>
        <DataTable<Resource>
          label={term("resource.plural")}
          rows={resources.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setDialog({ kind: "resource", row })}
          emptyMessage="Henüz kayıt yok."
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "kind",
              label: "Türü",
              render: (row) => RESOURCE_KINDS[row.kind] ?? "–",
            },
          ]}
        />
        <Button
          variant={UIVariant.SECONDARY}
          onClick={() => setDialog({ kind: "resource" })}
        >
          {`${term("resource")} ekle`}
        </Button>
      </SettingsGroup>
      {dialog?.kind === "employee" ? (
        <ServiceRecordDialog
          record="employee"
          fields={["name", "title", "phone"]}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          title={dialog.row === undefined ? "Personel ekle" : dialog.row.name}
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
      {dialog?.kind === "resource" ? (
        <ServiceRecordDialog
          record="resource"
          fields={["name", "kind", "employee"]}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          title={
            dialog.row === undefined
              ? `${term("resource")} ekle`
              : dialog.row.name
          }
          onClose={() => setDialog(null)}
          onSaved={saved}
        />
      ) : null}
    </>
  );
};

/** Ayarlar > İş türleri: the work types the intake offers. */
const WorkTypesSection = (): ReactElement => {
  const { call } = useService();
  const [dialog, setDialog] = useState<{ row?: WorkType } | null>(null);
  const [round, setRound] = useState(0);
  const types = useLoad(
    () => call<Page<WorkType>>("workorder.type:list", { limit: 200 }),
    [round]
  );
  return (
    <SettingsGroup title="İş türleri">
      <DataTable<WorkType>
        label="İş türleri"
        rows={types.data?.rows ?? []}
        getRowKey={(row) => row.id}
        onRowActivate={(row) => setDialog({ row })}
        emptyMessage="Henüz iş türü yok."
        columns={[
          { key: "code", label: "Kod", render: (row) => row.code },
          {
            key: "name",
            label: "Ad",
            isAlwaysVisible: true,
            render: (row) => row.name,
          },
        ]}
      />
      <Button variant={UIVariant.SECONDARY} onClick={() => setDialog({})}>
        İş türü ekle
      </Button>
      {dialog === null ? null : (
        <ServiceRecordDialog
          record="work_order_type"
          fields={["code", "name", "default_duration_min"]}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          initial={{ flow: "workshop", stage_set: "standart" }}
          title={dialog.row === undefined ? "İş türü ekle" : dialog.row.name}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </SettingsGroup>
  );
};

type Cell = string | number | boolean | null;

/** Ayarlar > İçe aktarma: the way to the import (its wizard is a page of its own: one primary). */
const ImportSection = (): ReactElement => {
  const navigation = useNavigation<ServiceRoute>();
  return (
    <SettingsGroup title="İçe aktarma">
      <SettingsRow
        label="Excel'den aktar"
        hint="Müşterileri, parçaları ya da araçları bir Excel dosyasından alın; yazılmadan önce denetlenir."
      >
        <Button
          variant={UIVariant.SECONDARY}
          onClick={() => navigation.navigate({ view: "import" })}
        >
          İçe aktarmayı başlat
        </Button>
      </SettingsRow>
    </SettingsGroup>
  );
};

/** İçe aktarma: customers, parts or vehicles from an Excel file, checked before writing. */
const ImportPage = (): ReactElement => {
  const { call, bridge, term } = useService();
  const [kinds, setKinds] = useState<
    readonly { kind: string; label: string }[]
  >([]);
  const [kind, setKind] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    void call<{ kind: string; label: string }[]>(
      "transfer.import.kinds",
      {}
    ).then(
      (answer) => {
        setKinds(answer);
        setKind(answer[0]?.kind ?? null);
      },
      () => setKinds([])
    );
  }, [call]);
  const invoke: RecordInvoke = async (channel, input) => {
    try {
      return { ok: true, value: await call(channel, input) } as never;
    } catch (error) {
      return { ok: false, code: "INVALID", message: sayError(error) } as never;
    }
  };
  const pick = async (): Promise<ImportSheet | null> => {
    const read = (await bridge.invoke("transfer:read-sheet")) as {
      fileName: string | null;
      error: string | null;
      sheets: { name: string; rows: Cell[][] }[];
    };
    if (read.error !== null) throw new Error(read.error);
    if (read.fileName === null) {
      toast.info("Dosya seçilmedi.");
      return null;
    }
    const [header = [], ...rows] = read.sheets[0]?.rows ?? [];
    return {
      fileName: read.fileName,
      headers: header.map((cell) => (cell === null ? "" : String(cell))),
      rows: rows as ImportSheet["rows"],
    };
  };
  const definition = SERVICE_RECORDS.find(
    (record) => record.channel === kind
  ) as RecordDefinition | undefined;
  return (
    <PageFrame title="İçe aktarma" layout="scroll" testId="import">
      {kinds.length < 2 ? null : (
        <SegmentedControl
          label="Ne aktarılacak?"
          value={kind as string}
          onChange={setKind}
          options={kinds.map((entry) => ({
            value: entry.kind,
            label: entry.label,
          }))}
        />
      )}
      {definition === undefined ? null : (
        <ImportWizard
          key={`${String(kind)}:${String(round)}`}
          definition={definition}
          terms={recordTerms(definition, (key) => term(key))}
          client={createRecordClient(definition, invoke)}
          pickImport={pick}
          onDone={() => setRound((value) => value + 1)}
          onCancel={() => setRound((value) => value + 1)}
        />
      )}
    </PageFrame>
  );
};

/** Ayarlar > Örnek veri: the sample rows the first start loaded, deleted in one step. */
const SampleSection = (): ReactElement => {
  const { call } = useService();
  const [isAsking, setAsking] = useState(false);
  const [round, setRound] = useState(0);
  const status = useLoad(
    () => call<{ rows: number }>("sample.status", {}),
    [round]
  );
  const rows = status.data?.rows ?? 0;
  return (
    <SettingsGroup title="Örnek veri">
      <SettingsRow
        label="Örnek kayıtlar"
        hint={
          rows === 0
            ? "Örnek kayıt yok."
            : `${String(rows)} örnek kayıt var; adlarında "(örnek)" yazar.`
        }
      >
        <Button
          variant={UIVariant.SECONDARY}
          disabled={rows === 0}
          disabledReason="Silinecek örnek kayıt yok."
          onClick={() => setAsking(true)}
        >
          Örnek veriyi sil
        </Button>
      </SettingsRow>
      <ConfirmDialog
        isOpen={isAsking}
        title="Örnek veri silinsin mi?"
        description="Yalnız örnek kayıtlar silinir; sizin girdikleriniz kalır."
        confirmLabel="Örnek veriyi sil"
        kind="destructive"
        onClose={() => setAsking(false)}
        onConfirm={async () => {
          try {
            const done = await call<{ rows: number }>("sample.clear", {});
            toast.success(`${String(done.rows)} örnek kayıt silindi.`);
          } catch (error) {
            toast.error(sayError(error));
          }
          setAsking(false);
          setRound((value) => value + 1);
        }}
      />
    </SettingsGroup>
  );
};

/**
 * Ayarlar (SettingsPage): Firma, Personel ve lift, İş türleri, Yedekleme, İçe aktarma, Örnek veri
 * and Özellikler (the optional features, off by default unless the program turns them on).
 */
const ServiceSettingsPage = ({
  section: initial,
}: {
  readonly section?: string;
}): ReactElement => {
  const { call, bridge, term, profile, isOn, setFeature } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [section, setSection] = useState<string>(initial ?? "company");
  const [company, setCompany] = useState<Readonly<Record<string, string>>>({});
  const [stored, setStored] = useState<Company | null>(null);
  const [isSaving, setSaving] = useState(false);
  useEffect(() => {
    void call<Company | null>("shell.company.get", {}).then(
      (found) => {
        setStored(found);
        setCompany(
          Object.fromEntries(
            COMPANY_FIELDS.map(([field]) => {
              const value = found?.[field] ?? "";
              return [
                field,
                field === "phone" && value !== ""
                  ? formatPhone(String(value))
                  : String(value),
              ];
            })
          )
        );
      },
      () => setStored(null)
    );
  }, [call]);
  const isDirty = COMPANY_FIELDS.some(
    ([field]) =>
      (company[field] ?? "") !==
      (field === "phone" && (stored?.phone ?? "") !== ""
        ? formatPhone(stored?.phone ?? "")
        : String(stored?.[field] ?? ""))
  );
  const saveCompany = async (): Promise<void> => {
    if ((company.name ?? "").trim() === "") {
      toast.error("Firma adını yazın.");
      return;
    }
    setSaving(true);
    try {
      const saved = await call<Company>("shell.company.save", {
        ...(stored === null ? {} : { version: stored.version }),
        ...Object.fromEntries(
          COMPANY_FIELDS.map(([field]) => {
            const value = (company[field] ?? "").trim();
            return [field, value === "" ? null : value];
          })
        ),
        name: (company.name ?? "").trim(),
      });
      setStored(saved);
      toast.success("Firma bilgileri kaydedildi.");
    } catch (error) {
      toast.error(sayError(error));
    }
    setSaving(false);
  };
  return (
    <SettingsPage<SectionId>
      current={section as SectionId}
      onSelect={(id) => {
        setSection(id);
        navigation.replace({ view: "settings", section: id });
      }}
      nothingToSave="Değişiklik yok."
      features={profile.features.map((feature) => ({
        id: feature.id,
        label: feature.label,
        description: feature.description,
        isOn: isOn(feature.id),
        onChange: (value) =>
          void setFeature(feature.id, value).then(
            () =>
              toast.success(
                value ? `${feature.label} açıldı.` : `${feature.label} kapandı.`
              ),
            (error: unknown) => toast.error(sayError(error))
          ),
      }))}
      sections={[
        {
          id: "company",
          label: "Firma",
          content: <CompanySection company={company} onChange={setCompany} />,
          onSave: saveCompany,
          isDirty,
          isSaving,
        },
        {
          // "Abone ol" of the trial's corner opens here (app-kit's own section).
          id: SUBSCRIPTION_SECTION,
          label: "Abonelik",
          content: <SubscriptionSettings />,
        },
        {
          id: "staff",
          label: `Personel ve ${term("resource").toLocaleLowerCase("tr-TR")}`,
          content: <StaffSection />,
        },
        {
          id: "work-types",
          label: "İş türleri",
          content: <WorkTypesSection />,
        },
        {
          id: "backup",
          label: "Yedekleme",
          content: <BackupSettings bridge={bridge} />,
        },
        { id: "import", label: "İçe aktarma", content: <ImportSection /> },
        { id: "sample", label: "Örnek veri", content: <SampleSection /> },
      ]}
      testId="settings"
    />
  );
};

export { ImportPage, ServiceSettingsPage };
