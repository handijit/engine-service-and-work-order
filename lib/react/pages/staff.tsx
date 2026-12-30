import { findsText } from "@handijitcom/engine-service-and-work-order";
import {
  ListPage,
  WriteFormDialog,
  useTabState,
} from "@handijitcom/app-kit/react";
import {
  Checkbox,
  DataTable,
  Field,
  FormGrid,
  FormGridItem,
  formatPhone,
  Input,
  StatusBadge,
  toast,
} from "@handijitcom/ui";
import { checkCell, selectCell, textCell } from "@handijitcom/ui/table-cells";
import type { ReactElement } from "react";
import { useState } from "react";

import { saveCell, sayError, useCellSave, useLoad, useService } from "../kit";
import type { Page } from "../kit";

type Employee = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly title: string | null;
  readonly phone: string | null;
  readonly active: boolean;
};
type Resource = {
  readonly id: string;
  readonly version: number;
  readonly name: string;
  readonly employee: string;
};

/**
 * Personel (ListPage) of a program without the Personel module: the staff and their place in the
 * plan (the calendar, the appointments, the work order's usta). Yeni personel makes the card and
 * its usta at once; a person who left stays in the history, marked.
 */
const StaffPage = (): ReactElement => {
  const { call, term } = useService();
  const [editing, setEditing] = useState<{ row?: Employee } | null>(null);
  const [search, setSearch] = useTabState("search", "");
  const [round, setRound] = useState(0);
  const staff = useLoad(
    () =>
      Promise.all([
        call<Page<Employee>>("staff.employee:list", { limit: 500 }),
        call<Page<Resource>>("planning.resource:list", { limit: 500 }),
      ]).then(([employees, resources]) => ({
        employees: employees.rows,
        resources: resources.rows,
      })),
    [round]
  );
  const save = useCellSave("staff.employee", staff.reload);
  const resourceOf = (employee: string): Resource | undefined =>
    staff.data?.resources.find((each) => each.employee === employee);
  const rows = (staff.data?.employees ?? []).filter((row) =>
    findsText([row.name, row.title, row.phone], search)
  );
  const add = {
    label: "Yeni personel",
    onClick: () => setEditing({}),
  };
  return (
    <>
      <ListPage
        title="Personel"
        primaryAction={add}
        search={{
          value: search,
          onChange: setSearch,
          placeholder: "Ad, görev ya da telefon",
        }}
        isLoading={staff.isLoading && staff.data === null}
        error={staff.error}
        onRetry={staff.reload}
        isEmpty={rows.length === 0}
        isFiltered={search !== ""}
        onClearFilter={() => setSearch("")}
        empty={{
          title: "Henüz personel yok.",
          description: `${term("resource.plural")} takvimde ve işçilikte seçilir.`,
          action: add,
        }}
        testId="staff"
      >
        <DataTable<Employee>
          label="Personel"
          rows={rows}
          getRowKey={(row) => row.id}
          onRowActivate={(row) => setEditing({ row })}
          columns={[
            {
              key: "name",
              label: "Ad soyad",
              isAlwaysVisible: true,
              render: (row) => row.name,
            },
            {
              key: "title",
              label: "Görev",
              render: (row) => row.title,
              edit: textCell({
                placeholder: "Görev yazın",
                value: (row) => row.title ?? "",
                onSave: (row, title) => save(row, { title: title || null }),
              }),
            },
            {
              key: "phone",
              label: "Telefon",
              className: "hd-service-nowrap",
              render: (row) =>
                row.phone === null
                  ? null
                  : (formatPhone(row.phone) ?? row.phone),
              edit: textCell({
                type: "tel",
                placeholder: "Telefon ekleyin",
                value: (row) => row.phone ?? "",
                onSave: (row, phone) => save(row, { phone: phone || null }),
              }),
            },
            {
              key: "plan",
              label: "Takvimde",
              render: (row) =>
                resourceOf(row.id) === undefined ? "Hayır" : "Evet",
              // Its place in the plan is made once and stays with its past.
              edit: checkCell({
                value: (row) => resourceOf(row.id) !== undefined,
                canEdit: (row) => resourceOf(row.id) === undefined,
                onSave: (row) =>
                  saveCell(async () => {
                    await call("planning.resource:save", {
                      name: row.name,
                      employee: row.id,
                      ...(row.phone === null ? {} : { phone: row.phone }),
                    });
                    staff.reload();
                  }),
              }),
            },
            {
              key: "active",
              label: "Durum",
              render: (row) =>
                row.active ? (
                  <StatusBadge tone="success">Çalışıyor</StatusBadge>
                ) : (
                  <StatusBadge tone="neutral">Ayrıldı</StatusBadge>
                ),
              edit: selectCell<Employee, "working" | "left">({
                options: [
                  { value: "working", label: "Çalışıyor" },
                  { value: "left", label: "Ayrıldı" },
                ],
                value: (row) => (row.active ? "working" : "left"),
                canEdit: (row) => resourceOf(row.id) !== undefined,
                onSave: (row, state) => save(row, { active: state !== "left" }),
              }),
            },
          ]}
        />
      </ListPage>
      {editing === null ? null : (
        <StaffDialog
          {...(editing.row === undefined ? {} : { row: editing.row })}
          resource={
            editing.row === undefined ? undefined : resourceOf(editing.row.id)
          }
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setRound((value) => value + 1);
          }}
        />
      )}
    </>
  );
};

