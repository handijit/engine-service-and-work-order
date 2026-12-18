import {
  PhotoDropZone,
  useNavigation,
  Wizard,
} from "@handijitcom/app-kit/react";
import type { PhotoItem } from "@handijitcom/app-kit/react";
import {
  Alert,
  Button,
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

import { fieldError, readSetting, sayError, useOpen, useService } from "../kit";
import type { Page } from "../kit";
import type { ServiceRoute } from "../routes";

type FoundObject = {
  readonly object: {
    readonly id: string;
    readonly code: string;
    readonly name: string | null;
    readonly owner: string | null;
  };
  readonly ownerName: string | null;
  readonly openWorkOrders: readonly unknown[];
  readonly deferred: readonly unknown[];
};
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
 * only, O2), the photos (several at once, no required angle, no signature, O3; owner 18 Dec 2026),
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
}: {
  readonly code?: string;
}): ReactElement => {
  const { call, bridge, term, lower, profile, print } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const openRecord = useOpen();
  const { intake } = profile;
  const [code, setCode] = useState(initialCode ?? "");
  const [found, setFound] = useState<FoundObject | null>(null);
  const [isUnknown, setUnknown] = useState(false);
  const [owner, setOwner] = useState({ name: "", phone: "" });
  const [card, setCard] = useState({ make: "", model: "", name: "" });
  const [objectTypes, setObjectTypes] = useState<
    readonly { value: string; label: string }[]
  >([]);
  const [objectType, setObjectType] = useState<string | null>(null);
  const [types, setTypes] = useState<readonly WorkType[]>([]);
  const [type, setType] = useState<string | null>(null);
  const [meter, setMeter] = useState("");
  const [complaint, setComplaint] = useState("");
  const [categories, setCategories] = useState<readonly Category[]>([]);
  const [category, setCategory] = useState<string | null>(null);
  const [photos, setPhotos] = useState<readonly PhotoItem[]>([]);
  // The drop zone's photos already attached to the work order (by the zone's id).
  const [saved, setSaved] = useState<ReadonlySet<string>>(new Set());
  const [finished, setFinished] = useState<Finished | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    void call<Page<WorkType>>("workorder.type:list", { limit: 100 }).then(
      (page) => {
        setTypes(page.rows);
        if (page.rows.length === 1) setType(page.rows[0]?.id ?? null);
      },
      () => setTypes([])
    );
    void readSetting<Category[]>(call, "intake.complaintCategories").then(
      (value) => setCategories(value ?? []),
      () => setCategories([])
    );
  }, [call]);
  useEffect(() => {
    if (intake.isVehicle || !isUnknown) return;
    void call<Page<{ id: string; name: string }>>("asset.type:list", {
      limit: 100,
    }).then(
      (page) => {
        setObjectTypes(
          page.rows.map((row) => ({ value: row.id, label: row.name }))
        );
        if (page.rows.length === 1) setObjectType(page.rows[0]?.id ?? null);
      },
      () => setObjectTypes([])
    );
  }, [call, intake.isVehicle, isUnknown]);
  /** A new object and, unless its phone finds one, its owner. */
  const register = async (): Promise<void> => {
    const phone = owner.phone.trim();
    const known =
      phone === ""
        ? []
        : await call<{ account?: string }[]>("party.caller.lookup", { phone });
    const account =
      known.find((caller) => caller.account !== undefined)?.account ??
      (
        await call<{ id: string }>("party.account:save", {
          name: owner.name.trim() === "" ? phone : owner.name.trim(),
          kind: "individual",
          ...(phone === "" ? {} : { phone }),
        })
      ).id;
    const typed = Object.fromEntries(
      Object.entries(
        intake.isVehicle
          ? { make: card.make, model: card.model }
          : { name: card.name }
      ).filter(([, value]) => value.trim() !== "")
    );
    await (intake.isVehicle
      ? call("vehicle.profile:save", { plate: code, ...typed, owner: account })
      : call("asset.object:save", {
          type: objectType,
          code,
          ...typed,
          status: "active",
          owner: account,
        }));
  };

  const identify = async (): Promise<string | null> => {
    setError(null);
    if (code.trim() === "") return `${intake.codeLabel} yazın ya da okutun.`;
    try {
      if (isUnknown) {
        if (owner.name.trim() === "" && owner.phone.trim() === "")
          return "Müşterinin adını ya da telefonunu yazın.";
        if (!intake.isVehicle && objectType === null)
          return `${term("objectType")} seçin.`;
        await register();
      }
      const answer = await call<{ objects: FoundObject[] }>("intake.start", {
        code,
      });
      const first = answer.objects[0];
      if (first === undefined) {
        setFound(null);
        setUnknown(true);
        return `Bu ${intake.codeLabel.toLocaleLowerCase("tr-TR")} kayıtlı değil. Sahibinin adını ve telefonunu yazıp İleri'ye basın.`;
      }
      setUnknown(false);
      setFound(first);
      return null;
    } catch (cause) {
      setError(cause);
      return sayError(cause);
    }
  };

  const open = async (): Promise<string | null> => {
    if (finished !== null) return null;
    if (type === null) return "İş türünü seçin.";
    if (meter !== "" && !/^\d+$/.test(meter.replace(/\./g, "")))
      return "Kilometreyi yalnız rakamla yazın (ör. 48250).";
    try {
      setFinished(
        await call<Finished>("intake.finish", {
          object: (found as FoundObject).object.id,
          type,
          ...(complaint.trim() === "" ? {} : { complaint: complaint.trim() }),
          ...(category === null ? {} : { complaintCategory: category }),
          ...(meter === "" ? {} : { meter: Number(meter.replace(/\./g, "")) }),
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
   * tag (Ön, Arka … Hasar) as its angle (S5, O3; owner 18 Dec 2026).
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
    navigation.replace({ view: "work-order", id: finished.workOrder.id });
  };

  const typeName = types.find((each) => each.id === type)?.name ?? "–";
  const categoryName =
    categories.find((each) => each.code === category)?.label ?? "–";
  return (
    <Wizard
      title={intake.title}
      finishLabel={intake.finishLabel}
      isDirty={code !== "" && finished === null}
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
        {
          id: "object",
          label: term("object"),
          description: `${intake.codeLabel} yazın ya da okutun; kayıtlı değilse sahibiyle birlikte burada kaydedilir.`,
          validate: identify,
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <Field
                  label={intake.codeLabel}
                  isRequired
                  error={
                    fieldError(error, "code") ?? fieldError(error, "plate")
                  }
                >
                  {(props) => (
                    <Input
                      {...props}
                      autoFocus
                      autoComplete="off"
                      placeholder={intake.codePlaceholder}
                      value={code}
                      onChange={(event) => {
                        setCode(event.target.value);
                        setFound(null);
                      }}
                    />
                  )}
                </Field>
              </FormGridItem>
              {found === null ? null : (
                <FormGridItem span={12}>
                  <Alert tone="info">
                    {[found.object.code, found.object.name, found.ownerName]
                      .filter(Boolean)
                      .join(" · ")}
                    {found.openWorkOrders.length > 0
                      ? ` · açık ${lower("workOrder")} var (${String(found.openWorkOrders.length)})`
                      : ""}
                  </Alert>
                </FormGridItem>
              )}
              {isUnknown ? (
                <>
                  <FormGridItem span={6}>
                    <Field
                      label="Sahibinin adı"
                      error={fieldError(error, "name")}
                    >
                      {(props) => (
                        <Input
                          {...props}
                          value={owner.name}
                          onChange={(event) =>
                            setOwner({ ...owner, name: event.target.value })
                          }
                        />
                      )}
                    </Field>
                  </FormGridItem>
                  <FormGridItem span={6}>
                    <Field label="Telefon" error={fieldError(error, "phone")}>
                      {(props) => (
                        <Input
                          {...props}
                          type="tel"
                          placeholder="0532 123 45 67"
                          value={owner.phone}
                          onChange={(event) =>
                            setOwner({ ...owner, phone: event.target.value })
                          }
                        />
                      )}
                    </Field>
                  </FormGridItem>
                  {intake.isVehicle ? (
                    <>
                      <FormGridItem span={6}>
                        <Field label="Marka">
                          {(props) => (
                            <Input
                              {...props}
                              value={card.make}
                              onChange={(event) =>
                                setCard({ ...card, make: event.target.value })
                              }
                            />
                          )}
                        </Field>
                      </FormGridItem>
                      <FormGridItem span={6}>
                        <Field label="Model">
                          {(props) => (
                            <Input
                              {...props}
                              value={card.model}
                              onChange={(event) =>
                                setCard({ ...card, model: event.target.value })
                              }
                            />
                          )}
                        </Field>
                      </FormGridItem>
                    </>
                  ) : (
                    <>
                      <FormGridItem span={6}>
                        <Field label={term("objectType")} isRequired>
                          {(props) => (
                            <Select<string>
                              id={props.id}
                              label={term("objectType")}
                              placeholder="Seçin"
                              options={[...objectTypes]}
                              value={objectType}
                              onChange={setObjectType}
                            />
                          )}
                        </Field>
                      </FormGridItem>
                      <FormGridItem span={6}>
                        <Field label="Marka ve model">
                          {(props) => (
                            <Input
                              {...props}
                              value={card.name}
                              onChange={(event) =>
                                setCard({ ...card, name: event.target.value })
                              }
                            />
                          )}
                        </Field>
                      </FormGridItem>
                    </>
                  )}
                </>
              ) : null}
            </FormGrid>
          ),
        },
        {
          id: "complaint",
          label: "Şikâyet ve kabul",
          validate: open,
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <Field label="İş türü" isRequired>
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
                      isDisabled={finished !== null}
                    />
                  )}
                </Field>
              </FormGridItem>
              <FormGridItem span={6}>
                <Field
                  label={intake.isVehicle ? "Kilometre" : "Sayaç"}
                  error={fieldError(error, "meter")}
                >
                  {(props) => (
                    <Input
                      {...props}
                      inputMode="numeric"
                      placeholder={intake.isVehicle ? "48250" : ""}
                      value={meter}
                      onChange={(event) => setMeter(event.target.value)}
                      readOnly={finished !== null}
                    />
                  )}
                </Field>
              </FormGridItem>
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
              <FormGridItem span={6}>
                <ReadOnlyValue
                  label="Şikâyet kategorisi"
                  value={categoryName}
                />
              </FormGridItem>
              <FormGridItem span={12}>
                <ReadOnlyValue
                  label="Şikâyet"
                  value={complaint.trim() === "" ? "Yazılmadı." : complaint}
                />
              </FormGridItem>
              <FormGridItem span={12}>
                {(finished?.prints ?? []).map((item) => (
                  <Button
                    key={`${item.output}:${item.record}`}
                    variant={UIVariant.SECONDARY}
                    onClick={() => void print(item)}
                  >
                    {item.output === "label"
                      ? "Araç kabul etiketini yazdır"
                      : "Araç kabul fişini yazdır"}
                  </Button>
                ))}
              </FormGridItem>
            </FormGrid>
          ),
        },
      ]}
    />
  );
};

export { IntakeWizard };
