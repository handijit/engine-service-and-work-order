import type { ServiceStatus } from "@handijitcom/engine-service-and-work-order";

/** A kept item as `safekeeping.view.list` and `.get` answer it. */
type StoredItem = {
  readonly id: string;
  readonly version: number;
  readonly label: string;
  readonly type: string;
  readonly status: string;
  readonly accountId: string;
  readonly account: string;
  readonly phone: string | null;
  readonly objectId: string | null;
  readonly objectCode: string;
  readonly description: string;
  readonly pieces: number;
  readonly size: string | null;
  readonly brand: string | null;
  readonly season: string | null;
  readonly weekCode: string | null;
  readonly treadDepth: number | null;
  readonly withRim: boolean;
  readonly loadIndex: string | null;
  readonly bin: string | null;
  readonly binId: string | null;
  readonly receivedOn: string;
  readonly plannedOut: string | null;
  readonly waitingDays: number | null;
  readonly closedOn: string | null;
  readonly advice: readonly ("tread" | "age")[];
  readonly ageYears: number | null;
};

/** A tyre set's seasons as people say them. */
const SEASONS = [
  { value: "summer", label: "Yaz" },
  { value: "winter", label: "Kış" },
  { value: "all_season", label: "Dört mevsim" },
] as const;

const seasonLabel = (season: string | null): string =>
  SEASONS.find((each) => each.value === season)?.label ?? "–";

/** Millimetres of a `Qty4` tread: "6,5 mm". */
const treadText = (value: number | null): string =>
  value === null
    ? "–"
    : `${(value / 10_000).toLocaleString("tr-TR", { maximumFractionDigits: 1 })} mm`;

/**
 * What a set is, in one line: "205/55 R16 Michelin (Kış)". The size is never followed by "·":
 * "R16 · Michelin" reads as a coded name (qa's `text.report-code`).
 */
const setText = (item: StoredItem): string => {
  if (item.size === null) return item.description;
  const season = seasonLabel(item.season);
  return [item.size, item.brand ?? "", season === "–" ? "" : `(${season})`]
    .filter((part) => part !== "")
    .join(" ");
};

/**
 * Why a set is worth replacing, in words ("Diş 2,5 mm · 8 yaşında"), or null: the badge
 * "Değişim önerilir" carries it.
 */
const adviceText = (item: StoredItem): string | null =>
  item.advice.length === 0
    ? null
    : item.advice
        .map((reason) =>
          reason === "tread"
            ? `Diş ${treadText(item.treadDepth)}`
            : `${String(item.ageYears)} yaşında`
        )
        .join(" · ");

/**
 * A tyre's sidewall marking split into its size and its load index and speed symbol, as typed in
 * one field: "205/55 R16 91V" → "205/55 R16" and "91V"; "195 R14C 106/104R" → "195 R14C" and
 * "106/104R"; a size alone keeps no load index.
 */
const splitMarking = (
  text: string
): { readonly size: string; readonly loadIndex: string } => {
  const marking = text.trim().replace(/\s+/g, " ");
  const found = /^(.+?)\s(\d{2,3}(?:\/\d{2,3})?)\s?([A-Za-z]{1,2})$/.exec(
    marking
  );
  return found === null || !/\d/.test(found[1] as string)
    ? { size: marking, loadIndex: "" }
    : {
        size: found[1] as string,
        loadIndex: `${found[2] as string}${(found[3] as string).toLocaleUpperCase("tr-TR")}`,
      };
};

/** The replacement advice's badge. */
const ADVICE_STATUS: ServiceStatus = {
  label: "Değişim önerilir",
  tone: "warning",
};

/** Fills a ready text's marks ({müşteri}, {plaka} …); a mark without a value reads as empty. */
const fillText = (
  text: string,
  values: Readonly<Record<string, string | null | undefined>>
): string =>
  text
    .replace(/\{([^{}]+)\}/g, (_mark, key: string) => values[key] ?? "")
    .replace(/\s+/g, " ")
    .replace(/\s+([.,])/g, "$1")
    .trim();

export type { StoredItem };
export {
  ADVICE_STATUS,
  adviceText,
  fillText,
  SEASONS,
  seasonLabel,
  setText,
  splitMarking,
  treadText,
};
