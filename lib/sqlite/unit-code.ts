import { unitCodeOf } from "@handijitcom/domain-product";

import type { ServiceWorld } from "./world";

/** A service, a labour and a part written by hand are counted in pieces. */
const PIECE_CODE = "C62";

/** The code a card's unit has on the papers: pipe sold by the metre is metres there. */
const cardUnitCode = (world: ServiceWorld, unitId: string): string =>
  unitCodeOf(
    (
      world.engine.context.db
        .prepare("SELECT symbol FROM product_unit WHERE id = ?")
        .get(unitId) as { symbol: string }
    ).symbol
  );

export { cardUnitCode, PIECE_CODE };
