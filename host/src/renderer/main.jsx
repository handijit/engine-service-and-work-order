// The engine's one stylesheet: everything its screens draw with, in cascade order.
import "../../../build/styles.css";

import { createClient } from "@handijitcom/electron/renderer";
import { createRoot } from "react-dom/client";

import { defineServiceProgram } from "../../../build/index.mjs";
import { ServiceProgram } from "../../../build/react.mjs";

// The host: the engine's own words, every screen of the menu that the engine draws today.
const PROFILE = defineServiceProgram({
  sector: "host",
  terms: {},
  menu: [
    "today",
    "intake",
    "work-orders",
    "workshop",
    "customers",
    "parts",
    "billing",
    "reports",
  ],
  intake: {
    title: "Cihaz kabul",
    codeLabel: "Seri no",
    codePlaceholder: "SN12345",
    isVehicle: false,
    finishLabel: "Servis fişini aç",
  },
  customerTabs: ["customers", "objects", "recalls"],
  features: [
    {
      id: "safekeeping",
      label: "Raf",
      description: "Rafta bekleyenler.",
      isDefaultOn: true,
    },
  ],
});

createRoot(document.getElementById("root")).render(
  <ServiceProgram
    bridge={createClient()}
    profile={PROFILE}
    name="Servis motoru host"
    glyph="wrench"
  />
);
