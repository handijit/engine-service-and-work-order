import { SERVICE_PERMISSIONS } from "@handijitcom/engine-service-and-work-order";
import { runDashboardTiles } from "@handijitcom/report/sqlite";
import { z } from "zod";

import { operation, operationTable } from "../operation";
import { reportOperations } from "./reports";
import type { ModuleOps } from "../operation";
import type { ServiceTile, ServiceWorld } from "../world";

/** How many figures the dashboard shows at its top (section 5.2: "dört kutu"). */
const FIGURES = 4;

/**
 * The dashboard module (`dashboard`, section 5.2 `dashboard.tiles`): the tiles every module
 * registered with `core` (report's `defineDashboardTile` data, each guarded by its module's read
 * key), read with the signed-in user's keys: the first four figures the user may see, today's plan
 * and the attention list, each tile's rows or why it failed (a failing tile leaves the others).
 * The layout is the page's (`Dashboard`, ui `Stat` and `SummaryCard`). The report registry and
 * the Reports screen's work are `reportOperations`' (section 6.5).
 */
const dashboardOperations = (world: ServiceWorld): ModuleOps => {
  const { access } = world.services;
  const everyKey = SERVICE_PERMISSIONS.keys;

  /** The keys of the user the dashboard is for: all of them while users are off or for an admin. */
  const grantedKeys = (): readonly string[] => {
    const session = access.session(world.actor());
    const user = session.user;
    return !session.enabled || user === null || user.isAdmin
      ? everyKey
      : user.permissions;
  };

  return operationTable(world, "dashboard", {
    ...reportOperations(world, grantedKeys),
    "dashboard.tiles": operation({
      input: z.object({}).optional(),
      run: () => {
        const tiles = [...world.registry.tiles].sort(
          (a, b) => a.order - b.order
        );
        const granted = grantedKeys();
        const visible = tiles.filter(
          (tile) =>
            tile.restricted === undefined || granted.includes(tile.restricted)
        );
        const figures = visible
          .filter((tile) => tile.place === "figure")
          .slice(0, FIGURES);
        const rest = visible.filter((tile) => tile.place !== "figure");
        const shown = [...figures, ...rest];
        const results = runDashboardTiles(world.engine.context.db, shown, {
          granted,
          values: { today: world.today() },
        });
        const card = (tile: ServiceTile) => ({
          id: tile.id,
          title: tile.title,
          description: tile.description ?? null,
          link: tile.link ?? null,
          place: tile.place,
          result: results.find((result) => result.id === tile.id),
        });
        const cards = shown.map(card);
        return {
          figures: cards.filter((item) => item.place === "figure"),
          today: cards.filter((item) => item.place === "today"),
          attention: cards.filter((item) => item.place === "attention"),
        };
      },
    }),
  });
};

export { dashboardOperations };
