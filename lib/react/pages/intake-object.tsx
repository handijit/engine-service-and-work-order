import { DuplicateNotice, useNavigation } from "@handijitcom/app-kit/react";
import { inSentence } from "@handijitcom/engine-service-and-work-order";
import type { ServiceIntake } from "@handijitcom/engine-service-and-work-order";
import { isImei, isLicensePlate } from "@handijitcom/tr";
import {
  Alert,
  Field,
  formatDate,
  formatPhone,
  Input,
  Select,
} from "@handijitcom/ui";
import type { KeyboardEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";

import { fieldError, readSetting, sayError, useLoad, useService } from "../kit";
import type { Load, Page } from "../kit";
import { typedPlate } from "../plate";
import type { ServiceRoute } from "../routes";
import { candidatesOf, useDuplicates } from "./duplicates";
import type { IntakeCell } from "./intake-cells";
import type { IntakeSupport } from "./support-period";

/** An object `intake.start` found by its code. */
type FoundObject = {
  readonly object: {
    readonly id: string;
    readonly code: string;
    readonly name: string | null;
    readonly owner: string | null;
  };
  readonly ownerName: string | null;
  /** The day of its last job; null for one never taken in. */
  readonly lastVisitOn: string | null;
  readonly openWorkOrders: readonly unknown[];
  /** Its longest-running support period (a program with `warranty`); null without one. */
  readonly support?: IntakeSupport | null;
};

/** The object of an intake: found by its code, or registered with its owner. */
type IntakeObject = {
  readonly found: FoundObject | null;
  /** Something was typed here. */
  readonly isTouched: boolean;
  /** The code, then a new object's owner and card: the first cells of the intake's form. */
  readonly cells: readonly IntakeCell[];
  /** What was found, said under the form's cells; null while nothing is. */
  readonly notices: ReactNode;
  /**
   * The object to take in, a new one registered first; or the sentence that says what is missing.
   * Asked again after a cut save it answers the same object: nothing is registered twice.
   */
  readonly resolve: () => Promise<FoundObject | string>;
  /** What the cells offer, for the page's `reads`. */
  readonly reads: readonly Load<unknown>[];
};

/** The next field of the form after this one. */
const focusAfter = (field: HTMLInputElement | null): void => {
  const fields = [
    ...(field
      ?.closest(".hd-service-cells")
      ?.querySelectorAll<HTMLElement>("input, button, textarea, select") ?? []),
  ];
  fields[fields.indexOf(field as HTMLElement) + 1]?.focus();
};

/** A new object's fields the intake cannot go on without. */
type Missing = { readonly owner?: string; readonly type?: string };

/**
 * An intake's object (Araç kabul, Cihaz kabul, Takım kabul; ux/oto-servis.md 1.5): the plate or code
 * typed or scanned finds the object as it is typed (`intake.start`); an unknown one is registered on
 * the same screen with its owner (a phone that finds a customer takes that customer), a vehicle with
 * its make and model, another object with its type. `notice` adds what a program says of the found
 * object (a tyre hotel: the sets it keeps).
 */
const useIntakeObject = (
  intake: ServiceIntake,
  initialCode: string | undefined,
  {
    isLocked,
    notice,
  }: {
    /** The record is open: the fields only show. */
    readonly isLocked: boolean;
    readonly notice?: (found: FoundObject) => ReactNode;
  }
): IntakeObject => {
  const { call, term, lower } = useService();
  const navigation = useNavigation<ServiceRoute>();
  const [code, setCode] = useState(initialCode ?? "");
  const [found, setFound] = useState<FoundObject | null>(null);
  const [isUnknown, setUnknown] = useState(false);
  const [owner, setOwner] = useState({ name: "", phone: "" });
  /** A customer found while the owner is typed and taken instead of a new one. */
  const [taken, setTaken] = useState<{ id: string; name: string } | null>(null);
  const [card, setCard] = useState({ make: "", model: "", name: "" });
  const [chosenType, setChosenType] = useState<string | null>(null);
  const [missing, setMissing] = useState<Missing>({});
  const [error, setError] = useState<unknown>(null);
  // The customer registered for an owner whose object was then refused: taken, not opened again.
  const registered = useRef<{ owner: string; account: string } | null>(null);

  const lookup = async (): Promise<FoundObject | undefined> =>
    (await call<{ objects: FoundObject[] }>("intake.start", { code }))
      .objects[0];
  const isWhole = (): boolean =>
    intake.isVehicle ? isLicensePlate(code) : code.trim().length > 3;
  /** The code last looked for: one typed over an unknown one is looked for again. */
  const looked = useRef("");
  const take = (first: FoundObject | undefined): void => {
    looked.current = code;
    if (first !== undefined) {
      setUnknown(false);
      setFound(first);
    } else if (isWhole()) setUnknown(true);
  };

  // Tab right after the code waits for what it finds: the next field is the owner's name of an
  // unknown one, and no field opens behind the focus.
  const codeRef = useRef<HTMLInputElement>(null);
  const [left, setLeft] = useState(0);
  useEffect(() => {
    if (left > 0) focusAfter(codeRef.current);
  }, [left]);
  const leaveCode = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (
      event.key !== "Tab" ||
      event.shiftKey ||
      isLocked ||
      found !== null ||
      (isUnknown && looked.current === code) ||
      !isWhole()
    )
      return;
    event.preventDefault();
    lookup()
      .then(take, () => undefined)
      .finally(() => setLeft((value) => value + 1));
  };

  // The object named while its code is typed; a whole code nobody has opens the owner's fields.
  useEffect(() => {
    if (isLocked || found !== null || code.trim() === "") return;
    let isCurrent = true;
    const timer = setTimeout(() => {
      lookup().then(
        (first) => {
          if (isCurrent) take(first);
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
  }, [code]);

  const isTypeAsked = !intake.isVehicle && isUnknown;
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

  /** The owner's account: the one the phone finds, else a new one. */
  const accountOf = async (): Promise<string> => {
    if (taken !== null) return taken.id;
    const phone = owner.phone.trim();
    const key = `${owner.name.trim()}\n${phone}`;
    if (registered.current?.owner === key) return registered.current.account;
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
    registered.current = { owner: key, account };
    return account;
  };
  /** A new object and, unless its phone finds one, its owner. */
  const register = async (): Promise<void> => {
    const account = await accountOf();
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
          type,
          code,
          ...typed,
          status: "active",
          owner: account,
        }));
  };

  const resolve = async (): Promise<FoundObject | string> => {
    if (found !== null) return found;
    setError(null);
    setMissing({});
    if (code.trim() === "") return `${intake.codeLabel} yazın ya da okutun.`;
    try {
      const known = await lookup();
      if (known !== undefined) {
        setUnknown(false);
        setFound(known);
        // Accepted before it was seen: what waits for an answer is shown first.
        return known.support?.isActive === true
          ? `${term("object")} kayıtlı: destek süresine bakıp yeniden onaylayın.`
          : known;
      }
      setUnknown(true);
      if (
        taken === null &&
        owner.name.trim() === "" &&
        owner.phone.trim() === ""
      ) {
        setMissing({ owner: "Ad ya da telefon yazın." });
        return `Bu ${inSentence(intake.codeLabel)} kayıtlı değil. Müşterinin adını ya da telefonunu yazın.`;
      }
      if (!intake.isVehicle && type === null) {
        setMissing({ type: "Seçin." });
        return `${term("objectType")} seçin.`;
      }
      await register();
      const saved = (await lookup()) as FoundObject;
      setUnknown(false);
      setFound(saved);
      return saved;
    } catch (cause) {
      setError(cause);
      return sayError(cause);
    }
  };

  const text = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    props: { readonly type?: string; readonly placeholder?: string } = {},
    problem?: string
  ): IntakeCell => ({
    key: label,
    node: (
      <Field label={label} error={problem}>
        {(field) => (
          <Input
            {...field}
            {...props}
            value={value}
            onChange={(event) => {
              setMissing({});
              onChange(event.target.value);
            }}
          />
        )}
      </Field>
    ),
  });

  const isNew = isUnknown && found === null;
  const twins = useDuplicates(owner.name, owner.phone, isNew && taken === null);
  /** Typed anew, the owner is somebody else's again. */
  const typeOwner = (next: typeof owner): void => {
    setTaken(null);
    setOwner(next);
  };
  // Beside a tyre set's own brand the vehicle's is named as the vehicle's.
  const isWithSet = intake.receives === "tyre-set";
  const cells: readonly IntakeCell[] = [
    {
      key: "code",
      node: (
        <Field
          label={intake.codeLabel}
          isRequired
          error={fieldError(error, "code") ?? fieldError(error, "plate")}
        >
          {(props) => (
            <Input
              {...props}
              ref={codeRef}
              onKeyDown={leaveCode}
              autoFocus
              autoComplete="off"
              placeholder={intake.codePlaceholder}
              value={code}
              readOnly={isLocked}
              onChange={({ target }) => {
                if (intake.isVehicle) {
                  const next = typedPlate(
                    target.value,
                    target.selectionStart ?? target.value.length
                  );
                  // Written before React does, so the caret is not sent to the end.
                  target.value = next.text;
                  target.setSelectionRange(next.caret, next.caret);
                }
                if (target.value === code) return;
                setCode(target.value);
                setFound(null);
                setError(null);
              }}
            />
          )}
        </Field>
      ),
    },
    ...(isNew
      ? [
          text(
            "Sahibinin adı",
            owner.name,
            (name) => typeOwner({ ...owner, name }),
            {},
            missing.owner
          ),
          text(
            "Telefon",
            owner.phone,
            (phone) => typeOwner({ ...owner, phone }),
            { type: "tel", placeholder: "0532 123 45 67" }
          ),
          ...(intake.isVehicle
            ? [
                text(isWithSet ? "Araç markası" : "Marka", card.make, (make) =>
                  setCard({ ...card, make })
                ),
                text(isWithSet ? "Araç modeli" : "Model", card.model, (model) =>
                  setCard({ ...card, model })
                ),
              ]
            : [
                {
                  key: "type",
                  node: (
                    <Field
                      label={term("objectType")}
                      isRequired
                      error={missing.type}
                    >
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
                          onChange={(next) => {
                            setMissing({});
                            setChosenType(next);
                          }}
                        />
                      )}
                    </Field>
                  ),
                },
                text("Marka ve model", card.name, (name) =>
                  setCard({ ...card, name })
                ),
              ]),
        ]
      : []),
  ];
  const notices =
    found === null ? (
      // Nothing to say, no empty row between the fields.
      isNew && (taken !== null || twins.length > 0) ? (
        <div className="hd-service-wide">
          {taken === null ? (
            <DuplicateNotice
              candidates={candidatesOf(twins)}
              onOpen={(id) => navigation.navigate({ view: "customer", id })}
              onUse={(id) => {
                const row = twins.find((each) => each.id === id);
                if (row === undefined) return;
                setTaken({ id, name: row.name });
                setOwner({
                  name: row.name,
                  phone: row.phone === null ? "" : formatPhone(row.phone),
                });
              }}
              testId="intake-duplicates"
            />
          ) : (
            <Alert tone="info">{`Kayıtlı müşteri: ${taken.name}`}</Alert>
          )}
        </div>
      ) : null
    ) : (
      <>
        <div className="hd-service-wide">
          <Alert tone="info">
            {[
              found.object.code,
              found.object.name,
              found.ownerName,
              found.lastVisitOn === null
                ? null
                : `son geliş ${formatDate(found.lastVisitOn)}`,
              found.openWorkOrders.length > 0
                ? `açık ${lower("workOrder")} var (${String(found.openWorkOrders.length)})`
                : null,
            ]
              .filter(Boolean)
              .join(" · ")}
          </Alert>
        </div>
        {notice?.(found)}
      </>
    );
  return {
    found,
    isTouched:
      code !== (initialCode ?? "") ||
      [...Object.values(owner), ...Object.values(card)].some(Boolean),
    cells,
    notices,
    reads: [typesRead],
    resolve,
  };
};

export type { FoundObject, IntakeObject };
export { useIntakeObject };
