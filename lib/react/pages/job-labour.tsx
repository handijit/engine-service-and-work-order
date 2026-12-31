import {
  LeaveQuestion,
  SuggestField,
  TableCard,
  WriteButton,
} from "@handijitcom/app-kit/react";
import type { SuggestOption } from "@handijitcom/app-kit/react";
import { formatQuantity } from "@handijitcom/app-kit";
import { objectIdentity } from "@handijitcom/engine-service-and-work-order";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";
import {
  Button,
  ConfirmDialog,
  Field,
  formatMoney,
  matchesSearch,
  Modal,
  MoneyInput,
  ReadOnlyValue,
  Select,
  Textarea,
  toast,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { Fragment, useEffect, useRef, useState } from "react";

import { Reference, useOpen, useService } from "../kit";
import type { Page } from "../kit";
import { classLabel, useQualityClasses } from "../quality";
import { savedWork } from "../saved-work";
import { useTyped } from "./use-typed";
import { PLAIN_LABOUR, wordsOf } from "./work-order-lines";
import type { JobWork, Line } from "./work-order-lines";

/** The labour is nobody's yet. */
const NOBODY = "";
/** An earlier version's job: its rows are several staff members', each paid for their own. */
const SEVERAL = "several";
/** As many earlier names are offered under the works of the cards. */
const NAMES_OFFERED = 20;

/** A work with its price as it is offered: a model's price, a montaj paketi or a job with parts. */
type WorkCard = {
  readonly id: string;
  readonly name: string;
  /** `Price4`. */
  readonly price: number;
  readonly isPackage: boolean;
  /** A model price's device model and its part's quality class (Model fiyatları). */
  readonly model?: string | null;
  readonly qualityClass?: string | null;
  readonly parts: readonly unknown[];
};
type LabourOption = SuggestOption & {
  /** The card picked; null for a name written before. */
  readonly card: WorkCard | null;
};

/** A labour of the program's own trade, as its empty name field shows it. */
const exampleOf = (profile: ServiceProgramProfile): string =>
  profile.qualityClasses === true
    ? "Örn. ekran değişimi"
    : !objectIdentity(profile).isVehicle
      ? "Örn. arıza giderme"
      : profile.modules.includes("safekeeping")
        ? "Örn. lastik söküp takma"
        : "Örn. motor indirme";

/** The works of the cards a text finds, the job's own model first, then the names written before. */
const useLabourSearch = (device: string) => {
  const { call, lower } = useService();
  const classes = useQualityClasses();
  const describe = ({
    price,
    model,
    qualityClass,
    isPackage,
    parts,
  }: WorkCard): string =>
    [
      isPackage && (model ?? null) === null ? "Montaj paketi" : model,
      (qualityClass ?? null) === null ? "" : classLabel(classes, qualityClass),
      parts.length === 0
        ? ""
        : `${String(parts.length)} ${lower("part")} ile gelir`,
      formatMoney(Math.round(price / 100)),
    ]
      .filter(Boolean)
      .join(" · ");
  const search = async (text: string): Promise<readonly LabourOption[]> => {
    const [cards, names] = await Promise.all([
      call<Page<WorkCard>>("catalog.service.list", {
        ...(text === "" ? {} : { search: text }),
        ...(device === "" ? {} : { device }),
      }),
      call<readonly string[]>("workorder.labour.names", {}),
    ]);
    return [
      ...cards.rows.map((card) => ({
        value: card.id,
        label: card.name,
        description: describe(card),
        card,
      })),
      ...names
        .filter((name) => matchesSearch(name, text))
        .slice(0, NAMES_OFFERED)
        .map((name) => ({ value: `name:${name}`, label: name, card: null })),
    ];
  };
  return { search, classes };
};

/** The staff, each still named where they are written after they left. */
const useStaff = () => {
  const { call } = useService();
  const [staff, setStaff] = useState<
    readonly {
      readonly value: string;
      readonly label: string;
      readonly isActive: boolean;
    }[]
  >([]);
  useEffect(() => {
    void call<Page<{ id: string; name: string; active: boolean }>>(
      "staff.employee:list",
      { limit: 200 }
    ).then(
      (page) =>
        setStaff(
          page.rows.map((row) => ({
            value: row.id,
            label: row.name,
            isActive: row.active,
          }))
        ),
      () => setStaff([])
    );
  }, [call]);
  return staff;
};

/** A row of the labour taken off the job, asked of with the parts that came with it. */
const RemoveRowDialogs = ({
  row,
  work,
  onClose,
}: {
  readonly row: Line | null;
  readonly work: JobWork;
  readonly onClose: () => void;
}): ReactElement => {
  const { call, lower } = useService();
  /** The parts that came with the work being removed. */
  const brought = work.parts.filter(
    ({ id }) => row?.brought.includes(id) === true
  );
  /** A package's parts have no price of their own: they always go with it. */
  const isPackage = brought.some(({ included }) => included !== null);
  const remove = async (withParts: boolean): Promise<void> => {
    if (row === null) return;
    const problem = await work.write((line) =>
      call("workorder.line.remove", {
        id: row.id,
        version: line(row.id).version,
        ...(withParts ? { withParts } : {}),
      })
    );
    if (problem !== null) toast.error(problem);
    onClose();
  };
  const name = row?.description ?? "";
  const count =
    brought.length === 1
      ? lower("part")
      : `${String(brought.length)} ${lower("part")}`;
  return (
    <>
      <ConfirmDialog
        isOpen={row !== null && brought.length === 0}
        title={`${name} çıkarılsın mı?`}
        description="İşçilik tutarı bu işin fiyatı kadar azalır."
        confirmLabel="Çıkar"
        variant="destructive"
        onClose={onClose}
        onConfirm={() => remove(false)}
      />
      <Modal
        isOpen={row !== null && brought.length > 0}
        onClose={onClose}
        title={`${name} çıkarılsın mı?`}
        description={`Bununla gelen ${count} ${isPackage ? "de çıkarılır:" : "da çıkarılsın mı?"} ${brought.map(({ description }) => description).join(", ")}`}
        size="compact"
        testId="remove-labour-row"
        footer={
          <>
            {isPackage ? (
              <Button
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={onClose}
              >
                Vazgeç
              </Button>
            ) : (
              <WriteButton
                type="button"
                variant={UIVariant.SECONDARY}
                onClick={() => remove(false)}
              >
                {`${name} çıksın, ${count} kalsın`}
              </WriteButton>
            )}
            <WriteButton
              type="button"
              variant={UIVariant.DANGER}
              onClick={() => remove(true)}
            >
              Hepsini çıkar
            </WriteButton>
          </>
        }
      />
    </>
  );
};

type LabourProps = {
  readonly workOrder: string;
  /** Yapılan işler, as the job keeps it. */
  readonly workDone: string;
  /** The work order's object as named ("Apple iPhone 13"): its model's prices come first. */
  readonly device: string;
  readonly work: JobWork;
  /** The job is over: its labour is only read. */
  readonly isLocked: boolean;
};

/**
 * İşçilik (ux/oto-servis.md 1.6): one name, one amount, the staff member and what was done, each
 * saved as it is left. The name offers the works priced before (a model's price, a montaj paketi, a
 * job with its parts) and the names written before; a work picked stands under it with its support
 * period and its parts, its price in the amount.
 */
const JobLabourCard = ({
  workOrder,
  workDone,
  device,
  work,
  isLocked,
}: LabourProps): ReactElement => {
  const { call, term, lower, has, profile } = useService();
  const open = useOpen();
  const { services, labourLine, labour, write } = work;
  const { search, classes } = useLabourSearch(device);
  const staff = useStaff();
  const [removed, setRemoved] = useState<Line | null>(null);
  const save = (fields: Readonly<Record<string, unknown>>) =>
    write(() => call("workorder.labour.save", { workOrder, ...fields }));
  const amount = useTyped<number | null>(
    labour.net === 0 ? null : labour.net,
    (total) => save({ total: total ?? 0 }),
    "İşçilik"
  );
  // What is typed is in the sums at once.
  const { setTyped } = work;
  const labourOver = (amount.value ?? 0) - labour.net;
  useEffect(() => {
    setTyped({ labour: labourOver });
  }, [setTyped, labourOver]);
  const workers = [
    ...new Set(
      [...services, ...(labourLine === undefined ? [] : [labourLine])].flatMap(
        (line) => line.employeeId ?? []
      )
    ),
  ];
  const nameOf = (id: string | null): string =>
    staff.find((each) => each.value === id)?.label ?? "–";
  const workerNames = workers.map(nameOf).join(", ");
  const employee = useTyped<string | null>(
    workers.length > 1 ? SEVERAL : (workers[0] ?? null),
    (id) => save({ employee: id })
  );
  /** Who takes the whole labour of a job of several; null while nobody is asked about. */
  const [asked, setAsked] = useState<{ readonly id: string | null } | null>(
    null
  );
  const name = useTyped<string>(
    labourLine === undefined || labourLine.description === PLAIN_LABOUR
      ? ""
      : labourLine.description,
    (text) => save({ name: text })
  );
  const done = useTyped<string>(workDone, (text) => save({ workDone: text }));
  /** The row of the work picked again, shown until the next one is looked for. */
  const [found, setFound] = useState<string | null>(null);
  /** The cards being added: one pressed twice is added once. */
  const adding = useRef(new Set<string>());
  /**
   * A card's work on the job: its price in the amount, its parts among the parts. One that is on
   * the job already is shown instead of being added again.
   */
  const add = async (card: WorkCard): Promise<void> => {
    name.drop();
    if (adding.current.has(card.id)) return;
    const row = services.find(({ productId }) => productId === card.id);
    setFound(row?.id ?? null);
    if (row !== undefined) {
      toast.info(
        `${card.name} bu işte zaten var. Ücreti değiştirmek için Tutar’a yazın.`
      );
      return;
    }
    adding.current.add(card.id);
    const problem = await write(async () => {
      const { skipped } = await call<{ skipped: readonly string[] }>(
        "workorder.line.addService",
        {
          workOrder,
          service: card.id,
        }
      );
      if (skipped.length > 0)
        toast.info(
          `Artık listede olmayan ${lower("part")} eklenmedi: ${skipped.join(", ")}.`
        );
    });
    adding.current.delete(card.id);
    if (problem !== null) toast.error(problem);
  };
  const rowText = (row: Line): string =>
    [
      wordsOf(row),
      (row.partClass ?? null) === null
        ? ""
        : classLabel(classes, row.partClass),
    ]
      .filter(Boolean)
      .join(" · ");
  if (isLocked)
    return (
      <TableCard title="İşçilik" testId="job-labour">
        <div className="hd-service-labour">
          <ReadOnlyValue
            label="İşçilik adı"
            value={labour.names.join(", ") || "–"}
          />
          <ReadOnlyValue label="Tutar" value={formatMoney(labour.net)} />
          <ReadOnlyValue
            label={term("resource")}
            value={
              workers.length === 0
                ? "–"
                : workers.map((id, index) => (
                    <Fragment key={id}>
                      {index === 0 ? null : ", "}
                      <Reference
                        text={nameOf(id)}
                        onOpen={
                          has("personnel") ? open("person", id) : undefined
                        }
                      />
                    </Fragment>
                  ))
            }
          />
          <div className="hd-service-labour__wide">
            <ReadOnlyValue label="Yapılan işler" value={workDone || "–"} />
          </div>
        </div>
      </TableCard>
    );
  return (
    <TableCard title="İşçilik" testId="job-labour">
      <div className="hd-service-labour">
        <Field label="İşçilik adı" {...name.field}>
          {(props) => (
            <div
              onBlur={({ currentTarget, relatedTarget }) => {
                // The list of the field is the field's: only leaving both writes the name.
                if (!currentTarget.contains(relatedTarget)) name.settle();
              }}
            >
              <SuggestField<LabourOption>
                {...props}
                label="İşçilik adı"
                placeholder={exampleOf(profile)}
                value={name.value}
                onChange={name.change}
                search={search}
                onPick={({ card, label }) => {
                  if (card === null) name.pick(label);
                  else void add(card);
                }}
                testId="labour-name"
              />
            </div>
          )}
        </Field>
        <Field label="Tutar" {...amount.field}>
          {(props) => (
            <MoneyInput
              {...props}
              minorDigits={2}
              currency="TL"
              min={0}
              placeholder="0,00"
              value={amount.value}
              onChange={amount.change}
              onBlur={amount.leave}
              data-testid="labour-amount"
            />
          )}
        </Field>
        <Field label={term("resource")} {...employee.field}>
          {(props) => (
            <Select<string>
              id={props.id}
              label={term("resource")}
              // "Seçilmedi" takes the choice back; who left stays only where they are written.
              options={[
                { value: NOBODY, label: "Seçilmedi" },
                ...(workers.length > 1
                  ? [{ value: SEVERAL, label: workerNames }]
                  : []),
                ...staff
                  .filter(
                    (each) => each.isActive || each.value === employee.value
                  )
                  .map(({ value, label }) => ({ value, label })),
              ]}
              value={employee.value ?? NOBODY}
              onChange={(id) => {
                const picked = id === NOBODY ? null : id;
                if (workers.length < 2) employee.pick(picked);
                else if (id !== SEVERAL) setAsked({ id: picked });
              }}
            />
          )}
        </Field>
        {services.length === 0 ? null : (
          <ul
            className="hd-service-labour__wide hd-service-labour__rows"
            aria-label="Tutardaki işler"
          >
            {services.map((row) => (
              <li
                key={row.id}
                className={row.id === found ? "is-found" : undefined}
              >
                <span>{rowText(row)}</span>
                {row.quantity === 10_000 ? null : (
                  <span>
                    {`${formatQuantity(row.quantity as never, 2)}${row.unitCode === "HUR" ? " saat" : " adet"}`}
                  </span>
                )}
                <span className="is-amount">{formatMoney(row.net)}</span>
                <WriteButton
                  type="button"
                  size={UISize.SMALL}
                  variant={UIVariant.GHOST}
                  aria-label={`Çıkar: ${row.description}`}
                  onClick={() => setRemoved(row)}
                >
                  Çıkar
                </WriteButton>
              </li>
            ))}
            {/* The rest of the amount, so that the list adds up to it. */}
            {labourLine === undefined || labourLine.net === 0 ? null : (
              <li>
                <span>{name.value || "Diğer işçilik"}</span>
                <span className="is-amount">{formatMoney(labourLine.net)}</span>
              </li>
            )}
          </ul>
        )}
        <div className="hd-service-labour__wide">
          <Field label="Yapılan işler" {...done.field}>
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                isAutoSize
                value={done.value}
                onChange={(event) => done.change(event.target.value)}
                onBlur={done.leave}
              />
            )}
          </Field>
        </div>
      </div>
      <LeaveQuestion
        isDirty={
          amount.isDirty || name.isDirty || employee.isDirty || done.isDirty
        }
        save={() => savedWork(work)}
      />
      <RemoveRowDialogs
        row={removed}
        work={work}
        onClose={() => setRemoved(null)}
      />
      <ConfirmDialog
        isOpen={asked !== null}
        title="Bütün işçilik tek kişiye geçsin mi?"
        description={`Bu işin işçiliği ayrı kişilerde: ${workerNames}. Devam ederseniz hepsi ${
          asked?.id == null
            ? "kimsenin olmaz ve bu işten prim yazılmaz"
            : `${nameOf(asked.id)} adına geçer ve primi yalnız ona yazılır`
        }.`}
        confirmLabel="Tek kişiye geçir"
        onConfirm={() => {
          if (asked !== null) employee.pick(asked.id);
          setAsked(null);
        }}
        onClose={() => setAsked(null)}
      />
    </TableCard>
  );
};

export { JobLabourCard };
