import { clearFields, fillFields } from "@handijitcom/app-kit";
import { useNavigation } from "@handijitcom/app-kit/react";
import type { ServiceIntake } from "@handijitcom/engine-service-and-work-order";
import { isImei, isLicensePlate } from "@handijitcom/tr";
import {
  Alert,
  Button,
  Field,
  formatDate,
  formatMoney,
  Select,
  UISize,
  UIVariant,
} from "@handijitcom/ui";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import {
  fieldError,
  readSetting,
  sayError,
  sentenceOf,
  useLoad,
  useService,
} from "../kit";
import type { Load, Page } from "../kit";
import { typedPlate } from "../plate";
import type { ServiceRoute } from "../routes";
import { objectLead, objectText, phoneText } from "../views";
import type { IntakeCell } from "./intake-cells";
import { KnownField, useKnown } from "./known";
import type { KnownCustomer } from "./known";
import type { IntakeSupport } from "./support-period";

/** An object `intake.start` found by its code. */
type FoundObject = {
  readonly object: {
    readonly id: string;
    readonly code: string;
    readonly name: string | null;
    readonly owner: string | null;
    /** Its object type, by id. */
    readonly type: string;
  };
  readonly make: string | null;
  readonly model: string | null;
  /** Its last reading: said, never written into the form. */
  readonly meter: { readonly value: number; readonly unit: string } | null;
  readonly ownerName: string | null;
  readonly ownerPhone: string | null;
  /** The day of its last job; null for one never taken in. */
  readonly lastVisitOn: string | null;
  readonly openWorkOrders: readonly {
    readonly id: string;
    readonly code: string;
  }[];
  /** What its owner owes today, in kuruş. */
  readonly debt: number;
  /** Its longest-running support period (a program with `warranty`); null without one. */
  readonly support?: IntakeSupport | null;
};

/** An object and its owner as the form says them. */
type TypedCard = {
  readonly code: string;
  readonly isVehicle: boolean;
  readonly make: string;
  readonly model: string;
  readonly name: string;
  readonly type?: string;
  readonly owner: {
    readonly name: string;
    readonly phone: string;
    readonly account?: string;
  };
};
/** What the write takes in: an object on record with what is typed beside it, or a new one. */
type TakenObject = {
  readonly object?: string;
  readonly found?: FoundObject;
  readonly card: TypedCard;
};

/** The object of an intake: found by its code, or typed with its owner. */
type IntakeObject = {
  readonly found: FoundObject | null;
  /** Something was typed here. */
  readonly isTouched: boolean;
  /** The code, then a new object's owner and card: the first cells of the intake's form. */
  readonly cells: readonly IntakeCell[];
  /** What was found, said under the form's cells; null while nothing is. */
  readonly notices: ReactNode;
  /**
   * The object to take in, or the sentence that says what is missing. Nothing is written here: a
   * new object and its owner are registered by the write that takes the object in.
   */
  readonly resolve: () => Promise<TakenObject | string>;
  /** The write's refusal, said on the field it belongs to. */
  readonly refuse: (cause: unknown) => void;
  /** What the cells offer, for the page's `reads`. */
  readonly reads: readonly Load<unknown>[];
};

/** What the intake cannot go on without. */
type Missing = {
  readonly owner?: string;
  readonly type?: string;
  readonly object?: string;
};

/** A customer's own object as it is offered. */
type OwnObject = {
  readonly id: string;
  readonly code: string;
  readonly name: string;
};
/** The choice of one not registered yet. */
const NEW_OBJECT = "new";

/** The texts of the object and its owner. */
type Values = {
  readonly code: string;
  readonly make: string;
  readonly model: string;
  /** Another object's make and model in one ("Samsung A54"). */
  readonly kind: string;
  readonly name: string;
  readonly phone: string;
};
const BLANK: Values = {
  code: "",
  make: "",
  model: "",
  kind: "",
  name: "",
  phone: "",
};

