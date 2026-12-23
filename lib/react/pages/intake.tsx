import type { ServiceIntake } from "@handijitcom/engine-service-and-work-order";
import { useLanding, useNavigation, Wizard } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  Checkbox,
  Field,
  FormGrid,
  FormGridItem,
  formatDate,
  formatPhone,
  Input,
  ReadOnlyValue,
  Select,
  Textarea,
  toast,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import {
  fieldError,
  readSetting,
  sayError,
  useOpen,
  useService,
  WholeNumberInput,
} from "../kit";
import type { Page } from "../kit";
import type { ServiceRoute } from "../routes";
import { DeferredChoice } from "./deferred-work";
import { IntakeCells } from "./intake-cells";
import { useIntakeObject } from "./intake-object";
import { usePastDays } from "../past-days";
import { useIntakePhotos } from "./intake-photos";
import { supportText } from "./support-period";

type Finished = {
  readonly workOrder: { readonly id: string; readonly code: string };
  /** What the counter is told of the record (kilometres that clash with a later reading). */
  readonly warning: string | null;
  readonly prints: readonly {
    output: string;
    record: string;
    params?: Record<string, unknown>;
  }[];
};
/** A complaint category of the setting's list (`intake.complaintCategories`). */
type Category = { readonly code: string; readonly label: string };

type WorkType = {
  readonly id: string;
  readonly name: string;
  readonly code: string;
};

/**
 * Araç kabul / Cihaz kabul (Wizard, two steps; ux/oto-servis.md 1.5): everything the counter asks on
 * one screen (the plate or code, a new object's owner, İş türü, Kilometre, the complaint, the
 * program's own fields, the put-off work, the free return and the photos), then the summary with
 * the slip and the label. The first step opens the work order and attaches its photos.
 */
