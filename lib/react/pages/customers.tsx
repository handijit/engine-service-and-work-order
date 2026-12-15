import {
  formatBalance,
  ListPage,
  RecordPage,
  TableCard,
  useNavigation,
} from "@handijitcom/app-kit/react";
import {
  recallStatus,
  safekeepingStatus,
  workOrderStatus,
} from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  DataTable,
  EmptyState,
  formatDate,
  formatMoney,
  formatPhone,
  FormGrid,
  FormGridItem,
  ReadOnlyValue,
  StatusBadge,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { DataTableColumn, MenuItem } from "@handijitcom/ui";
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
import type { Page } from "../kit";
import { ServiceRecordDialog } from "../record-dialog";
import type { ServiceRoute } from "../routes";
import { listWorkOrders, objectText } from "../views";
import type { ObjectRow, WorkOrderRow } from "../views";
import { ReleaseDialog, StoreTyresDialog } from "./storage-dialogs";

type Account = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly tax_number: string | null;
  readonly balance: number | null;
};

type Recall = {
  readonly id: string;
  readonly version: number;
  readonly title: string;
  readonly due_on: string | null;
  readonly status: string;
  readonly phone: string | null;
};

const ACCOUNT_FIELDS = ["name", "phone", "email", "tax_number"] as const;

/**
 * A customer's work orders and a vehicle's: the same columns; on the customer's page the object is
 * a link (R5), on the object's own page it is not shown.
 */
const useOrderColumns = (
  of: "customer" | "object"
): DataTableColumn<WorkOrderRow>[] => {
  const { term } = useService();
  const open = useOpen();
  return [
    {
      key: "code",
      label: "No",
      isAlwaysVisible: true,
      render: (row) => row.code,
    },
    ...(of === "customer"
      ? [
          {
            key: "object",
            label: term("object"),
            render: (row: WorkOrderRow) => (
              <Reference
                text={objectText(row)}
                onOpen={open("object", row.objectId)}
              />
            ),
          },
        ]
      : []),
    { key: "date", label: "Tarih", render: (row) => formatDate(row.openedOn) },
    {
      key: "status",
      label: "Durum",
      render: (row) => {
        const status = workOrderStatus(row.status);
        return <StatusBadge tone={status.tone}>{status.label}</StatusBadge>;
      },
    },
    {
      key: "total",
      label: "Tutar",
      isMoney: true,
      render: (row) => formatMoney(row.total),
    },
  ];
};

/**
 * Müşteriler ve araçlar (ListPage): the customers, their objects and the follow-ups (recalls), one
 * search each; a customer's row opens the customer, an object's the object.
 */
