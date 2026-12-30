import { mergeSafekeepingTexts } from "@handijitcom/domain-safekeeping";
import type { SafekeepingTexts } from "@handijitcom/domain-safekeeping";
import type { SafekeepingServiceOptions } from "@handijitcom/domain-safekeeping/sqlite";
import { toUpperTr } from "@handijitcom/tr";

/**
 * domain-safekeeping's sentences the counter reads (placing, the delivery's label check, a job
 * closing) in the sector's word for a kept item (`custody`: "Emanet", oto servis "Lastik
 * takımı"). Each is said with the word as it stands or its accusative, so a sector
 * that renames the word gives no other form; the rest stay the package's.
 */
const safekeepingTexts = (
  term: (key: string) => string
): NonNullable<SafekeepingServiceOptions["texts"]> => {
  const word = term("custody");
  const lower = word.toLocaleLowerCase("tr");
  const acc = term("custody.acc");
  return {
    items: {
      notFound: `${word} bulunamadı; silinmiş olabilir. Listeyi yenileyip yeniden seçin.`,
      closed: `Bu ${lower} {status}; değiştirilemez.`,
      sameAsset: `${word} zaten var ({labels}). Yine de yeni kayıt açılsın mı?`,
    },
    labels: {
      empty: "Etiketi okutun ya da yazın.",
      taken: "{code} etiketi başka bir kayıtta kullanılıyor.",
      unknown: `{code} etiketli ${lower} bulunamadı.`,
      otherWarehouse: `{code} etiketli ${lower} bu depoda değil.`,
      mismatch:
        "Yanlış etiket: okutulan {scanned}, beklenen {expected}. Teslim tamamlanmadı.",
      mismatchOther: `Yanlış ${lower}: okutulan {scanned} başka bir kaydın etiketi; beklenen {expected}. Teslim tamamlanmadı.`,
      mismatchEmpty: "Teslim için etiketi okutun.",
      mismatchJob:
        "Yanlış etiket: okutulan {scanned} bu işe ait değil (bu işin etiketleri: {expected}). Teslim tamamlanmadı.",
    },
    bins: {
      occupied: `{code} gözünde başka bir ${lower} var ({occupant}).`,
      same: `${word} zaten {code} gözünde.`,
    },
    custody: {
      notStored: `${word} bir gözde değil; önce ${acc} rafa yerleştirin.`,
      alreadyClosed: `Bu ${lower} {status}.`,
      jobNothingOpen: `Bu işte teslim edilecek ${lower} yok.`,
    },
    jobs: {
      open: `Bu işte teslim edilmemiş {count} ${lower} var ({labels}); önce teslim edin.`,
    },
  };
};

/**
 * The slips' and labels' words in the sector's word for a kept item ("LASTİK TAKIMI FİŞİ",
 * "Lastik takımı etiketi"); the hand-back's closing line says no word of it.
 */
const safekeepingPrintTexts = (
  term: (key: string) => string
): SafekeepingTexts => {
  const word = term("custody");
  return mergeSafekeepingTexts({
    print: {
      intakeTitle: `${toUpperTr(word)} FİŞİ`,
      intakeName: `${word} fişi`,
      intakeRollName: `${word} fişi (80 mm)`,
      itemLabelName: `${word} etiketi (60 × 40 mm)`,
      itemLabelLargeName: `${word} etiketi (100 × 50 mm)`,
      goods: word,
      verifiedOverride: "Ekrandan seçildi",
      releaseFooter: "Eksiksiz teslim aldım.",
      pickCount: `${word} sayısı`,
    },
  });
};

/** The undo steps of the kept items' writes, by the write. */
type SafekeepingUndoLabels = {
  readonly receive: string;
  readonly place: string;
  readonly ready: string;
  readonly move: string;
};

/** The undo steps of the kept items' writes in the sector's word ("Lastik takımı alındı"). */
const safekeepingUndoLabels = (
  term: (key: string) => string
): SafekeepingUndoLabels => {
  const word = term("custody");
  return {
    receive: `${word} alındı`,
    place: `${word} rafa yerleşti`,
    ready: `${word} teslime hazır`,
    move: `${word} göze kondu`,
  };
};

export type { SafekeepingUndoLabels };
export { safekeepingPrintTexts, safekeepingTexts, safekeepingUndoLabels };
