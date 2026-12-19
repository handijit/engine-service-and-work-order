import type { WizardStep } from "@handijitcom/app-kit/react";
import { inSentence } from "@handijitcom/engine-service-and-work-order";
import type { ServiceIntake } from "@handijitcom/engine-service-and-work-order";
import { isImei } from "@handijitcom/tr";
import {
  Alert,
  Field,
  FormGrid,
  FormGridItem,
  Input,
  Select,
} from "@handijitcom/ui";
import type { ReactNode } from "react";
import { useEffect, useState } from "react";

import { fieldError, readSetting, sayError, useService } from "../kit";
import type { Page } from "../kit";
import type { DeferredLine } from "./deferred-work";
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
  readonly openWorkOrders: readonly unknown[];
  /** The work its customer put off, still open. */
  readonly deferred: readonly DeferredLine[];
  /** Its longest-running support period (a program with `warranty`); null without one. */
  readonly support?: IntakeSupport | null;
};

/** The first step of every intake: the object found by its code, or registered with its owner. */
type IntakeObject = {
  readonly code: string;
  readonly found: FoundObject | null;
  /** The owner as typed for a new object (the summary names them). */
  readonly owner: { readonly name: string; readonly phone: string };
  /** The wizard's first step. */
  readonly step: WizardStep;
};

/**
 * The intake's first step (Araç kabul, Cihaz kabul, Takım kabul): the plate or code typed or
 * scanned finds the object (`intake.start`); an unknown one is registered on the spot with its
 * owner (a phone that finds a customer takes that customer), a vehicle with its make and model,
 * another object with its type. `notice` adds what a program says of the found object (a tyre
 * hotel: the sets it keeps).
 */
const useIntakeObject = (
  intake: ServiceIntake,
  initialCode: string | undefined,
  {
    isLocked,
    notice,
  }: {
    /** The step's work is done (the record is open): its fields only show. */
    readonly isLocked: boolean;
    readonly notice?: (found: FoundObject) => ReactNode;
  }
): IntakeObject => {
  const { call, term, lower } = useService();
  const [code, setCode] = useState(initialCode ?? "");
  const [found, setFound] = useState<FoundObject | null>(null);
  const [isUnknown, setUnknown] = useState(false);
  const [owner, setOwner] = useState({ name: "", phone: "" });
  const [card, setCard] = useState({ make: "", model: "", name: "" });
  const [objectTypes, setObjectTypes] = useState<
    readonly { value: string; label: string }[]
  >([]);
  const [objectType, setObjectType] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (intake.isVehicle || !isUnknown) return;
    void Promise.all([
      call<Page<{ id: string; name: string; code: string }>>(
        "asset.type:list",
        { limit: 100 }
      ),
      readSetting<readonly string[]>(call, "asset.imeiTypes"),
    ]).then(
      ([page, imeiTypes]) => {
        setObjectTypes(
          page.rows.map((row) => ({ value: row.id, label: row.name }))
        );
        // One type, or the first type an IMEI names (a phone): chosen for the user.
        const chosen =
          page.rows.length === 1
            ? page.rows[0]
            : isImei(code)
              ? page.rows.find((row) => (imeiTypes ?? []).includes(row.code))
              : undefined;
        if (chosen !== undefined) setObjectType(chosen.id);
      },
      () => setObjectTypes([])
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the code as the step turns to registering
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
    if (isLocked) return null;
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
        return `Bu ${inSentence(intake.codeLabel)} kayıtlı değil. Sahibinin adını ve telefonunu yazıp İleri'ye basın.`;
      }
      setUnknown(false);
      setFound(first);
      return null;
    } catch (cause) {
      setError(cause);
      return sayError(cause);
    }
  };

  const text = (
    label: string,
    value: string,
    onChange: (value: string) => void,
    props: { readonly type?: string; readonly placeholder?: string } = {}
  ): ReactNode => (
    <Field label={label}>
      {(field) => (
        <Input
          {...field}
          {...props}
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  );

  const step: WizardStep = {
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
            error={fieldError(error, "code") ?? fieldError(error, "plate")}
          >
            {(props) => (
              <Input
                {...props}
                autoFocus
                autoComplete="off"
                placeholder={intake.codePlaceholder}
                value={code}
                readOnly={isLocked}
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
              {found.deferred.length > 0
                ? ` · ertelenen iş var (${String(found.deferred.length)})`
                : ""}
            </Alert>
          </FormGridItem>
        )}
        {found === null || notice === undefined ? null : notice(found)}
        {isUnknown ? (
          <>
            <FormGridItem span={6}>
              {text("Sahibinin adı", owner.name, (name) =>
                setOwner({ ...owner, name })
              )}
            </FormGridItem>
            <FormGridItem span={6}>
              {text(
                "Telefon",
                owner.phone,
                (phone) => setOwner({ ...owner, phone }),
                { type: "tel", placeholder: "0532 123 45 67" }
              )}
            </FormGridItem>
            {intake.isVehicle ? (
              <>
                <FormGridItem span={6}>
                  {text("Marka", card.make, (make) =>
                    setCard({ ...card, make })
                  )}
                </FormGridItem>
                <FormGridItem span={6}>
                  {text("Model", card.model, (model) =>
                    setCard({ ...card, model })
                  )}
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
                  {text("Marka ve model", card.name, (name) =>
                    setCard({ ...card, name })
                  )}
                </FormGridItem>
              </>
            )}
          </>
        ) : null}
      </FormGrid>
    ),
  };
  return { code, found, owner, step };
};

export type { FoundObject, IntakeObject };
export { useIntakeObject };
