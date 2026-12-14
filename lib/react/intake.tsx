import { messageOf } from "@handijitcom/app-kit";
import { Page, Wizard } from "@handijitcom/app-kit/react";
import { SERVICE_TEXTS } from "@handijitcom/engine-service-and-work-order";
import {
  Alert,
  Badge,
  Button,
  Card,
  CardBody,
  CardMedia,
  Field,
  Input,
  MoneyInput,
  SectionHeader,
  SegmentedControl,
  Select,
  SignaturePad,
  Text,
  Textarea,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { SignaturePadHandle } from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, rowsOf, valueOf } from "./bridge";
import { FormAnswers } from "./form-answers";
import { money } from "./format";
import type { Answers, MatchedForm } from "./form-answers";
import { NoticeAlert, reporter } from "./notice";
import type { Notice } from "./notice";
import { lower, useTerm } from "./terms";
import type { Term } from "./terms";

/** The signature pad's texts (ui's `SignaturePad`), the engine's sentences. */
const SIGNATURE_LABELS = {
  label: SERVICE_TEXTS.signatureLabel,
  hint: SERVICE_TEXTS.signatureHint,
  clear: SERVICE_TEXTS.signatureClear,
  undo: SERVICE_TEXTS.signatureUndo,
};

type Print = {
  output: string;
  record: string;
  params?: Record<string, unknown>;
};
type FoundObject = {
  object: {
    id: string;
    code: string;
    name: string | null;
    owner: string | null;
  };
  /** The owner's name, none for an object without one (audit N28). */
  ownerName: string | null;
  deferred: unknown[];
  openWorkOrders: unknown[];
};
type Found = { objects: FoundObject[] };

/** An object as the counter reads it: "34 ORN 100 · Renault Clio · Ayşe Yılmaz" (audit N28). */
const summaryOf = (found: FoundObject): string =>
  [found.object.code, found.object.name, found.ownerName]
    .filter((part): part is string => part !== null && part !== "")
    .join(" · ");
type Finished = { workOrder: { id: string; code: string }; prints: Print[] };
type Angle = { code: string; label: string };
type WorkType = { value: string; label: string; code: string };
/** What became of an angle's photo: its document and thumbnail, or why it was not added. */
type Shot = {
  readonly document: string | null;
  readonly thumbnail: string | null;
  readonly error: string | null;
};
/** A refusal's sentence and the fields it names (`{ ok: false, message, fields }`). */
type Refusal = {
  ok: false;
  message?: string;
  fields?: { field: string; message: string }[];
};

/** A refusal thrown with the fields it names, so each sentence goes under its field. */
class FieldRefusal extends Error {
  readonly fields: readonly { field: string; message: string }[];

  constructor(refusal: Refusal) {
    super(refusal.message);
    this.fields = refusal.fields ?? [];
  }
}

/** A record's saved row or an operation's value; a refusal thrown with its fields. */
const answerOf = async <T,>(answer: Promise<unknown>): Promise<T> => {
  const reply = (await answer) as { ok: true; row?: T; value?: T } | Refusal;
  if (!reply.ok) throw new FieldRefusal(reply);
  return (reply.row ?? reply.value) as T;
};

/** Each printout's name and its button, in the sector's words. */
const printouts = (
  term: Term
): Readonly<Record<string, { name: string; action: string }>> => ({
  "intake-receipt": { name: "Kabul fişi", action: "Kabul fişini yazdır" },
  label: { name: "Etiket", action: "Etiketi yazdır" },
  "safekeeping-receipt": {
    name: `${term("custody")} fişi`,
    action: `${term("custody")} fişini yazdır`,
  },
  "delivery-receipt": { name: "Teslim fişi", action: "Teslim fişini yazdır" },
  receipt: { name: "Makbuz", action: "Makbuzu yazdır" },
});

/**
 * Prints a printout on the default printer and says how it went (audit E17): a refusal or a
 * failure is said in Turkish as a danger, never thrown past the page.
 */
