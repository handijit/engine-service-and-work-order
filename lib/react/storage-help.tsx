import type { HelpArticle } from "@handijitcom/app-kit/react";
import type { ServiceProgramProfile } from "@handijitcom/engine-service-and-work-order";

import type { ServiceRoute } from "./routes";

/**
 * A tyre hotel's help (TASARIM §11): Takım kabul, the hand-back by the label, the season's
 * invitations, the racks' occupancy, the uncollected sets and the rack layout, each opening its
 * screen. Only a program whose intake takes in tyre sets has them.
 */
const storageHelp = (
  profile: ServiceProgramProfile,
  term: (key: string) => string
): HelpArticle<ServiceRoute>[] => {
  if (profile.intake?.receives !== "tyre-set") return [];
  const intake = profile.intake;
  const storage = profile.labels?.storage ?? term("custody.plural");
  return [
    {
      id: "intake",
      title: `${intake.title}: takımı rafa koymak`,
      summary:
        "Plaka, takım bilgisi ve fotoğraf tek ekranda; sonra göz ve etiket.",
      body: (
        <p>
          Bugün sayfasındaki {intake.title} düğmesine basın. Plakayı yazın;
          kayıtlı değilse sahibinin adı ve telefonuyla orada kaydedilir. Ebadı
          lastiğin yanağındaki gibi (205/55 R16 91V), markayı, sezonu, adedi,
          DOT üretim haftasını ve en düşük diş derinliğini yazın. İsterseniz
          saklama ücretini yazın, fotoğraf ekleyin. Takım daha önce geldiyse
          Kabul tarihini değiştirin. Program ilk uygun boş gözü aynı ekranda
          önerir; Takımı rafa koy ile takım göze konur ve etiketi yazdırılır.
        </p>
      ),
      keywords: ["takım", "kabul", "lastik", "raf", "etiket"],
      screens: ["today", "intake", "storage"],
      route: { view: "intake" },
    },
    {
      id: "storage-release",
      title: "Takımı etiketle teslim etmek",
      summary: `${storage} > takım > Teslim et: etiketi okutun.`,
      body: (
        <p>
          {storage} sayfasında plakayı ya da etiketi arayın, takımı açın ve
          Teslim et&apos;e basın. Etiketi okutursanız doğru takım mı diye
          bakılır; başka takımın etiketi okutulursa teslim yapılmaz. Kalan
          saklama ücreti aynı pencerede alınır. Teslim edilen takımın gözü
          boşalır. Sökülen takım aynı göze girecekse Teslim et yerine Sezon
          değişimi&apos;ne basın.
        </p>
      ),
      keywords: ["teslim", "etiket", "okut", "sezon"],
      screens: ["storage"],
      route: { view: "storage" },
    },
    {
      id: "storage-season",
      title: "Sezon daveti",
      summary: `${storage} > Sezon daveti: arayın, davet metnini gönderin, randevu verin.`,
      body: (
        <p>
          Sezon başlamadan önce rafta bekleyen o sezonun takımları Sezon daveti
          sekmesinde listelenir. Arama listesini yazdırın; aradığınız müşteriyi
          Aradım ile işaretleyin. Satırın ⋯ menüsündeki Davet metni hazır metni
          açar: WhatsApp&apos;ı açıp gönderin ya da metni kopyalayın. Randevu
          ver, günlük kapasitesi dolmayan ilk günü önerir; randevu verilen takım
          o gün Bugün&apos;deki çıkacak takımlarda görünür.
        </p>
      ),
      keywords: ["sezon", "davet", "randevu", "kapasite", "arama listesi"],
      screens: ["storage"],
      route: { view: "storage", tab: "season" },
    },
    {
      id: "storage-grid",
      title: "Raf doluluğu ve boş göz",
      summary: `${storage} > Raflar: her blokta raflar ve gözler.`,
      body: (
        <p>
          Raflar sekmesi her bloğun raflarını ve gözlerini gösterir: dolu gözde
          plaka ve takımın etiketi, boş gözde Boş yazar. Üstte toplam, dolu ve
          boş göz sayısı ile ilk boş gözler durur. Bloklar ve raflar Raf ve
          kurallar sekmesinde tanımlanır.
        </p>
      ),
      keywords: ["doluluk", "boş göz", "blok", "raf"],
      screens: ["storage"],
      route: { view: "storage", tab: "grid" },
    },
    {
      id: "storage-uncollected",
      title: "Teslim alınmayan takımlar",
      summary: `${storage} > Teslim alınmayanlar: bildirim kaydı.`,
      body: (
        <p>
          Teslime hazır olduğu hâlde alınmayan takımlar bekleme günüyle
          listelenir; bildirim zamanı gelenler kırmızıdır. Müşteriye nasıl haber
          verdiğinizi Bildirim kaydı ile yazın; birden çok takımı seçip birlikte
          kaydedebilirsiniz. Kayıtlar değiştirilemez, takımın geçmişinde
          görünür.
        </p>
      ),
      keywords: ["teslim alınmayan", "bildirim", "bekleme"],
      screens: ["storage"],
      route: { view: "storage", tab: "uncollected" },
    },
    {
      id: "storage-racks",
      title: "Raf düzenini tanımlamak",
      summary: `${storage} > Raf ve kurallar: blok, raf ve göz sayısı.`,
      body: (
        <p>
          Raf ve kurallar sekmesinde blok ekleyin: bloğun adını (A), raf
          sayısını ve her raftaki göz sayısını yazın. Gözler A-01-01 biçiminde
          adlanır. Boş blok kaldırılabilir; takım duran blok kaldırılmaz.
        </p>
      ),
      keywords: ["raf düzeni", "blok", "göz"],
      screens: ["storage"],
      route: { view: "storage", tab: "racks" },
    },
  ];
};

export { storageHelp };