const CustomersPage = ({
  tab: initial,
}: {
  readonly tab?: string;
}): ReactElement => {
  const { call, term, lower, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const tabs = profile.customerTabs.filter((each) =>
    ["customers", "objects", "recalls"].includes(each)
  );
  const [tab, setTab] = useState(initial ?? tabs[0] ?? "customers");
  const [search, setSearch] = useState("");
  const [isAdding, setAdding] = useState(false);
  const [round, setRound] = useState(0);
  const counts = useLoad(async () => {
    const [accounts, objects, recalls] = await Promise.all([
      call<Page<unknown>>("party.account:list", { limit: 1 }),
      call<Page<unknown>>("workorder.view.objects", { limit: 1 }),
      call<Page<unknown>>("recall.recall:list", {
        filters: { status: ["listed", "invited"] },
        limit: 1,
      }).catch(() => ({ rows: [], total: 0 })),
    ]);
    return {
      customers: accounts.total,
      objects: objects.total,
      recalls: recalls.total,
    };
  }, [round]);
  const accounts = useLoad(
    () =>
      tab === "customers"
        ? call<Page<Account>>("party.account:list", {
            ...(search === "" ? {} : { search }),
            limit: 200,
          })
        : Promise.resolve({ rows: [] as Account[], total: 0 }),
    [tab, search, round]
  );
  const objects = useLoad(
    () =>
      tab === "objects"
        ? call<Page<ObjectRow>>("workorder.view.objects", {
            ...(search === "" ? {} : { search }),
            limit: 200,
          })
        : Promise.resolve({ rows: [] as ObjectRow[], total: 0 }),
    [tab, search, round]
  );
  const recalls = useLoad(
    () =>
      tab === "recalls"
        ? call<Page<Recall>>("recall.recall:list", {
            filters: { status: ["listed", "invited"] },
            ...(search === "" ? {} : { search }),
            limit: 200,
          })
        : Promise.resolve({ rows: [] as Recall[], total: 0 }),
    [tab, search, round]
  );
  const current =
    tab === "customers" ? accounts : tab === "objects" ? objects : recalls;
  const rowsCount =
    tab === "customers"
      ? (accounts.data?.rows.length ?? 0)
      : tab === "objects"
        ? (objects.data?.rows.length ?? 0)
        : (recalls.data?.rows.length ?? 0);
  const label = (id: string): string =>
    id === "customers"
      ? "Müşteriler"
      : id === "objects"
        ? term("object.plural")
        : term("recall.plural");
  const markInvited = async (row: Recall): Promise<void> => {
    try {
      await call("recall.markInvited", { id: row.id, version: row.version });
      toast.success("Arandı olarak işaretlendi.");
      setRound((value) => value + 1);
    } catch (error) {
      toast.error(sayError(error));
    }
  };
  const moreActions: MenuItem[] =
    tab === "recalls"
      ? [
          {
            id: "call-list",
            label: "Arama listesini yazdır",
            onSelect: () =>
              void print({ output: "call-list", record: "all", params: {} }),
          },
          {
            id: "scan",
            label: "Listeyi yenile",
            onSelect: () =>
              void call<{ added: number }>("recall.scan", {}).then(
                (done) => {
                  toast.success(
                    `${String(done.added)} yeni ${lower("recall")} listelendi.`
                  );
                  setRound((value) => value + 1);
                },
                (error: unknown) => toast.error(sayError(error))
              ),
          },
        ]
      : [];
  return (
    <>
      <ListPage
        title={
          profile.labels?.customers ?? `Müşteriler ve ${lower("object.plural")}`
        }
        primaryAction={{
          label: "Yeni müşteri",
          onClick: () => setAdding(true),
        }}
        // A strip of one tab is no choice (TASARIM §3: 2–7 tabs): a profile of customers only
        // shows the list without one.
        {...(tabs.length < 2
          ? {}
          : {
              tabs: {
                items: tabs.map((id) => ({
                  id,
                  label: label(id),
                  count:
                    (counts.data as Record<string, number> | null)?.[id] ?? 0,
                })),
                activeId: tab,
                onChange: (id: string) => {
                  setTab(id);
                  setSearch("");
                  navigation.replace({ view: "customers", tab: id });
                },
              },
            })}
        search={{
          value: search,
          onChange: setSearch,
          placeholder:
            tab === "objects"
              ? `${profile.intake.codeLabel}, müşteri ya da telefon`
              : "Ad ya da telefon",
        }}
        moreActions={moreActions}
        isLoading={current.isLoading}
        error={current.error}
        onRetry={current.reload}
        isEmpty={rowsCount === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={
          tab === "recalls"
            ? {
                title: "Aranacak kimse yok.",
                description: `Bakımı yaklaşan ${lower("object.plural")} ve ertelenen işler burada listelenir.`,
              }
            : tab === "objects"
              ? {
                  title: `Henüz ${lower("object")} yok.`,
                  description: `${profile.intake.title} ile ilk ${lower("object.acc")} kaydedin.`,
                  action: {
                    label: profile.intake.title,
                    onClick: () => navigation.navigate({ view: "intake" }),
                  },
                }
              : {
                  title: "Henüz müşteri yok.",
                  description:
                    "Yeni müşteri ile ekleyin; kabulde de kaydedilir.",
                  action: {
                    label: "Yeni müşteri",
                    onClick: () => setAdding(true),
                  },
                }
        }
        testId="customers"
      >
        {tab === "customers" ? (
          <DataTable<Account>
            label="Müşteriler"
            rows={accounts.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "customer", id: row.id })
            }
            columns={[
              {
                key: "name",
                label: "Ad",
                isAlwaysVisible: true,
                render: (row) => row.name,
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === null ? "–" : formatPhone(row.phone),
              },
              {
                key: "email",
                label: "E-posta",
                render: (row) => row.email ?? "–",
              },
              {
                key: "balance",
                label: "Kalan borç",
                // "X TL borçlu", "X TL alacaklı" or "—": the state in words, not a bare amount.
                isNumeric: true,
                render: (row) => formatBalance(row.balance ?? 0),
              },
            ]}
          />
        ) : tab === "objects" ? (
          <DataTable<ObjectRow>
            label={term("object.plural")}
            rows={objects.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) =>
              navigation.navigate({ view: "object", id: row.id })
            }
            columns={[
              {
                key: "code",
                label: profile.intake.codeLabel,
                isAlwaysVisible: true,
                render: (row) => row.code,
              },
              {
                key: "name",
                label: intakeNameLabel(profile.intake.isVehicle),
                render: (row) => row.name || "–",
              },
              {
                key: "owner",
                label: "Müşteri",
                render: (row) => (
                  <Reference
                    text={row.owner}
                    onOpen={open("customer", row.ownerId)}
                  />
                ),
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === "" ? "–" : formatPhone(row.phone),
              },
              {
                key: "last",
                label: "Son gelişi",
                render: (row) =>
                  row.lastVisit === null ? "–" : formatDate(row.lastVisit),
              },
            ]}
          />
        ) : (
          <DataTable<Recall>
            label={term("recall.plural")}
            rows={recalls.data?.rows ?? []}
            getRowKey={(row) => row.id}
            onRowActivate={(row) => void markInvited(row)}
            columns={[
              {
                key: "title",
                label: "Konu",
                isAlwaysVisible: true,
                render: (row) => row.title,
              },
              {
                key: "phone",
                label: "Telefon",
                render: (row) =>
                  row.phone === null ? "–" : formatPhone(row.phone),
              },
              {
                key: "due",
                label: "Zamanı",
                render: (row) =>
                  row.due_on === null ? "–" : formatDate(row.due_on),
              },
              {
                key: "status",
                label: "Durum",
                render: (row) => {
                  const status = recallStatus(row.status);
                  return (
                    <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                  );
                },
              },
            ]}
          />
        )}
      </ListPage>
      {isAdding ? (
        <ServiceRecordDialog
          record="account"
          fields={ACCOUNT_FIELDS}
          title="Yeni müşteri"
          initial={{ kind: "individual" }}
          onClose={() => setAdding(false)}
          onSaved={(row) => {
            setAdding(false);
            navigation.navigate({ view: "customer", id: row.id });
          }}
        />
      ) : null}
    </>
  );
};

