import { readCompanyLogo } from "@handijitcom/data/sqlite";

import type { ServiceWorld } from "./world";

/** The company's logo as a `data:` URL a printout embeds, or null (D30). */
const logoUrl = (world: ServiceWorld): string | null => {
  const logo = readCompanyLogo(world.engine.context.data);
  return logo === null
    ? null
    : `data:${logo.mime};base64,${Buffer.from(logo.bytes).toString("base64")}`;
};

export { logoUrl };
