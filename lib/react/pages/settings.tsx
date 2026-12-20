import {
  createRecordClient,
  ImportWizard,
  recordTerms,
} from "@handijitcom/app-kit/records";
import type { ImportSheet, RecordInvoke } from "@handijitcom/app-kit/records";
import {
  ContentCard,
  Page as PageFrame,
  SettingsGroup,
  SettingsPage,
  SettingsRow,
  TableCard,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  BackupSettings,
  CompanyLogoSettings,
  LICENSE_SECTION,
  LicenseSettingsSection,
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
  StatusBadge,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { sayError, useLoad, useService } from "../kit";
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import { FaultCodesSection } from "./faults";
import { PriorityRulesSection } from "./priority-rules";
import { useMeasurementLimits } from "./measurements";
import type { ServiceRoute } from "../routes";
import {
  RacksSection,
  StaffSection,
  useApprovalThresholdSection,
  useQualityClassesSection,
  useSeasonSection,
  useTextsSection,
} from "./settings-sections";

type SectionId =
  | "company"
  | typeof LICENSE_SECTION
  | "staff"
  | "racks"
  | "season"
  | "texts"
  | "work-types"
  | "quality-classes"
  | "approval-threshold"
  | "faults"
  | "measurements"
  | "priority"
  | "prim-rules"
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
  readonly district: string | null;
  readonly city: string | null;
  readonly postal_code: string | null;
  readonly first_name: string | null;
  readonly last_name: string | null;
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
  ["district", "İlçe"],
  ["city", "İl"],
  ["postal_code", "Posta kodu"],
  ["first_name", "Sahibin adı"],
  ["last_name", "Sahibin soyadı"],
];

/** The owner's names: only a company identified by its owner's TCKN (11 digits) has them. */
const OWNER_FIELDS: ReadonlySet<string> = new Set(["first_name", "last_name"]);

/** The span of a field in the form: the address on its own row, the rest by two or three. */
const companySpan = (field: string): 4 | 6 | 12 =>
  field === "address"
    ? 12
    : field === "district" || field === "city" || field === "postal_code"
      ? 4
      : 6;