const printOf = async (
  bridge: ServiceBridge,
  print: Print,
  name: string
): Promise<Notice> => {
  try {
    const done = (await bridge.invoke("outputs:print", print)) as {
      printed: boolean;
      error: string | null;
    };
    return done.printed
      ? { text: `${name}: yazıcıya gönderildi.`, tone: "info" }
      : {
          text: `${name} basılamadı: ${done.error ?? "yazıcı yanıt vermedi."}`,
          tone: "danger",
        };
  } catch (error) {
    return {
      text: `${name} basılamadı. ${messageOf(error)}`,
      tone: "danger",
    };
  }
};

/** A field with its visible label and its sentence under it (ui `Field`, audit E08, E09). */
const Labelled = ({
  label,
  error,
  hint,
  isRequired,
  children,
}: {
  readonly label: string;
  readonly error?: string | undefined;
  readonly hint?: string;
  readonly isRequired?: boolean;
  readonly children: (props: {
    id: string;
    "aria-invalid"?: boolean;
    "aria-describedby"?: string;
  }) => ReactNode;
}): ReactElement => (
  <Field
    label={label}
    {...(error === undefined ? {} : { error })}
    {...(hint === undefined ? {} : { hint })}
    {...(isRequired === true
      ? { isRequired: true, requiredLabel: "(zorunlu)" }
      : {})}
  >
    {children}
  </Field>
);

/** The sentences under the fields of a step, by field. */
type Problems = Readonly<Record<string, string>>;

/**
 * Puts a refusal's sentences under the step's fields (the data process's field names mapped to
 * the step's) and gives the sentence the wizard shows above its buttons.
 */
const problemsOf = (
  error: unknown,
  names: Readonly<Record<string, string>>,
  setProblems: (problems: Problems) => void
): string => {
  const fields = error instanceof FieldRefusal ? error.fields : [];
  const shown: Record<string, string> = {};
  for (const { field, message } of fields) {
    const name = names[field];
    if (name !== undefined && shown[name] === undefined) shown[name] = message;
  }
  setProblems(shown);
  return messageOf(error);
};

