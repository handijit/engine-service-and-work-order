import {
  ListPage,
  useNavigation,
  WriteFormDialog,
} from "@handijitcom/app-kit/react";
import {
  ChipGroup,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  Input,
  MoneyInput,
  StatusBadge,
  Textarea,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useState } from "react";

import {
  Reference,
  sayError,
  todayIso,
  useLoad,
  useOpen,
  useService,
} from "../kit";
import type { ServiceRoute } from "../routes";

/** A device sent out (`workorder.external.list`). */
type External = {
  readonly id: string;
  readonly version: number;
  readonly dispatchNo: string;
  readonly workOrder: { readonly id: string; readonly code: string };
  readonly customer: { readonly id: string; readonly name: string };
  readonly device: string;
  readonly kind: string;
  readonly vendor: { readonly id: string; readonly name: string } | null;
  readonly destination: string;
  readonly sentOn: string;
  readonly expectedOn: string | null;
  readonly returnedOn: string | null;
  readonly packageNo: string;
  readonly cost: number | null;
  readonly status: string;
  readonly isLate: boolean;
};

type ExternalList = {
  readonly rows: readonly External[];
  readonly total: number;
  readonly counts: Readonly<Record<string, number>>;
};

/** A dispatch's state in the screens' tones (ux/service-and-work-order.md 3, "Dış servis"). */
const stateOf = (
  row: External
): { label: string; tone: "warning" | "success" | "neutral" | "danger" } =>
  row.status === "returned"
    ? { label: "Döndü", tone: "success" }
    : row.status === "cancelled"
      ? { label: "İptal", tone: "neutral" }
      : row.isLate
        ? { label: "Beklenen gün geçti", tone: "danger" }
        : { label: "Dönüş bekleniyor", tone: "warning" };

