import type { ServiceIntake } from "@handijitcom/engine-service-and-work-order";
import {
  PhotoDropZone,
  useLanding,
  useNavigation,
  Wizard,
} from "@handijitcom/app-kit/react";
import type { PhotoItem } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
  Checkbox,
  Field,
  FormGrid,
  FormGridItem,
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
import { useIntakeObject } from "./intake-object";
import { supportText } from "./support-period";

type Finished = {
  readonly workOrder: { readonly id: string; readonly code: string };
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
 * Araç kabul / Cihaz kabul (Wizard, four steps): the plate or code (a new one is registered with
 * its owner on the spot), Şikâyet ve kabul (İş türü, Kilometre, Şikâyet kategorisi and Şikâyet
 * only), the photos (several at once, no required angle, no signature; ux/oto-servis.md 1.5),
 * then the summary; the last step opens the work order and prints the intake slip and the label.
 */
/** A `data:` URL's bytes. */
const bytesOf = (dataUrl: string): Uint8Array => {
  const binary = atob(dataUrl.slice(dataUrl.indexOf(",") + 1));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1)
    bytes[index] = binary.charCodeAt(index);
  return bytes;
};

const IntakeWizard = ({
  code: initialCode,
  intake: given,
}: {
  readonly code?: string;
  /** The intake drawn (İş emirleri's "Yeni …" of a tyre hotel); default the profile's. */
  readonly intake?: ServiceIntake;
}): ReactElement => {
  const { call, bridge, term, profile, print } = useService();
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
  // Taken in as the free return of its last repair, within its support period.
  const [isSupportReturn, setSupportReturn] = useState(false);
  // The object's deferred lines the customer has done now (by line id; another object's lines
  // are other ids, so a code typed again starts with none ticked).
  const [deferredChosen, setDeferredChosen] = useState<ReadonlySet<string>>(
    new Set()
  );
  const [categories, setCategories] = useState<readonly Category[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [photos, setPhotos] = useState<readonly PhotoItem[]>([]);
  // The drop zone's photos already attached to the work order (by the zone's id).
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [finished, setFinished] = useState<Finished | null>(null);
  const [error, setError] = useState<unknown>(null);
  const { code, found, owner, step } = useIntakeObject(intake, initialCode, {
    isLocked: finished !== null,
    // A device back within its last repair's support period (a program with `warranty`).
    notice: (object) =>
      object.support?.isActive === true ? (
        <FormGridItem span={12}>
          <Alert tone="info" testId="intake-support">
            {`Destek süresi sürüyor: ${supportText(object.support)}. Aynı arıza için geldiyse sonraki adımda Garantili dönüş'ü işaretleyin; ücret alınmaz.`}
          </Alert>
        </FormGridItem>
      ) : null,
  });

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
  const fields = intake.fields ?? [];
  const deferredLines = found?.deferred ?? [];
  const chosenLines = deferredLines.filter((line) =>
    deferredChosen.has(line.id)
  );
  const open = async (): Promise<string | null> => {
    if (finished !== null) return null;
    if (type === null) return "İş türünü seçin.";
    if (
      intake.isVehicle &&
      meter !== "" &&
      !/^\d+$/.test(meter.replace(/\./g, ""))
    )
      return "Kilometreyi yalnız rakamla yazın (ör. 48.250).";
    try {
      setFinished(
        await call<Finished>("intake.finish", {
          object: (found as NonNullable<typeof found>).object.id,
          type,
          ...(complaint.trim() === "" ? {} : { complaint: complaint.trim() }),
          ...(category === null ? {} : { complaintCategory: category }),
          ...(!intake.isVehicle || meter === ""
            ? {}
            : { meter: Number(meter.replace(/\./g, "")) }),
          ...(fields.length === 0 ? {} : { fields: extra }),
          ...(support !== null && isSupportReturn
            ? { supportReturn: true }
            : {}),
          ...(chosenLines.length === 0
            ? {}
            : {
                deferred: chosenLines.map((line) => ({
                  id: line.id,
                  version: line.version,
                })),
              }),
        })
      );
      return null;
    } catch (cause) {
      setError(cause);
      return sayError(cause);
    }
  };

  /**
   * The photo step's İleri: the drop zone's new photos attached to the work order, each with its
   * tag (Ön, Arka … Hasar) as its angle (ux/oto-servis.md 1.5).
   */
  const savePhotos = async (): Promise<string | null> => {
    if (finished === null) return null;
    const fresh = photos.filter((photo) => !saved.has(photo.id));
    if (fresh.length === 0) return null;
    try {
      const added = (await bridge.invoke("attachments:photos", {
        entity: { type: "workorder.work_order", id: finished.workOrder.id },
        tag: "intake",
        photos: fresh.map((photo) => ({
          name: photo.name,
          bytes: bytesOf(photo.dataUrl),
          ...(photo.tag === undefined ? {} : { angle: photo.tag }),
        })),
      })) as {
        outcomes: { status: string; message?: string }[];
      };
      const refused = added.outcomes.find(
        (outcome) => outcome.status === "rejected"
      );
      setSaved(new Set([...saved, ...fresh.map((photo) => photo.id)]));
      return refused === undefined
        ? null
        : (refused.message ?? "Bir fotoğraf eklenemedi.");
    } catch {
      return "Fotoğraflar eklenemedi. Dosyaları denetleyip yeniden deneyin.";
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
      // The photos dropped but not yet attached are entered too, after the record is open.
      isDirty={
        finished === null
          ? code !== (initialCode ?? "") || found !== null
          : photos.some((photo) => !saved.has(photo.id))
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
      canJump={finished === null}
      testId="intake"
      steps={[
        step,
        {
          id: "complaint",
          label: "Şikâyet ve kabul",
          validate: open,
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <Field
                  label="İş türü"
                  isRequired
                  {...(support !== null && isSupportReturn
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
                      isDisabled={
                        finished !== null ||
                        (support !== null && isSupportReturn)
                      }
                    />
                  )}
                </Field>
              </FormGridItem>
              {intake.isVehicle ? (
                <FormGridItem span={6}>
                  <Field label="Kilometre" error={fieldError(error, "meter")}>
                    {(props) => (
                      <WholeNumberInput
                        {...props}
                        unit="km"
                        value={meter}
                        onChange={setMeter}
                        readOnly={finished !== null}
                      />
                    )}
                  </Field>
                </FormGridItem>
              ) : null}
              {categories.length === 0 ? null : (
                <FormGridItem span={6}>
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
                        isDisabled={finished !== null}
                      />
                    )}
                  </Field>
                </FormGridItem>
              )}
              <FormGridItem span={12}>
                <Field label="Şikâyet">
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={3}
                      value={complaint}
                      onChange={(event) => setComplaint(event.target.value)}
                      readOnly={finished !== null}
                    />
                  )}
                </Field>
              </FormGridItem>
              {fields.map((each) => (
                <FormGridItem key={each.key} span={6}>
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
                          setExtra({ ...extra, [each.key]: event.target.value })
                        }
                        readOnly={finished !== null}
                      />
                    )}
                  </Field>
                </FormGridItem>
              ))}
              {deferredLines.length === 0 ? null : (
                <FormGridItem span={12}>
                  <DeferredChoice
                    lines={deferredLines}
                    chosen={deferredChosen}
                    onChange={setDeferredChosen}
                    isDisabled={finished !== null || isSupportReturn}
                    isFreeReturn={isSupportReturn}
                  />
                </FormGridItem>
              )}
              {support === null ? null : (
                <FormGridItem span={12}>
                  <Checkbox
                    label={`Garantili dönüş: ${support.workOrder.code} için ücret alınmaz`}
                    checked={isSupportReturn}
                    onChange={(event) => {
                      setSupportReturn(event.target.checked);
                      // A free return takes its repair's work type and no paid work put off.
                      if (event.target.checked) {
                        setType(support.workOrder.type);
                        setDeferredChosen(new Set());
                      }
                    }}
                    disabled={finished !== null}
                    testId="intake-support-return"
                  />
                </FormGridItem>
              )}
            </FormGrid>
          ),
        },
        {
          id: "photos",
          label: "Fotoğraf",
          description:
            "Fotoğrafları sürükleyip bırakın ya da seçin; birden çok fotoğraf birlikte eklenir. Etiket isteğe bağlıdır.",
          isOptional: true,
          validate: savePhotos,
          render: () => (
            <FormGrid>
              <FormGridItem span={12}>
                <PhotoDropZone
                  photos={photos}
                  onChange={(next) =>
                    // A photo already attached stays: the zone only adds and tags the new ones.
                    setPhotos(
                      next.filter(
                        (photo) =>
                          !saved.has(photo.id) ||
                          photos.some((each) => each.id === photo.id)
                      )
                    )
                  }
                  testId="intake-photos"
                />
              </FormGridItem>
            </FormGrid>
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
