// The host's data process: every module of the engine, the host's sample work order flows.
import { serveServiceDataProcess } from "../../build/sqlite.mjs";
import { HOST_MODULES, SAMPLE_WORK_ORDER_FLOWS } from "../../build/testing.mjs";

serveServiceDataProcess(process.parentPort, {
  modules: HOST_MODULES,
  sector: { workOrderFlows: SAMPLE_WORK_ORDER_FLOWS },
});
