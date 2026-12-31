import { readdirSync, readFileSync } from "node:fs";

import {
  SERVICE_NAV,
  SERVICE_OPERATIONS,
  SERVICE_OUTPUTS,
  SERVICE_PERMISSION_SPECS,
  STAFF_ENTRY_LABELS,
} from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

const LIB = new URL("../../lib/", import.meta.url);

/** A source file of the package. */
const source = (name: string): string =>
  readFileSync(new URL(name, LIB), "utf8");

/** Every source of the package, joined. */
const all = (readdirSync(LIB, { recursive: true }) as string[])
  .filter((name) => /\.tsx?$/u.test(name))
  .map((name) => source(name))
  .join("\n");

// Personel (7.0, program-docs `ux/oto-servis.md` 1.1):
// one account per person, the usta primi merged into it. The screens run in a built program (qa
// measures them); their shape and the contract are guarded here.
describe("Personel: the staff ledger's screens and contract", () => {
  it("has its operations under its own keys, the prim's paid step gone", () => {
    const personnel = Object.entries(SERVICE_OPERATIONS).filter(([channel]) =>
      channel.startsWith("personnel.")
    );
    expect(personnel.map(([channel]) => channel).sort()).toEqual([
      "personnel.adjust",
      "personnel.commission",
      "personnel.entry.remove",
      "personnel.expense.record",
      "personnel.ledger",
      "personnel.pay.set",
      "personnel.payment.record",
      "personnel.person",
      "personnel.staff.create",
      "personnel.summary",
    ]);
    for (const [, spec] of personnel)
      expect(spec.permission).toBe(`service.personnel.${spec.access}`);
    expect(
      SERVICE_PERMISSION_SPECS.filter((spec) =>
        spec.key.startsWith("service.personnel.")
      ).map((spec) => spec.key)
    ).toEqual(["service.personnel.read", "service.personnel.write"]);
    expect(SERVICE_OPERATIONS).not.toHaveProperty("commission.period.markPaid");
    expect(all).not.toMatch(/Ödendi olarak işaretle|markPaid/u);
    expect(SERVICE_OUTPUTS["staff-statement"]).toMatchObject({
      module: "personnel",
      record: "employee.staff",
    });
  });

  it("names every movement of the account, the accrued salary among them", () => {
    expect(Object.keys(STAFF_ENTRY_LABELS).sort()).toEqual([
      "adjustment",
      "advance",
      "business_expense",
      "commission",
      "own_expense",
      "salary",
      "salary_payment",
    ]);
  });

  it("draws the list, the person and the dialogs as section 1.1 says", () => {
    const page = source("react/pages/personnel.tsx");
    // The list: Çalışanlar and Ayrılanlar, the month in the header, Ödeme yap, the ⋯ actions.
    expect(page).toMatch(/label: "Çalışanlar"[\s\S]*label: "Ayrılanlar"/u);
    expect(page).toMatch(/primaryAction: \{\s*label: "Ödeme yap"/u);
    expect(page).toMatch(/actions: \(\s*<MonthPicker/u);
    for (const label of [
      "Masraf ekle",
      "Ayın primini hesapla",
      "Yeni personel",
      "Aylık net maaş",
      "Bu ay hak edilen",
      "Bu ay ödenen",
      "Kalan alacak",
      "Personelin borcu",
      "Kalan alacağı değiştirmez.",
      "Kalan alacağa eklenir.",
    ])
      expect(page).toContain(label);
    // The person: Ödeme yap as the next step, the statement printed in sight (TASARIM §6), its tabs
    // in cards (TASARIM §6).
    expect(page).toMatch(/nextStep: \{\s*label: "Ödeme yap"/u);
    expect(page).toMatch(
      /secondaryActions=\{\[\s*\{\s*id: "print",\s*label: "Hesap dökümü yazdır"/u
    );
    expect(page.match(/frame: "cards" as const/gu)).toHaveLength(3);
    expect(page).toMatch(
      /label: "Hesap"[\s\S]*label: "Prim"[\s\S]*label: "Bilgiler"/u
    );
    // The month's prim is one screen with its approval, under Personel.
    expect(page).toMatch(/<Page\s+title="Ayın primini hesapla"/u);
    expect(page).not.toContain("<Wizard");
    // A table with its toolbar and totals is one card; nothing bare on the ground.
    expect(page).not.toMatch(/<PageFrame/u);
  });

  it("puts Personel in the menu with its screens, and no prim under Raporlar", () => {
    const program = source("react/program.tsx");
    expect(program).toMatch(
      /staff: \{\s*route: \{ view: "staff" \},\s*matches: \["person", "commission-month"\]/u
    );
    expect(program).toMatch(
      /reports: \{\s*route: \{ view: "reports" \},\s*matches: \["report"\]/u
    );
    expect(source("react/pages/reports.tsx")).not.toMatch(
      /"commission|primi",/u
    );
    expect(
      SERVICE_NAV.flatMap((group) => group.items).map((item) => item.id)
    ).toContain("personnel");
    expect(source("shared/program.ts")).not.toMatch(
      /MENU_WITHOUT_SCREEN[^;]*"staff"/u
    );
  });

  it("shows the staff's money in Kasa: the movements tab, and once in the cash close", () => {
    const billing = source("react/pages/billing.tsx");
    expect(billing).toContain('{ id: "money", label: "Kasa ve banka" }');
    expect(billing).toContain('"billing.movements"');
    // Gün sonu's own "Masraflar" is that money already; a line beside it said it twice.
    expect(billing).not.toContain("Personel ve giderler");
  });
});