const intakeNameLabel = (isVehicle: boolean): string =>
  isVehicle ? "Marka ve model" : "Model";

/** This month up to today: a period report's days. */
const monthOf = (): { from: string; to: string } => {
  const today = todayIso();
  return { from: `${today.slice(0, 8)}01`, to: today };
};

/** A customer (RecordPage): Özet, its objects, its work orders. */
const CustomerPage = ({ id }: { readonly id: string }): ReactElement => {
  const { call, term, profile, print, excel } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [tab, setTab] = useState("summary");
  const [isEditing, setEditing] = useState(false);
  const [round, setRound] = useState(0);
  const orderColumns = useOrderColumns("customer");
  const load = useLoad(async () => {
    const [account, objects, orders] = await Promise.all([
      call<Account>("party.account:get", id),
      call<Page<ObjectRow>>("workorder.view.objects", {
        owner: id,
        limit: 100,
      }),
      listWorkOrders(call, { account: id, limit: 200 }),
    ]);
    return { account, objects: objects.rows, orders: orders.rows };
  }, [id, round]);
  const account = load.data?.account ?? null;
  return (
    <>
      <RecordPage
        title={account?.name ?? "Müşteri"}
        {...(account === null
          ? {}
          : {
              meta: [
                account.phone === null ? null : formatPhone(account.phone),
                account.email,
                formatBalance(account.balance ?? 0),
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: "Müşteriler",
          onClick: () =>
            navigation.navigate({ view: "customers", tab: "customers" }),
        }}
        nextStep={{
          label: profile.intake.title,
          onClick: () => navigation.navigate({ view: "intake" }),
        }}
        actions={[
          { id: "edit", label: "Düzenle", onSelect: () => setEditing(true) },
          {
            id: "period",
            label: "Bu ayın dökümünü yazdır",
            onSelect: () =>
              void print({
                output: "period-report",
                record: id,
                params: monthOf(),
              }),
          },
          {
            id: "period-excel",
            label: "Bu ayın dökümünü Excel'e aktar",
            onSelect: () =>
              void excel({
                output: "period-report",
                record: id,
                params: monthOf(),
              }),
          },
        ]}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="customer"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              account === null ? null : (
                <FormGrid>
                  <FormGridItem span={4}>
                    <ReadOnlyValue label="Ad" value={account.name} />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Telefon"
                      value={
                        account.phone === null
                          ? "–"
                          : formatPhone(account.phone)
                      }
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="E-posta"
                      value={account.email ?? "–"}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Vergi ya da kimlik no"
                      value={account.tax_number ?? "–"}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Kalan borç"
                      value={formatBalance(account.balance ?? 0)}
                    />
                  </FormGridItem>
                </FormGrid>
              ),
          },
          {
            id: "objects",
            label: term("object.plural"),
            count: load.data?.objects.length ?? 0,
            content: (
              <DataTable<ObjectRow>
                label={term("object.plural")}
                rows={load.data?.objects ?? []}
                getRowKey={(row) => row.id}
                onRowActivate={(row) =>
                  navigation.navigate({ view: "object", id: row.id })
                }
                emptyMessage={`Kayıtlı ${term("object").toLocaleLowerCase("tr-TR")} yok.`}
                columns={[
                  {
                    key: "code",
                    label: profile.intake.codeLabel,
                    isAlwaysVisible: true,
                    render: (row) => row.code,
                  },
                  {
                    key: "name",
                    label: intakeNameLabel(profile.intake.isVehicle),
                    render: (row) => row.name || "–",
                  },
                  {
                    key: "last",
                    label: "Son gelişi",
                    render: (row) =>
                      row.lastVisit === null ? "–" : formatDate(row.lastVisit),
                  },
                ]}
              />
            ),
          },
          {
            id: "orders",
            label: "İşler",
            count: load.data?.orders.length ?? 0,
            content: (
              <DataTable<WorkOrderRow>
                label="İşler"
                rows={load.data?.orders ?? []}
                getRowKey={(row) => row.id}
                onRowActivate={(row) =>
                  navigation.navigate({ view: "work-order", id: row.id })
                }
                emptyMessage="Henüz iş yok."
                columns={orderColumns}
              />
            ),
          },
        ]}
      />
      {isEditing && account !== null ? (
        <ServiceRecordDialog
          record="account"
          fields={ACCOUNT_FIELDS}
          row={account}
          title="Müşteriyi düzenle"
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

type KeptItem = {
  readonly id: string;
  readonly version: number;
  readonly label: string | null;
  readonly description: string | null;
  readonly status: string;
  readonly season: string | null;
  readonly bin_code?: string | null;
};

/**
 * An object (RecordPage): Özet, its history (the work orders) and, with the tyre hotel on, its
 * tyre sets kept on the shelf (received, handed back).
 */
const ObjectPage = ({
  id,
  tab: initialTab,
}: {
  readonly id: string;
  readonly tab?: string;
}): ReactElement => {
  const { call, term, has, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const open = useOpen();
  const [tab, setTab] = useState(initialTab ?? "summary");
  const [isStoring, setStoring] = useState(false);
  const [releasing, setReleasing] = useState<KeptItem | null>(null);
  const [round, setRound] = useState(0);
  const orderColumns = useOrderColumns("object");
  const hasStorage = has("safekeeping");
  const load = useLoad(async () => {
    const [objects, orders, kept] = await Promise.all([
      call<Page<ObjectRow>>("workorder.view.objects", { limit: 500 }),
      listWorkOrders(call, { object: id, limit: 200 }),
      hasStorage
        ? call<Page<KeptItem>>("safekeeping.item:list", {
            filters: { object: [id] },
            limit: 50,
          }).catch(() => ({ rows: [] as KeptItem[], total: 0 }))
        : Promise.resolve({ rows: [] as KeptItem[], total: 0 }),
    ]);
    return {
      object: objects.rows.find((row) => row.id === id) ?? null,
      orders: orders.rows,
      kept: kept.rows,
    };
  }, [id, round, hasStorage]);
  const object = load.data?.object ?? null;
  return (
    <>
      <RecordPage
        title={
          object === null
            ? term("object")
            : [object.code, object.name].filter(Boolean).join(" · ")
        }
        {...(object === null
          ? {}
          : {
              meta: [
                object.owner,
                object.phone === "" ? null : formatPhone(object.phone),
              ]
                .filter(Boolean)
                .join(" · "),
            })}
        back={{
          label: term("object.plural"),
          onClick: () =>
            navigation.navigate({ view: "customers", tab: "objects" }),
        }}
        {...(object === null
          ? {}
          : {
              nextStep: {
                label: profile.intake.title,
                onClick: () =>
                  navigation.navigate({ view: "intake", code: object.code }),
              },
            })}
        {...(hasStorage
          ? {
              actions: [
                {
                  id: "store",
                  label: `${term("custody")} al`,
                  onSelect: () => setStoring(true),
                },
              ],
            }
          : {})}
        activeTabId={tab}
        onTabChange={setTab}
        isLoading={load.isLoading && load.data === null}
        error={load.error}
        onRetry={load.reload}
        testId="object"
        tabs={[
          {
            id: "summary",
            label: "Özet",
            content:
              object === null ? null : (
                <FormGrid>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label={profile.intake.codeLabel}
                      value={object.code}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label={intakeNameLabel(profile.intake.isVehicle)}
                      value={object.name || "–"}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Müşteri"
                      value={object.owner || "–"}
                      onOpen={open("customer", object.ownerId)}
                    />
                  </FormGridItem>
                  <FormGridItem span={4}>
                    <ReadOnlyValue
                      label="Son gelişi"
                      value={
                        object.lastVisit === null
                          ? "–"
                          : formatDate(object.lastVisit)
                      }
                    />
                  </FormGridItem>
                </FormGrid>
              ),
          },
          {
            id: "history",
            label: "Geçmiş",
            count: load.data?.orders.length ?? 0,
            content: (
              <DataTable<WorkOrderRow>
                label="Geçmiş"
                rows={load.data?.orders ?? []}
                getRowKey={(row) => row.id}
                onRowActivate={(row) =>
                  navigation.navigate({ view: "work-order", id: row.id })
                }
                emptyMessage="Henüz iş yok."
                columns={orderColumns}
              />
            ),
          },
          ...(hasStorage
            ? [
                {
                  id: "storage",
                  label: term("custody.plural"),
                  count: (load.data?.kept ?? []).filter(
                    (item) => item.status !== "released"
                  ).length,
                  content: (
                    <TableCard
                      toolbar={
                        <Button
                          variant={UIVariant.SECONDARY}
                          onClick={() => setStoring(true)}
                        >
                          {`${term("custody")} al`}
                        </Button>
                      }
                    >
                      {(load.data?.kept ?? []).length === 0 ? (
                        <EmptyState
                          title={`Rafta ${term("custody").toLocaleLowerCase("tr-TR")} yok.`}
                          description={`${term("custody")} al ile rafa koyun; etiketi yazıcıya gider.`}
                        />
                      ) : (
                        <DataTable<KeptItem>
                          label={term("custody.plural")}
                          rows={load.data?.kept ?? []}
                          getRowKey={(row) => row.id}
                          onRowActivate={(row) => {
                            if (
                              row.status === "stored" ||
                              row.status === "received" ||
                              row.status === "out"
                            )
                              setReleasing(row);
                            // A set handed back: its delivery slip again.
                            else
                              void print({
                                output: "safekeeping-receipt",
                                record: row.id,
                                layout: "A5:release",
                              });
                          }}
                          columns={[
                            {
                              key: "label",
                              label: "Etiket",
                              isAlwaysVisible: true,
                              render: (row) => row.label ?? "–",
                            },
                            {
                              key: "description",
                              label: "Açıklama",
                              render: (row) => row.description ?? "–",
                            },
                            {
                              key: "status",
                              label: "Durum",
                              render: (row) => {
                                const status = safekeepingStatus(row.status);
                                return (
                                  <StatusBadge tone={status.tone}>
                                    {status.label}
                                  </StatusBadge>
                                );
                              },
                            },
                          ]}
                        />
                      )}
                    </TableCard>
                  ),
                },
              ]
            : []),
        ]}
      />
      {releasing === null ? null : (
        <ReleaseDialog
          item={releasing.id}
          label={releasing.label ?? ""}
          onClose={() => setReleasing(null)}
          onReleased={() => {
            setReleasing(null);
            setRound((value) => value + 1);
          }}
        />
      )}
      {isStoring && object !== null ? (
        <StoreTyresDialog
          object={object.id}
          {...(object.ownerId === null ? {} : { account: object.ownerId })}
          onClose={() => setStoring(false)}
          onStored={() => {
            setStoring(false);
            setTab("storage");
            setRound((value) => value + 1);
          }}
        />
      ) : null}
    </>
  );
};

export { CustomerPage, CustomersPage, ObjectPage };
