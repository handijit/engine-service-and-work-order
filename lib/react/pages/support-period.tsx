import { FormGridItem, formatDate, ReadOnlyValue } from "@handijitcom/ui";
import type { ReactElement } from "react";

import { useLoad, useOpen, useService } from "../kit";

/** An object's support period as `warranty.supportPeriod.check` answers it. */
type SupportPeriod = {
  readonly workOrder: { readonly id: string; readonly code: string };
  readonly until: string;
  readonly daysLeft: number;
  readonly isActive: boolean;
  readonly lines: readonly {
    readonly description: string;
    readonly className: string | null;
  }[];
};

/** "45 gün kaldı (04.02.2027'ye kadar)", "Bugün son gün", "Bitti (04.02.2026)". */
const supportStateText = (period: SupportPeriod): string =>
  !period.isActive
    ? `Bitti (${formatDate(period.until)})`
    : period.daysLeft === 0
      ? "Bugün son gün"
      : `${String(period.daysLeft)} gün kaldı (${formatDate(period.until)} tarihine kadar)`;

/**
 * Destek süresi on an object's page (`ux/service-and-work-order.md` section 1.3, a phone
 * repair's "Cihazlar (geçmiş onarımlar, destek süresi)"): how long the longest-running support
 * still holds, the repair that gives it (its number opens it) and the lines it covers, each a
 * value of the page's grid. "–" for an object never repaired with a supported part.
 */
const SupportPeriodFields = ({
  object,
}: {
  readonly object: string;
}): ReactElement => {
  const { call, term } = useService();
  const open = useOpen();
  const load = useLoad(
    () =>
      call<SupportPeriod | null>("warranty.supportPeriod.check", {
        object,
      }).catch(() => null),
    [object]
  );
  const period = load.data ?? null;
  if (period === null)
    return (
      <FormGridItem span={12}>
        <ReadOnlyValue label="Destek süresi" value="–" />
      </FormGridItem>
    );
  return (
    <>
      <FormGridItem span={4}>
        <ReadOnlyValue label="Destek süresi" value={supportStateText(period)} />
      </FormGridItem>
      <FormGridItem span={4}>
        <ReadOnlyValue
          label={`Destekli ${term("workOrder").toLocaleLowerCase("tr-TR")}`}
          value={period.workOrder.code}
          onOpen={open("work-order", period.workOrder.id)}
        />
      </FormGridItem>
      <FormGridItem span={4}>
        <ReadOnlyValue
          label="Destekli kalemler"
          value={period.lines
            .map((line) =>
              line.className === null
                ? line.description
                : `${line.description} (${line.className})`
            )
            .join(", ")}
        />
      </FormGridItem>
    </>
  );
};

/**
 * An object's support period as `intake.start` answers it: the repair it holds with its work type
 * (a free return takes that type).
 */
type IntakeSupport = Omit<SupportPeriod, "workOrder"> & {
  readonly workOrder: {
    readonly id: string;
    readonly code: string;
    readonly type: string;
    readonly typeName: string;
  };
};

/** "ONR000041: Ekran değişimi (Orijinal), 45 gün kaldı": a support period in one line. */
const supportText = (support: IntakeSupport): string =>
  `${support.workOrder.code}: ${support.lines
    .map((line) =>
      line.className === null
        ? line.description
        : `${line.description} (${line.className})`
    )
    .join(", ")}, ${
    support.daysLeft === 0
      ? "bugün son gün"
      : `${String(support.daysLeft)} gün kaldı`
  }`;

export type { IntakeSupport, SupportPeriod };
export { SupportPeriodFields, supportStateText, supportText };
