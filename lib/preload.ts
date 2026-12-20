// The preload of a service program (engine 3.0): app-kit's bridge with the engine's own
// main-side channels (printing, attachments, files). It imports only app-kit's preload entry, so
// the program bundles it into the small CommonJS file a sandboxed preload is; the channel names
// are written here (a test holds them equal to the pure entry's `SERVICE_EXTENSION_CHANNELS`).
import { exposeProgramBridge } from "@handijitcom/app-kit/preload";

/** The engine's main-side channels a page reaches. */
const SERVICE_PRELOAD_CHANNELS = Object.freeze({
  invoke: Object.freeze({
    "outputs:render": true,
    "outputs:excel": true,
    "outputs:e-invoice": true,
    "attachments:add": true,
    "attachments:preview": true,
    "attachments:photos": true,
    "transfer:export-excel": true,
    "transfer:read-sheet": true,
  } as const),
});

/** Exposes `window.desktop` with a program's channels and the engine's. */
const exposeServiceProgramBridge = (): void => {
  exposeProgramBridge(SERVICE_PRELOAD_CHANNELS);
};

export { exposeServiceProgramBridge, SERVICE_PRELOAD_CHANNELS };