/** "Dış servise gönder" (FormDialog 480): where it goes, when it is expected back, the package. */
const ExternalSendDialog = ({
  workOrder,
  onClose,
  onSent,
}: {
  readonly workOrder: string;
  readonly onClose: () => void;
  readonly onSent: () => void;
}): ReactElement => {
  const { call, print } = useService();
  const [kind, setKind] = useState("external_repair");
  const [destination, setDestination] = useState("");
  const [expectedOn, setExpectedOn] = useState("");
  const [packageNo, setPackageNo] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (destination.trim() === "") {
      setError("Cihazın gittiği servisi ya da yeri yazın.");
      return;
    }
    setSaving(true);
    try {
      const sent = await call<{ id: string; dispatchNo: string }>(
        "workorder.external.send",
        {
          workOrder,
          kind,
          destination,
          ...(expectedOn === "" ? {} : { expectedOn }),
          packageNo,
        }
      );
      toast.success(`${sent.dispatchNo} gönderildi.`);
      onSent();
      await print({ output: "external-dispatch", record: sent.id });
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Dış servise gönder"
      submitLabel="Gönder ve sevk fişini yazdır"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={destination !== "" || packageNo !== ""}
      error={error}
      testId="external-send"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Gönderim">
            {(props) => (
              <ChipGroup
                id={props.id}
                label="Gönderim"
                options={[
                  { value: "external_repair", label: "Dış servise onarım" },
                  { value: "branch_transfer", label: "Başka şubeye" },
                ]}
                value={kind}
                onChange={(value) => setKind(value ?? "external_repair")}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Gittiği servis ya da yer" isRequired>
            {(props) => (
              <Input
                {...props}
                placeholder="Servisin adı, adresi"
                value={destination}
                onChange={(event) => setDestination(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Beklenen dönüş">
            {(props) => (
              <Input
                {...props}
                type="date"
                min={todayIso()}
                value={expectedOn}
                onChange={(event) => setExpectedOn(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Paket no">
            {(props) => (
              <Input
                {...props}
                placeholder="Kargo ya da paket numarası"
                value={packageNo}
                onChange={(event) => setPackageNo(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** "Dış servisten döndü" (FormDialog 480): the day, the cost, and what the customer pays for it. */
const ExternalReturnDialog = ({
  job,
  onClose,
  onReturned,
}: {
  readonly job: External;
  readonly onClose: () => void;
  readonly onReturned: () => void;
}): ReactElement => {
  const { call, term } = useService();
  const [returnedOn, setReturnedOn] = useState(todayIso);
  const [cost, setCost] = useState<number | null>(null);
  const [price, setPrice] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    setSaving(true);
    try {
      await call("workorder.external.return", {
        id: job.id,
        version: job.version,
        returnedOn,
        ...(cost === null ? {} : { cost }),
        ...(price === null ? {} : { price }),
      });
      toast.success(
        `${job.dispatchNo} döndü; iş ${term("workOrder.inProgress").toLocaleLowerCase("tr-TR")}.`
      );
      onReturned();
    } catch (cause) {
      setError(sayError(cause));
      setSaving(false);
    }
  };
  return (
    <WriteFormDialog
      isOpen
      onClose={onClose}
      title="Dış servisten döndü"
      submitLabel="Dönüşü kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      error={error}
      testId="external-return"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Dönüş günü" isRequired>
            {(props) => (
              <Input
                {...props}
                type="date"
                value={returnedOn}
                onChange={(event) => setReturnedOn(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Dış servisin ücreti (maliyet)">
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={cost}
                onChange={setCost}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Müşteriye yansıyan (KDV hariç)"
            hint={`Yazarsanız ${term("workOrder.dat").toLocaleLowerCase("tr-TR")} dış servis kalemi olarak eklenir.`}
          >
            {(props) => (
              <MoneyInput
                {...props}
                minorDigits={2}
                currency="TL"
                value={price}
                onChange={setPrice}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

/** "Paket teslim al" (FormDialog 480): the package number and its devices' labels, one a line. */
const ReceivePackageDialog = ({
  onClose,
  onReceived,
}: {
  readonly onClose: () => void;
  readonly onReceived: () => void;
}): ReactElement => {
  const { call } = useService();
  const [packageNo, setPackageNo] = useState("");
  const [codes, setCodes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (packageNo.trim() === "") {
      setError("Paket numarasını yazın ya da okutun.");
      return;
    }
    setSaving(true);
    try {
      const result = await call<{ received: string[]; missing: string[] }>(
        "workorder.external.receivePackage",
        {
          packageNo,
          codes: codes
            .split(/\s+/)
            .map((code) => code.trim())
            .filter((code) => code !== ""),
        }
      );
      toast.success(`${String(result.received.length)} cihaz teslim alındı.`);
      if (result.missing.length > 0)
        toast.error(`Pakette okutulmayan: ${result.missing.join(", ")}.`);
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
      title="Paket teslim al"
      submitLabel="Teslim al"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={packageNo !== "" || codes !== ""}
      error={error}
      testId="receive-package"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Paket no" isRequired>
            {(props) => (
              <Input
                {...props}
                value={packageNo}
                onChange={(event) => setPackageNo(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field
            label="Okutulan etiketler"
            hint="Her cihazın etiketini okutun; her biri ayrı satırda."
          >
            {(props) => (
              <Textarea
                {...props}
                rows={4}
                value={codes}
                onChange={(event) => setCodes(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

const TABS = [
  { id: "sent", label: "Dış serviste" },
  { id: "returned", label: "Dönenler" },
  { id: "all", label: "Tümü" },
] as const;

/**
 * Gönderimler (ListPage, ux/service-and-work-order.md 1.3): the devices sent out (Dış serviste,
 * Dönenler, Tümü) with where they went, when, and when they are expected back (red once late);
 * "Paket teslim al" receives a package by its devices' labels; a row opens its work order.
 */
const ShipmentsPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initial ?? "sent");
  const [search, setSearch] = useState("");
  const [round, setRound] = useState(0);
  const [isReceiving, setReceiving] = useState(false);
  const list = useLoad(
    () =>
      call<ExternalList>("workorder.external.list", {
        tab,
        ...(search === "" ? {} : { search }),
      }),
    [tab, search, round]
  );
  const rows = list.data?.rows ?? [];
  return (
    <>
      <ListPage
        title="Gönderimler"
        primaryAction={{
          label: "Paket teslim al",
          onClick: () => setReceiving(true),
        }}
        tabs={{
          items: TABS.map((each) => ({
            id: each.id,
            label: each.label,
            count: list.data?.counts[each.id] ?? null,
          })),
          activeId: tab,
          onChange: (id) => {
            setTab(id);
            navigation.replace({ view: "shipments", tab: id });
          },
        }}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: `Sevk no, ${term("workOrder").toLocaleLowerCase("tr-TR")} no ya da yer`,
        }}
        isLoading={list.isLoading && list.data === null}
        error={list.error}
        onRetry={list.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title:
            tab === "sent"
              ? `Dış serviste ${term("object").toLocaleLowerCase("tr-TR")} yok.`
              : "Gönderim yok.",
          description: `Dış servise gönderilen ${term("object.plural").toLocaleLowerCase("tr-TR")} burada izlenir; gönderim ${term("workOrder.gen").toLocaleLowerCase("tr-TR")} Diğer işlemler menüsündedir.`,
        }}
        testId="shipments"
      >
        <DataTable<External>
          label="Gönderimler"
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) =>
            navigation.navigate({ view: "work-order", id: row.workOrder.id })
          }
          columns={[
            {
              key: "no",
              label: "Sevk no",
              isAlwaysVisible: true,
              render: (row) => row.dispatchNo,
            },
            {
              key: "order",
              label: term("workOrder"),
              render: (row) => (
                <Reference
                  text={row.workOrder.code}
                  onOpen={open("work-order", row.workOrder.id)}
                />
              ),
            },
            {
              key: "customer",
              label: "Müşteri",
              render: (row) => (
                <Reference
                  text={row.customer.name}
                  onOpen={open("customer", row.customer.id)}
                />
              ),
            },
            {
              key: "device",
              label: term("object"),
              render: (row) => row.device || "–",
            },
            {
              key: "where",
              label: "Gittiği yer",
              render: (row) => row.vendor?.name ?? (row.destination || "–"),
            },
            {
              key: "sent",
              label: "Gönderim",
              render: (row) => formatDate(row.sentOn),
            },
            {
              key: "expected",
              label: "Beklenen dönüş",
              render: (row) =>
                row.returnedOn !== null
                  ? formatDate(row.returnedOn)
                  : row.expectedOn === null
                    ? "–"
                    : formatDate(row.expectedOn),
            },
            {
              key: "status",
              label: "Durum",
              isAlwaysVisible: true,
              render: (row) => {
                const state = stateOf(row);
                return (
                  <StatusBadge tone={state.tone}>{state.label}</StatusBadge>
                );
              },
            },
          ]}
        />
      </ListPage>
      {isReceiving ? (
        <ReceivePackageDialog
          onClose={() => setReceiving(false)}
          onReceived={() => {
            setReceiving(false);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

export type { External };
export { ExternalReturnDialog, ExternalSendDialog, ShipmentsPage };