const IntakeWizard = ({
  code: initialCode,
  intake: given,
}: {
  readonly code?: string;
  /** The intake drawn (İş emirleri's "Yeni …" of a tyre hotel); default the profile's. */
  readonly intake?: ServiceIntake;
}): ReactElement => {
  const { call, term, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  const openRecord = useOpen();
  // The route draws the wizard only for a profile with an intake (`screenOf`).
  const intake = given ?? (profile.intake as ServiceIntake);
  const [types, setTypes] = useState<readonly WorkType[]>([]);
  const [type, setType] = useState<string | null>(null);
  const [meter, setMeter] = useState("");
  const [complaint, setComplaint] = useState("");
  // The program's own intake fields (a phone's screen lock), by key.
  const [extra, setExtra] = useState<Readonly<Record<string, string>>>({});
  // Taken in as the free return of this earlier repair, within its support period.
  const [returnOf, setReturnOf] = useState<string | null>(null);
  // The object's deferred lines the customer has done now (by line id; another object's lines
  // are other ids, so a code typed again starts with none ticked).
  const [deferredChosen, setDeferredChosen] = useState<ReadonlySet<string>>(
    new Set()
  );
  const [categories, setCategories] = useState<readonly Category[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  const [error, setError] = useState<unknown>(null);
  const photos = useIntakePhotos("workorder.work_order", "intake-photos");
  const isOpen = finished !== null;
  const past = usePastDays({
    label: "Kabul tarihi",
    overLabel: "Bu iş teslim edildi",
    overDayLabel: "Teslim tarihi",
    isReadOnly: isOpen,
    error,
  });
  const { found, owner, isTouched, cells, notices, resolve } = useIntakeObject(
    intake,
    initialCode,
    {
      isLocked: isOpen,
      // A device back within its last repair's support period (a program with `warranty`).
      notice: (object) =>
        object.support?.isActive === true ? (
          <div className="hd-service-wide">
            <Alert tone="info" testId="intake-support">
              {`Destek süresi sürüyor: ${supportText(object.support)}. Aynı arıza için geldiyse Garantili dönüş'ü işaretleyin; ücret alınmaz.`}
            </Alert>
          </div>
        ) : null,
    }
  );

  useEffect(() => {
    void Promise.all([
      call<Page<WorkType>>("workorder.type:list", { limit: 100 }),
      readSetting<string>(call, "intake.workType"),
    ]).then(
      ([page, usual]) => {
        setTypes(page.rows);
        // One type, or the sector's usual job (`intake.workType`): chosen for the user.
        const chosen =
          page.rows.length === 1
            ? page.rows[0]
            : page.rows.find((row) => usual !== null && row.code === usual);
        if (chosen !== undefined) setType(chosen.id);
      },
      () => setTypes([])
    );
    void readSetting<Category[]>(call, "intake.complaintCategories").then(
      (value) => setCategories(value ?? []),
      () => setCategories([])
    );
  }, [call]);
  const support = found?.support?.isActive === true ? found.support : null;
  const isSupportReturn = support !== null && returnOf === support.workOrder.id;
  const fields = intake.fields ?? [];
  const deferredLines = found?.deferred ?? [];
  const chosenLines = deferredLines.filter((line) =>
    deferredChosen.has(line.id)
  );
  /**
   * The first step's check: the object found or registered, the work order opened, its photos
   * attached. Each is done once: after a cut save the step goes on from where it stopped.
   */
  const accept = async (): Promise<string | null> => {
    if (finished !== null) return photos.save(finished.workOrder.id);
    if (
      intake.isVehicle &&
      meter !== "" &&
      !/^\d+$/.test(meter.replace(/\./g, ""))
    )
      return "Kilometreyi yalnız rakamla yazın (ör. 48.250).";
    if (type === null) return "İş türünü seçin.";
    if (past.problem !== null) return past.problem;
    const object = await resolve();
    if (typeof object === "string") return object;
    try {
      const opened = await call<Finished>("intake.finish", {
        object: object.object.id,
        type,
        ...(complaint.trim() === "" ? {} : { complaint: complaint.trim() }),
        ...(category === null ? {} : { complaintCategory: category }),
        ...(!intake.isVehicle || meter === ""
          ? {}
          : { meter: Number(meter.replace(/\./g, "")) }),
        ...(fields.length === 0 ? {} : { fields: extra }),
        ...(isSupportReturn ? { supportReturn: true } : {}),
        ...past.days,
        ...(chosenLines.length === 0
          ? {}
          : {
              deferred: chosenLines.map((line) => ({
                id: line.id,
                version: line.version,
              })),
            }),
      });
      setFinished(opened);
      if (opened.warning !== null) toast.warning(opened.warning);
      return await photos.save(opened.workOrder.id);
    } catch (cause) {
      setError(cause);
      return sayError(cause);
    }
  };

  const done = async (): Promise<void> => {
    if (finished === null) return;
    toast.success(`${term("workOrder")} ${finished.workOrder.code} açıldı.`);
    land({ view: "work-order", id: finished.workOrder.id }, "replace");
  };

  const typeName = types.find((each) => each.id === type)?.name ?? "–";
  const categoryName =
    categories.find((each) => each.code === category)?.label ?? "–";
  return (
    <Wizard
      title={intake.title}
      finishLabel={intake.finishLabel}
      // After the record is open only a photo not yet attached is left to lose.
      isDirty={
        photos.isUnsaved ||
        (!isOpen &&
          (isTouched ||
            [
              meter,
              complaint,
              category,
              past.isTouched,
              ...Object.values(extra),
            ].some(Boolean)))
      }
      onFinish={done}
      onCancel={() =>
        finished === null
          ? navigation.back()
          : navigation.replace({
              view: "work-order",
              id: finished.workOrder.id,
            })
      }
      canJump={!isOpen}
      testId="intake"
      steps={[
        {
          id: "intake",
          label: intake.title,
          nextLabel: "Kabul et",
          isWrite: true,
          validate: accept,
          render: () => (
            <div className="hd-service-fields">
              <IntakeCells
                cells={[
                  ...cells,
                  ...(intake.isVehicle
                    ? [
                        {
                          key: "meter",
                          node: (
                            <Field
                              label="Kilometre"
                              error={fieldError(error, "meter")}
                            >
                              {(props) => (
                                <WholeNumberInput
                                  {...props}
                                  unit="km"
                                  value={meter}
                                  onChange={setMeter}
                                  readOnly={isOpen}
                                />
                              )}
                            </Field>
                          ),
                        },
                      ]
                    : []),
                  {
                    key: "work-type",
                    node: (
                      <Field
                        label="İş türü"
                        isRequired
                        {...(isSupportReturn
                          ? {
                              hint: `Garantili dönüş ${support.workOrder.code} onarımının iş türüyle açılır.`,
                            }
                          : {})}
                      >
                        {(props) => (
                          <Select<string>
                            id={props.id}
                            label="İş türü"
                            placeholder="Seçin"
                            options={types.map((each) => ({
                              value: each.id,
                              label: each.name,
                            }))}
                            value={type}
                            onChange={setType}
                            isDisabled={isOpen || isSupportReturn}
                          />
                        )}
                      </Field>
                    ),
                  },
                  ...(categories.length === 0
                    ? []
                    : [
                        {
                          key: "category",
                          node: (
                            <Field label="Şikâyet kategorisi">
                              {(props) => (
                                <Select<string>
                                  id={props.id}
                                  label="Şikâyet kategorisi"
                                  placeholder="Seçin"
                                  options={categories.map((each) => ({
                                    value: each.code,
                                    label: each.label,
                                  }))}
                                  value={category}
                                  onChange={setCategory}
                                  isDisabled={isOpen}
                                />
                              )}
                            </Field>
                          ),
                        },
                      ]),
                  ...fields.map((each) => ({
                    key: `field-${each.key}`,
                    node: (
                      <Field
                        label={each.label}
                        error={fieldError(error, `fields.${each.key}`)}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            autoComplete="off"
                            {...(each.placeholder === undefined
                              ? {}
                              : { placeholder: each.placeholder })}
                            value={extra[each.key] ?? ""}
                            onChange={(event) =>
                              setExtra({
                                ...extra,
                                [each.key]: event.target.value,
                              })
                            }
                            readOnly={isOpen}
                          />
                        )}
                      </Field>
                    ),
                  })),
                ]}
              />
              {notices}
              <div className="hd-service-wide">
                <Field label="Şikâyet">
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={3}
                      value={complaint}
                      onChange={(event) => setComplaint(event.target.value)}
                      readOnly={isOpen}
                    />
                  )}
                </Field>
              </div>
              {deferredLines.length === 0 ? null : (
                <div className="hd-service-wide">
                  <DeferredChoice
                    lines={deferredLines}
                    chosen={deferredChosen}
                    onChange={setDeferredChosen}
                    isDisabled={isOpen || isSupportReturn}
                    isFreeReturn={isSupportReturn}
                  />
                </div>
              )}
              {support === null ? null : (
                <div className="hd-service-wide">
                  <Checkbox
                    label={`Garantili dönüş: ${support.workOrder.code} için ücret alınmaz`}
                    checked={isSupportReturn}
                    onChange={(event) => {
                      setReturnOf(
                        event.target.checked ? support.workOrder.id : null
                      );
                      // A free return takes its repair's work type and no paid work put off.
                      if (event.target.checked) {
                        setType(support.workOrder.type);
                        setDeferredChosen(new Set());
                      }
                    }}
                    disabled={isOpen}
                    testId="intake-support-return"
                  />
                </div>
              )}
              {past.fields}
              {photos.zone}
            </div>
          ),
        },
        {
          id: "summary",
          label: "Özet",
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label={term("workOrder")}
                  value={finished?.workOrder.code ?? "–"}
                  onOpen={openRecord("work-order", finished?.workOrder.id)}
                />
              </FormGridItem>
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label={term("object")}
                  value={
                    [found?.object.code, found?.object.name]
                      .filter(Boolean)
                      .join(" · ") || "–"
                  }
                  onOpen={openRecord("object", found?.object.id)}
                />
              </FormGridItem>
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label="Müşteri"
                  onOpen={openRecord("customer", found?.object.owner)}
                  value={
                    found?.ownerName ??
                    (owner.name ||
                      (owner.phone === "" ? "–" : formatPhone(owner.phone)))
                  }
                />
              </FormGridItem>
              <FormGridItem span={6}>
                <ReadOnlyValue label="İş türü" value={typeName} />
              </FormGridItem>
              {past.days.receivedOn !== undefined ? (
                <FormGridItem span={6}>
                  <ReadOnlyValue
                    label="Kabul tarihi"
                    value={[
                      formatDate(past.days.receivedOn),
                      past.days.deliveredOn === undefined
                        ? null
                        : `${formatDate(past.days.deliveredOn)} tarihinde teslim edildi`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  />
                </FormGridItem>
              ) : null}
              {intake.isVehicle ? (
                <FormGridItem span={6}>
                  <ReadOnlyValue
                    label="Kilometre"
                    value={
                      meter === ""
                        ? "–"
                        : `${Number(meter.replace(/\./g, "")).toLocaleString("tr-TR")} km`
                    }
                  />
                </FormGridItem>
              ) : null}
              {categories.length === 0 ? null : (
                <FormGridItem span={6}>
                  <ReadOnlyValue
                    label="Şikâyet kategorisi"
                    value={categoryName}
                  />
                </FormGridItem>
              )}
              <FormGridItem span={12}>
                <ReadOnlyValue
                  label="Şikâyet"
                  value={complaint.trim() === "" ? "Yazılmadı." : complaint}
                />
              </FormGridItem>
              {fields.map((each) => (
                <FormGridItem key={each.key} span={6}>
                  <ReadOnlyValue
                    label={each.label}
                    value={(extra[each.key] ?? "").trim() || "–"}
                  />
                </FormGridItem>
              ))}
              {chosenLines.length === 0 ? null : (
                <FormGridItem span={12}>
                  <ReadOnlyValue
                    label="Ertelenen işlerden eklenen"
                    value={chosenLines
                      .map((line) => line.description)
                      .join(", ")}
                  />
                </FormGridItem>
              )}
              {photos.count === 0 ? null : (
                <FormGridItem span={6}>
                  <ReadOnlyValue
                    label="Fotoğraf"
                    value={String(photos.count)}
                  />
                </FormGridItem>
              )}
              {support !== null && isSupportReturn ? (
                <FormGridItem span={6}>
                  <ReadOnlyValue
                    label="Ödeme"
                    value={`Garantili dönüş (${support.workOrder.code}): ücret alınmaz`}
                  />
                </FormGridItem>
              ) : null}
              <FormGridItem span={12}>
                <div className="hd-service-actions">
                  {(finished?.prints ?? []).map((item) => (
                    <Button
                      key={`${item.output}:${item.record}`}
                      variant={UIVariant.SECONDARY}
                      onClick={() => void print(item)}
                    >
                      {item.output === "label"
                        ? `${intake.title} etiketini yazdır`
                        : `${intake.title} fişini yazdır`}
                    </Button>
                  ))}
                </div>
              </FormGridItem>
            </FormGrid>
          ),
        },
      ]}
    />
  );
};

export { IntakeWizard };
