import { Alert, Badge, Button } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useCallback, useEffect, useState } from "react";

import type { ServiceBridge } from "./bridge";
import { operationInvoke, recordOf, rowsOf, valueOf } from "./bridge";
import { lower, useTerm } from "./terms";

/** A plan rule of the object (`asset.plan`). */
type Plan = {
  readonly id: string;
  readonly name: string;
  readonly due_on: string | null;
  readonly days_left: number | null;
};

/** A plan the sector suggests (`asset.plan.suggest`, section 8 `planDefaults`). */
type Suggestion = {
  readonly name: string;
  readonly interval_unit: "month" | "day" | null;
  readonly interval_every: number | null;
  readonly meter_every: number | null;
  readonly reminder_days: number;
  readonly label: string;
};

const UNIT: Readonly<Record<string, string>> = { month: "ay", day: "gün" };

/** "12 ay / 10.000 km": the suggestion's interval as the user reads it. */
const intervalOf = (suggestion: Suggestion): string =>
  [
    suggestion.interval_every === null || suggestion.interval_unit === null
      ? null
      : `${String(suggestion.interval_every)} ${UNIT[suggestion.interval_unit] as string}`,
    suggestion.meter_every === null
      ? null
      : `${suggestion.meter_every.toLocaleString("tr-TR")} km`,
  ]
    .filter((part) => part !== null)
    .join(" / ");

/**
 * The object's plans (section 6.1 `objects`, the Plan tab): its plan rules with their next day,
 * and the sector's suggestions it has not taken yet (K7: marked "öneri"), each added as the
 * object's plan rule with one key.
 */
const ObjectPlans = ({
  bridge,
  object,
}: {
  readonly bridge: ServiceBridge;
  readonly object: string;
}): ReactElement => {
  const term = useTerm();
  const [plans, setPlans] = useState<readonly Plan[]>([]);
  const [suggestions, setSuggestions] = useState<readonly Suggestion[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(() => {
    const read = operationInvoke(bridge);
    void Promise.all([
      rowsOf<Plan>(
        read("asset.plan:list", { filters: { object: [object] }, limit: 100 })
      ),
      valueOf<Suggestion[]>(read("asset.plan.suggest", { object })),
    ]).then(
      ([rows, suggested]) => {
        setPlans(rows);
        setSuggestions(suggested);
      },
      (error: Error) => setNotice(error.message)
    );
  }, [bridge, object]);
  useEffect(load, [load]);
  const take = (suggestion: Suggestion): void => {
    void recordOf(
      operationInvoke(bridge)("asset.plan:save", {
        object,
        name: suggestion.name,
        interval_unit: suggestion.interval_unit,
        interval_every: suggestion.interval_every,
        meter_every: suggestion.meter_every,
        reminder_days: suggestion.reminder_days,
      })
    ).then(
      () => {
        setNotice(`${suggestion.name} planı eklendi.`);
        load();
      },
      (error: Error) => setNotice(error.message)
    );
  };
  return (
    <section aria-label={term("plan.plural")}>
      <ul>
        {plans.map((plan) => (
          <li key={plan.id}>
            {plan.name}: {plan.due_on ?? "–"}
            {plan.days_left === null
              ? null
              : ` (${String(plan.days_left)} gün)`}
          </li>
        ))}
      </ul>
      {plans.length === 0 ? <p>Bu kayıtta {lower(term("plan"))} yok.</p> : null}
      {suggestions.map((suggestion) => (
        <p key={suggestion.name}>
          {suggestion.name}: {intervalOf(suggestion)}{" "}
          <Badge>{suggestion.label}</Badge>{" "}
          <Button onClick={() => take(suggestion)}>Öneriyi ekle</Button>
        </p>
      ))}
      {notice === null ? null : (
        <Alert data-testid="plan-notice">{notice}</Alert>
      )}
    </section>
  );
};

export { ObjectPlans };
