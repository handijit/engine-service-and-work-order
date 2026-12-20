// The ready texts a program opens WhatsApp with (ORTAK §13: the program sends nothing; the user
// reads the text and presses Send): what each is for, the setting that keeps its words (Ayarlar ›
// Mesaj metinleri; the engine's default, a sector's over it, the user's over both) and the marks
// it fills. No payment reminder: ORTAK §13 forbids it.

/**
 * A ready text's kind: an appointment's confirmation and reminder, a job that is ready, the lines
 * awaiting the customer's approval, an object's maintenance that is due.
 */
type MessageKind =
  "appointment" | "appointmentReminder" | "ready" | "approval" | "maintenance";

/** A ready text: its kind, its name in Ayarlar and in the message dialog, and its setting. */
type MessageText = {
  readonly kind: MessageKind;
  readonly label: string;
  readonly setting: string;
  /**
   * The marks it fills, besides {müşteri}, {firma} and {telefon} (every text's); `object` stands
   * for the program's mark of the object ({plaka} for a vehicle, {cihaz} for a device).
   */
  readonly marks: readonly string[];
};

/** The ready texts, in Ayarlar's order. */
const MESSAGE_TEXTS: readonly MessageText[] = Object.freeze([
  {
    kind: "appointment",
    label: "Randevu teyidi",
    setting: "messaging.text.appointment",
    marks: ["tarih", "saat"],
  },
  {
    kind: "appointmentReminder",
    label: "Randevu hatırlatması",
    setting: "messaging.text.appointmentReminder",
    marks: ["tarih", "saat"],
  },
  {
    kind: "ready",
    label: "Hazır bildirimi",
    setting: "messaging.text.ready",
    marks: ["iş", "object"],
  },
  {
    kind: "approval",
    label: "Onay listesi",
    setting: "messaging.text.approval",
    marks: ["iş", "object", "kalemler", "toplam"],
  },
  {
    kind: "maintenance",
    label: "Bakım zamanı",
    setting: "messaging.text.maintenance",
    marks: ["tarih", "object"],
  },
]);

/** The marks every ready text fills. */
const COMMON_MARKS: readonly string[] = Object.freeze([
  "müşteri",
  "firma",
  "telefon",
]);

/**
 * A ready text's marks filled ({müşteri}, {plaka} …): a mark without a value reads as empty, and
 * each line is tidied (spaces collapsed, none before a full stop or a comma, none at its ends);
 * the lines stay, so a list of lines reads as a list. A mark is written `{name}`, its name in the
 * program's words.
 */
const fillMessage = (
  text: string,
  values: Readonly<Record<string, string | null | undefined>>
): string =>
  text
    .replace(/\{([^{}\n]+)\}/g, (_mark, key: string) => values[key] ?? "")
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]+/g, " ")
        .replace(/ ([.,;:!?])/g, "$1")
        .trim()
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

export type { MessageKind, MessageText };
export { COMMON_MARKS, fillMessage, MESSAGE_TEXTS };