/** The intake wizard (section 6.1 `intake`, F2): identity, intake, photos, signature, slips. */
const IntakeWizard = ({
  bridge,
  modules,
  onOpenWorkOrder,
}: {
  readonly bridge: ServiceBridge;
  readonly modules: readonly string[];
  readonly onOpenWorkOrder?: ((id: string) => void) | undefined;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const isVehicle = modules.includes("vehicle");
  const codeLabel = isVehicle ? "Plaka" : "Seri no, IMEI ya da kimlik no";
  const [step, setStep] = useState(0);
  const [code, setCode] = useState("");
  const [found, setFound] = useState<FoundObject | null>(null);
  const [unknown, setUnknown] = useState(false);
  const [owner, setOwner] = useState({ name: "", phone: "" });
  const [card, setCard] = useState({ make: "", model: "", name: "" });
  const [objectType, setObjectType] = useState<string | null>(null);
  const [objectTypes, setObjectTypes] = useState<
    { value: string; label: string }[]
  >([]);
  const [types, setTypes] = useState<WorkType[]>([]);
  const [type, setType] = useState<string | null>(null);
  const [complaint, setComplaint] = useState("");
  const [meter, setMeter] = useState("");
  const [form, setForm] = useState<MatchedForm | null>(null);
  const [answers, setAnswers] = useState<Answers>({});
  const [angles, setAngles] = useState<Angle[]>([]);
  const [shots, setShots] = useState<Readonly<Record<string, Shot>>>({});
  const [finished, setFinished] = useState<Finished | null>(null);
  const pad = useRef<SignaturePadHandle>(null);
  const [signer, setSigner] = useState("");
  const [problems, setProblems] = useState<Problems>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The identity step stays where it is once: an unknown code opened its registration. */
  const hold = useRef(false);
  useEffect(() => {
    const read = operationInvoke(bridge);
    void rowsOf<{ id: string; name: string; code: string }>(
      read("workorder.type:list", { limit: 100 })
    ).then((rows) =>
      setTypes(
        rows.map((row) => ({ value: row.id, label: row.name, code: row.code }))
      )
    );
    void valueOf<Record<string, { value: Angle[] }>>(
      read("core.settings.get", { keys: ["intake.angles"] })
    ).then((settings) =>
      setAngles((settings["intake.angles"] as { value: Angle[] }).value)
    );
  }, [bridge]);
  // An object without a vehicle card is of a type the user picks (a device, a boiler).
  useEffect(() => {
    if (isVehicle || !unknown) return;
    void rowsOf<{ id: string; name: string }>(
      operationInvoke(bridge)("asset.type:list", { limit: 100 })
    ).then((rows) =>
      setObjectTypes(rows.map((row) => ({ value: row.id, label: row.name })))
    );
  }, [bridge, isVehicle, unknown]);
  // The type's intake form (section 8 `forms`), filled on the intake step (audit E07).
  useEffect(() => {
    const chosen = types.find((candidate) => candidate.value === type);
    void valueOf<MatchedForm | null>(
      operationInvoke(bridge)("forms.template.match", {
        kind: "intake",
        ...(chosen === undefined ? {} : { workOrderType: chosen.code }),
      })
    ).then(setForm, () => setForm(null));
  }, [bridge, type, types]);
  const order = finished?.workOrder;

  /** A new object and, unless the phone finds one, its customer (audit E08). */
  const register = async (): Promise<void> => {
    const missing: Record<string, string> = {};
    if (owner.name.trim() === "" && owner.phone.trim() === "")
      missing.ownerName = "Müşterinin adını ya da telefonunu yazın.";
    if (!isVehicle && objectType === null)
      missing.objectType = `${term("objectType")} seçin.`;
    if (Object.keys(missing).length > 0) {
      setProblems(missing);
      throw new Error("İşaretli alanları doldurun.");
    }
    const names = {
      name: "ownerName",
      phone: "ownerPhone",
      plate: "code",
      code: "code",
      make: "make",
      model: "model",
    };
    try {
      const phone = owner.phone.trim();
      const known =
        phone === ""
          ? []
          : await answerOf<{ account?: string }[]>(
              invoke("party.caller.lookup", { phone })
            );
      const account =
        known.find((caller) => caller.account !== undefined)?.account ??
        (
          await answerOf<{ id: string }>(
            invoke("party.account:save", {
              name: owner.name.trim() === "" ? phone : owner.name.trim(),
              kind: "individual",
              ...(phone === "" ? {} : { phone }),
            })
          )
        ).id;
      // Only what was typed: an empty make or name is left to the card's default.
      const typed = Object.fromEntries(
        Object.entries(
          isVehicle
            ? { make: card.make, model: card.model }
            : { name: card.name }
        ).filter(([, value]) => value.trim() !== "")
      );
      await answerOf(
        isVehicle
          ? invoke("vehicle.profile:save", {
              plate: code,
              ...typed,
              owner: account,
            })
          : invoke("asset.object:save", {
              type: objectType,
              code,
              ...typed,
              status: "active",
              owner: account,
            })
      );
    } catch (error) {
      throw new Error(problemsOf(error, names, setProblems), { cause: error });
    }
    // Registered: the next unknown one starts with an empty form.
    setUnknown(false);
    setOwner({ name: "", phone: "" });
    setCard({ make: "", model: "", name: "" });
  };

  /** The identity step's check: the object found, registered first when it was not. */
  const identify = async (): Promise<string | null> => {
    if (code.trim() === "") {
      setProblems({ code: `${codeLabel} yazın ya da okutun.` });
      return `${codeLabel} yazın ya da okutun.`;
    }
    setProblems({});
    try {
      if (unknown) await register();
      const answer = await answerOf<Found>(invoke("intake.start", { code }));
      const first = answer.objects[0];
      if (first === undefined) {
        // Not an error (audit N15): the step stays, says so in its own information and opens
        // the new object's fields under it.
        setFound(null);
        setUnknown(true);
        hold.current = true;
        return null;
      }
      setFound(first);
      return null;
    } catch (error) {
      // The registration put its own sentences under its fields already.
      return error instanceof FieldRefusal
        ? problemsOf(error, { code: "code" }, setProblems)
        : messageOf(error);
    }
  };

  /** The intake step's check: the work order opened with the meter and the form's answers. */
  const finish = async (): Promise<string | null> => {
    if (finished !== null) return null;
    const missing: Record<string, string> = {};
    if (type === null) missing.type = `${term("workOrderType")} seçin.`;
    if (meter !== "" && !/^\d+$/.test(meter.replace(/\./g, "")))
      missing.meter = "Yalnız rakam yazın (ör. 48250).";
    setProblems(missing);
    if (Object.keys(missing).length > 0) return "İşaretli alanları düzeltin.";
    try {
      setFinished(
        await answerOf<Finished>(
          invoke("intake.finish", {
            object: (found as FoundObject).object.id,
            type,
            ...(complaint.trim() === "" ? {} : { complaint }),
            ...(meter === ""
              ? {}
              : { meter: Number(meter.replace(/\./g, "")) }),
            ...(form === null
              ? {}
              : { form: { template: form.template, values: answers } }),
          })
        )
      );
      return null;
    } catch (error) {
      return problemsOf(
        error,
        {
          type: "type",
          meter: "meter",
          value: "meter",
          complaint: "complaint",
        },
        setProblems
      );
    }
  };

  /** An angle's photo added to the order, with its thumbnail or why it was not (audit E29). */
  const addPhoto = async (angle: Angle): Promise<void> => {
    const shot = (value: Shot) =>
      setShots((current) => ({ ...current, [angle.code]: value }));
    try {
      const added = (await bridge.invoke("attachments:add", {
        entity: {
          type: "workorder.work_order",
          id: (order as { id: string }).id,
        },
        tag: "intake",
        angle: angle.code,
      })) as {
        outcomes: (
          | { status: "added" | "existing"; document: { id: string } }
          | { status: "rejected"; message: string }
        )[];
      };
      const last = added.outcomes.at(-1);
      // Nothing chosen: the angle stays as it was.
      if (last === undefined) return;
      if (last.status === "rejected") {
        shot({ document: null, thumbnail: null, error: last.message });
        return;
      }
      // The same file again (audit N16): it stays the angle it was added for, so this angle
      // waits for a photo of its own.
      if (last.status === "existing") {
        const owner = angles.find(
          (other) =>
            other.code !== angle.code &&
            shots[other.code]?.document === last.document.id
        );
        shot({
          document: null,
          thumbnail: null,
          error:
            owner === undefined
              ? "Bu fotoğraf zaten eklendi; bu açı için başka bir fotoğraf seçin."
              : `Bu fotoğraf ${owner.label} açısına eklendi; bu açı için başka bir fotoğraf seçin.`,
        });
        return;
      }
      const preview = (await bridge.invoke("attachments:preview", {
        documentId: last.document.id,
      })) as { thumbnail: string | null; image: string | null };
      shot({
        document: last.document.id,
        thumbnail: preview.thumbnail ?? preview.image,
        error: null,
      });
    } catch (error) {
      shot({
        document: null,
        thumbnail: null,
        error: `Fotoğraf eklenemedi. ${messageOf(error)}`,
      });
    }
  };

  /** The signature step's check: an empty pad goes past; a drawn one needs its signer. */
  const sign = async (): Promise<string | null> => {
    const blob = await (pad.current as SignaturePadHandle).toBlob({
      background: "#ffffff",
    });
    if (blob === null) return null;
    if (signer.trim() === "") {
      setProblems({ signer: "İmzalayanın adını yazın." });
      return "İmzalayanın adını yazın.";
    }
    setProblems({});
    try {
      const saved = (await bridge.invoke("intake:signature", {
        workOrder: (order as { id: string }).id,
        png: new Uint8Array(await blob.arrayBuffer()),
        signer,
        stage: "intake",
      })) as { error: string | null };
      return saved.error;
    } catch (error) {
      return `İmza kaydedilemedi. ${messageOf(error)}`;
    }
  };

  const restart = (): void => {
    setStep(0);
    setCode("");
    setFound(null);
    setUnknown(false);
    setOwner({ name: "", phone: "" });
    setCard({ make: "", model: "", name: "" });
    setType(null);
    setComplaint("");
    setMeter("");
    setAnswers({});
    setShots({});
    setSigner("");
    setFinished(null);
    setProblems({});
    setNotice({ text: "Kabul tamamlandı.", tone: "info" });
  };

  return (
    <>
      <Wizard
        title={`${term("object")} kabulü`}
        stepIndex={step}
        onStepChange={(next) => {
          if (hold.current) {
            hold.current = false;
            return;
          }
          setStep(next);
        }}
        testId="intake-wizard"
        onFinish={restart}
        steps={[
          {
            id: "identity",
            label: "Kimlik",
            render: () => (
              <div className="hd-service-form">
                <Labelled
                  label={codeLabel}
                  hint="Yazın ya da okuyucuyla okutun."
                  error={problems.code}
                  isRequired
                >
                  {(props) => (
                    <Input
                      {...props}
                      value={code}
                      onChange={(event) => {
                        setCode(event.target.value);
                        setFound(null);
                      }}
                    />
                  )}
                </Labelled>
                {found === null ? null : (
                  <Card testId="intake-found">
                    <CardBody>
                      <SectionHeader
                        title={found.object.code}
                        size="sm"
                        as="h3"
                      />
                      <p>
                        {[found.object.name, found.ownerName]
                          .filter((part) => part !== null && part !== "")
                          .join(" · ") || term("object")}{" "}
                        · {found.deferred.length} ertelenen iş ·{" "}
                        {found.openWorkOrders.length} açık{" "}
                        {lower(term("workOrder"))}
                      </p>
                    </CardBody>
                  </Card>
                )}
                {!unknown ? null : (
                  <div className="hd-service-form" data-testid="intake-new">
                    <Alert tone="info" testId="intake-unknown">
                      {`Bu ${lower(codeLabel)} ile kayıtlı ${lower(term("object"))} yok. Aşağıdaki alanlarla kaydedin; "İleri" kaydedip kabule geçer.`}
                    </Alert>
                    <SectionHeader
                      title={`Yeni ${lower(term("object"))} ve müşteri`}
                      size="sm"
                      as="h3"
                    />
                    <div className="hd-service-fields">
                      {isVehicle ? (
                        <>
                          <Labelled label="Marka" error={problems.make}>
                            {(props) => (
                              <Input
                                {...props}
                                value={card.make}
                                onChange={(event) =>
                                  setCard({ ...card, make: event.target.value })
                                }
                              />
                            )}
                          </Labelled>
                          <Labelled label="Model" error={problems.model}>
                            {(props) => (
                              <Input
                                {...props}
                                value={card.model}
                                onChange={(event) =>
                                  setCard({
                                    ...card,
                                    model: event.target.value,
                                  })
                                }
                              />
                            )}
                          </Labelled>
                        </>
                      ) : (
                        <>
                          <Labelled
                            label={term("objectType")}
                            error={problems.objectType}
                            isRequired
                          >
                            {(props) => (
                              <Select
                                id={props.id}
                                label={term("objectType")}
                                placeholder="Seçin"
                                options={objectTypes}
                                value={objectType}
                                onChange={setObjectType}
                              />
                            )}
                          </Labelled>
                          <Labelled label="Ad">
                            {(props) => (
                              <Input
                                {...props}
                                value={card.name}
                                onChange={(event) =>
                                  setCard({ ...card, name: event.target.value })
                                }
                              />
                            )}
                          </Labelled>
                        </>
                      )}
                      <Labelled
                        label="Müşterinin telefonu"
                        hint="Kayıtlı bir müşteriyse ona bağlanır."
                        error={problems.ownerPhone}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            type="tel"
                            value={owner.phone}
                            onChange={(event) =>
                              setOwner({ ...owner, phone: event.target.value })
                            }
                          />
                        )}
                      </Labelled>
                      <Labelled
                        label="Müşterinin adı"
                        error={problems.ownerName}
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
                      </Labelled>
                    </div>
                  </div>
                )}
              </div>
            ),
            validate: identify,
          },
          {
            id: "intake",
            label: "Kabul",
            render: () => (
              <div className="hd-service-form">
                {/* The identity step goes on only with the object found. */}
                <SectionHeader
                  title={summaryOf(found as FoundObject)}
                  size="sm"
                  as="h3"
                  testId="intake-object"
                />
                <div className="hd-service-fields">
                  <Labelled
                    label={term("workOrderType")}
                    error={problems.type}
                    isRequired
                  >
                    {(props) => (
                      <Select
                        id={props.id}
                        label={term("workOrderType")}
                        placeholder="Seçin"
                        options={types.map(({ value, label }) => ({
                          value,
                          label,
                        }))}
                        value={type}
                        onChange={setType}
                      />
                    )}
                  </Labelled>
                  <Labelled
                    label={isVehicle ? "Kilometre" : "Sayaç"}
                    error={problems.meter}
                  >
                    {(props) => (
                      <Input
                        {...props}
                        inputMode="numeric"
                        value={meter}
                        onChange={(event) => setMeter(event.target.value)}
                      />
                    )}
                  </Labelled>
                </div>
                <Labelled label="Şikâyet" error={problems.complaint}>
                  {(props) => (
                    <Textarea
                      {...props}
                      rows={3}
                      value={complaint}
                      onChange={(event) => setComplaint(event.target.value)}
                    />
                  )}
                </Labelled>
                {form === null ? null : (
                  <FormAnswers
                    form={form}
                    answers={answers}
                    onChange={setAnswers}
                  />
                )}
              </div>
            ),
            validate: finish,
          },
          {
            id: "photos",
            label: "Fotoğraflar",
            isOptional: true,
            render: () => (
              <ul className="hd-service-photos" aria-label="Açı fotoğrafları">
                {angles.map((angle) => {
                  const shot = shots[angle.code];
                  const added = shot !== undefined && shot.thumbnail !== null;
                  return (
                    <li key={angle.code}>
                      <Card testId={`intake-photo-${angle.code}`}>
                        {added ? (
                          <CardMedia ratio={4 / 3} fit="cover">
                            <img
                              src={shot.thumbnail as string}
                              alt={`${angle.label} fotoğrafı`}
                            />
                          </CardMedia>
                        ) : null}
                        <CardBody>
                          <SectionHeader
                            title={angle.label}
                            size="sm"
                            as="h3"
                            action={
                              <Badge
                                tone={added ? "info" : "neutral"}
                                variant={added ? "soft" : "outline"}
                              >
                                {added ? "Eklendi" : "Eksik"}
                              </Badge>
                            }
                          />
                          {shot?.error === null || shot === undefined ? null : (
                            <Alert tone="danger">{shot.error}</Alert>
                          )}
                          <Button
                            size={UISize.SMALL}
                            variant={UIVariant.SECONDARY}
                            onClick={() => void addPhoto(angle)}
                          >
                            {added ? "Değiştir" : "Fotoğraf ekle"}
                          </Button>
                        </CardBody>
                      </Card>
                    </li>
                  );
                })}
              </ul>
            ),
          },
          {
            id: "signature",
            label: "İmza",
            isOptional: true,
            // Section 7.5: signed with the mouse or a pen tablet; the PNG becomes the order's
            // attachment and the intake form's signature (main's `intake:signature`).
            render: () => (
              <div className="hd-service-form">
                <SignaturePad ref={pad} labels={SIGNATURE_LABELS} />
                <Labelled label="İmzalayan" error={problems.signer}>
                  {(props) => (
                    <Input
                      {...props}
                      value={signer}
                      onChange={(event) => setSigner(event.target.value)}
                    />
                  )}
                </Labelled>
              </div>
            ),
            validate: sign,
          },
          {
            id: "prints",
            label: "Fiş ve etiket",
            render: () => (
              <div className="hd-service-actions">
                {onOpenWorkOrder === undefined ? null : (
                  <Button
                    variant={UIVariant.PRIMARY}
                    onClick={() =>
                      onOpenWorkOrder((finished as Finished).workOrder.id)
                    }
                  >
                    {term("workOrder")} {(finished as Finished).workOrder.code}{" "}
                    aç
                  </Button>
                )}
                {(finished as Finished).prints.map((print) => {
                  const printout = printouts(term)[print.output] ?? {
                    name: print.output,
                    action: print.output,
                  };
                  return (
                    <Button
                      key={`${print.output}:${print.record}`}
                      variant={UIVariant.SECONDARY}
                      onClick={() =>
                        void printOf(bridge, print, printout.name).then(
                          setNotice
                        )
                      }
                    >
                      {printout.action}
                    </Button>
                  );
                })}
              </div>
            ),
          },
        ]}
      />
      <NoticeAlert notice={notice} testId="intake-notice" />
    </>
  );
};

