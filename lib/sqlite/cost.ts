import { STOCKLESS_KINDS } from "@handijitcom/domain-product";

/**
 * The cost a movement brings in at a price; null when none was entered (blank or 0), so the
 * movement takes the part's average and leaves it as it is instead of pulling it towards 0.
 */
const costOf = (price: number | null): number | null =>
  price === null || price === 0 ? null : price;

/**
 * SQL: whether the card `alias` keeps stock but its cost is not known ("Alış fiyatı eksik"): it
 * has no purchase price, or the stock it holds was entered without one (its average is 0; with
 * nothing held the next priced entry sets the average by itself).
 */
const costMissing = (alias: string): string =>
  `(${alias}.track_stock = 1
    AND ${alias}.kind NOT IN (${STOCKLESS_KINDS.map((kind) => `'${kind}'`).join(", ")})
    AND EXISTS (SELECT 1 FROM product_variant cv
      WHERE cv.product_id = ${alias}.id AND cv.deleted_at IS NULL
        AND (COALESCE(cv.purchase_price, 0) = 0
          OR (EXISTS (SELECT 1 FROM stock_item_cost ic
                WHERE ic.variant_id = cv.id AND ic.avg_cost = 0)
            AND (SELECT COALESCE(SUM(s.quantity), 0) FROM stock_summary s
                JOIN stock_warehouse w ON w.id = s.warehouse_id
                WHERE s.variant_id = cv.id AND w.kind <> 'virtual') > 0))))`;

/**
 * Whether a product (`alias`) has less on hand, its real warehouses summed as the parts list shows
 * it, than its least stock: 1 or 0. Without a least stock it is low only once more was used than
 * there was (below zero).
 */
const lowStock = (alias: string): string =>
  `EXISTS (SELECT 1 FROM product_variant lv
    LEFT JOIN stock_item_policy ip ON ip.variant_id = lv.id AND ip.deleted_at IS NULL
    WHERE lv.product_id = ${alias}.id AND COALESCE(ip.min_qty, 0) > COALESCE((
      SELECT SUM(ls.quantity) FROM stock_summary ls JOIN stock_warehouse lw ON lw.id = ls.warehouse_id
       WHERE ls.variant_id = lv.id AND lw.kind <> 'virtual'), 0))`;

export { costMissing, costOf, lowStock };
