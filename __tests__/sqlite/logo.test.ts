import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { crc32, deflateSync } from "node:zlib";

import { COMPANY_CHANNELS } from "@handijitcom/engine-kit";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { describe, expect, it } from "vitest";

import { save, SLOW, valueOf } from "../support/world";

/** A 1 × 1 PNG. */
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

/** A PNG chunk: its length, type, data and CRC. */
const chunk = (type: string, data: Buffer): Buffer => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc32(body));
  return Buffer.concat([head, body, tail]);
};

/** A grey PNG of `width` × `height` pixels as a `data:` URL. */
const pngOf = (width: number, height: number): string => {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.writeUInt8(8, 8); // bit depth
  header.writeUInt8(0, 9); // greyscale
  const rows = Buffer.alloc((width + 1) * height, 0x80);
  for (let row = 0; row < height; row += 1) rows[row * (width + 1)] = 0;
  const bytes = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
  return `data:image/png;base64,${bytes.toString("base64")}`;
};

/** A wide logo (10 : 1) and a tall one (1 : 4), each larger than any letterhead's box. */
const LOGOS = { wide: pngOf(1200, 120), tall: pngOf(150, 600) };

/** The papers a slip prints on and the class the theme sizes the logo by. */
const PAPERS = [
  { layout: "A4", docClass: "hd-doc--a4" },
  { layout: "A5", docClass: "hd-doc--a5" },
  { layout: "receipt-80", docClass: "hd-doc--receipt" },
] as const;

const companyOf = (world: TestWorld): void => {
  valueOf(
    world.call("shell.company.ensure", {
      id: "01a26e49-0000-7000-8000-00000000c0de",
      name: "Usta Oto",
    })
  );
};

// ORTAK §15: Ayarlar › Firma keeps the company's logo through engine-kit's shared channels and
// every printout heads with it, fitted to its paper; a screen never shows it.
describe("the company's logo", () => {
  it(
    "keeps a logo over the shared channels, prints it on the letterhead and takes it away",
    () => {
      const world = createTestWorld();
      try {
        companyOf(world);
        // engine-kit's channels answer their value and throw their refusal.
        expect(world.call(COMPANY_CHANNELS.logo)).toBeNull();
        expect(() =>
          world.call(COMPANY_CHANNELS.saveLogo, {
            logo: `data:text/plain;base64,${Buffer.from("metin").toString("base64")}`,
          })
        ).toThrow();
        const url = world.call<string>(COMPANY_CHANNELS.saveLogo, {
          logo: `data:image/png;base64,${PNG}`,
        });
        expect(url).toBe(`data:image/png;base64,${PNG}`);
        expect(world.call(COMPANY_CHANNELS.logo)).toBe(url);
        const account = save(world, "party.account", {
          name: "Ayşe",
          kind: "individual",
        });
        const payment = valueOf<{ id: string }>(
          world.call("billing.payment.collect", {
            account: account.id,
            amount: 1_000,
            method: "cash",
          })
        );
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "receipt",
              record: payment.id,
            })
          ).html
        ).toContain(url);
        // Beside it, what the paper is and whose (`document.title`).
        expect(
          valueOf<{ html: string }>(
            world.call("outputs.render", {
              output: "account-statement",
              record: account.id,
            })
          ).html
        ).toMatch(
          /hd-letterhead__title">HESAP DÖKÜMÜ<.*hd-letterhead__subtitle">Ayşe</s
        );
        expect(
          world.call(COMPANY_CHANNELS.saveLogo, { logo: null })
        ).toBeNull();
        // The engine's own logo channels are gone: the shared ones are the only way.
        expect(() => world.call("shell.company.logo.get")).toThrow();
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "heads every printout but a label with the letterhead that carries it",
    () => {
      const world = createTestWorld();
      try {
        const templates = world.read<{ key: string; letterhead: number }>(
          "SELECT key, instr(draft_source, '{{> letterhead}}') > 0 AS letterhead FROM doctemplate_template WHERE deleted_at IS NULL ORDER BY key"
        );
        expect(
          templates
            .filter((template) => template.letterhead === 0)
            .map((template) => template.key)
        ).toEqual([
          "service.label",
          "service.label-label-100x50",
          "service.label-label-40x30",
        ]);
        // Oto servis' printouts among them (ux/oto-servis.md: work order, kabul fişi, teslim
        // fişi, invoice, proforma, onay listesi, hesap dökümü, the staff statement).
        expect(
          templates
            .filter((template) => template.letterhead === 1)
            .map((template) => template.key)
        ).toEqual(
          expect.arrayContaining([
            "service.work-order",
            "service.intake-receipt",
            "service.intake-receipt-a5",
            "service.intake-receipt-receipt-80",
            "service.delivery-receipt",
            "service.delivery-receipt-a5",
            "service.delivery-receipt-receipt-80",
            "commercialdocument.invoice",
            "service.proforma",
            "service.approval-list",
            "service.approval-list-a5",
            "service.account-statement",
            "service.staff-statement",
          ])
        );
      } finally {
        world.close();
      }
    },
    SLOW
  );

  it(
    "prints a wide and a tall logo in the letterhead of A4, A5 and a receipt roll",
    () => {
      // The letterhead's image on each paper's document; its box per paper is document-theme's,
      // whose logo rule must win over its sheet-wide image rule (1.6.0 lost on A4: a 10 : 1 logo
      // printed 120 mm wide). The rule is as specific as `.hd-doc img` and comes after it.
      const css = readFileSync(
        createRequire(import.meta.url).resolve(
          "@handijitcom/document-theme/styles.css"
        ),
        "utf8"
      );
      expect(css.indexOf(".hd-doc .hd-letterhead__logo {")).toBeGreaterThan(
        css.indexOf(".hd-doc img {")
      );
      expect(css.indexOf(".hd-doc img {")).toBeGreaterThanOrEqual(0);
      const world = createTestWorld();
      try {
        companyOf(world);
        const account = save(world, "party.account", {
          name: "Ayşe",
          kind: "individual",
        });
        const type = save(world, "workorder.type", {
          code: "B",
          name: "Bakım",
          stage_set: "standart",
        });
        for (const logo of Object.values(LOGOS)) {
          world.call(COMPANY_CHANNELS.saveLogo, { logo });
          // A job of its own for each: a slip once given keeps the logo it was given with.
          const order = save(world, "workorder.work-order", {
            type: type.id,
            account: account.id,
          });
          for (const { layout, docClass } of PAPERS)
            for (const output of ["intake-receipt", "delivery-receipt"]) {
              const { html } = valueOf<{ html: string }>(
                world.call("outputs.render", {
                  output,
                  record: order.id,
                  layout,
                })
              );
              // The company's choices may add their own class after the paper's.
              expect(html).toMatch(
                new RegExp(`<body class="hd-doc ${docClass}[ "]`)
              );
              expect(html).toContain(
                `<header class="hd-letterhead"><img class="hd-letterhead__logo" src="${logo}"`
              );
            }
        }
      } finally {
        world.close();
      }
    },
    SLOW
  );
});
