import type { ServiceIntake } from "@handijitcom/engine-service-and-work-order";
import {
  useLanding,
  useNavigation,
  NewRecordPage,
} from "@handijitcom/app-kit/react";
import {
  Alert,
  Checkbox,
  Field,
  Input,
  Select,
  Textarea,
  toast,
} from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useRef, useState } from "react";

import {
  fieldError,
  readSetting,
  sayError,
  useLoad,
  useService,
  WholeNumberInput,
} from "../kit";
import type { Page } from "../kit";
import type { ServiceRoute } from "../routes";
import { IntakeCells } from "./intake-cells";
import { useIntakeObject } from "./intake-object";
import { usePastDays } from "../past-days";
import { useIntakePhotos } from "./intake-photos";
import { supportText } from "./support-period";

type Finished = {
  readonly workOrder: { readonly id: string; readonly code: string };
  readonly prints: readonly {
    output: string;
    record: string;
    params?: Record<string, unknown>;
  }[];
};
const TYPE_PROBLEM = "İş türünü seçin.";
const ANSWER_PROBLEM = "Kaydedilmedi. Düzeltip yeniden deneyin.";

/** A complaint category of the setting's list (`intake.complaintCategories`). */
type Category = { readonly code: string; readonly label: string };

type WorkType = {
  readonly id: string;
  readonly name: string;
  readonly code: string;
};

/**
 * Araç kabul / Cihaz kabul (one screen; ux/oto-servis.md 1.5): the plate or code, a new object's
 * owner, İş türü, Kilometre, the complaint, the program's own fields, the free return and the
 * photos. Its button opens the work order, attaches the photos and shows its page; the slip and the
 * label are offered with the word that it is open.
 */