/** Ayarlar > Firma: the company and its logo (app-kit's, printed only) that head every printout. */
const CompanySection = ({
  company,
  onChange,
}: {
  readonly company: Readonly<Record<string, string>>;
  readonly onChange: (values: Readonly<Record<string, string>>) => void;
}): ReactElement => (
  <FormGrid>
    {COMPANY_FIELDS.filter(
      ([field]) =>
        !OWNER_FIELDS.has(field) ||
        (company.tax_number ?? "").replace(/\s/g, "").length === 11
    ).map(([field, label]) => (
      <FormGridItem key={field} span={companySpan(field)}>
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
    <FormGridItem span={12}>
      {/* Printed only (ORTAK §15): its own save, at once; not part of this form. */}
      <CompanyLogoSettings />
    </FormGridItem>
  </FormGrid>
);

type WorkType = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly code: string;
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
  // A new type takes the sector's flow and stage set (a kombi's field jobs, a workshop's).
  const defaults = useLoad(
    () =>
      call<{ flow: string; stageSet: string }>("workorder.type.defaults", {}),
    []
  );
  return (
    <>
      <TableCard
        toolbar={
          <Button variant={UIVariant.SECONDARY} onClick={() => setDialog({})}>
            İş türü ekle
          </Button>
        }
      >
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
      </TableCard>
      {dialog === null ? null : (
        <ServiceRecordDialog
          record="work_order_type"
          fields={["code", "name", "default_duration_min"]}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          initial={{
            flow: defaults.data?.flow ?? "workshop",
            stage_set: defaults.data?.stageSet ?? "",
          }}
          title={dialog.row === undefined ? "İş türü ekle" : dialog.row.name}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

type Rule = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly method: string;
  readonly active: boolean;
};

const RULE_METHODS: Readonly<Record<string, string>> = {
  percent: "İşçilikten yüzde",
  fixed: "İş başına tutar",
  stage_share: "Aşama payı",
};

const RULE_FIELDS = [
  "name",
  "method",
  "rate",
  "amount",
  "return_window_days",
  "active",
] as const;

/** Ayarlar > Prim kuralları (the commission module only): how a job's prim is counted. */
const PrimRulesSection = (): ReactElement => {
  const { call } = useService();
  const [dialog, setDialog] = useState<{ row?: Rule } | null>(null);
  const [round, setRound] = useState(0);
  const rules = useLoad(
    () => call<Page<Rule>>("commission.rule:list", { limit: 200 }),
    [round]
  );
  return (
    <>
      <TableCard
        toolbar={
          <Button variant={UIVariant.SECONDARY} onClick={() => setDialog({})}>
            Prim kuralı ekle
          </Button>
        }
      >
        <DataTable<Rule>
          label="Prim kuralları"
          rows={rules.data?.rows ?? []}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setDialog({ row })}
          emptyMessage="Henüz prim kuralı yok."
          columns={[
            {
              key: "name",
              label: "Ad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "method",
              label: "Tür",
              render: (row) => RULE_METHODS[row.method] ?? "–",
            },
            {
              key: "active",
              label: "Durum",
              render: (row) => (
                <StatusBadge tone={row.active ? "success" : "neutral"}>
                  {row.active ? "Etkin" : "Kapalı"}
                </StatusBadge>
              ),
            },
          ]}
        />
      </TableCard>
      {dialog === null ? null : (
        <ServiceRecordDialog
          record="commission_rule"
          fields={RULE_FIELDS}
          {...(dialog.row === undefined ? {} : { row: dialog.row })}
          title={
            dialog.row === undefined ? "Yeni prim kuralı" : dialog.row.name
          }
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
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
        <ContentCard>
          <SegmentedControl
            label="Ne aktarılacak?"
            value={kind as string}
            onChange={setKind}
            options={kinds.map((entry) => ({
              value: entry.kind,
              label: entry.label,
            }))}
          />
        </ContentCard>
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
 * Ayarlar (SettingsPage): Firma, Lisans, Personel ve usta (without the Personel module: the staff
 * are a page of the menu when it is there), a tyre hotel's Raf düzeni and Sezon ve eşikler, Mesaj
 * metinleri, İş türleri, Prim kuralları (with the commission module), Yedekleme, İçe aktarma and
 * Örnek veri. No feature switches (7.0): the program's profile decides its modules.
 */
const ServiceSettingsPage = ({
  section: initial,
}: {
  readonly section?: string;
}): ReactElement => {
  const { call, bridge, has, profile, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [section, setSection] = useState<string>(initial ?? "company");
  const isTyreHotel = profile.intake?.receives === "tyre-set";
  const season = useSeasonSection();
  const texts = useTextsSection();
  const quality = useQualityClassesSection();
  const threshold = useApprovalThresholdSection();
  const [company, setCompany] = useState<Readonly<Record<string, string>>>({});
  const [stored, setStored] = useState<Company | null>(null);
  const [isSaving, setSaving] = useState(false);
  const limits = useMeasurementLimits();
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
          id: LICENSE_SECTION,
          label: "Lisans",
          content: <LicenseSettingsSection />,
        },
        ...(has("personnel")
          ? []
          : [
              {
                id: "staff" as const,
                label: `Personel ve ${term("resource").toLocaleLowerCase("tr-TR")}`,
                content: <StaffSection />,
              },
            ]),
        ...(isTyreHotel
          ? [
              {
                id: "racks" as const,
                label: "Raf düzeni",
                content: <RacksSection />,
              },
              { id: "season" as const, label: "Sezon ve eşikler", ...season },
            ]
          : []),
        // The ready texts WhatsApp opens with or the user copies (ORTAK §13), in every program.
        { id: "texts", label: "Mesaj metinleri", ...texts },
        {
          id: "work-types",
          label: "İş türleri",
          content: <WorkTypesSection />,
        },
        ...(profile.qualityClasses === true
          ? [
              {
                id: "quality-classes" as const,
                label: "Parça kalitesi ve destek",
                description:
                  "Servisin değiştirdiği parçaya en az 180 gün destek verilir (Satış Sonrası Hizmetler Yönetmeliği md. 10/7); boş bırakılan sınıfa süre yazılmaz.",
                ...quality,
              },
            ]
          : []),
        ...(profile.approvalThreshold === true && has("approval")
          ? [
              {
                id: "approval-threshold" as const,
                label: "Onay eşiği",
                ...threshold,
              },
            ]
          : []),
        // The brands: their warranty (`warranty`) and their fault codes (`faults`).
        ...(has("faults") || has("warranty")
          ? [
              {
                id: "faults" as const,
                label: !has("warranty")
                  ? "Markalar ve arıza kodları"
                  : has("faults")
                    ? "Markalar, garanti ve arıza kodları"
                    : "Markalar ve garanti süreleri",
                content: <FaultCodesSection />,
              },
            ]
          : []),
        ...(has("measurements")
          ? [
              {
                id: "measurements" as const,
                label: "Ölçüm formları ve sınırları",
                content: limits.content,
                onSave: limits.onSave,
                isDirty: limits.isDirty,
                isSaving: limits.isSaving,
              },
            ]
          : []),
        // The request module's rules (a program with Çağrılar).
        ...(profile.menu.includes("calls")
          ? [
              {
                id: "priority" as const,
                label: "Öncelik kuralları",
                content: <PriorityRulesSection />,
              },
            ]
          : []),
        ...(has("commission")
          ? [
              {
                id: "prim-rules" as const,
                label: "Prim kuralları",
                content: <PrimRulesSection />,
              },
            ]
          : []),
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