/** Yeni personel / a person (FormDialog 480): the name, the role, the phone, in the plan. */
const StaffDialog = ({
  row,
  resource,
  onClose,
  onSaved,
}: {
  readonly row?: Employee;
  readonly resource: Resource | undefined;
  readonly onClose: () => void;
  readonly onSaved: () => void;
}): ReactElement => {
  const { call, term } = useService();
  const [name, setName] = useState(row?.name ?? "");
  const [title, setTitle] = useState(row?.title ?? term("resource"));
  const [phone, setPhone] = useState(
    row?.phone === null || row?.phone === undefined
      ? ""
      : (formatPhone(row.phone) ?? row.phone)
  );
  const [isPlanned, setPlanned] = useState(
    row === undefined || resource !== undefined
  );
  const [isActive, setActive] = useState(row?.active ?? true);
  const [error, setError] = useState<string | null>(null);
  const [isSaving, setSaving] = useState(false);
  const submit = async (): Promise<void> => {
    if (name.trim() === "") {
      setError("Adını yazın.");
      return;
    }
    setSaving(true);
    try {
      const saved = await call<{ id: string }>("staff.employee:save", {
        ...(row === undefined ? {} : { id: row.id, version: row.version }),
        name: name.trim(),
        title: title.trim() === "" ? null : title.trim(),
        phone: phone.trim() === "" ? null : phone.trim(),
        active: isActive,
      });
      if (isPlanned && resource === undefined)
        await call("planning.resource:save", {
          name: name.trim(),
          employee: saved.id,
          ...(phone.trim() === "" ? {} : { phone: phone.trim() }),
        });
      else if (resource !== undefined && resource.name !== name.trim())
        await call("planning.resource:save", {
          id: resource.id,
          version: resource.version,
          name: name.trim(),
        });
      toast.success("Kaydedildi.");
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
      title={row === undefined ? "Yeni personel" : row.name}
      submitLabel="Kaydet"
      onSubmit={submit}
      isSubmitting={isSaving}
      isDirty={row === undefined ? name !== "" : name !== row.name}
      error={error}
      size="compact"
      testId="staff-dialog"
    >
      <FormGrid>
        <FormGridItem span={12}>
          <Field label="Ad soyad" isRequired>
            {(props) => (
              <Input
                {...props}
                autoFocus
                value={name}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Görev">
            {(props) => (
              <Input
                {...props}
                value={title}
                onChange={(event) => setTitle(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          <Field label="Telefon">
            {(props) => (
              <Input
                {...props}
                type="tel"
                placeholder="0532 123 45 67"
                value={phone}
                onChange={(event) => setPhone(event.target.value)}
              />
            )}
          </Field>
        </FormGridItem>
        <FormGridItem span={12}>
          {row !== undefined && resource !== undefined ? (
            <Checkbox
              label="Çalışıyor"
              checked={isActive}
              onChange={(event) => setActive(event.target.checked)}
            />
          ) : (
            <Checkbox
              label={`Takvimde ${term("resource").toLocaleLowerCase("tr-TR")} olarak planlanır`}
              checked={isPlanned}
              onChange={(event) => setPlanned(event.target.checked)}
            />
          )}
        </FormGridItem>
      </FormGrid>
    </WriteFormDialog>
  );
};

export { StaffPage };