/** How a payment at the delivery is taken (billing's `COLLECT_METHODS`). */
const PAYMENT_METHODS = [
  { value: "cash", label: "Nakit" },
  { value: "card", label: "Kredi kartı" },
  { value: "wire_transfer", label: "Havale" },
];

/**
 * The delivery (section 5.2 `intake.delivery.complete`): the work order by its number, the label
 * scanned (a wrong one is refused and nothing is written), the payment and its method, who takes
 * it, and the delivery slip printed. Every field is labelled and a refusal is said as a danger in
 * Turkish (audit E09, E17).
 */
/** No order: what a summary read that failed shows. */
const none = (): null => null;

/** The delivery's work order as `intake.delivery.find` gives it (audit N31). */
type DeliveryOrder = {
  readonly workOrder: {
    readonly id: string;
    readonly version: number;
    readonly code: string;
    readonly status: string;
  };
  readonly customer: string;
  readonly object: {
    readonly code: string;
    readonly name: string | null;
  } | null;
  readonly total: number;
  /** Whether a sales invoice of it is issued. */
  readonly invoiced: boolean;
  /** What is still owed for it: its invoices' open amounts, the total before any. */
  readonly due: number;
};

const Delivery = ({
  bridge,
}: {
  readonly bridge: ServiceBridge;
}): ReactElement => {
  const term = useTerm();
  const invoke = operationInvoke(bridge);
  const [number, setNumber] = useState("");
  const [order, setOrder] = useState<DeliveryOrder | null>(null);
  const [scan, setScan] = useState("");
  const [amount, setAmount] = useState<number | null>(null);
  const [method, setMethod] = useState("cash");
  const [handedTo, setHandedTo] = useState("");
  const [problems, setProblems] = useState<Problems>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The order of a number: its customer, object, total and balance shown before the handover. */
  const find = async (typed: string): Promise<DeliveryOrder | null> =>
    typed.trim() === ""
      ? null
      : answerOf<DeliveryOrder | null>(
          invoke("intake.delivery.find", { number: typed })
        );
  // The summary follows the number as it is typed or scanned (audit N31).
  useEffect(() => {
    const timer = setTimeout(() => {
      void find(number).catch(none).then(setOrder);
    }, 250);
    return () => clearTimeout(timer);
    // `find` reads only `invoke`, which follows `bridge`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge, number]);
  const deliver = async (): Promise<string> => {
    const missing: Record<string, string> = {};
    if (number.trim() === "")
      missing.number = `${term("workOrder")} numarasını yazın.`;
    if (scan.trim() === "") missing.scan = "Etiketi okutun ya da yazın.";
    setProblems(missing);
    if (Object.keys(missing).length > 0)
      throw new Error("İşaretli alanları doldurun.");
    const target = await find(number);
    if (target === null) {
      const text = `Bu numarada ${lower(term("workOrder"))} yok.`;
      setProblems({ number: text });
      throw new Error(text);
    }
    let done: { status: string; prints: Print[] };
    try {
      done = await answerOf(
        invoke("intake.delivery.complete", {
          workOrder: target.workOrder.id,
          version: target.workOrder.version,
          scan,
          ...(amount === null ? {} : { payment: { amount, method } }),
          ...(handedTo === "" ? {} : { handedTo }),
        })
      );
    } catch (error) {
      throw new Error(
        problemsOf(
          error,
          { scan: "scan", amount: "amount", handedTo: "handedTo" },
          setProblems
        ),
        { cause: error }
      );
    }
    setOrder(await find(number).catch(none));
    const printed = await Promise.all(
      done.prints.map((print) =>
        printOf(
          bridge,
          print,
          printouts(term)[print.output]?.name ?? print.output
        )
      )
    );
    const said =
      done.status === "closed"
        ? `Teslim edildi, ${lower(term("workOrder"))} kapandı.`
        : `Teslim edildi; teslim edilmeyen ${lower(term("custody"))} var, ${lower(term("workOrder"))} açık.`;
    // What went to the printer is said too, a failure with its reason (audit N31).
    return [said, ...printed.map((result) => result.text)].join(" ");
  };
  return (
    <Card>
      <CardBody>
        <div className="hd-service-form" aria-label="Teslim">
          <div className="hd-service-fields">
            <Labelled
              label={`${term("workOrder")} no`}
              error={problems.number}
              isRequired
            >
              {(props) => (
                <Input
                  {...props}
                  value={number}
                  onChange={(event) => setNumber(event.target.value)}
                />
              )}
            </Labelled>
            <Labelled
              label="Okutulan etiket"
              hint={`${term("workOrder")}, ${lower(term("object"))} ya da ${lower(term("custody"))} etiketi`}
              error={problems.scan}
              isRequired
            >
              {(props) => (
                <Input
                  {...props}
                  value={scan}
                  onChange={(event) => setScan(event.target.value)}
                />
              )}
            </Labelled>
          </div>
          {order === null ? null : (
            <Card testId="delivery-order">
              <CardBody>
                <SectionHeader
                  title={[
                    order.workOrder.code,
                    order.object?.code,
                    order.object?.name,
                    order.customer,
                  ]
                    .filter(
                      (part): part is string =>
                        part !== undefined && part !== null && part !== ""
                    )
                    .join(" · ")}
                  size="sm"
                  as="h3"
                />
                <Text>
                  {`Tutar ${money(order.total)} · Kalan ${money(order.due)}${order.invoiced ? "" : " (fatura kesilmedi)"}`}
                </Text>
              </CardBody>
            </Card>
          )}
          <div className="hd-service-fields">
            <Labelled label="Tahsilat" error={problems.amount}>
              {(props) => (
                <MoneyInput
                  {...props}
                  minorDigits={2}
                  currency="TL"
                  value={amount}
                  onChange={setAmount}
                />
              )}
            </Labelled>
            <Labelled label="Ödeme şekli">
              {(props) => (
                <Select
                  id={props.id}
                  label="Ödeme şekli"
                  options={PAYMENT_METHODS}
                  value={method}
                  onChange={setMethod}
                  isDisabled={amount === null}
                />
              )}
            </Labelled>
            <Labelled label="Teslim alan" error={problems.handedTo}>
              {(props) => (
                <Input
                  {...props}
                  value={handedTo}
                  onChange={(event) => setHandedTo(event.target.value)}
                />
              )}
            </Labelled>
          </div>
          <div className="hd-service-actions">
            <Button
              variant={UIVariant.PRIMARY}
              onClick={() => reporter(setNotice)(deliver())}
            >
              Teslim et
            </Button>
          </div>
          <NoticeAlert notice={notice} testId="delivery-notice" />
        </div>
      </CardBody>
    </Card>
  );
};

/**
 * Kabul (`intake`, section 6.1): the intake wizard and the delivery, one screen (app-kit's page
 * with the choice in its toolbar); the work order the intake opened is opened from its last step
 * (`onOpenWorkOrder`).
 */
const Intake = ({
  bridge,
  modules = [],
  onOpenWorkOrder,
}: {
  readonly bridge: ServiceBridge;
  /** The program's modules (`service:layout`): with `vehicle` the identity is a plate. */
  readonly modules?: readonly string[];
  readonly onOpenWorkOrder?: (id: string) => void;
}): ReactElement => {
  const [mode, setMode] = useState<"intake" | "delivery">("intake");
  return (
    <Page
      title="Kabul ve teslim"
      layout="scroll"
      testId="intake-screen"
      toolbar={
        <SegmentedControl
          label="Kabul ya da teslim"
          value={mode}
          onChange={setMode}
          options={[
            { value: "intake", label: "Kabul" },
            { value: "delivery", label: "Teslim" },
          ]}
        />
      }
    >
      {mode === "intake" ? (
        <IntakeWizard
          bridge={bridge}
          modules={modules}
          onOpenWorkOrder={onOpenWorkOrder}
        />
      ) : (
        <Delivery bridge={bridge} />
      )}
    </Page>
  );
};

export { Intake };
