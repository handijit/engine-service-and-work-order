import type { ServiceWorld } from "./world";

/** What is set of a part's stock in a warehouse; what is left out stays as it is. */
type PolicyChange = {
  readonly minQty?: number | null;
  readonly supplierId?: string | null;
  readonly defaultLocationId?: string | null;
};

type Policies = ServiceWorld["services"]["stock"]["policies"];

/** A part's stock settings in a warehouse (domain-stock's item policy), written whole there. */
const partPolicy = (
  { stock }: ServiceWorld["services"],
  warehouseId: () => string
): {
  readonly policyOf: (variantId: string) => ReturnType<Policies["get"]>;
  readonly savePolicy: (variantId: string, change: PolicyChange) => void;
  /** A shelf of the warehouse by its code, made when it is new. */
  readonly shelfNamed: (code: string) => string;
  readonly shelfOf: (variantId: string) => { id: string; code: string } | null;
} => {
  const policyOf = (variantId: string): ReturnType<Policies["get"]> =>
    stock.policies.get(variantId as never, warehouseId() as never);
  return {
    policyOf,
    shelfNamed: (code) =>
      stock.locations
        .list(warehouseId() as never)
        .find((location) => location.code === code)?.id ??
      stock.locations.save({
        id: null,
        warehouseId: warehouseId() as never,
        code,
      }),
    shelfOf: (variantId) => {
      const id = policyOf(variantId)?.defaultLocationId ?? null;
      return id === null
        ? null
        : // A shelf a policy names is never removed (domain-stock clears the policy first).
          { id, code: (stock.locations.get(id) as { code: string }).code };
    },
    savePolicy: (variantId: string, change: PolicyChange): void => {
      const { maxQty, orderMultiple, leadDays, ...kept } = policyOf(
        variantId
      ) ?? {
        minQty: null,
        maxQty: null,
        orderMultiple: null,
        leadDays: null,
        supplierId: null,
        defaultLocationId: null,
      };
      stock.policies.save({
        maxQty,
        orderMultiple,
        leadDays,
        minQty: kept.minQty,
        supplierId: kept.supplierId,
        defaultLocationId: kept.defaultLocationId,
        ...change,
        variantId,
        warehouseId: warehouseId(),
      } as never);
    },
  };
};

export { partPolicy };
