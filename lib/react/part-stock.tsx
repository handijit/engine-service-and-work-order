import { formatQuantity } from "@handijitcom/app-kit";
import type { RecordInvoke } from "@handijitcom/app-kit/records";
import { Alert, Button, Select, UIVariant } from "@handijitcom/ui";
import type { ReactElement } from "react";
import { useEffect, useState } from "react";

import { valueOf } from "./bridge";

/** What `parts.line.stockOptions` answers for a stocked part line. */
type StockOptions = {
  readonly tracking: "none" | "serial" | "lot";
  readonly warehouse: string;
  readonly serialNo: string | null;
  readonly warehouses: readonly {
    id: string;
    name: string;
    /** `Qty4` it can still give (the line's own hold counted in its warehouse). */
    available: number;
  }[];
  readonly serials: readonly { serialNo: string; location: string | null }[];
  readonly sources: readonly {
    lot: string | null;
    expiresOn: string | null;
    location: string | null;
    quantity: number;
  }[];
  /** `Qty4` the warehouse cannot give. */
  readonly missing: number;
};

/** A part line as the panel changes it. */
type PartLine = {
  readonly id: string;
  readonly version: number;
  readonly description: string;
};

const amount = (quantity: number): string =>
  formatQuantity(quantity as never, 2);

/**
 * A stocked part line's stock (section 6.1 `work-order`, parts; section 4.2 Kalem: depo, seri):
 * the warehouse it comes out of, chosen among those that hold it; a serial-tracked part's serial
 * picked among those in stock there (the line holds one unit, domain-work-order's `serial_id`), a
 * serial chosen before a warehouse change let go first; otherwise where its quantity would come
 * from, lot (expiry) and location, as the stock allocates it, and what is missing: a lot-tracked
 * part short on completion is refused by the work order (`BLOCKED`), which the editor shows.
 */
const PartStockPanel = ({
  invoke,
  line,
  write,
}: {
  readonly invoke: RecordInvoke;
  readonly line: PartLine;
  /** The editor's write: its sentence shown, its refusal the editor's problem, then read again. */
  readonly write: (work: () => Promise<string>) => Promise<void>;
}): ReactElement => {
  const [options, setOptions] = useState<StockOptions | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => {
    valueOf<StockOptions>(
      invoke("parts.line.stockOptions", { line: line.id })
    ).then(setOptions, (cause: Error) => setProblem(cause.message));
  }, [invoke, line.id, line.version]);

  if (options === null)
    return problem === null ? <p>Stok okunuyor…</p> : <Alert>{problem}</Alert>;

  const assign = (version: number, serialNo: string | null) =>
    valueOf<number>(
      invoke("parts.serial.assign", { line: line.id, version, serialNo })
    );
  const chooseWarehouse = (warehouse: string): void =>
    void write(async () => {
      // A serial belongs to its warehouse: let go of it before the line moves.
      const version =
        options.serialNo === null
          ? line.version
          : await assign(line.version, null);
      await valueOf(
        invoke("workorder.line.update", { id: line.id, version, warehouse })
      );
      return "Depo değişti.";
    });
  const chooseSerial = (serialNo: string | null): void =>
    void write(async () => {
      await assign(line.version, serialNo);
      return serialNo === null ? "Seri no kaldırıldı." : "Seri no atandı.";
    });

  return (
    <section
      aria-label={`${line.description} stoğu`}
      data-testid="part-stock-panel"
    >
      <Select
        label="Depo"
        placeholder="Depo seçin"
        options={options.warehouses.map((warehouse) => ({
          value: warehouse.id,
          label: `${warehouse.name} (${amount(warehouse.available)} kullanılabilir)`,
        }))}
        value={options.warehouse}
        onChange={chooseWarehouse}
      />
      {options.tracking === "serial" ? (
        <>
          <Select
            label="Seri no"
            placeholder={
              options.serials.length === 0
                ? "Bu depoda stokta seri yok"
                : "Seri seçin"
            }
            options={options.serials.map((serial) => ({
              value: serial.serialNo,
              label: [serial.serialNo, serial.location]
                .filter((part) => part !== null)
                .join(" · "),
            }))}
            value={options.serialNo}
            onChange={chooseSerial}
          />
          {options.serialNo === null ? null : (
            <Button
              variant={UIVariant.SECONDARY}
              onClick={() => chooseSerial(null)}
            >
              Seriyi kaldır
            </Button>
          )}
        </>
      ) : (
        <>
          <ul aria-label="Stoktan çıkacak yer">
            {options.sources.map((source, index) => (
              <li key={index}>
                {[
                  source.lot === null ? null : `Lot ${source.lot}`,
                  source.expiresOn === null ? null : `SKT ${source.expiresOn}`,
                  source.location === null ? null : `Göz ${source.location}`,
                  amount(source.quantity),
                ]
                  .filter((part) => part !== null)
                  .join(" · ")}
              </li>
            ))}
          </ul>
          {options.missing === 0 ? null : (
            <Alert>
              {`Bu depoda ${amount(options.missing)} eksik. ${
                options.tracking === "lot"
                  ? "Lot takipli parçada eksik stokla iş emri tamamlanmaz."
                  : "Tamamlamada stok eksiye düşer."
              }`}
            </Alert>
          )}
        </>
      )}
    </section>
  );
};

export type { PartLine };
export { PartStockPanel };
