import {
  COMMON_MARKS,
  fillMessage,
  MESSAGE_TEXTS,
  SERVICE_SETTINGS,
} from "@handijitcom/engine-service-and-work-order";
import { describe, expect, it } from "vitest";

describe("the ready texts WhatsApp opens with", () => {
  it("fills the marks in the program's words, tidies each line and keeps the lines", () => {
    expect(
      fillMessage(
        "Sayın {müşteri},  {cihaz} hazır .\n\n\n\n Kalemler:\n{kalemler}\n Toplam: {toplam} {yok}",
        {
          müşteri: "Ayşe Yılmaz",
          cihaz: "Arçelik çamaşır makinesi",
          kalemler: "• Pompa: 850,00 TL\n• İşçilik: 400,00 TL",
          toplam: "1.250,00 TL",
          yok: null,
        }
      )
    ).toBe(
      "Sayın Ayşe Yılmaz, Arçelik çamaşır makinesi hazır.\n\nKalemler:\n• Pompa: 850,00 TL\n• İşçilik: 400,00 TL\nToplam: 1.250,00 TL"
    );
    // A mark without a value reads as empty; a brace that is no mark stays.
    expect(fillMessage("{a} ve { b} {", {})).toBe("ve {");
  });

  it("names every text with its setting, each with a default, and no payment reminder", () => {
    expect(MESSAGE_TEXTS.map((text) => text.kind)).toEqual([
      "appointment",
      "appointmentReminder",
      "ready",
      "approval",
      "maintenance",
    ]);
    for (const text of MESSAGE_TEXTS) {
      const words = SERVICE_SETTINGS[text.setting] as string;
      expect(typeof words).toBe("string");
      // Every mark a default uses is one it names.
      for (const [, mark] of words.matchAll(/\{([^{}]+)\}/g))
        expect([...COMMON_MARKS, ...text.marks, "cihaz"]).toContain(mark);
      expect(words).not.toMatch(/borç|ödeme|vade/iu);
    }
  });
});