const IntakeWizard = ({
  code: initialCode,
  object: initialObject,
  intake: given,
}: {
  readonly code?: string;
  readonly object?: string;
  /** The intake drawn (İş emirleri's "Yeni …" of a tyre hotel); default the profile's. */
  readonly intake?: ServiceIntake;
}): ReactElement => {
  const { ask, call, term, profile, printAll } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const land = useLanding<ServiceRoute>();
  // The route draws the wizard only for a profile with an intake (`screenOf`).
  const intake = given ?? (profile.intake as ServiceIntake);
  const [chosen, setChosen] = useState<{ readonly type: string | null }>();
  const typesRead = useLoad(
    () =>
      Promise.all([
        call<Page<WorkType>>("workorder.type:list", { limit: 100 }),
        call<{ type: string | null }>("workorder.type.usual", {
          from: "intake",
        }),
      ]),
    []
  );
  const [typePage, usual] = typesRead.data ?? [null, null];
  const types = typePage?.rows ?? [];
  // The business's usual job, until another is picked.
  const picked = chosen === undefined ? (usual?.type ?? null) : chosen.type;
  const [meter, setMeter] = useState("");
  const [complaint, setComplaint] = useState("");
  // The program's own intake fields (a phone's screen lock), by key.
  const [extra, setExtra] = useState<Readonly<Record<string, string>>>({});
  // Taken in as the free return of this earlier repair, within its support period.
  const [returnOf, setReturnOf] = useState<string | null>(null);
  const categoriesRead = useLoad(
    () => readSetting<readonly Category[]>(call, "intake.complaintCategories"),
    []
  );
  const categories = categoriesRead.data ?? [];
  const [category, setCategory] = useState<string | null>(null);
  const [finished, setFinished] = useState<Finished | null>(null);
  // The finish runs right after the write, before the page is drawn with it.
  const written = useRef<Finished | null>(null);
  const [error, setError] = useState<unknown>(null);
  const photos = useIntakePhotos("workorder.work_order", "intake-photos");
  const isOpen = finished !== null;
  const past = usePastDays({
    label: "Kabul tarihi",
    lead:
      categories.length === 0 ? null : (
        <Field label="Şikâyet kategorisi">
          {(props) => (
            <Select<string>
              {...props}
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
    overLabel: "Bu iş teslim edildi",
    overDayLabel: "Teslim tarihi",
    isReadOnly: isOpen,
    error,
  });
  // Save was pressed: a work type still missing is said on its field too.
  const [isTypeAsked, setTypeAsked] = useState(false);
  const { found, isTouched, cells, notices, reads, resolve, refuse } =
    useIntakeObject(
      intake,
      { code: initialCode, object: initialObject },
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

  const support = found?.support?.isActive === true ? found.support : null;
  const isSupportReturn = support !== null && returnOf === support.workOrder.id;
  // A free return takes its repair's work type, while it is one.
  const type = isSupportReturn ? support.workOrder.type : picked;
  const fields = intake.fields ?? [];
  /**
   * The check of the button: the work order opened in one write with its object and customer (new
   * ones registered by it), then its photos. After a cut save only the photos are tried again.
   */
  const accept = async (): Promise<string | null> => {
    if (finished !== null) return photos.save(finished.workOrder.id);
    if (
      intake.isVehicle &&
      meter !== "" &&
      !/^\d+$/.test(meter.replace(/\./g, ""))
    )
      return "Kilometreyi yalnız rakamla yazın (ör. 48.250).";
    setTypeAsked(true);
    if (type === null) return TYPE_PROBLEM;
    if (past.problem !== null) return past.problem;
    const object = await resolve();
    if (typeof object === "string") return object;
    try {
      const opened = await ask<Finished>("intake.finish", {
        ...("card" in object
          ? { card: object.card }
          : { object: object.object }),
        type,
        ...(complaint.trim() === "" ? {} : { complaint: complaint.trim() }),
        ...(category === null ? {} : { complaintCategory: category }),
        ...(!intake.isVehicle || meter === ""
          ? {}
          : { meter: Number(meter.replace(/\./g, "")) }),
        ...(fields.length === 0 ? {} : { fields: extra }),
        ...(isSupportReturn ? { supportReturn: true } : {}),
        ...past.days,
      });
      // Answered "Düzelt": what was asked about is to be written again.
      if (opened === undefined) return ANSWER_PROBLEM;
      setFinished(opened);
      written.current = opened;
      return await photos.save(opened.workOrder.id);
    } catch (cause) {
      setError(cause);
      refuse(cause);
      return sayError(cause);
    }
  };

  const done = async (): Promise<void> => {
    const { prints, workOrder } = written.current as Finished;
    toast.success(`${term("workOrder")} ${workOrder.code} açıldı.`, {
      ...(prints.length === 0
        ? {}
        : {
            action: {
              label: prints.some(({ output }) => output === "label")
                ? "Fişi ve etiketi yazdır"
                : "Fişi yazdır",
              onClick: () => void printAll(prints),
            },
          }),
    });
    land({ view: "work-order", id: workOrder.id }, "replace");
  };

  return (
    <NewRecordPage
      title={intake.title}
      saveLabel={intake.finishLabel}
      validate={accept}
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
      onSave={done}
      onCancel={() =>
        finished === null
          ? navigation.back()
          : navigation.replace({
              view: "work-order",
              id: finished.workOrder.id,
            })
      }
      reads={[typesRead, categoriesRead, ...reads]}
      testId="intake"
      more={past.fields}
      hasMoreProblem={
        past.problem !== null ||
        fieldError(error, "receivedOn") !== undefined ||
        fieldError(error, "deliveredOn") !== undefined
      }
    >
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
                  error={
                    isTypeAsked && type === null ? TYPE_PROBLEM : undefined
                  }
                  {...(isSupportReturn
                    ? {
                        hint: `Garantili dönüş ${support.workOrder.code} onarımının iş türüyle açılır.`,
                      }
                    : {})}
                >
                  {(props) => (
                    <Select<string>
                      {...props}
                      label="İş türü"
                      placeholder="Seçin"
                      options={types.map((each) => ({
                        value: each.id,
                        label: each.name,
                      }))}
                      value={type}
                      onChange={(id) => setChosen({ type: id })}
                      isDisabled={isOpen || isSupportReturn}
                    />
                  )}
                </Field>
              ),
            },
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
        {support === null ? null : (
          <div className="hd-service-wide">
            <Checkbox
              label={`Garantili dönüş: ${support.workOrder.code} için ücret alınmaz`}
              checked={isSupportReturn}
              onChange={(event) =>
                setReturnOf(event.target.checked ? support.workOrder.id : null)
              }
              disabled={isOpen}
              testId="intake-support-return"
            />
          </div>
        )}
        {photos.zone}
      </div>
    </NewRecordPage>
  );
};

export { IntakeWizard };
