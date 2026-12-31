import { createProgramClient } from "@handijitcom/app-kit";
import type { ProgramBridge } from "@handijitcom/app-kit";
import { FirstRun } from "@handijitcom/app-kit/react";
import { ProgramFrame } from "@handijitcom/app-kit/program-react";
import type { GuidedTour, HelpArticle } from "@handijitcom/app-kit/react";
import {
  hasModule,
  inSentence,
  atHead,
  termOf,
} from "@handijitcom/engine-service-and-work-order";
import type {
  ServiceIntake,
  ServiceMenuId,
  ServiceProgramProfile,
} from "@handijitcom/engine-service-and-work-order";
import type { GlyphName } from "@handijitcom/program-identity";
import { ProgramLogo } from "@handijitcom/program-identity/react";
import {
  Field,
  FormGrid,
  FormGridItem,
  Input,
  RadioCard,
} from "@handijitcom/ui";
import type { ReactElement, ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import {
  BarChart,
  BoxSeam,
  CalendarCheck,
  CalendarWeek,
  CashStack,
  ClipboardCheck,
  Gear,
  House,
  People,
  PersonBadge,
  PlusSquare,
  Telephone,
  Tools,
  Truck,
  Wrench,
  Archive,
} from "react-bootstrap-icons";

import { programBar } from "./bar";
import { ServiceProvider } from "./kit";
import { BillingPage, CashCloseScreen, InvoicePage } from "./pages/billing";
import { CallPage, CallsPage } from "./pages/calls";
import { ContractPage } from "./pages/contracts";
import { DayPlanPage } from "./pages/day-plan";
import { QuotePage } from "./pages/quotes";
import { ShipmentsPage } from "./pages/external";
import { CustomerPage, CustomersPage, ObjectPage } from "./pages/customers";
import { IntakeWizard } from "./pages/intake";
import { PartPage } from "./pages/part";
import { PartsPage } from "./pages/parts";
import { PurchaseOrderPage } from "./pages/purchase-order";
import { SupplierPage } from "./pages/supplier";
import {
  CommissionMonthPage,
  PersonnelPage,
  PersonPage,
} from "./pages/personnel";
import { ReportScreen, ReportsPage } from "./pages/reports";
import { ImportPage, ServiceSettingsPage } from "./pages/settings";
import { TodayPage } from "./pages/today";
import { WorkOrderPage } from "./pages/work-order";
import { MaintenancePage } from "./pages/maintenance";
import { ServicePage, ServicesPage } from "./pages/services";
import { StaffPage } from "./pages/staff";
import { StoragePage } from "./pages/storage";
import { TyreIntakeWizard } from "./pages/storage-intake";
import { StorageItemPage } from "./pages/storage-item";
import { WorkOrdersPage } from "./pages/work-orders";
import { WorkshopPage } from "./pages/workshop";
import type { ServiceRoute } from "./routes";
import { ServiceSearch } from "./search";
import { storageHelp } from "./storage-help";

/**
 * One screen per route; a module the profile does not have has no screen (its routes fall back
 * to the reports or Bugün).
 */
const screenOf = (
  route: ServiceRoute,
  profile: ServiceProgramProfile
): ReactNode => {
  switch (route.view) {
    case "today":
      return <TodayPage />;
    case "intake":
      // A program without an intake has no wizard to show; a tyre hotel's intake takes a set into
      // the rack (Takım kabul), the others open a work order.
      if (profile.intake === undefined) return <TodayPage />;
      return profile.intake.receives === "tyre-set" ? (
        <TyreIntakeWizard
          key={route.object ?? route.customer ?? route.code ?? "new"}
          {...(route.code === undefined ? {} : { code: route.code })}
          {...(route.object === undefined ? {} : { object: route.object })}
          {...(route.customer === undefined
            ? {}
            : { customer: route.customer })}
        />
      ) : (
        <IntakeWizard
          key={route.object ?? route.customer ?? route.code ?? "new"}
          {...(route.code === undefined ? {} : { code: route.code })}
          {...(route.object === undefined ? {} : { object: route.object })}
          {...(route.customer === undefined
            ? {}
            : { customer: route.customer })}
        />
      );
    case "work-order-intake":
      return (
        <IntakeWizard
          key={route.code ?? "new"}
          intake={profile.workOrderIntake ?? profile.intake}
          {...(route.code === undefined ? {} : { code: route.code })}
        />
      );
    case "storage":
      if (!hasModule(profile, "safekeeping")) return <TodayPage />;
      return (
        <StoragePage {...(route.tab === undefined ? {} : { tab: route.tab })} />
      );
    case "storage-item":
      if (!hasModule(profile, "safekeeping")) return <TodayPage />;
      return (
        <StorageItemPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "work-orders":
      return (
        <WorkOrdersPage
          {...(route.tab === undefined ? {} : { tab: route.tab })}
          isWaiting={route.isWaiting === true}
        />
      );
    case "calls":
      return (
        <CallsPage
          {...(route.tab === undefined ? {} : { tab: route.tab })}
          {...(route.isNew === true ? { isNew: true } : {})}
          isUrgent={route.isUrgent === true}
        />
      );
    case "call":
      return <CallPage key={route.id} id={route.id} />;
    case "maintenance":
      return <MaintenancePage />;
    case "shipments":
      return (
        <ShipmentsPage
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "services":
      return <ServicesPage />;
    case "service":
      return <ServicePage key={route.id} id={route.id} />;
    case "package":
      return <ServicePage key={route.id} id={route.id} route="package" />;
    case "work-order":
      return (
        <WorkOrderPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "workshop":
      return (
        <WorkshopPage
          {...(route.tab === undefined ? {} : { tab: route.tab })}
          isToday={route.isToday === true}
        />
      );
    case "day-plan":
      return (
        <DayPlanPage {...(route.tab === undefined ? {} : { tab: route.tab })} />
      );
    case "customers":
      return (
        <CustomersPage
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "customer":
      return (
        <CustomerPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "quote":
      return (
        <QuotePage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "contract":
      return (
        <ContractPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "object":
      return (
        <ObjectPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "parts":
      return (
        <PartsPage
          isLow={route.isLow === true}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "part":
      return (
        <PartPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "purchase-order":
      return (
        <PurchaseOrderPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "supplier":
      return (
        <SupplierPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "billing":
      if (route.tab === "cash")
        return (
          <CashCloseScreen
            {...(route.from === undefined ? {} : { from: route.from })}
          />
        );
      return (
        <BillingPage
          isToday={route.isToday === true}
          {...(route.report === undefined ? {} : { report: route.report })}
          {...(route.till === undefined ? {} : { till: route.till })}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "invoice":
      return <InvoicePage key={route.id} id={route.id} />;
    case "reports":
      return <ReportsPage />;
    case "report":
      return <ReportScreen key={route.id} id={route.id} />;
    case "settings":
      return (
        // Not keyed by the section: choosing one replaces the route, and a page drawn anew
        // would lose its scroll and unsaved fields (6.0.2).
        <ServiceSettingsPage
          {...(route.section === undefined ? {} : { section: route.section })}
        />
      );
    case "import":
      return <ImportPage />;
    case "staff":
      // Without the Personel module (accounts, salaries) the page is the staff's list.
      if (!hasModule(profile, "personnel")) return <StaffPage />;
      return (
        <PersonnelPage
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "person":
      if (!hasModule(profile, "personnel")) return <TodayPage />;
      return (
        <PersonPage
          key={route.id}
          id={route.id}
          {...(route.tab === undefined ? {} : { tab: route.tab })}
        />
      );
    case "commission-month":
      if (!hasModule(profile, "commission")) return <TodayPage />;
      return <CommissionMonthPage />;
    // A route of a screen the program does not have opens Bugün.
    default:
      return <TodayPage />;
  }
};

/** A menu item's route, the screens it holds and its icon. */
const MENU: Readonly<
  Record<
    ServiceMenuId,
    {
      route: ServiceRoute;
      matches: readonly ServiceRoute["view"][];
      icon: ReactElement;
    }
  >
> = {
  today: { route: { view: "today" }, matches: [], icon: <House /> },
  intake: { route: { view: "intake" }, matches: [], icon: <PlusSquare /> },
  calls: { route: { view: "calls" }, matches: ["call"], icon: <Telephone /> },
  "work-orders": {
    route: { view: "work-orders" },
    matches: ["work-order", "work-order-intake"],
    icon: <ClipboardCheck />,
  },
  maintenance: {
    route: { view: "maintenance" },
    matches: [],
    icon: <CalendarCheck />,
  },
  workshop: { route: { view: "workshop" }, matches: [], icon: <Tools /> },
  "day-plan": {
    route: { view: "day-plan" },
    matches: [],
    icon: <CalendarWeek />,
  },
  storage: {
    route: { view: "storage" },
    matches: ["storage-item"],
    icon: <Archive />,
  },
  customers: {
    route: { view: "customers" },
    matches: ["customer", "object", "contract", "quote"],
    icon: <People />,
  },
  parts: {
    route: { view: "parts" },
    matches: ["part", "purchase-order", "supplier", "package"],
    icon: <BoxSeam />,
  },
  services: {
    route: { view: "services" },
    matches: ["service"],
    icon: <Wrench />,
  },
  shipments: {
    route: { view: "shipments" },
    matches: [],
    icon: <Truck />,
  },
  billing: {
    route: { view: "billing" },
    matches: ["invoice"],
    icon: <CashStack />,
  },
  staff: {
    route: { view: "staff" },
    matches: ["person", "commission-month"],
    icon: <PersonBadge />,
  },
  reports: {
    route: { view: "reports" },
    matches: ["report"],
    icon: <BarChart />,
  },
};

/** A menu item's name: the program's own, else the engine's in the sector's words. */
const labelOf = (
  id: ServiceMenuId,
  profile: ServiceProgramProfile,
  term: (key: string) => string
): string => {
  const own = profile.labels?.[id];
  if (own !== undefined) return own;
  switch (id) {
    case "today":
      return "Bugün";
    case "intake":
      // defineServiceProgram: the menu has the intake only with an intake.
      return (profile.intake as ServiceIntake).title;
    case "calls":
      return term("request.plural");
    case "work-orders":
      return term("workOrder.plural");
    case "maintenance":
      return "Bakımı gelenler";
    case "workshop":
      return "Atölye";
    case "day-plan":
      return "Gün planı";
    case "storage":
      return term("custody.plural");
    case "customers":
      return `Müşteriler ve ${term("object.plural").toLocaleLowerCase("tr-TR")}`;
    case "parts":
      return term("part.stock");
    case "services":
      return "Hizmetler";
    case "shipments":
      return "Gönderimler";
    case "billing":
      return "Kasa ve faturalar";
    case "staff":
      return "Personel";
    case "reports":
      return "Raporlar";
  }
};

/** The help topic of a screen: its menu item's. */
const helpScreenOf = (route: ServiceRoute): string => {
  switch (route.view) {
    case "work-order":
    case "work-order-intake":
      return "work-orders";
    case "storage-item":
      return "storage";
    case "customer":
    case "object":
    case "contract":
    case "quote":
      return "customers";
    case "invoice":
      return "billing";
    case "part":
    case "purchase-order":
    case "supplier":
    case "package":
      return "parts";

    case "service":
      return "services";
    case "report":
      return "reports";
    case "import":
      return "settings";
    case "person":
    case "commission-month":
      return "staff";
    case "call":
      return "calls";
    default:
      return route.view;
  }
};

/**
 * A program's own intake fields in the help's sentence: "; aynı adımda Ekran kilidi alanı da
 * vardır" (one), "…, Aksesuar ve Kozmetik durum alanları da vardır" (more); none, nothing.
 */
const fieldsNote = (labels: readonly string[]): string =>
  labels.length === 0
    ? ""
    : `; aynı adımda ${
        labels.length === 1
          ? `${labels[0] as string} alanı`
          : `${labels.slice(0, -1).join(", ")} ve ${labels[labels.length - 1] as string} alanları`
      } da vardır`;

/** The engine's help articles in the sector's words; a program adds its own. */
const serviceHelp = (
  profile: ServiceProgramProfile,
  term: (key: string) => string
): HelpArticle<ServiceRoute>[] => {
  const lower = (key: string): string => term(key).toLocaleLowerCase("tr-TR");
  const order = lower("workOrder");
  const object = term("object").toLocaleLowerCase("tr-TR");
  // The intake that opens a work order: the program's own, or İş emirleri's of a tyre hotel; none
  // in a program whose job starts with a call.
  const workIntake = profile.workOrderIntake ?? profile.intake;
  const isTyreHotel = profile.intake?.receives === "tyre-set";
  const isField = profile.intake === undefined;
  const end = isField ? "İşi bitir" : "Teslim et";
  // A shop that also goes to the customer's ends those jobs with the button of a field job.
  const fieldEnd =
    !isField && profile.menu.includes("day-plan")
      ? " (müşterinin yerinde yapılan işte İşi bitir)"
      : "";
  const parts = profile.labels?.parts ?? term("part.stock");
  return [
    ...storageHelp(profile, term),
    ...(workIntake === undefined
      ? []
      : ([
          {
            id: isTyreHotel ? "work-order-intake" : "intake",
            title: `${workIntake.title} ve ${order} açmak`,
            summary: `${workIntake.codeLabel}, şikâyet ve fotoğraf tek ekranda.`,
            body: (
              <p>
                {isTyreHotel
                  ? `${term("workOrder.plural")} sayfasındaki ${workIntake.title} düğmesine basın.`
                  : `Bugün sayfasındaki ${workIntake.title} düğmesine basın.`}{" "}
                {workIntake.codeLabel} yazın; kayıtlı değilse sahibinin adı ve
                telefonuyla orada kaydedilir.{" "}
                {workIntake.isVehicle
                  ? "İş türünü, kilometreyi ve şikâyeti yazın."
                  : `İş türünü ve şikâyeti yazın${fieldsNote(
                      (workIntake.fields ?? []).map((field) => field.label)
                    )}.`}{" "}
                İstenirse fotoğraf ekleyin. Kaydedince {order} açılır; kabul
                fişi ve etiket Diğer işlemler &gt; Belgeler&apos;den yazdırılır.
                Daha önce gelmiş bir işi yazmak için Kabul tarihini değiştirin;
                iş bittiyse Bu iş teslim edildi&apos;yi işaretleyip teslim
                tarihini yazın.
              </p>
            ),
            keywords: [
              "kabul",
              object,
              inSentence(workIntake.codeLabel),
              "yeni",
            ],
            screens: ["today", "intake", "work-orders"],
            route: isTyreHotel
              ? { view: "work-order-intake" }
              : { view: "intake" },
          },
        ] satisfies HelpArticle<ServiceRoute>[])),
    {
      id: "next-step",
      title: `${term("workOrder")} doldurmak ve bitirmek`,
      summary: `${atHead(term("part.plural.acc"))}, hizmetleri ve işçiliği yazın; iş bitince ${end}.`,
      body: (
        <p>
          {term("part")} ekle her basışta tabloya boş bir satır ekler;{" "}
          {lower("part")} seçilip satırdan çıkılınca kendiliğinden kaydedilir.
          Tablodaki değeri değiştirmek için üstüne basın. Listeden seçilen
          hizmet, Hizmetler tablosunda kendi adı ve fiyatıyla ayrı satır olur;{" "}
          {lower("part.plural.acc")} {term("part.plural")} tablosuna eklenir.
          Listede olmayan işin ücreti İşçilik tutarına yazılır; işi yapan ve
          yapılan işler de oradadır. {term("part")} beklerken{" "}
          {term("part.waiting")} düğmesine basın. İş bitince {end} düğmesine
          basın{fieldEnd}: tahsilat ve fatura aynı penceredir;{" "}
          {lower("part.plural")} stoktan düşer. Fotoğraf, fatura ve geçmiş
          Bilgiler sekmesindedir.
        </p>
      ),
      keywords: [
        `${lower("part")} ekle`,
        "hizmet",
        "işçilik",
        "fatura",
        "tahsil",
        "teslim",
      ],
      screens: ["work-orders"],
      route: { view: "work-orders" },
    },
    {
      id: "parts",
      title: `${term("part")} sipariş etmek ve mal kabul`,
      summary: `${parts} > Sipariş edilecekler > Sipariş ver; gelince Siparişler > Teslim al.`,
      body: (
        <p>
          Stokta olmayan {lower("part")} {lower("workOrder.dat")} yazılınca
          Sipariş edilecekler sekmesinde görünür. Sipariş ver ile tedarikçisine
          sipariş verilir. {term("part")} gelince Siparişler sekmesinde Teslim
          al&apos;a basın; {lower("part")} bekleyen işe ayrılır. Siparişsiz
          aldığınız {lower("part.acc")} aynı sekmede Gelen {lower("part.acc")}{" "}
          yaz ile girin.
        </p>
      ),
      keywords: [lower("part"), "sipariş", "tedarikçi", "stok"],
      screens: ["parts"],
      route: { view: "parts", tab: "to-order" },
    },
    {
      id: "cash",
      title: "Gün sonu",
      summary: "Kasa ve faturalar > Gün sonu.",
      body: (
        <p>
          Kasadaki parayı sayıp tutarı yazın; olması gereken tutarla farkı
          yanında görünür. Yalnız fark varsa nedeni sorulur. Kasayı kapat&apos;a
          basınca kapanış tutanağı yazdırılmaya hazır açılır.
        </p>
      ),
      keywords: ["kasa", "kapanış", "sayım"],
      screens: ["billing"],
      route: { view: "billing", tab: "cash" },
    },
    ...(profile.menu.includes("day-plan")
      ? [
          {
            id: "day-plan",
            title: "Saha işini planlamak ve saha dönüşü",
            summary:
              "Gün planı > Takvim'de işi teknisyene ve güne bırakın; dönüşte Saha dönüşü'nü kaydedin.",
            body: (
              <p>
                Gün planı&apos;nın Takvim sekmesinde planlanmamış işler yanda
                durur; işi {term("resource").toLocaleLowerCase("tr-TR")}{" "}
                satırında saate bırakın. Saha formlarını yazdır ile günün iş
                listesi ve her işin saha formu yazdırılır. Teknisyen dönünce
                Saha dönüşü sekmesinde günün işleri gelir. Yapılan işlemi ya da
                tahsil edilen nakdi yazdığınız iş Tamamlandı olur;{" "}
                {lower("part")} bekleyen ya da yapılamayan işte Sonuç&apos;u
                seçin. Boş bıraktığınız iş açık kalır. Saha dönüşünü
                kaydet&apos;e basın.
              </p>
            ),
            keywords: ["saha", "gün planı", "teknisyen", "saha formu", "dönüş"],
            screens: ["day-plan"],
            route: { view: "day-plan" } as ServiceRoute,
          },
        ]
      : []),
    ...(profile.menu.includes("calls")
      ? [
          {
            id: "calls",
            title: "Çağrı kaydetmek ve öncelik sırası",
            summary: `${term("request.plural")} > Yeni çağrı; en acil çağrı en üsttedir.`,
            body: (
              <p>
                {term("request.plural")} sayfasında Yeni çağrı&apos;ya basın.
                Telefonu yazın; kayıtlı müşteri ise adı ve adresi gelir.{" "}
                {term("object")}, şikâyet ve uygun zamanı yazın, acil bir durum
                varsa işaretleyip kaydedin. Liste aciliyete, puana ve bekleme
                süresine göre sıralanır. Çağrıyı açıp{" "}
                {term("workOrder.dat").toLocaleLowerCase("tr-TR")} çevirin; saha
                işinde {term("resource").toLocaleLowerCase("tr-TR")} ve
                gidilecek gün de seçilir.
              </p>
            ),
            keywords: ["çağrı", "telefon", "öncelik", "acil", "geri arama"],
            screens: ["calls"],
            route: { view: "calls" } as ServiceRoute,
          },
        ]
      : []),
    ...(hasModule(profile, "personnel")
      ? ([
          {
            id: "staff",
            title: "Personel: maaş, avans, masraf ve kalan alacak",
            summary:
              "Personel > kişi: Hak edilen, Ödenen, Kalan alacak; Ödeme yap ve Masraf ekle.",
            body: (
              <p>
                Her kişinin tek hesabı vardır. Aylık net maaş her ayın başında
                hak edilene yazılır; onaylanan prim ve kişinin kendi cebinden
                yaptığı iş masrafı da eklenir. Avans, ara ödeme ve maaş ödemesi
                kalan alacağı düşürür; Nakit Kasa&apos;dan, Havale
                Banka&apos;dan çıkar. İşletmenin kişi için yaptığı masraf
                (yemek, yol, SGK primi) maliyete yazılır, kalan alacağı
                değiştirmez. Kıst maaş ve açılış bakiyesi Düzelt ile girilir.
                Bordro, SGK ve brütten nete hesaplama yoktur.
              </p>
            ),
            keywords: ["personel", "maaş", "avans", "masraf", "kalan alacak"],
            screens: ["staff"],
            route: { view: "staff" },
          },
        ] satisfies HelpArticle<ServiceRoute>[])
      : []),
    ...(hasModule(profile, "commission")
      ? ([
          {
            id: "commission",
            title: `Ayın ${term("resource").toLocaleLowerCase("tr-TR")} primini hesaplamak`,
            summary: "Personel > ⋯ > Ayın primini hesapla: ay, prim, onay.",
            body: (
              <p>
                Prim, ayda biten işlerin{" "}
                {term("resource").toLocaleLowerCase("tr-TR")} seçilmiş hizmet ve
                işçiliğinin KDV&apos;siz tutarından, Personel&apos;in Kurallar
                sekmesindeki prim kuralıyla hesaplanır. Ayı seçin, kişi başına
                primi ve dayandığı işleri görün, onaylayın: prim kişinin
                hesabına alacak olarak geçer ve ay kilitlenir. Ödeme
                Personel&apos;den Ödeme yap ile yapılır.
              </p>
            ),
            keywords: [
              "prim",
              `${term("resource").toLocaleLowerCase("tr-TR")} primi`,
              "işçilik",
            ],
            screens: ["staff"],
            route: { view: "commission-month" },
          },
        ] satisfies HelpArticle<ServiceRoute>[])
      : []),
    {
      id: "removal",
      title: "Bir müşteriyi ya da kaydını silmek",
      summary: `Müşterinin sayfasında Müşteriyi sil, diğerinde ${term("object")} kaydını sil.`,
      body: (
        <p>
          Müşterinin sayfasında Diğer işlemler&apos;den Müşteriyi sil&apos;i
          seçin. Program önce neyin silineceğini sayar: kayıtları, işleri,
          faturaları, tahsilatları ve fotoğrafları birlikte silinir; kasadan
          çıkacak tutar da yazar. Başkasına kesilmiş fatura ve kapanmış günün
          tutanağı kalır. Silmeden önce yedek alınır; geri dönmek için o yedeği
          yükleyin. {term("object")} kaydını sil, onun kendi sayfasındadır.
        </p>
      ),
      keywords: ["sil", "silmek", "müşteri", object, "kaldır"],
      screens: ["customers"],
      route: { view: "customers" },
    },
    {
      id: "look",
      title: "Yazı boyutu ve belgelerin görünümü",
      summary: "Ayarlar > Görünüm ve Ayarlar > Belge seçenekleri.",
      body: (
        <p>
          Yazılar küçük geliyorsa Ayarlar &gt; Görünüm&apos;de Yazı boyutunu
          büyütün; basılı belgeler değişmez. Belgelerde logonun, telefonun,
          fotoğrafların ve belge altındaki notun yer alıp almayacağını Ayarlar
          &gt; Belge seçenekleri&apos;nde seçin. Kesilmiş belgeler ilk basıldığı
          gibi kalır.
        </p>
      ),
      keywords: ["yazı", "büyük", "küçük", "logo", "belge", "fiş"],
      screens: ["settings"],
      route: { view: "settings", section: "documents" },
    },
    {
      id: "backup",
      title: "Yedek almak ve geri yüklemek",
      summary: "Ayarlar > Yedekleme.",
      body: (
        <p>
          Program her gün bir kez ve kapanırken yedek alır. Ayarlar &gt;
          Yedekleme&apos;den hemen yedek alabilir, ikinci bir klasör seçebilir
          ve eski bir yedeği geri yükleyebilirsiniz. Aynı yerdeki Tüm verileri
          sil programı ilk kurulduğu güne döndürür; önce yedek alınır,
          lisansınız ve yedekleriniz kalır.
        </p>
      ),
      keywords: ["yedek", "geri yükle", "sıfırla", "tüm verileri sil"],
      screens: ["settings"],
      route: { view: "settings", section: "backup" },
    },
  ];
};

/** The day end is a screen of its own, not a tab of Kasa ve faturalar: the menu leads to the list. */
const TABS = {
  identity: (route: ServiceRoute): string =>
    "id" in route
      ? `${route.view}:${route.id}`
      : route.view === "billing" && route.tab === "cash"
        ? "cash-close"
        : route.view,
};

const Frame = ({
  bridge,
  profile,
  name,
  glyph,
  help,
  tours,
}: {
  readonly bridge: ProgramBridge;
  readonly profile: ServiceProgramProfile;
  readonly name: string;
  readonly glyph: GlyphName;
  readonly help?: readonly HelpArticle<ServiceRoute>[];
  readonly tours?: readonly GuidedTour<ServiceRoute>[];
}): ReactElement => {
  const term = termOf(profile.terms);
  const bar = useMemo(() => programBar(profile), [profile]);
  return (
    <ProgramFrame<ServiceRoute>
      tabs={TABS}
      bar={bar}
      isWriteRoute={isFormRoute}
      name={name}
      glyph={glyph}
      bridge={bridge}
      initial={{ view: "today" }}
      items={profile.menu.map((id) => {
        const item = MENU[id];
        return {
          id,
          label: labelOf(id, profile, term),
          route: item.route,
          icon: item.icon,
          ...(item.matches.length === 0 ? {} : { matches: [...item.matches] }),
        };
      })}
      settings={{
        id: "settings",
        route: { view: "settings" },
        // İçe aktarma is a page of Ayarlar: the sidebar keeps Ayarlar marked there.
        matches: ["import"],
        icon: <Gear />,
      }}
      firstRun={(done) => (
        <FirstStartGate
          bridge={bridge}
          profile={profile}
          name={name}
          glyph={glyph}
          done={done}
        />
      )}
      help={[...serviceHelp(profile, term), ...(help ?? [])]}
      helpScreenOf={helpScreenOf}
      search={<ServiceSearch profile={profile} />}
      {...(tours === undefined ? {} : { tours })}
    >
      {(route) => (
        <ServiceProvider bridge={bridge} profile={profile}>
          {screenOf(route, profile)}
        </ServiceProvider>
      )}
    </ProgramFrame>
  );
};

/** The screens that are a form from the start: saved, one makes room for what it opens. */
const isFormRoute = ({ view }: ServiceRoute): boolean =>
  view === "intake" || view === "work-order-intake";

/** The first start: the company's name and whether to start with the sample. */
const FirstStart = ({
  call,
  objects,
  name,
  glyph,
  onDone,
}: {
  readonly call: <T>(channel: string, input?: unknown) => Promise<T>;
  /** The objects' word in a sentence ("araçlar"). */
  readonly objects: string;
  readonly name: string;
  readonly glyph: GlyphName;
  readonly onDone: () => void;
}): ReactElement => {
  const [company, setCompany] = useState("");
  const [isSample, setSample] = useState(true);
  return (
    <FirstRun
      programName={name}
      logo={<ProgramLogo glyph={glyph} size={40} label={`${name} logosu`} />}
      onSkip={() => {
        void (async () => {
          await call("shell.company.save", { name: "Firmam" }).catch(
            () => undefined
          );
          await call("shell.firstRun.done", {}).catch(() => undefined);
          onDone();
        })();
      }}
      onFinish={async () => {
        await call("shell.company.save", { name: company.trim() || "Firmam" });
        if (isSample) await call("sample.load", {});
        await call("shell.firstRun.done", {});
        onDone();
      }}
      steps={[
        {
          id: "company",
          label: "Firma",
          description:
            "Fişlerde ve faturalarda firmanızın adı yazar. Sonra Ayarlar > Firma'dan değiştirebilirsiniz.",
          render: () => (
            <FormGrid>
              <FormGridItem span={12}>
                <Field label="Firma adı">
                  {(props) => (
                    <Input
                      {...props}
                      value={company}
                      placeholder="Firmam"
                      onChange={(event) => setCompany(event.target.value)}
                    />
                  )}
                </Field>
              </FormGridItem>
            </FormGrid>
          ),
        },
        {
          id: "sample",
          label: "Örnek veri",
          description:
            "Programı örnek kayıtlarla tanıyabilirsiniz; örnekler tek adımda silinir.",
          render: () => (
            <FormGrid>
              <FormGridItem span={6}>
                <RadioCard
                  className="hd-service-start__choice"
                  name="sample"
                  value="sample"
                  isSelected={isSample}
                  onChange={() => setSample(true)}
                >
                  <strong>Örnek veriyle başla</strong>
                  <br />
                  Örnek müşteriler, {objects} ve işler eklenir.
                </RadioCard>
              </FormGridItem>
              <FormGridItem span={6}>
                <RadioCard
                  className="hd-service-start__choice"
                  name="sample"
                  value="empty"
                  isSelected={!isSample}
                  onChange={() => setSample(false)}
                >
                  <strong>Boş başla</strong>
                  <br />
                  Kendi kayıtlarınızı girersiniz.
                </RadioCard>
              </FormGridItem>
            </FormGrid>
          ),
        },
      ]}
    />
  );
};

/**
 * The first start's screen for app-kit's `firstRun` (drawn once per installation): a file that
 * was started already, or that has accounts of its own (a restored backup), finishes it at once.
 */
const FirstStartGate = ({
  bridge,
  profile,
  name,
  glyph,
  done,
}: {
  readonly bridge: ProgramBridge;
  readonly profile: ServiceProgramProfile;
  readonly name: string;
  readonly glyph: GlyphName;
  readonly done: () => void;
}): ReactElement | null => {
  const client = useMemo(() => createProgramClient(bridge), [bridge]);
  const [isDue, setDue] = useState<boolean | null>(null);
  useEffect(() => {
    client.run<{ due: boolean }>("shell.firstRun", {}).then(
      (answer) => {
        setDue(answer.due);
        if (!answer.due) done();
      },
      () => {
        setDue(false);
        done();
      }
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per client
  }, [client]);
  if (isDue !== true) return null;
  return (
    <FirstStart
      call={(channel, input) => client.run(channel, input)}
      objects={termOf(profile.terms)("object.plural").toLocaleLowerCase(
        "tr-TR"
      )}
      name={name}
      glyph={glyph}
      onDone={done}
    />
  );
};

/**
 * A service program's page (engine 3.0): app-kit's `ProgramFrame` (the first start drawn by
 * its `firstRun` until done) with the profile's menu (its work items, Ayarlar and Yardım) and the
 * engine's screens on app-kit's page templates. A program mounts it with its bridge, its name,
 * its logo's pictogram and its profile; it draws nothing of its own.
 */
const ServiceProgram = ({
  bridge,
  profile,
  name,
  glyph,
  help,
  tours,
}: {
  readonly bridge: ProgramBridge;
  readonly profile: ServiceProgramProfile;
  readonly name: string;
  readonly glyph: GlyphName;
  /** The program's own help articles beside the engine's. */
  readonly help?: readonly HelpArticle<ServiceRoute>[];
  /** The program's guided tours (TASARIM §11), the general one first; Yardım lists them. */
  readonly tours?: readonly GuidedTour<ServiceRoute>[];
}): ReactElement => (
  <Frame
    bridge={bridge}
    profile={profile}
    name={name}
    glyph={glyph}
    {...(help === undefined ? {} : { help })}
    {...(tours === undefined ? {} : { tours })}
  />
);

export { isFormRoute, screenOf, ServiceProgram, TABS };