/** The form as it stands: its texts, the records chosen for it and what each of them wrote. */
type Form = {
  readonly values: Values;
  readonly found: FoundObject | null;
  readonly ofObject: Partial<Values>;
  /** The customer on record; `isOwner` when the object brought them. */
  readonly customer: { readonly id: string; readonly isOwner: boolean } | null;
  readonly ofCustomer: Partial<Values>;
  /** The chosen customer's objects when there are several, and which of them came. */
  readonly own: readonly OwnObject[];
  readonly picked: string | null;
};
const EMPTY: Form = {
  values: BLANK,
  found: null,
  ofObject: {},
  customer: null,
  ofCustomer: {},
  own: [],
  picked: null,
};

/** The form with an object on record in it; its owner too, unless another customer is said. */
const withObject = (
  form: Form,
  found: FoundObject,
  field?: keyof Values
): Form => {
  const { object, ownerName, ownerPhone } = found;
  const card = fillFields(
    form.values,
    {
      code: object.code,
      make: found.make ?? "",
      model: found.model ?? "",
      kind: object.name ?? "",
    },
    { filled: form.ofObject, ...(field === undefined ? {} : { field }) }
  );
  const filled = {
    ...form,
    values: card.values,
    ofObject: card.filled,
    found,
  };
  if (
    object.owner === null ||
    (form.customer !== null &&
      !form.customer.isOwner &&
      form.customer.id !== object.owner)
  )
    return filled;
  const owner = fillFields(
    card.values,
    {
      name: ownerName ?? "",
      phone: phoneText(ownerPhone),
    },
    { filled: form.ofCustomer }
  );
  // Somebody else's name was typed: it stays, and is asked about when the intake is accepted.
  if (owner.kept.includes("name")) return filled;
  return {
    ...filled,
    values: owner.values,
    ofCustomer: owner.filled,
    customer:
      form.customer?.isOwner === false
        ? form.customer
        : { id: object.owner, isOwner: true },
  };
};

/** The form without the customer chosen for it: what was typed by hand stays. */
const withoutCustomer = (form: Form): Form => ({
  ...form,
  values: clearFields(form.values, form.ofCustomer),
  customer: null,
  ofCustomer: {},
  own: [],
  picked: null,
});

/** The form without the object chosen for it, and without the owner it brought. */
const withoutObject = (form: Form): Form => {
  const rest = {
    ...form,
    values: clearFields(form.values, form.ofObject),
    found: null,
    ofObject: {},
    picked: null,
  };
  return form.customer?.isOwner === true ? withoutCustomer(rest) : rest;
};

/**
 * The form with its code being put right: the owner and the card stay, until the new code turns out
 * to be another object's.
 */
const withCodeCorrected = (form: Form): Form => ({
  ...form,
  found: null,
  picked: null,
});

/** The form with a customer on record in it. */
const withCustomer = (
  form: Form,
  { value, name, phone }: KnownCustomer,
  field?: keyof Values
): Form => {
  const { values, filled, kept } = fillFields(
    form.values,
    { name, phone },
    { filled: form.ofCustomer, ...(field === undefined ? {} : { field }) }
  );
  return {
    ...form,
    values,
    ofCustomer: filled,
    // Another name was typed by hand: whose the number is gets asked when the intake is accepted.
    customer: kept.includes("name") ? null : { id: value, isOwner: false },
  };
};

/**
 * An intake's object and its owner (Araç kabul, Cihaz kabul, Takım kabul; ux/oto-servis.md 1.5):
 * each field is typed in and picked from the records. A plate, typed whole or picked, fills in the
 * vehicle and its owner; a customer fills in their name and phone, and their vehicle when they have
 * one, of several it is chosen. What was typed by hand is never written over, a choice is taken
 * back with one press, and what is not on record is registered by the write that takes the object
 * in. Started from a customer's or a vehicle's page the form comes with it. `notice` adds what a
 * program says of the found object (a tyre hotel: the sets it keeps).
 */
