// The host's data process: every module of the engine, over the engine's own sample.
import {
  SERVICE_SAMPLE_SCRIPT,
  serveServiceDataProcess,
} from "../../build/sqlite.mjs";
import { HOST_MODULES } from "../../build/testing.mjs";

serveServiceDataProcess(process.parentPort, {
  modules: HOST_MODULES,
  sector: { sample: SERVICE_SAMPLE_SCRIPT },
});
