import { formatQuantity } from "@handijitcom/app-kit";
import { toast } from "@handijitcom/ui";
import type { DataTableColumn } from "@handijitcom/ui";
import { numberCell } from "@handijitcom/ui/table-cells";

import { sayError, useService } from "./kit";

/** What a stock cell writes over: the part, what the cell shows, and its shelf when it is of one. */
type StockCount = {
  readonly product: string;
  readonly seen: number;
  readonly unit: string;
  readonly place?: {
    readonly warehouse: string;
    readonly location: string | null;
  };
};

type StockCounting = {
  readonly save: (
    count: StockCount,
    counted: number | null
  ) => Promise<string | null>;
  readonly takeBack: (movement: string) => Promise<void>;
};

/**
 * Stok düzeltmesi in a cell: the quantity counted on the shelf is typed over the one shown and the
 * difference is written today. "Geri al" is in the message and on the part's movement.
 */
const useStockCount = (reload: () => void): StockCounting => {
  const { call } = useService();
  const takeBack = async (movement: string): Promise<void> => {
    try {
      await call("parts.stock.takeBack", { movement });
      toast.success("Stok düzeltmesi geri alındı.");
    } catch (cause) {
      toast.error(sayError(cause));
    }
    reload();
  };
  const save = async (
    { product, seen, unit, place }: StockCount,
    counted: number | null
  ): Promise<string | null> => {
    if (counted === null) return "Raftaki miktarı yazın; hiç yoksa 0 yazın.";
    try {
      const { movements, difference } = await call<{
        readonly movements: readonly string[];
        readonly difference: number;
      }>("parts.stock.count", {
        product,
        counted,
        seen,
        ...(place === undefined ? {} : { place }),
      });
      const [movement] = movements;
      if (movement !== undefined)
        toast.success(
          `Stok düzeltildi: ${difference > 0 ? "+" : "−"}${formatQuantity(Math.abs(difference) as never, 2, unit)}.`,
          {
            action: {
              label: "Geri al",
              onClick: () => void takeBack(movement),
            },
          }
        );
      reload();
      return null;
    } catch (cause) {
      // Used on a job meanwhile: the new quantity is shown, and nothing was written over it.
      reload();
      return sayError(cause);
    }
  };
  return { save, takeBack };
};

/** The cell a counted quantity is typed in; `of` says what it counts, null for a closed one. */
const stockCell = <T>(
  of: (row: T) => StockCount | null,
  save: StockCounting["save"]
): NonNullable<DataTableColumn<T>["edit"]> =>
  numberCell<T>({
    scaleDigits: 4,
    maxFractionDigits: 2,
    min: 0,
    value: (row) => of(row)?.seen ?? null,
    canEdit: (row) => of(row) !== null,
    onSave: (row, counted) => save(of(row) as StockCount, counted),
  });

/** A correction's movement in words, and the one that takes it back. */
const correctionText = (isReversal: boolean): string =>
  isReversal ? "Stok düzeltmesi iptali" : "Stok düzeltmesi";

export type { StockCounting };
export { correctionText, stockCell, useStockCount };