const useIntakeObject = (
  intake: ServiceIntake,
  {
    code: initialCode = "",
    object: initialObject,
    customer: initialCustomer,
  }: {
    readonly code: string | undefined;
    readonly object: string | undefined;
    /** The customer it was started from. */
    readonly customer: string | undefined;
  },
  {
    isLocked,
    isCorrection = false,
    notice,
  }: {
    /** The record is open: the fields only show. */
    readonly isLocked: boolean;
    /** A record kept wrong is put right: a plate typed again leaves the owner as it is. */
    readonly isCorrection?: boolean;
    readonly notice?: (found: FoundObject) => ReactNode;
  }
): IntakeObject => {
  const { call, term, lower } = useService();
  const known = useKnown();
  const navigation = useNavigation<ServiceRoute>();
  const [form, setForm] = useState<Form>(() => ({
    ...EMPTY,
    values: { ...BLANK, code: initialCode },
  }));
  const { values, found, customer, own, picked } = form;
  const { code } = values;
  /** The form of now, for an answer that comes later. */
  const newest = useRef(form);
  useEffect(() => {
    newest.current = form;
  }, [form]);
  /** A record was chosen here by hand: there is something to lose. */
  const [isChosen, setChosen] = useState(false);
  /** The code as it was when its field was left. */
  const [leftCode, setLeftCode] = useState<string | null>(null);
  const [chosenType, setChosenType] = useState<string | null>(null);
  const [missing, setMissing] = useState<Missing>({});
  const [error, setError] = useState<unknown>(null);
  const change = (next: (form: Form) => Form): void => {
    setMissing({});
    setError(null);
    setForm(next);
  };

  const lookup = async (
    looked: string,
    object?: string
  ): Promise<FoundObject | undefined> =>
    (
      await call<{ objects: FoundObject[] }>("intake.start", {
        // A device whose number is gone is asked for by itself.
        code: looked.trim() === "" ? "-" : looked,
        ...(object === undefined ? {} : { object }),
      })
    ).objects[0];
  /** The object opened from its own page is that one, whatever its number. */
  const meant = (looked: string): string | undefined =>
    looked === initialCode ? initialObject : undefined;

  const pickObject = async (
    id: string,
    shown: string,
    field?: keyof Values
  ): Promise<void> => {
    try {
      const first = await lookup(shown, id);
      if (first !== undefined)
        change((now) => ({ ...withObject(now, first, field), picked: id }));
    } catch (cause) {
      setError(cause);
    }
  };
  const pickCustomer = async (
    row: KnownCustomer,
    field?: keyof Values
  ): Promise<void> => {
    change((now) => ({
      ...withCustomer(now, row, field),
      own: [],
      picked: null,
    }));
    const { found: before, values: typed } = newest.current;
    // The vehicle is said already: whose it is gets asked when it is another's.
    if (before !== null || typed.code.trim() !== "") return;
    try {
      const { rows } = await call<Page<OwnObject>>("workorder.view.objects", {
        owner: row.value,
        limit: 1000,
      });
      const [only, ...others] = rows;
      if (only === undefined) return;
      if (others.length === 0) await pickObject(only.id, only.code);
      else
        setForm((now) =>
          now.customer?.id === row.value && now.found === null
            ? { ...now, own: rows }
            : now
        );
    } catch (cause) {
      setError(cause);
    }
  };

  /** The customer it was started from is in the form: what the user makes of it after that stays. */
  const isStarted = useRef(false);
  const startRead = useLoad(async () => {
    // A tab that comes on view reads again.
    if (initialCustomer !== undefined && !isStarted.current) {
      const account = await call<{ name: string; phone: string | null }>(
        "party.account:get",
        initialCustomer
      );
      isStarted.current = true;
      await pickCustomer({
        value: initialCustomer,
        label: account.name,
        name: account.name,
        phone: phoneText(account.phone),
      });
    }
    return true;
  }, [initialCustomer]);

  // A code typed whole finds its object: nothing has to be picked.
  useEffect(() => {
    if (isLocked || found !== null || code.trim() === "") return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      lookup(code, meant(code)).then(
        (first) => {
          if (isCurrent && first !== undefined)
            setForm((now) => withObject(now, first));
        },
        // Said when the intake is accepted: typing is never interrupted.
        () => undefined
      );
    }, 300);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per code typed
  }, [code, found === null]);

  const isTypeAsked = !intake.isVehicle;
  const typesRead = useLoad(
    () =>
      isTypeAsked
        ? Promise.all([
            call<Page<{ id: string; name: string; code: string }>>(
              "asset.type:list",
              { limit: 100 }
            ),
            readSetting<readonly string[]>(call, "asset.imeiTypes"),
          ])
        : Promise.resolve(null),
    [isTypeAsked]
  );
  const [typePage, imei] = typesRead.data ?? [null, null];
  const types = typePage?.rows ?? [];
  const imeiTypes = imei ?? [];
  // One type, or the first type an IMEI names (a phone): chosen for the user.
  const type =
    found?.object.type ??
    chosenType ??
    (types.length === 1
      ? types[0]
      : isImei(code)
        ? // In the setting's order; the list comes by name.
          imeiTypes
            .map((imei) => types.find((row) => row.code === imei))
            .find((row) => row !== undefined)
        : undefined
    )?.id ??
    null;

  /** An IMEI that does not add up is said at once and taken all the same. */
  const digits = code.replace(/[\s-]/g, "");
  const typeCode = types.find((row) => row.id === type)?.code;
  const isImeiDoubted =
    found === null &&
    /^\d{14,17}$/.test(digits) &&
    !isImei(digits) &&
    (typeCode === undefined
      ? imeiTypes.length > 0
      : imeiTypes.includes(typeCode));

  /** Begun as a plate of here and not one: said once the field is left, and taken all the same. */
  const isPlateDoubted =
    intake.isVehicle &&
    found === null &&
    leftCode === code &&
    /^(0[1-9]|[1-7]\d|8[01])[\s-]*\p{L}/u.test(code.trim()) &&
    !isLicensePlate(code);

  const card: TypedCard = {
    code,
    isVehicle: intake.isVehicle,
    make: values.make,
    model: values.model,
    name: values.kind,
    ...(type === null ? {} : { type }),
    owner: {
      name: values.name,
      phone: values.phone,
      ...(customer === null ? {} : { account: customer.id }),
    },
  };
  const isNobody = values.name.trim() === "" && values.phone.trim() === "";
  const resolve = async (): Promise<TakenObject | string> => {
    setError(null);
    setMissing({});
    if (own.length > 0 && picked === null && found === null) {
      setMissing({ object: "Seçin." });
      return `${term("object")} seçin.`;
    }
    if (intake.isVehicle && code.trim() === "")
      return `${intake.codeLabel} yazın ya da okutun.`;
    let object = found;
    if (object === null && code.trim() !== "")
      try {
        object = (await lookup(code, meant(code))) ?? null;
        if (object !== null) {
          const first = object;
          setForm((now) => withObject(now, first));
          // Accepted before it was seen: what waits for an answer is shown first.
          if (first.support?.isActive === true)
            return `${term("object")} kayıtlı: destek süresine bakıp yeniden onaylayın.`;
        }
      } catch (cause) {
        setError(cause);
        return sayError(cause);
      }
    if (isNobody && (object?.object.owner ?? null) === null) {
      setMissing({ owner: "Ad ya da telefon yazın." });
      return "Müşterinin adını ya da telefonunu yazın.";
    }
    if (!intake.isVehicle && object === null && type === null) {
      setMissing({ type: "Seçin." });
      return `${term("objectType")} seçin.`;
    }
    return object === null
      ? { card }
      : { object: object.object.id, found: object, card };
  };

  // One of the customer's own says its code itself.
  const isCodeAsked = own.length === 0 || picked === NEW_OBJECT;
  // Beside a tyre set's own brand the vehicle's is named as the vehicle's.
  const isWithSet = intake.receives === "tyre-set";
  const set = (key: keyof Values, text: string): void =>
    change((now) => ({ ...now, values: { ...now.values, [key]: text } }));
  const newCustomer = (text: string): string => `Yeni müşteri: ${text}`;
  const isOther =
    found !== null &&
    found.object.owner !== null &&
    customer?.id !== found.object.owner &&
    values.name.trim() !== "";
  const clearCustomer =
    customer === null || isLocked
      ? undefined
      : (): void => change(withoutCustomer);

  const chooser: IntakeCell = {
    key: "own",
    node: (
      <Field label={term("object")} isRequired error={missing.object}>
        {(props) => (
          <Select<string>
            {...props}
            label={term("object")}
            placeholder="Seçin"
            options={[
              ...own.map((row) => ({
                value: row.id,
                label: objectText({
                  objectCode: row.code,
                  objectName: row.name,
                }),
              })),
              { value: NEW_OBJECT, label: `Yeni ${lower("object")}` },
            ]}
            value={picked}
            isDisabled={isLocked}
            onChange={(value) => {
              const row = own.find((each) => each.id === value);
              setChosen(true);
              change((now) => ({
                ...withoutObject(now),
                // The customer they are the vehicles of stays.
                customer: now.customer,
                own: now.own,
                picked: row === undefined ? NEW_OBJECT : row.id,
              }));
              if (row !== undefined) void pickObject(row.id, row.code);
            }}
          />
        )}
      </Field>
    ),
  };
  /** What the one found is known by: its number, else its name. */
  const foundLead =
    found === null
      ? ""
      : objectLead(found.object.code, found.object.name ?? "");
  const codeCell: IntakeCell = {
    key: "code",
    node: (
      <KnownField
        label={intake.codeLabel}
        isRequired={intake.isVehicle}
        error={fieldError(error, "code") ?? fieldError(error, "plate")}
        hint={
          isImeiDoubted
            ? "Bu IMEI yanlış görünüyor; *#06# ile bakın. Böyle de kaydedebilirsiniz."
            : isPlateDoubted
              ? "Plakayı kontrol edin."
              : undefined
        }
        autoFocus
        placeholder={intake.codePlaceholder}
        value={code}
        isReadOnly={isLocked}
        search={(text) => known.objects(text)}
        newLabel={(text) => `Yeni ${lower("object")}: ${text}`}
        onChange={(text, { target }) => {
          let typed = text;
          if (intake.isVehicle) {
            const next = typedPlate(text, target.selectionStart ?? text.length);
            // Written before React does, so the caret is not sent to the end.
            target.value = next.text;
            target.setSelectionRange(next.caret, next.caret);
            typed = next.text;
          }
          if (typed === code) return;
          change((now) => {
            const rest =
              now.found === null
                ? now
                : isCorrection
                  ? withCodeCorrected(now)
                  : withoutObject(now);
            return { ...rest, values: { ...rest.values, code: typed } };
          });
        }}
        onPick={({ value, label }) => {
          setChosen(true);
          void pickObject(value, label, "code");
        }}
        onClear={
          found === null || isLocked ? undefined : () => change(withoutObject)
        }
        onLeave={() => setLeftCode(code)}
        testId="intake-code"
      />
    ),
  };
  const word = (
    key: "make" | "model" | "kind",
    label: string,
    search: (text: string) => ReturnType<ReturnType<typeof known.words>>
  ): IntakeCell => ({
    key,
    node: (
      <KnownField
        label={label}
        value={values[key]}
        isReadOnly={isLocked}
        search={search}
        onChange={(text) => set(key, text)}
        onPick={(option) => set(key, option.label)}
      />
    ),
  });
  const cells: readonly IntakeCell[] = [
    ...(own.length === 0 ? [] : [chooser]),
    ...(isCodeAsked ? [codeCell] : []),
    {
      key: "owner",
      node: (
        <KnownField<KnownCustomer>
          label="Sahibinin adı"
          error={missing.owner}
          hint={
            isOther
              ? `${foundLead} ${found.ownerName ?? ""} adına kayıtlı.`
              : undefined
          }
          value={values.name}
          isReadOnly={isLocked}
          search={known.customers}
          newLabel={newCustomer}
          onChange={(text) =>
            change((now) => {
              // Typed anew, it is somebody else's again: what the last one filled in goes.
              const rest = now.customer === null ? now : withoutCustomer(now);
              return { ...rest, values: { ...rest.values, name: text } };
            })
          }
          onPick={(row) => {
            setChosen(true);
            void pickCustomer(row, "name");
          }}
          onClear={clearCustomer}
          testId="intake-owner"
        />
      ),
    },
    {
      key: "phone",
      node: (
        <KnownField<KnownCustomer>
          label="Telefon"
          type="tel"
          placeholder="0532 123 45 67"
          error={fieldError(error, "phone") ?? undefined}
          value={values.phone}
          isReadOnly={isLocked}
          search={known.customers}
          newLabel={newCustomer}
          // A chosen customer's number may be corrected: it is asked about when it is accepted.
          onChange={(text) => set("phone", text)}
          onPick={(row) => {
            setChosen(true);
            void pickCustomer(row, "phone");
          }}
          testId="intake-phone"
        />
      ),
    },
    ...(intake.isVehicle
      ? [
          word(
            "make",
            isWithSet ? "Araç markası" : "Marka",
            known.words("make")
          ),
          word(
            "model",
            isWithSet ? "Araç modeli" : "Model",
            known.words("model", { make: values.make })
          ),
        ]
      : [
          {
            key: "type",
            node: (
              <Field label={term("objectType")} isRequired error={missing.type}>
                {(props) => (
                  <Select<string>
                    {...props}
                    label={term("objectType")}
                    placeholder="Seçin"
                    options={types.map((row) => ({
                      value: row.id,
                      label: row.name,
                    }))}
                    value={type}
                    // One on record is what it is.
                    isDisabled={isLocked || found !== null}
                    onChange={(next) => {
                      setMissing({});
                      setChosenType(next);
                    }}
                  />
                )}
              </Field>
            ),
          },
          word(
            "kind",
            "Marka ve model",
            known.words("name", type === null ? {} : { type })
          ),
        ]),
  ];
  const facts =
    found === null
      ? []
      : [
          found.lastVisitOn === null
            ? null
            : `son geliş ${formatDate(found.lastVisitOn)}`,
          found.meter === null
            ? null
            : `son ${found.meter.value.toLocaleString("tr-TR")} ${found.meter.unit}`,
          found.debt > 0
            ? `${found.ownerName ?? ""} borcu ${formatMoney(found.debt)}`
            : null,
        ].filter((fact) => fact !== null);
  const notices =
    found === null ? null : (
      <>
        <div className="hd-service-wide">
          <Alert tone="info">
            {[`${foundLead || term("object")} kayıtlı`, ...facts].join(" · ")}
            {isLocked
              ? null
              : found.openWorkOrders.map(({ id, code: jobCode }) => (
                  <div key={id}>
                    {`Bitmemiş ${lower("workOrder")} var: ${jobCode} `}
                    <Button
                      type="button"
                      variant={UIVariant.SECONDARY}
                      size={UISize.SMALL}
                      onClick={() =>
                        navigation.navigate({ view: "work-order", id })
                      }
                    >
                      {`${sentenceOf(lower("workOrder.dat"))} git`}
                    </Button>
                  </div>
                ))}
          </Alert>
        </div>
        {notice?.(found)}
      </>
    );
  const filled = { ...form.ofObject, ...form.ofCustomer };
  return {
    found,
    isTouched:
      isChosen ||
      // What came with a record or with the page is not typed here.
      (Object.keys(values) as (keyof Values)[]).some(
        (key) =>
          values[key] !== "" &&
          values[key] !== filled[key] &&
          !(key === "code" && values.code === initialCode)
      ),
    cells,
    notices,
    reads: [typesRead, startRead],
    resolve,
    refuse: setError,
  };
};

export type { FoundObject, IntakeObject, TakenObject };
export { useIntakeObject };
