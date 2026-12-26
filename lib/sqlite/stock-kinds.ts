/**
 * Stok düzeltmesi: the engine's own movement kind on domain-stock, both ways (`movementKinds`). It is
 * costed, so a part entered for the first time from its cell takes its card's price.
 */
const CORRECTION_KIND = "stock_correction";

/** What a correction's movements come from: one count, one source, taken back together. */
const CORRECTION_SOURCE = "service.stock_correction";

/** The kinds that say a shelf was counted: later work entered for a past day keeps their result. */
const COUNTED_KINDS_SQL = `('count_surplus', 'count_shortage', '${CORRECTION_KIND}')`;

export { CORRECTION_KIND, CORRECTION_SOURCE, COUNTED_KINDS_SQL };
