// The theme's tokens and fonts first: ui's and app-kit's styles are written over them.
import "@handijitcom/ui/tokens.css";
import "@handijitcom/ui/fonts.css";
import "@handijitcom/ui/styles.css";
import "@handijitcom/app-kit/styles.css";
import "@handijitcom/app-kit/records.css";
import "@handijitcom/subscription/styles.css";
import "@handijitcom/report/styles.css";

import { AppKitProvider } from "@handijitcom/app-kit/react";
import { createRoot } from "react-dom/client";

import { desktopBridge, ServiceShell } from "../../../build/react.mjs";

createRoot(document.getElementById("root")).render(
  <AppKitProvider>
    <ServiceShell bridge={desktopBridge(window.desktop)} />
  </AppKitProvider>
);
