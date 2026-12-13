import { fireEvent, render, screen } from "@testing-library/react";
import {
  FormFieldEditor,
  ServiceSettings,
} from "@handijitcom/engine-service-and-work-order/react";
import { createTestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import type { TestWorld } from "@handijitcom/engine-service-and-work-order/testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { worldBridge } from "../support/screens";
import { SLOW, valueOf } from "../support/world";

/** A real world's answers take a while on a shared runner. */
const WAIT = { timeout: 20_000 };

const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
const check = (label: string) => fireEvent.click(screen.getByLabelText(label));
const click = (text: string) => fireEvent.click(screen.getByText(text));
const choose = async (label: string, option: string) => {
  fireEvent.click(await screen.findByLabelText(label, {}, WAIT));
  fireEvent.click(await screen.findByRole("option", { name: option }, WAIT));
};
const notice = (text: string | RegExp | ((content: string) => boolean)) =>
  screen.findByText(text, {}, WAIT);
/** The editor's refusal: its sentence among others (the engine's with each field's). */
const refused = (text: string) => notice((content) => content.includes(text));

type Fields = { version: number; fields: Record<string, unknown>[] };

let world: TestWorld;
beforeEach(() => {
  world = createTestWorld();
});
afterEach(() => world.close());

/** The form templates' list in Settings. */
const openTemplates = async () => {
  render(<ServiceSettings bridge={worldBridge(world)} initial="lists" />);
  fireEvent.click(
    (await screen.findAllByText("Aç", {}, WAIT))[5] as HTMLElement
  );
  await screen.findByTestId("service-form-templates", {}, WAIT);
};

describe("the form template's field editor (section 6.1 `form-templates`)", () => {
  it(
    "makes a template with a field of every kind, reorders and removes them, and publishes revisions",
    async () => {
      await openTemplates();
      click("Alanlarıyla yeni form şablonu");
      type("Şablon kodu", "ARAC-KABUL");
      type("Şablon adı", "Araç kabul formu");
      await choose("Şablon türü", "Kontrol listesi");
      // domain-dynamic-form refuses a template without a field.
      click("Alanları kaydet");
      await refused("Forma en az bir alan ekleyin.");

      const add = async (
        index: number,
        kind: string,
        code: string,
        label: string
      ) => {
        click("Alan ekle");
        const name = `Alan ${String(index)}`;
        if (kind !== "Evet / hayır") await choose(`${name} türü`, kind);
        type(`${name} kodu`, code);
        type(`${name} etiketi`, label);
      };
      await add(1, "Sayı", "km", "Kilometre");
      type("Alan 1 bölümü", "Araç");
      type("Alan 1 birim", "km");
      type("Alan 1 ondalık hane", "x");
      check("Alan 1 zorunlu");
      await add(2, "Evet / hayır", "spare", "Yedek lastik");
      await choose("Alan 2 normal yanıt", "Evet");
      await add(3, "Seçim", "fuel", "Yakıt");
      type("Alan 3 seçenekler", "boş");
      check("Alan 3 birden çok seçilebilir");
      await add(4, "Ölçüm", "tyre", "Lastik basıncı");
      type("Alan 4 birim", "bar");
      type("Alan 4 ondalık hane", "1");
      type("Alan 4 alt normal sınır", "1,8");
      type("Alan 4 üst normal sınır", "abc");
      await add(5, "Ölçek", "clean", "Temizlik");
      type("Alan 5 en küçük", "1");
      type("Alan 5 en büyük", "5");
      type("Alan 5 küçük ucun adı", "Kötü");
      type("Alan 5 büyük ucun adı", "İyi");
      await add(6, "Metin", "note", "Not");
      check("Alan 6 çok satırlı");
      await add(7, "Fotoğraf", "photos", "Fotoğraflar");
      await add(8, "İmza", "sign", "Müşteri imzası");
      await add(9, "Evet / hayır", "light", "Uyarı lambası");

      // What the editor reads itself is refused before the engine is asked.
      click("Alanları kaydet");
      await refused("Ondalık hane: tam sayı yazın.");
      type("Alan 1 ondalık hane", "0");
      click("Alanları kaydet");
      await refused("Seçenekler: her satır “kod = Etiket” biçiminde olmalı.");
      type("Alan 3 seçenekler", "empty = Boş\nfull = Dolu *\n");
      click("Alanları kaydet");
      await refused("Üst normal sınır: sayı yazın.");
      type("Alan 4 üst normal sınır", "");
      click("Alanları kaydet");
      await notice("Alanlar kaydedildi. Yeni sürüm için yayımlayın.");
      // The list reads the new template.
      await screen.findByText("ARAC-KABUL", {}, WAIT);

      const [template] = world.call<{ rows: { id: string }[] }>(
        "forms.template:list",
        {}
      ).rows as [{ id: string }];
      const saved = () =>
        valueOf<Fields>(
          world.call("forms.template.fields.get", { id: template.id })
        );
      expect(saved().fields.map((field) => field.kind)).toEqual([
        "number",
        "yes_no",
        "choice",
        "measurement",
        "scale",
        "text",
        "photo",
        "signature",
        "yes_no",
      ]);
      expect(saved().fields).toMatchObject([
        { code: "km", section: "Araç", unit: "km", required: true },
        { code: "spare", normal: true },
        {
          multiple: true,
          options: [
            { code: "empty", label: "Boş", normal: false },
            { code: "full", label: "Dolu", normal: true },
          ],
        },
        { lower: 18_000, upper: null, decimals: 1 },
        { min: 1, max: 5, minLabel: "Kötü", maxLabel: "İyi" },
        { multiline: true },
        { maxCount: 10 },
        { code: "sign" },
        { normal: null },
      ]);

      // The saved fields read back as they were written.
      expect(
        (screen.getByLabelText("Alan 4 alt normal sınır") as HTMLInputElement)
          .value
      ).toBe("1,8");
      expect(
        (screen.getByLabelText("Alan 3 seçenekler") as HTMLTextAreaElement)
          .value
      ).toBe("empty = Boş\nfull = Dolu *");

      // The signature up, the kilometre down, the photos removed; a change waits for its save
      // before a publish.
      click("Alan 8 yukarı");
      click("Alan 1 aşağı");
      click("Alan 8 kaldır");
      expect(
        (
          screen
            .getByText("Yeni sürüm yayımla")
            .closest("button") as HTMLButtonElement
        ).disabled
      ).toBe(true);
      screen.getByText("Kaydedilmemiş değişiklik var.");
      click("Alanları kaydet");
      await notice("Alanlar kaydedildi. Yeni sürüm için yayımlayın.");
      expect(saved().fields.map((field) => field.code)).toEqual([
        "spare",
        "km",
        "fuel",
        "tyre",
        "clean",
        "note",
        "sign",
        "light",
      ]);
      click("Yeni sürüm yayımla");
      await notice("Sürüm 1 yayımlandı.");

      type("Alan 2 etiketi", "Kilometre sayacı");
      click("Alanları kaydet");
      await notice("Alanlar kaydedildi. Yeni sürüm için yayımlayın.");
      type("Yürürlük günü", "2027-01-01");
      click("Yeni sürüm yayımla");
      await notice("Sürüm 2 yayımlandı.");
      expect(
        world.call<{ row: Record<string, unknown> }>(
          "forms.template:get",
          template.id
        ).row
      ).toMatchObject({ revision_no: 2, effective_from: "2027-01-01" });
    },
    SLOW
  );

  it(
    "edits an existing template's fields from its tab, and says when a template is gone",
    async () => {
      valueOf(
        world.call("forms.template.fields.save", {
          code: "GENEL",
          name: "Genel kontrol",
          kind: "checklist",
          fields: [
            { kind: "yes_no", code: "ok", label: "Tamam mı?", normal: false },
          ],
        })
      );
      await openTemplates();
      fireEvent.click(
        (
          await screen.findAllByText("Genel kontrol", {}, WAIT)
        )[0] as HTMLElement
      );
      // The record is read before its tabs take a click.
      await screen.findByText("Kaydet ve yeni", {}, WAIT);
      fireEvent.click(
        (
          await screen.findAllByRole("tab", { name: "Alanlar" }, WAIT)
        )[0] as HTMLElement
      );
      const label = (await screen.findByLabelText(
        "Alan 1 etiketi",
        {},
        WAIT
      )) as HTMLInputElement;
      expect(label.value).toBe("Tamam mı?");
      // A kind changed and back keeps what the field had.
      await choose("Alan 1 türü", "Metin");
      await choose("Alan 1 türü", "Evet / hayır");
      expect(
        screen.getByLabelText("Alan 1 normal yanıt").textContent
      ).toContain("Hayır");
      type("Alan 1 etiketi", "Her şey tamam mı?");
      click("Alanları kaydet");
      await notice("Alanlar kaydedildi. Yeni sürüm için yayımlayın.");
      click("Yeni sürüm yayımla");
      await notice("Sürüm 1 yayımlandı.");
    },
    SLOW
  );

  it("says why a template's fields cannot be read", async () => {
    render(
      <FormFieldEditor
        bridge={worldBridge(world)}
        id="00000000-0000-7000-8000-000000000000"
        onSaved={vi.fn()}
      />
    );
    screen.getByText("Alanlar okunuyor…");
    await notice(/Kayıt bulunamadı/);
  });
});
