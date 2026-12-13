import { serveDataProcess } from "@handijitcom/data/electron";
import type { DataProcessServer, ParentPort } from "@handijitcom/data/electron";

import { createServiceDataHost } from "./host";
import type { ServiceDataHostOptions } from "./host";

/**
 * The data process's entry of a service program (Electron's utility process): the engine's data
 * host on the company's `data.sqlite` (ORTAK section 1), served through the parent port and
 * closed with the process. Call it with `process.parentPort` in the program's data entry.
 */
const serveServiceDataProcess = (
  parentPort: ParentPort,
  options: ServiceDataHostOptions,
  onExit: (close: () => void) => void = (close) => process.once("exit", close)
): DataProcessServer =>
  serveDataProcess(
    parentPort,
    createServiceDataHost({ databaseFile: "data.sqlite", ...options }),
    { onExit }
  );

export { serveServiceDataProcess };
