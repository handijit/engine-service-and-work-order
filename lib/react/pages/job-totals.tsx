import {
  ContentCard,
  DiscountField,
  LeaveQuestion,
} from "@handijitcom/app-kit/react";
import { discountText, parseDiscount } from "@handijitcom/app-kit";
import type { Discount } from "@handijitcom/app-kit";
import { Field, formatMoney, TotalsList } from "@handijitcom/ui";
import type { TotalsListItem } from "@handijitcom/ui";
import type { ReactElement, RefObject } from "react";

import { useService } from "../kit";
import { savedWork } from "../saved-work";
import { useTyped } from "./use-typed";
import type { JobWork } from "./work-order-lines";

/**
 * What a job comes to, line by line: its parts, services and labour, the discount typed where it is
 * taken off, the VAT that comes on top and the whole. A kind with nothing in it has no row.
 */
const JobTotals = ({
  workOrder,
  work,
  isLocked,
  isCancelled,
  rootRef,
}: {
  readonly workOrder: string;
  readonly work: JobWork;
  /** The job is over: its discount is only read. */
  readonly isLocked: boolean;
  readonly isCancelled: boolean;
  readonly rootRef: RefObject<HTMLDivElement | null>;
}): ReactElement | null => {
  const { ask, term } = useService();
  const { data, parts, services, labour, write } = work;
  const typed = useTyped<Discount | null>(
    data?.discount ?? null,
    // Money taken over what is left is asked of; closed without an answer, nothing changes.
    (value) =>
      write(() => ask("workorder.change", { workOrder, discount: value })),
    undefined,
    (a, b) => discountText(a) === discountText(b)
  );
  if (data === null) return null;
  const { amount, money, isVatIncluded } = data;
  if (amount.before === 0 && amount.discount === 0) return null;
  const row = (name: string, kurus: number): TotalsListItem => ({
    term: name,
    description: formatMoney(kurus),
  });
  const kinds = [
    { term: term("part.plural"), lines: parts, typing: work.typed.parts },
    { term: "Hizmetler", lines: services, typing: work.typed.services },
    {
      term: "İşçilik",
      lines: labour === undefined ? [] : [labour],
      typing: work.typed.labour,
    },
  ]
    .map(({ lines, typing, ...kind }) => ({
      ...kind,
      sum: lines.reduce((sum, line) => sum + line.net, typing),
    }))
    .filter(({ sum }) => sum !== 0);
  const discount: TotalsListItem = {
    term: typed.value === null ? "İskonto" : amount.discountName,
    description: (
      <div className="hd-service-discount">
        <span>
          {amount.discount === 0 ? "" : formatMoney(-amount.discount)}
        </span>
        <div
          onBlur={({ target }) => {
            // A text that is neither an amount nor a percent says so itself and saves nothing.
            if (
              target instanceof HTMLInputElement &&
              !("error" in parseDiscount(target.value))
            )
              typed.settle();
          }}
        >
          <Field label="İskonto" isLabelHidden {...typed.field}>
            {(props) => (
              <DiscountField
                {...props}
                placeholder="250 ya da %10"
                value={typed.value}
                onChange={typed.change}
                testId="job-discount"
              />
            )}
          </Field>
        </div>
      </div>
    ),
  };
  // A cancelled job is owed by nobody.
  const others = isCancelled ? 0 : amount.gross - money.total;
  return (
    <ContentCard title="Tutar" testId="job-totals">
      <div className="hd-service-totals" ref={rootRef}>
        <TotalsList
          items={[
            ...kinds.map(({ term, sum }) => row(term, sum)),
            ...(kinds.length > 1 && amount.discount > 0
              ? [row("Ara toplam", amount.before)]
              : []),
            ...(isLocked
              ? amount.discount === 0
                ? []
                : [row(amount.discountName, -amount.discount)]
              : [discount]),
            ...(isVatIncluded
              ? []
              : [
                  row("KDV hariç tutar", amount.gross - amount.vat),
                  row("KDV", amount.vat),
                ]),
            { ...row("Toplam", amount.gross), isTotal: true },
            ...(others === 0 ? [] : [row("Diğer ödeyenin payı", others)]),
          ]}
        />
      </div>
      <LeaveQuestion isDirty={typed.isDirty} save={() => savedWork(work)} />
    </ContentCard>
  );
};

export { JobTotals };
