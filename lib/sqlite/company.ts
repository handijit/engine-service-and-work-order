import { readCompanyLogo } from "@handijitcom/data/sqlite";
import { formatPhone } from "@handijitcom/tr";

import type { ServiceWorld } from "./world";

/** The company's logo as a `data:` URL a printout embeds, or null (D30). */
const logoUrl = (world: ServiceWorld): string | null => {
  const logo = readCompanyLogo(world.engine.context.data);
  return logo === null
    ? null
    : `data:${logo.mime};base64,${Buffer.from(logo.bytes).toString("base64")}`;
};

/**
 * A phone as people read it ("0532 123 45 67", audit E23): the company's, a customer's on a list,
 * wherever it is shown or printed; a number that is not a Turkish one stays as typed, an empty
 * one is none.
 */
const readablePhone = (value: string | null): string | null =>
  value === null || value.trim() === ""
    ? null
    : (formatPhone(value) ?? value.trim());

export { readablePhone, logoUrl };
