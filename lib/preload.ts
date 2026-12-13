// The preload of a service program: the one bridge a page gets (ELECTRON_APP section 4). It
// imports only Electron (through @handijitcom/electron/preload) and channel names, so the
// program bundles it into the one CommonJS file a sandboxed preload is.
export {
  exposeServiceBridge,
  SERVICE_BRIDGE_CHANNELS,
  SERVICE_PRELOAD_CHANNELS,
} from "./preload/bridge";
