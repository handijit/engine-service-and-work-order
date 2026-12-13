import {
  AUTH_CHANNELS,
  exposeBridge,
  withUpdateChannels,
} from "@handijitcom/electron/preload";
import { withSubscriptionChannels } from "@handijitcom/subscription";

/** The engine's own channels of main (`SERVICE_CONTRACT` of `/main`), without their schemas. */
const SERVICE_PRELOAD_CHANNELS = {
  invoke: {
    "service:invoke": true,
    "service:layout": true,
    "service:trial": true,
    "service:restart": true,
    "backup:list": true,
    "backup:create": true,
    "backup:restore": true,
    "backup:settings": true,
    "backup:save-settings": true,
    "backup:choose-folder": true,
    "transfer:export-excel": true,
    "transfer:read-sheet": true,
    "outputs:print": true,
    "outputs:pdf": true,
    "outputs:merge": true,
    "outputs:excel": true,
    "outputs:printers": true,
    "attachments:add": true,
    "attachments:preview": true,
    "intake:signature": true,
  },
  events: {},
} as const;

/** Every channel a page of a service program reaches: the session's, the engine's, the updater's and the subscription's. */
const SERVICE_BRIDGE_CHANNELS = withSubscriptionChannels(
  withUpdateChannels({
    invoke: { ...AUTH_CHANNELS.invoke, ...SERVICE_PRELOAD_CHANNELS.invoke },
    events: { ...AUTH_CHANNELS.events, ...SERVICE_PRELOAD_CHANNELS.events },
  })
);

/** Exposes `window.desktop` with the channels of a service program. */
const exposeServiceBridge = (): void => {
  exposeBridge(SERVICE_BRIDGE_CHANNELS);
};

export {
  exposeServiceBridge,
  SERVICE_BRIDGE_CHANNELS,
  SERVICE_PRELOAD_CHANNELS,
};
