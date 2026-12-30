import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { ServiceRoute } from "../lib/react/routes";
import { ServiceSearch } from "../lib/react/search";
import { defineServiceProgram } from "../lib/shared/program";

vi.mock("@handijitcom/electron/renderer", () => ({
  syncTheme: () => () => undefined,
  onThemeChange: () => () => undefined,
  getTheme: () => new Promise(() => undefined),
  log: { info: () => undefined, warn: () => undefined, error: () => undefined },
  updateClient: {},
}));
vi.mock("@handijitcom/electron/update-ui", () => ({
  UpdateGate: ({ children }: { children: ReactNode }) => children,
  UpdateBanner: () => null,
}));
vi.mock("@handijitcom/license/react", () => ({
  LicenseGate: ({ children }: { children: ReactNode }) => children,
  LicenseBanner: () => null,
  LicenseSettings: () => null,
  useLicense: () => ({ status: "active" }),
}));

const PROFILE = defineServiceProgram({
  sector: "test",
  terms: { object: "Araç", "object.plural": "Araçlar", "object.acc": "aracı" },
  menu: ["today", "work-orders", "customers", "parts", "staff", "reports"],
  intake: null,
  customerTabs: ["customers"],
  modules: [],
} as never);

const HITS = [
  { kind: "work-order", id: "w1", title: "IE000001", page: "work-order" },
  { kind: "object", id: "o1", title: "34 ABC 123", page: "object" },
  { kind: "account", id: "a1", title: "Ayşe Yılmaz", page: "customer" },
  { kind: "product", id: "p1", title: "Yağ filtresi", page: "part" },
];

afterEach(cleanup);

describe("the top bar's search", () => {
  it.each(HITS)("opens a found $kind on its page", async ({ page, ...hit }) => {
    const bridge = {
      on: () => () => undefined,
      invoke: (channel: string, input: { channel?: string }) =>
        Promise.resolve(
          channel === "program:invoke" && input.channel === "shell.search"
            ? { ok: true, value: [hit] }
            : channel === "program:info"
              ? { name: "Program", version: "1.0.0", readOnly: false }
              : channel === "encryption:state"
                ? { status: "off" }
                : []
        ),
    };
    await act(async () => {
      render(
        <ProgramFrame<ServiceRoute>
          name="Program"
          glyph={"wrench" as never}
          bridge={bridge as never}
          initial={{ view: "today" }}
          items={[]}
          settings={{
            id: "settings",
            route: { view: "settings" },
            icon: null,
          }}
          help={[]}
          helpScreenOf={() => "today"}
          search={<ServiceSearch profile={PROFILE} />}
        >
          {(route) => <p>{JSON.stringify(route)}</p>}
        </ProgramFrame>
      );
      await Promise.resolve();
    });
    const box = await screen.findByPlaceholderText(
      "Müşteri, araç, iş emri ya da parça ara"
    );
    await act(async () => {
      fireEvent.change(box, { target: { value: "a" } });
      await new Promise((done) => setTimeout(done, 150));
    });
    fireEvent.keyDown(box, { key: "Enter" });
    await vi.waitFor(() =>
      expect(
        screen.getByText(JSON.stringify({ view: page, id: hit.id }))
      ).toBeTruthy()
    );
  });
});
